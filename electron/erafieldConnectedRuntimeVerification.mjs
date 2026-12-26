// Exact trusted resource custody. No runtime import until every byte and
// every leaf in the independently pinned stage receipt has been checked.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
const sha=b=>createHash("sha256").update(b).digest("hex");
const digest=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
function check(v){if(!v)throw Error("Connected resource identity is not verified.");}
export function regularConnectedPath(p,dir=false){
 check(typeof p==="string"&&path.isAbsolute(p)&&path.relative(fs.realpathSync.native(p),p)==="");
 const s=fs.lstatSync(p);check(!s.isSymbolicLink()&&(dir?s.isDirectory():s.isFile()&&s.nlink===1));return s;
}
export function verifyTrustedRuntime({root,receiptPath,receiptSha256,inventorySha256}={}){
 check(digest(receiptSha256)&&digest(inventorySha256));regularConnectedPath(root,true);
 const st=regularConnectedPath(receiptPath);check(st.size>0&&st.size<=2_000_000);
 const b=fs.readFileSync(receiptPath);check(sha(b)===receiptSha256);
 const r=JSON.parse(b);check(r.sourceClosureInventory===inventorySha256&&Array.isArray(r.rows)&&r.rows.length<=5000&&r.rows.length>0&&r.generatedManifest?.path==="package.json");
 const closure=r.rows.map(({stagedTo,...row})=>row);
 check(sha(Buffer.from(JSON.stringify(closure)))===inventorySha256);
 const rows=[...r.rows.filter(row=>row.stagedTo==="trusted-runtime"),r.generatedManifest];
 const expected=new Map(),casefold=new Set();let total=0;
 for(const row of rows){
  check(typeof row.path==="string"&&row.path.length<=512&&row.path.split("/").every(p=>/^[A-Za-z0-9_@.+ -]+$/.test(p)&&p!=="."&&p!==".."&&!/[. ]$/.test(p)&&!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))&&!casefold.has(row.path.toLowerCase())&&digest(row.sha256)&&Number.isSafeInteger(row.bytes)&&row.bytes>=0&&row.bytes<=50_000_000);
  total+=row.bytes;check(total<=100_000_000);casefold.add(row.path.toLowerCase());expected.set(row.path,row);
 }
 check(rows.length===r.runtimeFiles);
 const seen=new Set();
 function visit(dir,rel=""){
  regularConnectedPath(dir,true);
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
   const p=rel?rel+"/"+entry.name:entry.name,f=path.join(dir,entry.name);
   if(entry.isDirectory()){check([...expected.keys()].some(k=>k.startsWith(p+"/")));visit(f,p);continue;}
   const row=expected.get(p);check(row&&!seen.has(p));const s=regularConnectedPath(f);check(s.size===row.bytes&&sha(fs.readFileSync(f))===row.sha256);seen.add(p);
  }
 }
 visit(root);check(seen.size===expected.size);
 return Object.freeze({root,inventorySha256,verifiedFiles:seen.size,bytes:total});
}
