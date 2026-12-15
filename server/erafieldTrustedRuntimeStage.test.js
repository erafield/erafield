import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import {createHash} from "node:crypto";
import {stageTrustedRuntime} from "../scripts/erafield-trusted-runtime-stage.mjs";
import {verifyTrustedRuntime} from "../electron/erafieldConnectedRuntimeVerification.mjs";
const sha=b=>createHash("sha256").update(b).digest("hex");
function fixture(t) {
  const temp=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),"ef-runtime-stage-"));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const serviceRoot=path.join(temp,"service"),workspaceParent=path.join(temp,"work");
  fs.mkdirSync(serviceRoot);fs.mkdirSync(workspaceParent);
  const put=(p,value)=>{const b=Buffer.from(typeof value==="string"?value:JSON.stringify(value));const f=path.join(serviceRoot,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b);return {path:p,bytes:b.length,sha256:sha(b)};};
  const rows=[],packages=[],deps={"@supabase/supabase-js":"2.120.0","jsonc-parser":"3.3.1","yauzl":"3.4.0"};
  const pkg={name:"erafield-community-services",private:true,version:"0.0.0",dependencies:deps};
  const lock={name:pkg.name,packages:{"":{name:pkg.name,version:pkg.version}}};
  for(const [name,version] of Object.entries(deps)){
    const base="node_modules/"+name;
    const notice=put(base+"/LICENSE","fixture notice");
    packages.push({name,version,noticeFiles:[notice]});
    for(const r of [notice,put(base+"/package.json",{name,version}),put(base+"/index.js","// fixture")])rows.push({...r,source:"offline-lock-install",stagedTo:"trusted-runtime"});
    lock.packages[base]={version,integrity:"sha512-fixture"};
  }
  for(const r of [put("package.json",pkg),put("package-lock.json",lock)])rows.push({...r,source:"service",stagedTo:"evidence"});
  rows.push({...put("client/accountSessionClient.mjs","// fixture"),source:"service",stagedTo:"trusted-runtime"});
  put(".env","do not stage me");put("node_modules/not-reviewed/index.js","do not stage me");
  const utf8=JSON.stringify({name:"erafield-trusted-community-runtime",private:true,version:"0.0.0",type:"module",dependencies:deps});
  const closure={schema:"erafield-trusted-runtime-closure/1",status:"source-pins-only-not-admission",rows,generatedManifest:{path:"package.json",bytes:Buffer.byteLength(utf8),sha256:sha(utf8),utf8},packages,requiredNode:process.version,sourceReceiptSha256:"a".repeat(64)};
  function args(change=()=>{}){
    const m=structuredClone(closure);change(m);m.sourceClosureInventory=sha(JSON.stringify(m.rows.map(({stagedTo,...r})=>r)));
    const pin=put("trusted-runtime-closure.json",m);
    return {serviceRoot,workspaceParent,expectedClosureSha256:pin.sha256};
  }
  return {serviceRoot,workspaceParent,put,args,closure};
}
test("stages only exact pins and preserves separate source evidence and notices",t=>{
  const f=fixture(t),a=f.args(),r=stageTrustedRuntime(a);
  assert.equal(r.verified.verifiedFiles,f.closure.rows.length-1);
  assert.equal(fs.existsSync(path.join(r.root,".env")),false);
  assert.equal(fs.existsSync(path.join(r.root,"node_modules/not-reviewed")),false);
  assert.equal(fs.existsSync(path.join(r.root,"package-lock.json")),false);
  assert.equal(fs.existsSync(path.join(r.evidence,"package-lock.json")),true);
  const receipt=JSON.parse(fs.readFileSync(r.receiptPath));assert.equal(receipt.status,"reconstructed-source-closure-not-admission");
  assert.equal(receipt.sourceEvidenceFiles,2);
  assert.notEqual(stageTrustedRuntime(a).workspace,r.workspace);
  fs.writeFileSync(path.join(r.root,"extra.txt"),"unreviewed");
  assert.throws(()=>verifyTrustedRuntime({root:r.root,receiptPath:r.receiptPath,receiptSha256:r.receiptSha256,inventorySha256:r.verified.inventorySha256}),/not verified/);
});
test("rejects unpinned, modified, missing and linked inputs before workspace creation",t=>{
  const f=fixture(t),a=f.args();
  assert.throws(()=>stageTrustedRuntime({...a,expectedClosureSha256:"0".repeat(64)}),/digest mismatch/);
  const p=path.join(f.serviceRoot,"client/accountSessionClient.mjs");fs.writeFileSync(p,"different");
  assert.throws(()=>stageTrustedRuntime(a),/input mismatch/);
  fs.unlinkSync(p);
  assert.throws(()=>stageTrustedRuntime(a));
  const other=path.join(f.serviceRoot,"other");fs.writeFileSync(other,"// fixture");fs.linkSync(other,p);
  assert.throws(()=>stageTrustedRuntime(a),/not verified/);
  assert.deepEqual(fs.readdirSync(f.workspaceParent),[]);
});
test("repinned malformed closure cannot include secrets, paths outside runtime, duplicate rows or missing notices",t=>{
  const f=fixture(t);
  for(const edit of [
    m=>m.status="approved-connected-alpha",
    m=>m.requiredNode="v0.0.0",
    m=>m.rows.push({...m.rows[0]}),
    m=>m.rows.push({...m.rows[0],path:"../outside"}),
    m=>m.rows.push({...m.rows[0],path:".env"}),
    m=>m.rows.push({...m.rows[0],path:"node_modules/not-reviewed/index.js"}),
    m=>m.rows.find(r=>r.path==="package.json").stagedTo="trusted-runtime",
    m=>m.packages[0].noticeFiles=[],
    m=>m.generatedManifest.utf8="{}",
  ])assert.throws(()=>stageTrustedRuntime(f.args(edit)));
  assert.deepEqual(fs.readdirSync(f.workspaceParent),[]);
  assert.throws(()=>stageTrustedRuntime({...f.args(),workspaceParent:f.serviceRoot}),/disjoint/);
});

test("Workshop dependency staging is explicit, complete and restricted to three exact files",t=>{
 const f=fixture(t),files=["contracts/localDependencyBytes.mjs","contracts/runtimeDefaultProfile.mjs","contracts/scenarioDependencyResolver.mjs"];
 const rows=files.map(p=>({...f.put(p,"// fixture"),source:"service",stagedTo:"trusted-runtime"}));
 const args=f.args(m=>m.rows.push(...rows));
 assert.throws(()=>stageTrustedRuntime(args),/Unapproved trusted input/);
 assert.throws(()=>stageTrustedRuntime({...args,workshopDependencyContracts:"true"}),/Invalid Workshop dependency scope/);
 const result=stageTrustedRuntime({...args,workshopDependencyContracts:true});
 for(const p of files)assert.ok(fs.existsSync(path.join(result.root,p)));
 assert.throws(()=>stageTrustedRuntime({...f.args(m=>m.rows.push(...rows.slice(0,2))),workshopDependencyContracts:true}),/Incomplete Workshop dependency closure/);
 const extra={...f.put("contracts/admissionEvidenceStore.mjs","// fixture"),source:"service",stagedTo:"trusted-runtime"};
 assert.throws(()=>stageTrustedRuntime({...f.args(m=>m.rows.push(...rows,extra)),workshopDependencyContracts:true}),/Unapproved trusted input/);
 const fresh=f.args(m=>m.rows.push(...rows));
 fs.writeFileSync(path.join(f.serviceRoot,files[0]),"modified");
 assert.throws(()=>stageTrustedRuntime({...fresh,workshopDependencyContracts:true}),/Trusted input mismatch/);
});
