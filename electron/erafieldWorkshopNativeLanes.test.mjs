import test from "node:test";
import assert from "node:assert/strict";
import {MessageChannel,Worker} from "node:worker_threads";
import {randomUUID,createHash} from "node:crypto";
import {performance} from "node:perf_hooks";
import {createWorkshopArchiveLaneHost,serveWorkshopArchiveLane} from "./erafieldWorkshopArchiveLane.mjs";
import {createWorkshopStorageLaneHost,createWorkshopStorageLaneClient} from "./erafieldWorkshopStorageLane.mjs";
import {nativeInstallRequestId} from "../community-services/client/nativeContentOperations.mjs";
const ownerEpoch="a".repeat(32),id=randomUUID,sha=b=>createHash("sha256").update(b).digest("hex"),profileId=id(),target={scenarioId:id(),versionId:id(),packageBytes:100},notice="Synthetic fixture only",bundle={schema:"open-historia-scenario-bundle/2",version:2,mode:"full",exportedAt:"fixture",scenario:{id:"local-fixture"},data:{},assets:{},license:{}};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const tick=()=>new Promise(r=>setImmediate(r));
function archive(t,{reviewSelection=()=>true,reviewArchive=()=>true,assertCustody=()=>true,hold=null,corrupt=false}={}){
 const {port1,port2}=new MessageChannel();let staged,calls=0,consumed=0,current=true;
 const content={async stageWorkshop(s){calls++;if(hold)await hold.promise;const bytes=Buffer.alloc(s.packageBytes,7),hash=sha(bytes),handle={};staged={handle,bytes,receipt:{...s,sha256:corrupt?"0".repeat(64):hash},inspection:{sha256:hash,bytes:bytes.length,dependencies:{tiled:[],unsupported:[]}}};return {phase:"verified_archive",handle};},takeArchive(h){assert.equal(h,staged.handle);consumed++;const v=staged;staged=null;return v;}};
 const host=createWorkshopArchiveLaneHost({port:port1,ownerEpoch,assertCurrent:()=>current,timeoutMs:1000}),worker=serveWorkshopArchiveLane({port:port2,ownerEpoch,content,assertCustody,reviewSelection,reviewArchive});t.after(()=>{host.dispose();worker.dispose();});
 return {host,lose(){current=false;},counts:()=>({calls,consumed})};
}
test("archive lane exact selection, bytes and one-use native handle; no raw path or stale replay",async t=>{
 const x=archive(t);assert.equal((await x.host.stageWorkshop({...target,path:"bad"})).phase,"invalid_input");assert.equal((await x.host.stageWorkshop({...target,packageBytes:50_000_001})).phase,"invalid_input");assert.deepEqual(x.counts(),{calls:0,consumed:0});
 const r=await x.host.stageWorkshop(target);assert.equal(r.phase,"verified_archive");assert.equal(x.host.takeArchive(structuredClone(r.handle)),null);
 const e=x.host.takeArchive(r.handle);assert.equal(e.bytes.length,target.packageBytes);assert.equal(e.receipt.sha256,sha(e.bytes));assert.equal(x.host.takeArchive(r.handle),null);assert.deepEqual(x.counts(),{calls:1,consumed:1});
 const a=await x.host.stageWorkshop(target),b=await x.host.stageWorkshop(target);assert.equal(x.host.takeArchive(a.handle),null);assert.ok(x.host.takeArchive(b.handle));
});
test("selection and archive reviews are independent; denied or corrupt bytes never leave worker",async t=>{
 const x=archive(t,{reviewSelection:()=>false});assert.equal((await x.host.stageWorkshop(target)).phase,"review_required");assert.deepEqual(x.counts(),{calls:0,consumed:0});
 const y=archive(t,{reviewArchive:()=>false});assert.equal((await y.host.stageWorkshop(target)).phase,"review_required");assert.deepEqual(y.counts(),{calls:1,consumed:1});
 const z=archive(t,{corrupt:true});assert.equal((await z.host.stageWorkshop(target)).phase,"not_available");
});
test("pending archive operation is exclusive and dropped on lost selection",async t=>{
 const hold=deferred(),x=archive(t,{hold}),p=x.host.stageWorkshop(target);assert.equal((await x.host.stageWorkshop(target)).phase,"busy");x.lose();hold.resolve();assert.equal((await p).phase,"selection_changed");assert.deepEqual(x.counts(),{calls:1,consumed:1});
});
test("foreign owner reply and unexpected reply fields fence archive lane",async t=>{
 for(const edit of [m=>({...m,ownerEpoch:"b".repeat(32)}),m=>({...m,path:"bad"})]){
  const {port1,port2}=new MessageChannel();const host=createWorkshopArchiveLaneHost({port:port1,ownerEpoch,assertCurrent:()=>true,timeoutMs:1000});t.after(()=>{host.dispose();port2.close();});
  port2.once("message",m=>port2.postMessage(edit({ownerEpoch,type:"failure",id:m.id,phase:"not_available"})));
  assert.equal((await host.stageWorkshop(target)).phase,"unavailable");assert.equal((await host.stageWorkshop(target)).phase,"unavailable");
 }
});
test("actual worker transfers 48 MB archive off main; no JSON byte encoding",async t=>{
 const {port1,port2}=new MessageChannel(),worker=new Worker(new URL("./erafieldWorkshopNativeLanesFixture.mjs",import.meta.url),{workerData:{port:port2,ownerEpoch},transferList:[port2]}),host=createWorkshopArchiveLaneHost({port:port1,ownerEpoch,assertCurrent:()=>true});t.after(async()=>{host.dispose();await worker.terminate();});
 const start=performance.now();let ticks=0,maxGap=0,prev=start;const timer=setInterval(()=>{const n=performance.now();maxGap=Math.max(maxGap,n-prev);prev=n;ticks++;},5);
 try{const r=await host.stageWorkshop({...target,packageBytes:48_000_000}),entry=host.takeArchive(r.handle);const duration=performance.now()-start;assert.equal(r.phase,"verified_archive");assert.equal(entry.bytes.length,48_000_000);assert.equal(entry.bytes[0],0x53);assert.equal(entry.bytes.at(-1),0x53);assert.ok(ticks>0);console.log(JSON.stringify({transferBytes:entry.bytes.length,durationMs:duration,timerTicks:ticks,maxObservedGapMs:maxGap,synthetic:true}));}finally{clearInterval(timer);}
});
function storage(t,{proof=()=>true,onInstall=null}={}){
 const {port1,port2}=new MessageChannel();let alive=true,installs=0,captures=0,seen;
 const owner={installScenario(x,current){assert.equal(current(),true);installs++;seen=x;return onInstall?onInstall(x):{localScenarioId:"workshop-"+x.receipt.requestId,replayed:false};},captureCreator(localId,current){assert.equal(current(),true);captures++;return {source:{status:"candidate",sourceId:id(),localScenarioId:localId},bundle:{...bundle,scenario:{id:localId}},rightsVerified:false,reviewSha256:"b".repeat(64)};}};
 const host=createWorkshopStorageLaneHost({port:port1,ownerEpoch,profileId,storage:owner,assertCustody:proof,assertCurrent:()=>alive,installRequestId:nativeInstallRequestId}),client=createWorkshopStorageLaneClient({port:port2,ownerEpoch,profileId,assertCustody:()=>true,timeoutMs:1000});t.after(()=>{host.dispose();client.dispose();});
 return {host,client,lose(){alive=false;},counts:()=>({installs,captures}),seen:()=>seen};
}
const selection={...target,packageSha256:"c".repeat(64),noticeSha256:sha(Buffer.from(notice)),requestId:nativeInstallRequestId(profileId,target.scenarioId,target.versionId)};
test("storage ticket derives exact native install ID, captures only selected local ID, no renderer identity",async t=>{
 const x=storage(t);assert.equal(x.host.issueInstall({...selection,requestId:id()},()=>true),null);assert.equal(x.host.issueInstall({...selection,profileId:id()},()=>true),null);assert.equal(x.host.issueCapture("../bad",()=>true),null);
 const ticket=x.host.issueInstall(selection,()=>true);assert.ok(ticket);assert.equal(x.host.issueCapture("local-fixture",()=>true),null);
 const r=await x.client.installScenario(ticket,{bundle,notice});assert.deepEqual(r,{phase:"installed",localScenarioId:"workshop-"+selection.requestId,replayed:false});assert.deepEqual(x.seen().receipt,{...selection,profileId,accountId:null});
 const capture=x.host.issueCapture("local-fixture",()=>true);assert.ok(capture);const c=await x.client.captureCreator(capture,"local-fixture");assert.equal(c.phase,"captured");assert.equal(c.capture.bundle.scenario.id,"local-fixture");assert.deepEqual(x.counts(),{installs:1,captures:1});
 assert.notEqual((await x.client.installScenario(ticket,{bundle,notice})).phase,"installed");assert.equal(x.counts().installs,1);
});
test("storage denial after async custody proof does not mutate",async t=>{
 const d=deferred(),entered=deferred(),x=storage(t,{proof:()=>{entered.resolve();return d.promise;}}),ticket=x.host.issueInstall(selection,()=>true),p=x.client.installScenario(ticket,{bundle,notice});await entered.promise;x.lose();d.resolve(true);assert.equal((await p).phase,"selection_changed");assert.equal(x.counts().installs,0);
});
test("storage notice digest mismatch and foreign/malformed tickets fail closed",async t=>{
 const x=storage(t),ticket=x.host.issueInstall(selection,()=>true);assert.equal((await x.client.installScenario(ticket,{bundle,notice:"wrong"})).phase,"native_community_review_required");assert.equal(x.counts().installs,0);
 const next=x.host.issueInstall(selection,()=>true);assert.ok(next);assert.notEqual((await x.client.installScenario(id(),{bundle,notice})).phase,"installed");assert.equal(x.counts().installs,0);
});
test("storage post-entry failure is uncertain, not falsely reported as no mutation",async t=>{
 const x=storage(t,{onInstall:()=>{throw Error("simulated acknowledgement lost");}}),ticket=x.host.issueInstall(selection,()=>true);assert.equal((await x.client.installScenario(ticket,{bundle,notice})).phase,"outcome_unknown");assert.equal(x.counts().installs,1);
});
