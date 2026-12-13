// Read-only local archive audit. A checksum match is not toolchain approval.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";

const ROOT=path.resolve(fileURLToPath(new URL("../",import.meta.url)));
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
function regular(file) {
  if (!path.isAbsolute(file)||path.normalize(file)!==file) throw Error("Absolute normalized tool file required.");
  const stat=fs.lstatSync(file);
  if (!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||
      path.relative(fs.realpathSync.native(file),file)!==""||!stat.size||stat.size>1024*1024*1024) throw Error("Non-regular or oversized tool file.");
  return stat;
}
function read(file) {
  if (regular(file).size>16*1024*1024) throw Error("Tool metadata oversized.");
  return fs.readFileSync(file);
}
function hashFile(file) {
  const stat=regular(file);
  const fd=fs.openSync(file,"r"),hash=createHash("sha256"),buffer=Buffer.alloc(1024*1024);
  let length=0;
  try {
    let count;
    while ((count=fs.readSync(fd,buffer,0,buffer.length,null))>0) {
      length+=count;
      if (length>stat.size) throw Error("Tool archive changed during audit.");
      hash.update(buffer.subarray(0,count));
    }
  } finally {fs.closeSync(fd);}
  if (length!==stat.size||fs.statSync(file).mtimeMs!==stat.mtimeMs) throw Error("Tool archive changed during audit.");
  return {bytes:length,sha256:hash.digest("hex")};
}
function uniquePin(source,pattern) {
  const matches=[...source.matchAll(pattern)];
  if (matches.length!==1) throw Error("Missing or ambiguous installed tool checksum reference.");
  return matches[0][1];
}

export function toolchainPins(root) {
  const metadata=p=>read(path.join(root,p));
  const lock=JSON.parse(metadata("package-lock.json"));
  const packages={};
  for (const n of ["electron","electron-builder","app-builder-lib"]) {
    const pkg=JSON.parse(metadata("node_modules/"+n+"/package.json"));
    const locked=lock.packages?.["node_modules/"+n];
    if (pkg.name!==n||pkg.version!==locked?.version||!locked?.integrity) throw Error("Installed tool package differs from lock: "+n);
    packages[n]={version:pkg.version,integrity:locked.integrity};
  }
  const electronName="electron-v"+packages.electron.version+"-win32-x64.zip";
  const electronRef="node_modules/electron/checksums.json";
  const windowsRef="node_modules/app-builder-lib/out/toolsets/windows.js";
  const sevenRef="node_modules/app-builder-lib/out/toolsets/7zip.js";
  const electronBytes=metadata(electronRef),windowsBytes=metadata(windowsRef),sevenBytes=metadata(sevenRef);
  const pins=[
    {name:electronName,sha256:JSON.parse(electronBytes)[electronName],reference:electronRef,referenceSha256:sha(electronBytes)},
    {name:"nsis-3.0.4.1.7z",sha256:uniquePin(windowsBytes.toString(),/getBinFromUrl\)\("nsis-3\.0\.4\.1", "nsis-3\.0\.4\.1\.7z", "([a-f0-9]{64})"\)/g),reference:windowsRef,referenceSha256:sha(windowsBytes)},
    {name:"nsis-resources-3.4.1.7z",sha256:uniquePin(windowsBytes.toString(),/getBinFromUrl\)\("nsis-resources-3\.4\.1", "nsis-resources-3\.4\.1\.7z", "([a-f0-9]{64})"\)/g),reference:windowsRef,referenceSha256:sha(windowsBytes)},
    {name:"7zip-win-x64.tar.gz",sha256:uniquePin(sevenBytes.toString(),/"7zip-win-x64\.tar\.gz": "([a-f0-9]{64})"/g),reference:sevenRef,referenceSha256:sha(sevenBytes)},
  ];
  if (pins.some(p=>typeof p.sha256!=="string"||!/^[a-f0-9]{64}$/.test(p.sha256))) throw Error("Invalid installed archive pin.");
  return {packages,pins};
}

export function auditToolchainArchives(root,files) {
  const {packages,pins}=toolchainPins(root);
  if (!Array.isArray(files)||files.length!==pins.length) throw Error("Supply exactly four local archives.");
  const archives=pins.map((pin,i)=>{
    const file=files[i];
    if (path.basename(file)!==pin.name) throw Error("Unexpected tool archive name: "+path.basename(file));
    const actual=hashFile(file);
    if (actual.sha256!==pin.sha256) throw Error("Tool archive checksum mismatch: "+pin.name);
    return {...pin,...actual};
  });
  return {status:"local-checksum-evidence-only",packages,archives,toolchainAccepted:false,installerAccepted:false};
}
if (process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {console.log(JSON.stringify(auditToolchainArchives(ROOT,process.argv.slice(2)),null,2));}
  catch(error) {console.error(error.message);process.exitCode=1;}
}
