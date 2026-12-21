import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {syncBuiltinESMExports} from "node:module";
import threads from "node:worker_threads";
import {randomUUID} from "node:crypto";
import {createConnectedAuthWorkerHost} from "./erafieldConnectedAuthWorkerHost.mjs";

test("the browser can use its full five minutes without shutting down the account worker",async t=>{
 t.mock.timers.enable({apis:["setTimeout"]});
 let worker,request,terminated=false;
 const original=threads.Worker;
 class FakeWorker extends EventEmitter{
  constructor(url,{workerData}){
   super();
   worker=this;
   this.epoch=workerData.ownerEpoch;
   this.ports=[workerData.proofPort,workerData.cryptoPort];
  }
  reply(m){this.emit("message",{ownerEpoch:this.epoch,...m});}
  postMessage(m){
   if(m.method==="signInSocialChosen"){request=m;return;}
   assert.ok(["startPersistence","assertCustody","shutdown"].includes(m.method));
   this.reply({type:"result",id:m.id,value:true});
  }
  terminate(){terminated=true;for(const p of this.ports)p.close();this.emit("exit",0);}
 }
 const root=process.cwd(),noop=()=>{};
 const host=createConnectedAuthWorkerHost({
  app:{hasSingleInstanceLock:()=>true,getPath:()=>root},paths:{root},profileId:randomUUID(),
  profileBinding:"a".repeat(64),stage:{},socialProviders:["google","discord"],recoveryEnabled:false,
  safeStorage:{isAsyncEncryptionAvailable:noop,encryptStringAsync:noop,decryptStringAsync:noop},
  openExternal:noop,validSocialURL:noop,validateNewPassword:noop,workshopContract:{},
  isOnline:()=>true,onResume:noop,removeResume:noop
 });
 try{
  threads.Worker=FakeWorker;syncBuiltinESMExports();
  host.startLocalReady();
 }finally{threads.Worker=original;syncBuiltinESMExports();}
 t.after(async()=>{if(!terminated)await host.dispose();});
 worker.reply({type:"ready"});
 await new Promise(resolve=>setImmediate(resolve));
 const account=host.accountRuntime;
 const first=account.signInSocialChosen("discord",false);
 assert.equal(request.args[0],"discord");
 t.mock.timers.tick(240000);
 assert.equal(terminated,false);
 assert.equal(await host.assertCustody(),true);
 worker.reply({type:"result",id:request.id,value:{phase:"signed_in_unverified"}});
 assert.deepEqual(await first,{phase:"signed_in_unverified"});
 const retry=account.signInSocial("google");
 t.mock.timers.tick(300000);
 worker.reply({type:"result",id:request.id,value:{phase:"expired"}});
 assert.deepEqual(await retry,{phase:"expired"});
 assert.equal(await host.assertCustody(),true);
 const stuck=account.signInSocial("discord");
 t.mock.timers.tick(360001);
 assert.equal(terminated,true);
 assert.equal((await stuck).phase,"unavailable");
});
