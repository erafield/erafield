import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import fs from "node:fs";
import {reviewRuntimeDependencies} from "./runtime-dependencies.mjs";
import {desktopPlan} from "./electron.mjs";
import {hostedCscHash} from "./compiler.mjs";
export const foundation="801bbd197d2e7916c231a487a87e8daabb2ce4345978675167902e77f460dec3";
export const basePlan="0533c56ab73b6cef67907880082d0850103b2124db047957cd5185d3b904a164";
import {clientRepository,approvedName,repositoryId,betaRepositoryMatches} from "../erafield-private-repository.mjs";
export const game=clientRepository;
export const hash=b=>createHash("sha256").update(b).digest("hex");
export const encode=o=>Buffer.from(JSON.stringify(o)+"\n");
// Re-running one matrix entry preserves the dispatch ID, SHA and successful
// jobs. Check the latest attempt, not the original run's cached job outputs.
function retry(env,readRun){
 const {GITHUB_RUN_ID:id,GITHUB_RUN_ATTEMPT:attempt,GITHUB_ACTOR_ID:actor}=env;
 const numeric=n=>typeof n==="string"&&/^[1-9]\d*$/.test(n)&&Number.isSafeInteger(Number(n));
 assert(numeric(attempt)&&Number(attempt)>1&&numeric(id)&&numeric(actor),"Invalid retry identity");
 assert.equal(env.ERAFIELD_BETA_VISIBILITY,"public");
 assert.equal(env.GITHUB_WORKFLOW_SHA,env.GITHUB_SHA);
 assert(env.GITHUB_ACTOR&&env.GITHUB_TRIGGERING_ACTOR===env.GITHUB_ACTOR,"Only the original dispatcher may retry");
 const run=readRun(id);
 assert.equal(run.id,Number(id));
 assert.equal(run.run_attempt,Number(attempt));
 assert.equal(run.event,"workflow_dispatch");
 assert.equal(run.path,".github/workflows/erafield-beta-release.yml");
 assert.equal(run.head_branch,"beta");
 assert.equal(run.head_sha,env.GITHUB_SHA);
 assert.equal(run.repository.id,repositoryId);
 assert.equal(run.head_repository.id,repositoryId);
 assert.equal(run.actor.id,Number(actor));
 assert.equal(run.triggering_actor.id,run.actor.id);
 assert.equal(run.conclusion,null);
 // A matrix sibling can still be waiting for a runner.
 assert(["queued","in_progress"].includes(run.status),"Inactive beta run");
}
export function gate(env,repo,head,readRun){
 const name=env.GITHUB_REPOSITORY;
 assert(approvedName(name));assert.equal(env.GITHUB_REPOSITORY_ID,String(repositoryId));
 assert.equal(env.GITHUB_EVENT_NAME,"workflow_dispatch");
 assert.equal(env.GITHUB_REF,"refs/heads/beta");
 assert.equal(env.GITHUB_WORKFLOW_REF,name+"/.github/workflows/erafield-beta-release.yml@refs/heads/beta");
 assert.equal(env.RUNNER_ENVIRONMENT,"github-hosted");
 assert(betaRepositoryMatches(repo,name,env.ERAFIELD_BETA_VISIBILITY),"Unexpected beta repository or visibility");
 assert.match(head,/^[0-9a-f]{40}$/);
 assert.equal(env.GITHUB_SHA,head);
 if(env.GITHUB_RUN_ATTEMPT!=="1")retry(env,readRun);
}
export function review(a,base,state,{commit,build,version,tree}){
 assert(Buffer.isBuffer(a)&&a.length<=16*1024*1024,"Unexpected build plan");
 const p=JSON.parse(a);
 base=desktopPlan(base);
 assert.equal(p.schema,"erafield-windows-build/2");
 assert.deepEqual(p.identity,{schemaVersion:1,gameVersion:version,channel:"beta",stage:"beta",platform:"desktop",
  build,sourceState:"clean",sourceCommit:commit,baseCommit:commit});
 assert.equal(p.sourceTree,tree);
 for(const key of ["admissionSha256","nsis","electronDistribution"])assert.deepEqual(p[key],base[key]);
 assert.equal(p.cscSha256,hostedCscHash,"Unreviewed hosted compiler");
 assert.deepEqual([p.predecessor,...p.additionalPredecessors],state.windows);
 assert(state.windows.length>=2&&state.windows.length<=8);
 const same=p=>p.image.filter(r=>r.path!=="resources/app.asar");
 assert.deepEqual(same(p),same(base));
 const archive=p.image.filter(r=>r.path==="resources/app.asar");
 assert.equal(archive.length,1);assert.match(archive[0].sha256,/^[a-f0-9]{64}$/);
 assert.equal(p.evidence.runtimeSha256,reviewRuntimeDependencies(p.archiveInventory,base.archiveInventory));
 assert.equal(p.evidence.packagingReviewSha256,hash(JSON.stringify(p.archiveInventory,null,2)+"\n"));
 assert.equal(p.evidence.profileCompatibilitySha256,hash(JSON.stringify(state.windows,null,2)+"\n"));
 const inventory=new Map(p.archiveInventory.map(r=>[r.path,r]));
 assert.equal(inventory.size,p.archiveInventory.length);
 for(const r of base.archiveInventory)if(r.path.endsWith(".geojson")||
   ["scripts/map-assets.json","electron/erafield-connected-launch.json","electron/erafield-desktop-geography.json"].includes(r.path))
  assert.deepEqual(inventory.get(r.path),r);
 assert.equal(p.evidence.geographyRightsSha256,base.evidence.geographyRightsSha256);
 return p;
}
export function read(file,limit=16*1024*1024){
 const s=fs.lstatSync(file);
 assert(s.isFile()&&s.nlink===1&&s.size>0&&s.size<=limit);
 return fs.readFileSync(file);
}
export function checkProduct(receipt,bytes,{commit,build,version,plan,archive,target,name}){
 assert.deepEqual(receipt,{target,commit,build,version,plan,archive,installer:{path:name,bytes:bytes.length,sha256:hash(bytes)}});
}
// A retry can reuse a successful test only for the exact build and installer
// being signed. Require every upgrade and fresh-install path independently.
export function verifiedInstalls(receipt,previous,load){
 const {target,version}=receipt;
 const paths=target==="win32-x64"?["fresh",previous,...(version==="0.1.4"?["0.1.0-beta.2"]:[])]:["fresh"];
 return paths.map(start=>{
  const test=load("verified-"+target+"-"+start);
  assert.deepEqual(test.receipt,receipt);
  assert.equal(test.start,start);
  assert.equal(test.passed,true);
  return test;
 });
}
