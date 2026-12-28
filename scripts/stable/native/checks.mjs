// Standalone: this code is also copied to a disposable Windows standard account.
// No package imports, repository credentials or network access in the guest.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const hash = data => createHash("sha256").update(data).digest("hex");
export const installerName = (version, target) => {
  const ext = {"win32-x64":"exe","darwin-arm64":"command","linux-x64":"run"}[target];
  assert(["exe","command","run"].includes(ext));
  assert.match(version, /^\d+\.\d+\.\d+$/);
  return "erafield-stable-" + version + "-setup." + ext;
};

export function local(file, directory = false) {
  const stat = fs.lstatSync(file);
  assert(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1), "Unexpected file type");
  const normalize = p => process.platform === "win32" ? p.toLowerCase() : p;
  assert.equal(normalize(fs.realpathSync.native(file)), normalize(path.resolve(file)), "Redirected path");
  return stat;
}

export function readProof(file) {
  assert(local(file).size < 1024 * 1024, "Oversized proof");
  return JSON.parse(fs.readFileSync(file));
}

export async function inspectFile(file) {
  const bytes = local(file).size;
  const h = createHash("sha256");
  let length = 0;
  for await (const chunk of fs.createReadStream(file)) {
    h.update(chunk);
    length += chunk.length;
  }
  assert.equal(length, bytes);
  return {path:path.basename(file), bytes, sha256:h.digest("hex")};
}

// Validate the tree by walking actual entries. Never traverse a path from a receipt.
export async function inspectTree(root, expected) {
  const files = new Map(expected.map(row => [row.path, row]));
  assert.equal(files.size, expected.length, "Duplicate inventory entry");
  const dirs = new Set();
  for (const name of files.keys()) {
    for (let d = path.posix.dirname(name); d !== "."; d = path.posix.dirname(d)) {
      assert(!path.posix.isAbsolute(d) && !d.startsWith(".."));
      dirs.add(d);
    }
  }
  async function visit(dir, relative = "") {
    local(dir, true);
    for (const item of fs.readdirSync(dir, {withFileTypes:true})) {
      const file = path.join(dir,item.name);
      const name = relative + item.name;
      if (item.isDirectory()) {
        assert(dirs.delete(name), "Unexpected directory " + name);
        await visit(file, name + "/");
      } else {
        const row = files.get(name);
        assert(row, "Unexpected file " + name);
        assert.deepEqual({...await inspectFile(file),path:name},row);
        files.delete(name);
      }
    }
  }
  await visit(root);
  assert.equal(files.size + dirs.size, 0, "Incomplete installed tree");
}

export function verifyCampaign(report, target, source, archive, prior = null) {
  assert.equal(report.schema, "erafield-installed-campaign/1");
  assert.equal(report.result, "pass");
  assert.equal(report.platform + "-" + report.arch, target);
  assert.equal(report.source, source);
  assert.equal(report.archive, archive);
  assert.match(report.executable,/^[a-f0-9]{64}$/);
  const c = report.campaign;
  assert.match(c.id, /^[A-Za-z0-9_-]+$/);
  assert.match(c.name, /^Native QA [0-9a-f]{12}$/);
  assert(c.status === 200 && c.country === "Canada" && c.scenario && c.date && c.round != null);
  if (prior) assert.deepEqual(c, prior);
  const events = name => report.events.filter(e => e.event === name);
  const resumes = [!!prior,true];
  for (const name of ["process-start","owned-renderer","campaign-HUD","process-end"]) {
    assert.deepEqual(events(name).map(e => e.resume),resumes);
  }
  assert.deepEqual(events("reopened-in-library").map(e => e.id),prior ? [c.id,c.id] : [c.id]);
  if(target==="linux-x64"){
    const frames=events("map-frame");
    assert.deepEqual(frames.map(f=>f.resume),resumes);
    for(const frame of frames){
      assert(frame.webgl2===true&&frame.hits>=10&&frame.hits<=20&&frame.bytes>16000&&frame.bytes<15000000);
    }
  }
  for (const hud of events("campaign-HUD")) {
    if(target!=="linux-x64")assert(hud.canvases>=1,"Missing campaign map canvas");
    for (const key of ["id","country","scenario","round","date"]) assert.deepEqual(hud[key],c[key]);
  }
  assert.deepEqual(events("campaign-save-and-disk-match").map(e => [e.id,e.title]), prior ? [] : [[c.id,c.name]]);
  assert.deepEqual(events("process-end").map(e => [e.exitCode,e.forced,e.profileCreated]),
    [[0,false,true],[0,false,true]]);
  const saves = events("saved-after-quit");
  assert.deepEqual(saves.map(e => e.id), [c.id,c.id]);
  for (const save of saves) {
    assert.match(save.gameSha256,/^[a-f0-9]{64}$/);
    assert.match(save.metaSha256,/^[a-f0-9]{64}$/);
  }
  assert.equal(saves[0].gameSha256,saves[1].gameSha256,"Game state changed on reopen");
  const final = report.events.at(-1);
  assert(final.event === "verified" && final.launches === 2 && final.metadataSaved === !prior &&
    final.upgradedCampaign === !!prior && final.gameplayTurn === false);
  return c;
}
