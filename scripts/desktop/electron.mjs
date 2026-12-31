import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {workshopPlan} from "./workshop-pins.mjs";

// Release SHASUMS256.txt, checked against the GitHub release asset digests.
export const electronVersion="44.13.3";
export const electronPins=Object.freeze({
  "win32-x64":"0f3c0bc3c1b41eece303c88aa87755c7368b3394cba0d643079a45b4d5b23ced",
  "linux-x64":"a0d99f3d753967b721265ecdd6d53ce57877604add9e63e345559a22e5d28bf2",
  "darwin-arm64":"ec1389a42e478861756d7d5d3ff57c32ae91ba925d364d6e3df1719fdef56ca6"
});
const hash=data=>createHash("sha256").update(data).digest("hex");

// Signing jobs must reconstruct the same image without npm or network access.
// The inventory is the sorted list of regular files in the pinned Windows ZIP.
export function desktopPlan(historic){
  const base=workshopPlan(historic);
  const electronDistribution=JSON.parse(fs.readFileSync(new URL("./electron-win32-x64.json",import.meta.url)));
  assert.equal(hash(JSON.stringify(electronDistribution)),"2c42742e4d263fd0a8340726f28d24525479954c4316582925a9466daf69a592",
    "Unreviewed Electron distribution");
  const image=electronDistribution.filter(r=>r.path!=="resources/default_app.asar")
    .map(r=>r.path==="electron.exe"?{...r,path:"erafield.exe"}:r);
  image.push(...base.image.filter(r=>r.path==="resources/app.asar"||r.path.startsWith("resources/erafield-connected-admission/")));
  image.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  return {...base,electronDistribution,image};
}

export function verifyElectronZip(target,zip){
  assert(Object.hasOwn(electronPins,target),"Unsupported Electron target");
  const stat=fs.lstatSync(zip);
  assert(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<2**31,"Expected an ordinary Electron ZIP");
  assert.equal(hash(fs.readFileSync(zip)),electronPins[target],"Electron ZIP digest mismatch for "+target);
}

export function downloadElectron(target,zip){
  assert(Object.hasOwn(electronPins,target),"Unsupported Electron target");
  assert(!fs.existsSync(zip),"Electron ZIP already exists");
  const release="https://github.com/electron/electron/releases/download/v"+electronVersion;
  execFileSync(process.platform==="win32"?"curl.exe":"curl",[
    "-fsSL","--proto","=https","--proto-redir","=https","--retry","3","-o",zip,
    release+"/electron-v"+electronVersion+"-"+target+".zip"
  ],{stdio:"inherit"});
  verifyElectronZip(target,zip);
}

export function provisionWindowsElectron(temp){
  const directory=fs.mkdtempSync(path.join(temp,"electron-win32-"));
  const zip=path.join(directory,"electron.zip"),root=path.join(directory,"runtime");
  downloadElectron("win32-x64",zip);
  fs.mkdirSync(root);
  execFileSync("tar.exe",["-xf",zip,"-C",root],{stdio:"inherit"});
  assert.equal(fs.readFileSync(path.join(root,"version"),"utf8").trim(),electronVersion);
  return root;
}
