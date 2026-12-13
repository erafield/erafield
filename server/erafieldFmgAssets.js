// Hash-bound trusted private FMG candidate. No marker-only trust or downloads.
// Electron ASAR virtual fs is supported; build staging independently checks
// canonical physical files and hard links.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
export const FMG_PIN_PATH="server/erafield-fmg-inventory.json";
export const FMG_UPSTREAM_COMMIT="50f51bd8380a7fddc27977f96fa9c1db4b7cdd1e";
export const FMG_BRIDGE_MARK="erafield: static-fmg-bridge-v1";
const hash=b=>createHash("sha256").update(b).digest("hex");
const safe=p=>typeof p==="string"&&p.length<=220&&p.split("/").every(x=>/^[A-Za-z0-9_+.-]+$/.test(x)&&!x.startsWith(".")&&!/[. ]$/.test(x)&&!/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(x));
export function validateFmgEntries(entries,required=[]){
 if(!Array.isArray(entries)||!entries.length||entries.length>1000)throw Error("Invalid FMG inventory.");
 const seen=new Set(),paths=new Set();
 for(const e of entries){
  if(!safe(e?.path)||!Number.isSafeInteger(e.bytes)||e.bytes<=0||e.bytes>16*1024*1024||
     !/^[a-f0-9]{64}$/.test(e.sha256)||seen.has(e.path.toLowerCase()))throw Error("Invalid or duplicate FMG path: "+e?.path);
  seen.add(e.path.toLowerCase());paths.add(e.path);
 }
 for(const p of paths)for(let i=p.indexOf("/");i>=0;i=p.indexOf("/",i+1))if(seen.has(p.slice(0,i).toLowerCase()))throw Error("FMG path collision.");
 for(const p of required)if(!paths.has(p))throw Error("Missing required FMG input: "+p);
 return paths;
}
export function readFmgPin(appRoot){
 const pin=JSON.parse(fs.readFileSync(path.join(appRoot,FMG_PIN_PATH),"utf8"));
 if(pin?.schemaVersion!==1||pin.upstreamCommit!==FMG_UPSTREAM_COMMIT||!/^[a-f0-9]{64}$/.test(pin.upstreamTreeSha256))throw Error("Invalid FMG source pin.");
 validateFmgEntries(pin.historical,["index.html","main.js","LICENSE"]);
 validateFmgEntries(pin.privateEntries,["index.html","main.js","LICENSE","erafield-bridge.js"]);
 const old=new Map(pin.historical.map(e=>[e.path,e])),next=new Map(pin.privateEntries.map(e=>[e.path,e]));
 if(next.size!==old.size+1||old.has("erafield-bridge.js"))throw Error("Invalid FMG private preparation inventory.");
 for(const [p,e] of old){
  const n=next.get(p);
  if(!n||(!["index.html","main.js","styles/default.json"].includes(p)&&(n.sha256!==e.sha256||n.bytes!==e.bytes)))throw Error("Unexpected FMG vendor change: "+p);
 }
 return pin;
}
export function verifyFmgTree(root, entries){
 const remaining=validateFmgEntries(entries),map=new Map(entries.map(e=>[e.path,e])),dirs=new Set();
 for(const p of remaining)for(let i=p.indexOf("/");i>=0;i=p.indexOf("/",i+1))dirs.add(p.slice(0,i));
 const base=fs.lstatSync(root);
 if(!base.isDirectory()||base.isSymbolicLink())throw Error("Invalid FMG root.");
 function visit(dir=""){
  for(const entry of fs.readdirSync(path.join(root,dir),{withFileTypes:true})){
   const p=dir?dir+"/"+entry.name:entry.name;
   if(!safe(p)||entry.isSymbolicLink())throw Error("Invalid FMG tree path: "+p);
   if(entry.isDirectory()){
    if(!dirs.has(p))throw Error("Unexpected FMG directory: "+p);
    visit(p);
   }else{
    if(!entry.isFile()||!remaining.delete(p))throw Error("Unexpected FMG file: "+p);
    const file=path.join(root,p),s=fs.lstatSync(file),e=map.get(p);
    if(!s.isFile()||s.isSymbolicLink()||s.size!==e.bytes||hash(fs.readFileSync(file))!==e.sha256)throw Error("FMG input mismatch: "+p);
   }
  }
 }
 visit();
 if(remaining.size)throw Error("Missing FMG files: "+[...remaining].join(", "));
 return true;
}
export function verifyPrivateFmg(appRoot,root){
 return verifyFmgTree(root,readFmgPin(appRoot).privateEntries);
}
