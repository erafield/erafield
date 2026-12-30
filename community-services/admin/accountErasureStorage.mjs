// Private maintenance only. Exclusive, drained access to the configured save
// directory is required. Never pass a request path or an object name to this code.
import path from 'node:path';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { uuid } from '../api/contentWriterContracts.mjs';
import { openDurableObjectDirectory } from '../contracts/durableObjectDirectory.mjs';

export const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const check = ok => { if (!ok) throw Error('ERASURE_STORAGE_MISMATCH'); };
const linux = process.platform === 'linux';
const privateMode = stat => !linux || (stat.uid === process.getuid() && !(stat.mode & 0o077));
const id = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const valid = new RegExp('^save-' + id + '-' + id + '-' + id + '\\.zip$');
const same = (a,b) => a.dev === b.dev && a.ino === b.ino;

async function existing(file) {
  try { return await lstat(file); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function verifiedFile(file, revision) {
  const stat = await existing(file);
  if (!stat) return null;
  check(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && privateMode(stat)
    && stat.size === revision.bytes && stat.size > 0 && stat.size <= 50_000_000);
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    check(same(stat, await handle.stat()));
    const hash = createHash('sha256');
    for await (const chunk of handle.createReadStream({ autoClose:false })) hash.update(chunk);
    check(hash.digest('hex') === revision.sha256);
    return stat;
  } finally { await handle.close(); }
}

export async function inspectSaves(root, owner, revisions, mode, expected) {
  check(['preview','resume','absent'].includes(mode) && uuid(owner));
  check(path.isAbsolute(root) && path.normalize(root) === root && path.parse(root).root !== root);
  const before = await lstat(root);
  check(before.isDirectory() && !before.isSymbolicLink() && privateMode(before) && await realpath(root) === root);
  const files = new Map();
  for (const r of revisions) {
    check(uuid(r.campaign) && uuid(r.revision) && r.owner === owner
      && r.key === `private-saves/${owner}/${r.campaign}/${r.revision}/save.zip`);
    const name = `save-${owner}-${r.campaign}-${r.revision}.zip`;
    check(!files.has(name));
    files.set(name, r);
  }
  const digest = fingerprint([root, String(before.dev), String(before.ino), owner, revisions.map(r =>
    [r.campaign,r.revision,r.sha256,r.bytes,r.committed])]);
  if (mode !== 'preview') check(digest === expected);
  const dir = linux ? await openDurableObjectDirectory({ root,rootStat:before,requirePrivateRoot:true }) : null;
  async function current() {
    if (dir) return dir.assertCurrent();
    check(same(before,await lstat(root)) && await realpath(root) === root);
  }
  async function inventory() {
    await current();
    const names = await readdir(root);
    for (const name of names) {
      // Unidentified temporary uploads, aliases or orphan saves need inspection.
      check(valid.test(name) && (!name.startsWith('save-' + owner + '-') || files.has(name)));
    }
    return new Set(names);
  }
  try {
    const names = await inventory();
    const pending = [];
    for (const [name,r] of files) {
      const file = path.join(root,name);
      const stat = await verifiedFile(file,r);
      check(names.has(name) === Boolean(stat));
      if (mode === 'absent' || r.done) check(!stat);
      if (mode === 'preview' && r.committed && !r.done) check(stat);
      if (mode === 'resume') {
        check(r.queued && r.tombstone);
        if (stat) pending.push({file,stat});
      }
    }
    // Complete the whole pass before the first unlink. Retries tolerate a
    // missing file only against the original durable job and root fingerprint.
    for (const {file,stat} of pending) {
      await current();
      const last = await lstat(file);
      check(same(last,stat) && last.nlink === 1 && last.size === stat.size
        && last.ctimeMs === stat.ctimeMs && last.mtimeMs === stat.mtimeMs && last.isFile());
      await unlink(file);
    }
    if (mode !== 'preview') {
      if (dir) await dir.sync();
      const remaining = await inventory();
      for (const name of files.keys()) {
        check(!remaining.has(name) && !await existing(path.join(root,name)));
      }
    }
    await current();
    return digest;
  } finally { await dir?.close(); }
}
