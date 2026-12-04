// Assemble an inert synthetic Electron image from a local checksum-matched ZIP.
// No actual game, installer, launch, approval, signing or external acquisition.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import JSZip from "jszip";
import asar from "@electron/asar";
import {toolchainPins} from "./erafield-offline-toolchain.mjs";
import {digest,safeRelative,validateInventory,verifyPayloadTree} from "./erafield-payload-stage.mjs";
import {verifyPayloadArchive} from "./erafield-payload-archive.mjs";

const ROOT=path.resolve(fileURLToPath(new URL("../",import.meta.url)));
const row=(p,b)=>({path:p,bytes:b.length,sha256:digest(b)});
const fixtureMain='throw new Error("Synthetic erafield image; do not launch.");\n';
const required=["electron.exe","version","LICENSE","LICENSES.chromium.html","resources/default_app.asar","icudtl.dat","resources.pak"];
const core=/^(?:electron\.exe|version|LICENSE|LICENSES\.chromium\.html|resources\/default_app\.asar|[A-Za-z0-9_-]+\.(?:dll|pak|bin|dat|json)|locales\/[A-Za-z0-9-]+\.pak)$/;
function canonical(dir){
  if(!path.isAbsolute(dir)||path.normalize(dir)!==dir||path.relative(fs.realpathSync.native(dir),dir)!==""||
      !fs.lstatSync(dir).isDirectory()||fs.lstatSync(dir).isSymbolicLink()) throw Error("Canonical absolute image workspace required.");
  return dir;
}
function contains(a,b){const r=path.relative(a,b);return !r||(!path.isAbsolute(r)&&r!==".."&&!r.startsWith(".."+path.sep));}
export async function inspectElectronZip(bytes,sha256,version){
  if(!Buffer.isBuffer(bytes)||bytes.length>256*1024*1024||digest(bytes)!==sha256) throw Error("Electron ZIP digest mismatch.");
  const zip=await JSZip.loadAsync(bytes);
  const names=[];
  for(const entry of Object.values(zip.files)){
    if(entry.dir){
      if(!["locales/","resources/"].includes(entry.name)) throw Error("Unexpected Electron ZIP directory: "+entry.name);
      continue;
    }
    const p=safeRelative(entry.name);
    if(entry.unsafeOriginalName!==p||!core.test(p)||((Number(entry.unixPermissions)||0)&0o170000)===0o120000) throw Error("Unexpected Electron ZIP entry: "+p);
    names.push(p);
  }
  validateInventory(names.map(p=>({path:p,bytes:0,sha256:"0".repeat(64)})));
  if(names.length>200||required.some(p=>!names.includes(p))) throw Error("Incomplete Electron ZIP.");
  if((await zip.file("version").async("string")).trim()!==version) throw Error("Electron ZIP version mismatch.");
  return {zip,names:names.sort()};
}
export async function assembleElectronFixture({sourceRoot,workspaceParent,zipBytes,sha256,version}){
  const source=canonical(sourceRoot),parent=canonical(workspaceParent);
  if(contains(source,parent)||contains(parent,source)) throw Error("Image workspace must be disjoint.");
  const {zip,names}=await inspectElectronZip(zipBytes,sha256,version);
  const workspace=fs.mkdtempSync(path.join(parent,"erafield-electron-fixture-"));
  const app=path.join(workspace,"synthetic-app"),image=path.join(workspace,"image");
  try{
    fs.mkdirSync(app);fs.mkdirSync(image);
    const files={"package.json":Buffer.from(JSON.stringify({name:"erafield-qa-fixture",version:"0.0.0",private:true,main:"main.cjs"})), "main.cjs":Buffer.from(fixtureMain)};
    const appInventory=Object.entries(files).map(([p,b])=>{fs.writeFileSync(path.join(app,p),b,{flag:"wx"});return row(p,b);});
    const inventory=[];
    let total=0;
    for(const name of names){
      if(name==="resources/default_app.asar") continue;
      const p=name==="electron.exe"?"erafield-qa-fixture.exe":name;
      const b=await zip.file(name).async("nodebuffer");
      if(b.length>256*1024*1024||(total+=b.length)>1024*1024*1024) throw Error("Electron image too large.");
      const dest=path.join(image,p);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,b,{flag:"wx"});
      inventory.push(row(p,b));
    }
    const exe=path.join(image,"erafield-qa-fixture.exe");
    const fd=fs.openSync(exe,"r");const magic=Buffer.alloc(2);
    try{fs.readSync(fd,magic,0,2,0);}finally{fs.closeSync(fd);}
    if(magic.toString()!=="MZ") throw Error("Missing Electron PE header.");
    const archive=path.join(image,"resources","app.asar");
    fs.mkdirSync(path.dirname(archive),{recursive:true});
    fs.closeSync(fs.openSync(archive,"wx"));
    await asar.createPackage(app,archive);
    verifyPayloadArchive(asar,archive,appInventory);
    inventory.push(row("resources/app.asar",fs.readFileSync(archive)));
    inventory.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
    verifyPayloadTree(image,inventory);
    const receipt={status:"synthetic-electron-image-only",electronVersion:version,zipSha256:sha256,inventory,
      appInventory,defaultAppExcluded:true,gameIncluded:false,executableLaunched:false,installerProduced:false,toolchainAccepted:false};
    fs.writeFileSync(path.join(workspace,"image-receipt.json"),JSON.stringify(receipt,null,2)+"\n",{flag:"wx"});
    return {workspace,image,receipt};
  }catch(error){throw Error("Image fixture workspace preserved: "+workspace,{cause:error});}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    if(process.platform!=="win32"||process.argv.length!==4) throw Error("Supply external workspace parent and explicit local Electron ZIP on Windows.");
    const [parent,archive]=process.argv.slice(2);
    const {packages,pins}=toolchainPins(ROOT),pin=pins[0];
    const stat=fs.lstatSync(archive);
    if(!path.isAbsolute(archive)||path.normalize(archive)!==archive||path.relative(fs.realpathSync.native(archive),archive)!==""||
      !stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>256*1024*1024||path.basename(archive)!==pin.name) throw Error("Invalid local Electron ZIP.");
    const result=await assembleElectronFixture({sourceRoot:ROOT,workspaceParent:parent,zipBytes:fs.readFileSync(archive),sha256:pin.sha256,version:packages.electron.version});
    console.log(JSON.stringify({workspace:result.workspace,files:result.receipt.inventory.length,bytes:result.receipt.inventory.reduce((n,e)=>n+e.bytes,0),status:result.receipt.status}));
  }catch(error){console.error(error.message);if(error.cause)console.error(error.cause.message);process.exitCode=1;}
}
