import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";

import {workshopPins,closureSha256} from "./workshop-pins.mjs";

const hash=b=>createHash("sha256").update(b).digest("hex");
const encode=v=>Buffer.from(JSON.stringify(v,null,2)+"\n");
const prefix="resources/erafield-connected-admission/";
const launchPath="electron/erafield-connected-launch.json";
const changes=["api/workshopLifecycleContract.mjs","client/connectedContentRuntime.mjs","client/workshopLifecycleClient.mjs","api/contentReadRoutes.mjs","api/contentWriteRoutes.mjs","client/alphaPlayerSessionRuntime.mjs","client/connectedContentTransport.mjs","validation/cloudSaveManifest.mjs","validation/zipEnvelope.mjs","client/connectedAuthTransport.mjs","client/desktopOAuthRuntime.mjs"];
const setupFlow="client/mfaSetupFlow.mjs";

// Rebuild only the reviewed Workshop delta. Keep the original foundation
// immutable, including its SDK files, account settings and geography.
export function prepareWorkshopRuntime({base,plan,service,output}){
 const original=path.join(base,"admission");
 const rows=new Map(plan.image.filter(x=>x.path.startsWith(prefix)).map(x=>[x.path.slice(prefix.length),x]));
 function read(name){
  const b=fs.readFileSync(path.join(original,name)),r=rows.get(name);
  assert.equal(hash(b),r.sha256,name);assert.equal(b.length,r.bytes,name);
  return b;
 }
 const source=fs.readFileSync(path.join(service,"trusted-runtime-closure.json"));
 assert.equal(hash(source),closureSha256);
 const closure=JSON.parse(source);
 const ad=JSON.parse(read("admission.json"));
 assert.equal(plan.admissionSha256,rows.get("admission.json").sha256);
 assert.equal(ad.runtimeReceiptSha256,rows.get("trusted-stage-receipt.json").sha256);
 assert.equal(ad.ordinaryWorkshopEvidenceSha256,rows.get("ordinary-workshop-evidence.json").sha256);
 const receipt=JSON.parse(read("trusted-stage-receipt.json"));
 assert.equal(receipt.sourceClosureInventory,ad.runtimeInventorySha256);
 const replacements=new Map();
 for(const file of changes){
  const row=receipt.rows.find(r=>r.path===file);
  assert.equal(row.source,"service");assert.equal(row.stagedTo,"trusted-runtime");
  const content=fs.readFileSync(path.join(service,file));
  receipt.sourceBytes+=content.length-row.bytes;
  row.bytes=content.length;row.sha256=hash(content);
  replacements.set("trusted-runtime-stage/"+file,content);
 }
 // This module was tested in the service tree but was absent from the original installer.
 const setupBytes=fs.readFileSync(path.join(service,setupFlow));
 const setupPath="trusted-runtime-stage/"+setupFlow;
 assert(!rows.has(setupPath)&&!receipt.rows.some(r=>r.path===setupFlow));
 const after=receipt.rows.findIndex(r=>r.path==="client/mfaSetupAdmission.mjs");
 assert(after>=0);
 receipt.rows.splice(after+1,0,{path:setupFlow,bytes:setupBytes.length,sha256:hash(setupBytes),source:"service",stagedTo:"trusted-runtime"});
 receipt.sourceBytes+=setupBytes.length;
 receipt.runtimeFiles++;
 replacements.set(setupPath,setupBytes);
 assert.deepEqual(receipt.rows,closure.rows);
 receipt.sourceClosureSha256=hash(source);
 receipt.sourceClosureInventory=closure.sourceClosureInventory;
 const bytes=encode(receipt);
 replacements.set("trusted-stage-receipt.json",bytes);
 const stage={verifiedFiles:receipt.runtimeFiles,inventorySha256:receipt.sourceClosureInventory,receiptSha256:hash(bytes)};
 const evidence=encode({
  scope:"Private Workshop client with opt-in Community reports, administration, badges and first authenticator setup",
  previousEvidenceSha256:ad.ordinaryWorkshopEvidenceSha256,
  previousAdmissionSha256:plan.admissionSha256,
  hostEvidenceSha256:ad.hostEvidenceSha256,
  communityLifecycleEvidenceSha256:ad.communityLifecycle.evidenceSha256,
  previousWorkshopServiceManifestSha256:"d4b953654247faf48026791c4a0603ada9d5dc11a02929510eba6c9d7f0fa8bd",
  previousWorkshopMigration:"20261218120500",stage,
  portableMigrationSha256:hash(fs.readFileSync(path.join(service,"database/access/portable_cloud_candidate.sql"))),
  cloudEnabled:true,staffModeration:false,communityAdministrationClient:true,publicationAuthorized:false,
  limitations:"Client only. Requires separate service deployment and migration. No live verification, distribution or host activation."
 });
 replacements.set("ordinary-workshop-evidence.json",evidence);
 const admission=encode({...ad,schema:"erafield-connected-desktop-admission/12",
  communityLifecycle:{...ad.communityLifecycle,cloudEnabled:true},
  reviewedBy:"erafield | Community client review",
  ordinaryWorkshopEvidenceSha256:hash(evidence),runtimeReceiptSha256:stage.receiptSha256,runtimeInventorySha256:stage.inventorySha256});
 replacements.set("admission.json",admission);
 const oldLaunch=fs.readFileSync(path.join(base,"payload",launchPath));
 assert.equal(hash(oldLaunch),plan.archiveInventory.find(r=>r.path===launchPath).sha256);
 const prior=JSON.parse(oldLaunch);assert.equal(prior.admissionSha256,plan.admissionSha256);
 const launch=encode({...prior,admissionSha256:hash(admission)});
 const delta=[...replacements].map(([file,b])=>({path:prefix+file,bytes:b.length,sha256:hash(b)}));
 delta.push({path:launchPath,bytes:launch.length,sha256:hash(launch)});
 assert.deepEqual(delta,workshopPins);
 fs.mkdirSync(output);
 for(const file of rows.keys()){
  const originalBytes=read(file),dest=path.join(output,file);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.writeFileSync(dest,replacements.get(file)??originalBytes,{flag:"wx"});
 }
 fs.writeFileSync(path.join(output,setupPath),setupBytes,{flag:"wx"});
 return {launch,delta};
}
