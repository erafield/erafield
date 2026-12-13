import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const {admitEngineering,SEEDS}=require("../electron/erafieldEngineeringGate.cjs");
const sha=b=>createHash("sha256").update(b).digest("hex");
function fixture(t) {
 const root=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),"erafield-local-admission-"));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const image=path.join(root,"image"),launcherDirectory=path.join(image,"resources","app"),executable=path.join(image,"erafield.exe");
 const candidate=path.join(image,"resources","candidate.asar"),profile=path.join(root,"appdata","erafield-private-desktop"),data=path.join(profile,"server","data");
 for(const dir of [launcherDirectory,data])fs.mkdirSync(dir,{recursive:true});
 const put=(p,b)=>{fs.writeFileSync(p,b);return sha(b);};
 const record={status:"authorized-local-engineering-only",version:1,scope:"private-local-noncommercial-offline",root,reviewedBy:"fixture",authorization:"fixture",sourceHead:"a".repeat(40),packedRuntimeEvidenceSha256:"b".repeat(64),candidateSha256:put(candidate,"fixture candidate"),executableSha256:put(executable,"fixture executable"),launcherSha256:put(path.join(launcherDirectory,"main.cjs"),"fixture main"),launcherGateSha256:put(path.join(launcherDirectory,"gate.cjs"),"fixture gate"),launcherPackageSha256:put(path.join(launcherDirectory,"package.json"),"fixture package"),manifestSha256:"c".repeat(64),seedSha256:Object.fromEntries(SEEDS.map(p=>[p,"d".repeat(64)])),releaseApproved:false,distributionAuthorized:false,noticeComplete:false,productionRuntimeAccepted:false,providerAccess:false};
 const approval=path.join(root,"engineering-approval.json");
 const save=(r=record)=>fs.writeFileSync(approval,JSON.stringify(r));
 save();put(path.join(profile,".erafield-profile.json"),JSON.stringify({application:"io.github.erafield.erafield",purpose:"private-desktop",version:1}));
 const admit=()=>admitEngineering({launcherDirectory,executable});
 return {root,launcherDirectory,executable,candidate,profile,data,record,approval,save,admit};
}
test("explicit offline local admission binds the exact executable, archive, launcher and owned profile",t=>{
 const f=fixture(t),a=f.admit();
 assert.equal(a.candidate,f.candidate);assert.equal(a.profile,f.profile);
 assert.equal(a.record.releaseApproved,false);assert.equal(a.record.providerAccess,false);
});
test("local admission rejects missing, broader or foreign approval",t=>{
 const f=fixture(t);
 for(const change of [{status:"approved"},{scope:"distribution"},{releaseApproved:true},{distributionAuthorized:true},{noticeComplete:true},{productionRuntimeAccepted:true},{providerAccess:true},{root:f.root+"-other"},{seedSha256:{}},{candidateSha256:"wrong"},{authorization:""}]){
  f.save({...f.record,...change});assert.throws(f.admit,/not explicitly authorized/);
 }
 f.save();fs.unlinkSync(f.approval);assert.throws(f.admit,/ENOENT/);
});
test("local admission rejects changed payload or executable or launcher bytes",t=>{
 const f=fixture(t);
 for(const p of [f.candidate,f.executable,path.join(f.launcherDirectory,"main.cjs"),path.join(f.launcherDirectory,"gate.cjs"),path.join(f.launcherDirectory,"package.json")]){
  const original=fs.readFileSync(p);fs.writeFileSync(p,"modified");assert.throws(f.admit,/digest mismatch/);fs.writeFileSync(p,original);
 }
 assert.throws(()=>admitEngineering({launcherDirectory:f.launcherDirectory,executable:path.join(f.root,"other.exe")}),/location mismatch/);
});
test("local admission does not adopt profiles or accept provider approval",t=>{
 const f=fixture(t),marker=path.join(f.profile,".erafield-profile.json");
 fs.writeFileSync(marker,JSON.stringify({application:"foreign",purpose:"private-desktop",version:1}));
 assert.throws(f.admit,/ownership mismatch/);
 fs.writeFileSync(marker,JSON.stringify({application:"io.github.erafield.erafield",purpose:"private-desktop",version:1}));
 const provider=path.join(f.data,"erafield-provider-origins.json");fs.writeFileSync(provider,"{}");
 assert.throws(f.admit,/provider approval must be absent/);assert.equal(fs.readFileSync(provider,"utf8"),"{}");
});
test("normal entry remains quarantined and engineering launcher is excluded from production inputs",()=>{
 const read=p=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
 const normal=read("electron/erafieldDesktopMain.cjs");
 assert.ok(normal.indexOf("assertDesktopBootAllowed()")<normal.indexOf("erafieldDesktopRuntime.cjs"));
 assert.throws(()=>require("../electron/erafieldDesktopGate.cjs").assertDesktopBootAllowed(),/quarantined/);
 const main=read("electron/erafieldEngineeringMain.cjs");
 assert.ok(main.indexOf("admitEngineering({")<main.indexOf("runDesktop({verifyGeography})"));
 assert.match(main,/require\("original-fs"\)/);assert.match(main,/await verifyDesktopAssetsAsync\(\{root:paths\.root,manifest:JSON\.parse\(manifestBytes\)\}\)/);
 const files=JSON.parse(read("package.json")).build.files;
 for(const p of ["electron/erafieldEngineeringMain.cjs","electron/erafieldEngineeringGate.cjs"])assert.ok(!files.includes(p));
});
