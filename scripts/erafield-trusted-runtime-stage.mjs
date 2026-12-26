// Reconstruct the reviewed Community runtime from canonical source pins and
// an already installed lockfile. No downloads, provider calls or launch approval.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {verifyTrustedRuntime,regularConnectedPath} from "../electron/erafieldConnectedRuntimeVerification.mjs";
const sha=b=>createHash("sha256").update(b).digest("hex");
const hash=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const demand=(v,message)=>{if(!v)throw Error(message);};
const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const safe=p=>typeof p==="string"&&p.length<=512&&p.split("/").every(x=>/^[A-Za-z0-9_@.+ -]+$/.test(x)&&x!=="."&&x!==".."&&!/[. ]$/.test(x)&&!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(x));
const packageName=n=>typeof n==="string"&&/^(?:@[a-z0-9_-]+\/)?[a-z0-9_-]+$/.test(n);
const semver=v=>typeof v==="string"&&/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(v);
const rowShape=r=>safe(r?.path)&&hash(r.sha256)&&Number.isSafeInteger(r.bytes)&&r.bytes>=0&&r.bytes<=50_000_000;
function read(root,p,limit=50_000_000) {
  demand(safe(p),"Unsafe trusted input path.");
  const f=path.join(root,...p.split("/")),st=regularConnectedPath(f);
  demand(st.size<=limit,"Oversized trusted input.");
  return fs.readFileSync(f);
}
function match(b,r){demand(b.length===r.bytes&&sha(b)===r.sha256,"Trusted input mismatch: "+r.path);}
function within(a,b){const rel=path.relative(a,b);return !rel||(!path.isAbsolute(rel)&&rel!==".."&&!rel.startsWith(".."+path.sep));}
function write(root,p,b){const f=path.join(root,...p.split("/"));fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b,{flag:"wx",mode:0o600});}
// Exact read-only dependency modules; opt in only for separately reviewed Workshop staging.
const workshopContracts=Object.freeze(["contracts/localDependencyBytes.mjs","contracts/runtimeDefaultProfile.mjs","contracts/scenarioDependencyResolver.mjs"]);
export function stageTrustedRuntime({serviceRoot,workspaceParent,expectedClosureSha256,workshopDependencyContracts=false}={}) {
  demand(typeof workshopDependencyContracts==="boolean","Invalid Workshop dependency scope.");
  regularConnectedPath(serviceRoot,true);regularConnectedPath(workspaceParent,true);
  demand(!within(serviceRoot,workspaceParent)&&!within(workspaceParent,serviceRoot),"Trusted input and output roots must be disjoint.");
  const closureBytes=read(serviceRoot,"trusted-runtime-closure.json",2_000_000);
  demand(hash(expectedClosureSha256)&&sha(closureBytes)===expectedClosureSha256,"Trusted closure review digest mismatch.");
  const m=JSON.parse(closureBytes);
  demand(exact(m,["schema","status","sourceClosureInventory","rows","generatedManifest","packages","requiredNode","sourceReceiptSha256"])&&m.schema==="erafield-trusted-runtime-closure/1"&&m.status==="source-pins-only-not-admission"&&hash(m.sourceReceiptSha256)&&m.requiredNode===process.version&&hash(m.sourceClosureInventory),"Trusted closure schema or Node version mismatch.");
  demand(Array.isArray(m.rows)&&m.rows.length>2&&m.rows.length<=5000&&sha(Buffer.from(JSON.stringify(m.rows.map(({stagedTo,...r})=>r))))===m.sourceClosureInventory,"Trusted closure inventory digest mismatch.");
  const packages=new Map();
  demand(Array.isArray(m.packages)&&m.packages.length>0&&m.packages.length<=100,"Invalid trusted packages.");
  for(const p of m.packages){
    demand(exact(p,["name","version","noticeFiles"])&&packageName(p.name)&&semver(p.version)&&!packages.has(p.name)&&Array.isArray(p.noticeFiles)&&p.noticeFiles.length>0,"Invalid trusted package identity.");
    packages.set(p.name,p);
  }
  const seen=new Set(),rows=new Map(),buffers=new Map();let total=0;
  for(const r of m.rows){
    demand(exact(r,["path","bytes","sha256","source","stagedTo"])&&rowShape(r)&&!seen.has(r.path.toLowerCase()),"Invalid or duplicate trusted row.");
    const evidence=r.path==="package.json"||r.path==="package-lock.json";
    const sdk=r.path.startsWith("node_modules/");
    const owner=sdk?r.path.slice(13).split("/").slice(0,r.path.startsWith("node_modules/@")?2:1).join("/"):null;
    demand(evidence?r.source==="service"&&r.stagedTo==="evidence":sdk?packages.has(owner)&&r.path.startsWith("node_modules/"+owner+"/")&&r.source==="offline-lock-install"&&r.stagedTo==="trusted-runtime":(/^(?:api|client|validation)\/[A-Za-z0-9_]+\.mjs$/.test(r.path)||(workshopDependencyContracts&&workshopContracts.includes(r.path)))&&r.source==="service"&&r.stagedTo==="trusted-runtime","Unapproved trusted input: "+r.path);
    total+=r.bytes;demand(total<=100_000_000,"Trusted closure exceeds size limit.");
    const b=read(serviceRoot,r.path);match(b,r);seen.add(r.path.toLowerCase());rows.set(r.path,r);buffers.set(r.path,b);
  }
  if(workshopDependencyContracts)demand(workshopContracts.every(p=>rows.has(p)),"Incomplete Workshop dependency closure.");
  for(const p of ["package.json","package-lock.json"])demand(rows.has(p),"Missing trusted source evidence: "+p);
  const pkg=JSON.parse(buffers.get("package.json")),lock=JSON.parse(buffers.get("package-lock.json"));
  demand(pkg.name==="erafield-community-services"&&pkg.private===true&&lock.name===pkg.name&&lock.packages?.[""]?.name===pkg.name&&lock.packages[""].version===pkg.version,"Service lock identity mismatch.");
  for(const [name,p] of packages){
    const base="node_modules/"+name,meta=buffers.get(base+"/package.json"),locked=lock.packages[base];
    demand(meta&&locked?.version===p.version&&typeof locked.integrity==="string"&&locked.integrity.startsWith("sha512-"),"Missing locked trusted package: "+name);
    const actual=JSON.parse(meta);
    demand(actual.name===name&&actual.version===p.version,"Trusted package identity mismatch: "+name);
    for(const n of p.noticeFiles){
      const row=rows.get(n?.path);
      demand(exact(n,["path","sha256","bytes"])&&rowShape(n)&&n.path.startsWith(base+"/")&&row?.sha256===n.sha256&&row?.bytes===n.bytes,"Trusted notice missing: "+name);
    }
  }
  const g=m.generatedManifest;
  demand(exact(g,["path","bytes","sha256","utf8"])&&rowShape(g)&&g.path==="package.json"&&typeof g.utf8==="string","Invalid generated trusted manifest.");
  const generated=Buffer.from(g.utf8,"utf8");match(generated,g);
  const manifest=JSON.parse(generated);
  demand(exact(manifest,["name","version","private","type","dependencies"])&&manifest.name==="erafield-trusted-community-runtime"&&semver(manifest.version)&&manifest.private===true&&manifest.type==="module"&&exact(manifest.dependencies,["@supabase/supabase-js","jsonc-parser","yauzl"]),"Invalid trusted runtime package manifest.");
  for(const [name,v] of Object.entries(manifest.dependencies))demand(packages.get(name)?.version===v&&pkg.dependencies?.[name]===v,"Trusted root dependency mismatch: "+name);
  const workspace=fs.mkdtempSync(path.join(workspaceParent,"erafield-trusted-"));
  const root=path.join(workspace,"trusted-runtime-stage"),evidence=path.join(workspace,"trusted-runtime-input-evidence");
  fs.mkdirSync(root);fs.mkdirSync(evidence);
  for(const r of m.rows)write(r.stagedTo==="evidence"?evidence:root,r.path,buffers.get(r.path));
  write(root,g.path,generated);
  for(const r of m.rows.filter(r=>r.stagedTo==="evidence"))match(read(evidence,r.path),r);
  const {utf8,...generatedManifest}=g;
  const receipt={status:"reconstructed-source-closure-not-admission",sourceClosureSha256:expectedClosureSha256,
    sourceClosureInventory:m.sourceClosureInventory,root,evidence,rows:m.rows,
    runtimeFiles:m.rows.filter(r=>r.stagedTo==="trusted-runtime").length+1,
    sourceEvidenceFiles:m.rows.filter(r=>r.stagedTo==="evidence").length,
    sourceBytes:total,generatedManifest,nodeVersion:process.version,packages:m.packages};
  const receiptPath=path.join(workspace,"trusted-stage-receipt.json"),bytes=Buffer.from(JSON.stringify(receipt,null,2));
  fs.writeFileSync(receiptPath,bytes,{flag:"wx",mode:0o600});
  const receiptSha256=sha(bytes);
  const verified=verifyTrustedRuntime({root,receiptPath,receiptSha256,inventorySha256:m.sourceClosureInventory});
  return Object.freeze({workspace,root,evidence,receiptPath,receiptSha256,verified});
}
