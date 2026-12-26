import test from "node:test";
import assert from "node:assert/strict";
import {MessageChannel} from "node:worker_threads";
import {once} from "node:events";
import {randomUUID} from "node:crypto";
import path from "node:path";
import {createWorkshopInstallControlHost,serveWorkshopInstallControl,validWorkshopWorkerPolicy} from "./erafieldWorkshopInstallControl.mjs";
const ownerEpoch="a".repeat(32),profileId=randomUUID(),requestId=randomUUID(),target={scenarioId:randomUUID(),versionId:randomUUID(),packageBytes:1},policy={policyFile:path.resolve("nonexistent-qa-only.json"),policySha256:"b".repeat(64)};
const installed={phase:"installed",localScenarioId:"workshop-"+requestId,replayed:false};
function fixture(t,opts={}){
 let disposed=0,attempted=0;
 const host=createWorkshopInstallControlHost({ownerEpoch,profileId,policy,storage:{async installArchive(){attempted++;throw Error("test never installs");},dispose(){disposed++;}},assertCurrent:()=>true,assertCustody:async()=>true,installRequestId:()=>requestId,...opts});
 const {workerData:{commandPort,storagePort}}=host.transfer();
 t.after(()=>{host.dispose();commandPort.close();storagePort.close();});
 return {host,commandPort,storagePort,get disposed(){return disposed;},get attempted(){return attempted;}};
}
test("native control cannot invent successful installation without host commit",async t=>{
 const x=fixture(t),m=once(x.commandPort,"message"),p=x.host.installDefault(target,()=>true),[call]=await m;
 assert.deepEqual(Object.keys(call).sort(),["ownerEpoch","target","ticket","type"]);assert.deepEqual(call.target,target);
 x.commandPort.postMessage({ownerEpoch,type:"installResult",ticket:call.ticket,value:installed});
 assert.deepEqual(await p,{phase:"outcome_unknown"});assert.equal(x.attempted,0);
});
test("unused tickets released after early denial, malformed input rejected, concurrency bounded",async t=>{
 const x=fixture(t);
 assert.deepEqual(await x.host.installDefault({...target,path:"C:/no"},()=>true),{phase:"invalid_input"});
 for(let i=0;i<2;i++){
  const m=once(x.commandPort,"message"),p=x.host.installDefault(target,()=>true),[call]=await m;
  assert.deepEqual(await x.host.installDefault(target,()=>true),{phase:"busy"});
  x.commandPort.postMessage({ownerEpoch,type:"installResult",ticket:call.ticket,value:{phase:"not_available"}});
  assert.deepEqual(await p,{phase:"not_available"});
 }
 assert.equal(x.attempted,0);
});
test("selection invalidation and close are conservative; closed lane never queues a retry",async t=>{
 const x=fixture(t);let selected=true;
 const m=once(x.commandPort,"message"),p=x.host.installDefault(target,()=>selected),[call]=await m;
 selected=false;x.commandPort.postMessage({ownerEpoch,type:"installResult",ticket:call.ticket,value:{phase:"not_available"}});
 assert.deepEqual(await p,{phase:"selection_changed"});
 selected=true;const m2=once(x.commandPort,"message"),p2=x.host.installDefault(target,()=>selected);await m2;x.host.dispose();assert.deepEqual(await p2,{phase:"outcome_unknown"});
 x.host.dispose();assert.equal(x.disposed,1);assert.deepEqual(await x.host.installDefault(target,()=>true),{phase:"unavailable"});
});
test("control timeout fences only Workshop and resolves uncertain result",async t=>{
 const x=fixture(t,{timeoutMs:100}),p=x.host.installDefault(target,()=>true);
 assert.deepEqual(await p,{phase:"outcome_unknown"});assert.equal(x.disposed,1);assert.deepEqual(await x.host.installDefault(target,()=>true),{phase:"unavailable"});
});
test("worker command port denies extra keys and non-install commands without executing",async t=>{
 const {port1,port2}=new MessageChannel();let calls=0,disposed=0;
 const worker=serveWorkshopInstallControl({port:port2,ownerEpoch,profileId,operations:{async installDefault(){calls++;return installed;},dispose(){disposed++;}},installRequestId:()=>requestId,assertCustody:()=>true});
 t.after(()=>{worker.dispose();port1.close();});
 const closed=once(port1,"close");port1.ref();
 port1.postMessage({ownerEpoch,type:"install",ticket:randomUUID(),target:{...target,bytes:new ArrayBuffer(1)}});
 await closed;assert.equal(calls,0);assert.equal(disposed,1);
});
test("worker policy descriptor cannot contain paths supplied as extra authority or noncanonical pin",()=>{
 assert.equal(validWorkshopWorkerPolicy(policy),true);assert.equal(validWorkshopWorkerPolicy({...policy,source:"user"}),false);
 assert.equal(validWorkshopWorkerPolicy({...policy,policySha256:"A".repeat(64)}),false);assert.equal(validWorkshopWorkerPolicy({...policy,policyFile:"relative.json"}),false);
});

test("cleanup failure is retained, never escapes the control timeout or permits reuse",async t=>{
 const x=fixture(t,{storage:{async installArchive(){throw Error("unexpected");},dispose(){throw Error("synthetic cleanup failure");}},timeoutMs:100});
 const result=await x.host.installDefault(target,()=>true);assert.deepEqual(result,{phase:"outcome_unknown"});
 assert.equal(x.host.dispose(),false);assert.equal(x.host.dispose(),false);
 assert.deepEqual(await x.host.installDefault(target,()=>true),{phase:"unavailable"});
});