import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {syncBuiltinESMExports} from "node:module";
import threads from "node:worker_threads";
import {randomUUID} from "node:crypto";
import {createConnectedAuthWorkerHost} from "./erafieldConnectedAuthWorkerHost.mjs";
import {createAccountLifecycleActions} from "./erafieldAccountLifecycleDialog.mjs";

const flush=()=>new Promise(resolve=>setImmediate(resolve));
const unavailable="COMMUNITY_TRANSPORT_UNAVAILABLE";
function fixture(t,preference={phase:"missing",remember:true}){
 const root=process.cwd(),noop=()=>{},calls=[],events=[];
 let worker,terminated=false;
 class FakeWorker extends EventEmitter{
  constructor(url,{workerData}){
   super();
   worker=this;
   this.epoch=workerData.ownerEpoch;
   this.ports=[workerData.proofPort,workerData.cryptoPort];
  }
  reply(m){this.emit("message",{ownerEpoch:this.epoch,...m});}
  postMessage(m){
   calls.push(m.method);
   const values={startPersistence:true,profileStatus:{phase:"signed_out"},
    getRememberPreference:preference,catalogue:{status:200,body:new Uint8Array([123,125])},
    assertCustody:true,shutdown:true};
   queueMicrotask(()=>this.reply({type:"result",id:m.id,value:values[m.method]}));
  }
  terminate(){terminated=true;for(const p of this.ports)p.close();this.emit("exit",0);}
 }
 const host=createConnectedAuthWorkerHost({
  app:{hasSingleInstanceLock:()=>true,getPath:()=>root},paths:{root},profileId:randomUUID(),
  profileBinding:"a".repeat(64),stage:{},socialProviders:["google","discord"],recoveryEnabled:false,
  safeStorage:{isAsyncEncryptionAvailable:noop,encryptStringAsync:noop,decryptStringAsync:noop},
  openExternal:noop,validSocialURL:noop,validateNewPassword:noop,workshopContract:{},
  isOnline:()=>true,onResume:noop,removeResume:noop
 });
 const original=threads.Worker;
 try{
  threads.Worker=FakeWorker;syncBuiltinESMExports();host.startLocalReady(code=>events.push(code));
 }finally{threads.Worker=original;syncBuiltinESMExports();}
 t.after(async()=>{if(!terminated)await host.dispose();});
 const actions=createAccountLifecycleActions({runtime:host.accountRuntime,acquireChallenge:noop,
  validateNewPassword:noop,socialProviders:["google","discord"]});
 const browse=signal=>host.communityCatalogueTransport.request(new Request("https://api.erafield.net/v1/workshop",
  {credentials:"omit",redirect:"error",cache:"no-store",headers:{accept:"application/json"},signal}))
  .then(r=>r.status,e=>e.message);
 return {host,worker,calls,events,browse,init:()=>actions.dispatch("init",{}),ready:()=>worker.reply({type:"ready"})};
}

test("opening Account and guest Workshop during startup works on the first attempt",async t=>{
 const f=fixture(t);
 const init=f.init(),browse=f.browse();
 await flush();
 assert.deepEqual(f.calls,[]);
 f.ready();
 const result=await init;
 assert.deepEqual([result.rememberDefault,await browse],[true,200]);
 for(const method of ["startPersistence","profileStatus","getRememberPreference","catalogue"])
  assert.equal(f.calls.filter(m=>m===method).length,1,method);
});

test("an already ready worker preserves an explicit opt-out",async t=>{
 const f=fixture(t,{phase:"known",remember:false});
 f.ready();
 assert.equal((await f.init()).rememberDefault,false);
 assert.equal(await f.browse(),200);
});

test("a broken preference never silently enables sign-in",async t=>{
 const f=fixture(t,{phase:"unavailable"});
 f.ready();
 assert.equal((await f.init()).rememberDefault,null);
 assert.deepEqual(f.events,["ready","preferenceUnavailable"]);
});

test("aborting a waiting browse drops it and startup never queues sign-in",async t=>{
 const f=fixture(t),controller=new AbortController();
 const browse=f.browse(controller.signal);
 controller.abort();
 assert.equal(await browse,unavailable);
 assert.equal((await f.host.accountRuntime.signInSocialChosen("discord",false)).phase,"unavailable");
 f.ready();
 await flush();
 assert.deepEqual(f.calls,["startPersistence"]);
});

for(const outcome of ["timeout","error","shutdown","bootFailed","custodyLost"]){
 test("pending reads fail closed on "+outcome,async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const f=fixture(t),init=f.init(),browse=f.browse();
  await flush();
  if(["bootFailed","custodyLost"].includes(outcome))f.worker.reply({type:outcome});
  if(outcome==="timeout")t.mock.timers.tick(30001);
  if(outcome==="error")f.worker.emit("error",Error("fixture"));
  if(outcome==="shutdown")await assert.rejects(f.host.dispose(),/shutdown could not be confirmed/);
  assert.equal((await init).rememberDefault,null);
  assert.equal(await browse,unavailable);
  assert.deepEqual(f.calls,[]);
  assert.deepEqual(f.events,({timeout:["startupTimeout"],error:["workerError"],shutdown:[],bootFailed:["bootFailed"],custodyLost:["ownershipLost"]})[outcome]);
 });
}

test("waiting reads are bounded and cancellation frees capacity",async t=>{
 const f=fixture(t);
 const controllers=Array.from({length:15},()=>new AbortController());
 const reads=controllers.map(c=>f.browse(c.signal));
 assert.equal(await f.browse(),unavailable);
 for(const controller of controllers)controller.abort();
 assert.deepEqual(await Promise.all(reads),Array(15).fill(unavailable));
 const next=f.browse();
 f.ready();
 assert.equal(await next,200);
 assert.equal(f.calls.filter(m=>m==="catalogue").length,1);
});

test("aborting just after readiness cannot dispatch a stale request",async t=>{
 const f=fixture(t),controller=new AbortController();
 const browse=f.browse(controller.signal);
 f.ready();
 controller.abort();
 assert.equal(await browse,unavailable);
 assert.ok(!f.calls.includes("catalogue"));
});

test("a full batch of waiting browses leaves room for session startup",async t=>{
 const f=fixture(t);
 const reads=Array.from({length:15},()=>f.browse());
 f.ready();
 assert.deepEqual(await Promise.all(reads),Array(15).fill(200));
 await flush();
 assert.equal(f.calls.filter(m=>m==="startPersistence").length,1);
});
