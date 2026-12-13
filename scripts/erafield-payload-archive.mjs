// Create/inspect only a quarantined app archive; never execute it.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { digest, safeRelative, validateInventory, verifyPayloadTree, assertQuarantinedPayloadTarget } from "./erafield-payload-stage.mjs";

function present(file) {
  try { fs.lstatSync(file); return true; } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

export function verifyPayloadArchive(asar, archive, entries) {
  if (!path.isAbsolute(archive) || !archive.endsWith(".asar")) throw new Error("Absolute ASAR file required.");
  const stat = fs.lstatSync(archive);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || present(archive + ".unpacked")) {
    throw new Error("Linked, unpacked or non-regular ASAR.");
  }
  const remaining = validateInventory(entries);
  const expected = new Map(entries.map(e=>[e.path,e]));
  const dirs = new Set();
  for (const p of remaining) {
    const parts = p.split("/");
    for (let i=1;i<parts.length;i++) dirs.add(parts.slice(0,i).join("/"));
  }
  // The installed ASAR format uses an eight-byte size pickle before its header.
  const prefix = Buffer.alloc(8);
  const fd = fs.openSync(archive,"r");
  try {
    if (fs.readSync(fd,prefix,0,8,0) !== 8) throw new Error("Truncated ASAR header.");
  } finally { fs.closeSync(fd); }
  const headerSize = prefix.readUInt32LE(4);
  if (prefix.readUInt32LE(0)!==4 || headerSize<8 || headerSize>32*1024*1024 || headerSize>stat.size-8) {
    throw new Error("Invalid ASAR header size.");
  }
  asar.uncache(archive);
  const raw = asar.getRawHeader(archive);
  if (raw.headerSize !== headerSize) throw new Error("ASAR header size mismatch.");
  const dataSize = stat.size - 8 - headerSize;
  const extents = [];
  function visit(files, parent = "") {
    if (!files || typeof files !== "object" || Array.isArray(files)) throw new Error("Invalid ASAR directory.");
    for (const [name, node] of Object.entries(files)) {
      if (name.includes("/")) throw new Error("Invalid ASAR entry name.");
      const p = safeRelative(parent ? parent+"/"+name : name);
      if (!node || typeof node !== "object" || node.link !== undefined || node.unpacked) throw new Error("Linked or unpacked ASAR entry: "+p);
      if (node.files !== undefined) {
        if (!dirs.has(p)) throw new Error("Unexpected ASAR directory: "+p);
        visit(node.files,p);
      } else {
        const e = expected.get(p);
        if (!remaining.delete(p) || node.size !== e.bytes) throw new Error("Unexpected ASAR file or size: "+p);
        const offset = Number(node.offset);
        if (typeof node.offset !== "string" || !/^\d+$/.test(node.offset) || !Number.isSafeInteger(offset) ||
            offset<0 || offset+node.size>dataSize) throw new Error("Invalid ASAR file offset: "+p);
        if (node.size) extents.push({offset,size:node.size});
      }
    }
  }
  visit(raw.header.files);
  if (remaining.size) throw new Error("Missing ASAR payload files: "+[...remaining].join(", "));
  let end = 0;
  for (const item of extents.sort((a,b)=>a.offset-b.offset)) {
    if (item.offset!==end) throw new Error("ASAR has overlapping or unaccounted data.");
    end+=item.size;
  }
  if (end!==dataSize) throw new Error("ASAR has unaccounted trailing data.");
  for (const e of entries) {
    // ASAR's installed API traverses using the host path separator.
    const bytes=asar.extractFile(archive,e.path.split("/").join(path.sep),false);
    if (bytes.length!==e.bytes || digest(bytes)!==e.sha256) throw new Error("ASAR content mismatch: "+e.path);
  }
  asar.uncache(archive);
  return {verifiedFiles:entries.length,installerProduced:false,runtimeAccepted:false};
}

export async function createVerifiedPayloadArchive(asar, result) {
  const {workspace,app,receipt}=result;
  if (app!==path.join(workspace,"app") || receipt?.status!=="quarantined-payload-only" ||
      receipt.installerProduced!==false || receipt.runtimeAccepted!==false) throw new Error("Invalid quarantined assembly result.");
  const marker=JSON.parse(fs.readFileSync(path.join(workspace,".erafield-assembly.json"),"utf8"));
  if (marker.application!=="erafield" || marker.purpose!=="quarantined-payload" ||
      marker.reviewSha256!==receipt.reviewSha256 ||
      (marker.target === undefined ? "offline" : marker.target) !== (receipt.target === undefined ? "offline" : receipt.target)) throw new Error("Assembly ownership marker mismatch.");
  if (!receipt.inventory.some(e=>e.path==="electron/erafieldDesktopGate.cjs")) throw new Error("Payload quarantine missing.");
  verifyPayloadTree(app,receipt.inventory);
  assertQuarantinedPayloadTarget(app,receipt.target === undefined ? "offline" : receipt.target);
  const archive=path.join(workspace,"quarantined-app.asar");
  const receiptPath=path.join(workspace,"archive-receipt.json");
  if (present(receiptPath) || present(archive+".unpacked")) throw new Error("Existing archive output must be preserved.");
  fs.closeSync(fs.openSync(archive,"wx"));
  try {
    await asar.createPackage(app,archive);
    const verified=verifyPayloadArchive(asar,archive,receipt.inventory);
    verifyPayloadTree(app,receipt.inventory);
    const hash=createHash("sha256");
    for await (const chunk of fs.createReadStream(archive)) hash.update(chunk);
    const archiveReceipt={...verified,status:"quarantined-archive-only",reviewSha256:receipt.reviewSha256,
      target:receipt.target === undefined ? "offline" : receipt.target,
      archive:"quarantined-app.asar",bytes:fs.statSync(archive).size,sha256:hash.digest("hex")};
    fs.writeFileSync(receiptPath,JSON.stringify(archiveReceipt,null,2)+"\n",{flag:"wx"});
    return {archive,archiveReceipt};
  } catch (error) {
    throw new Error("Archive preparation failed; partial workspace preserved at "+workspace,{cause:error});
  }
}
