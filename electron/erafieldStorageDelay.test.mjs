import test from "node:test";
import assert from "node:assert/strict";
import {Worker,isMainThread,workerData,parentPort} from "node:worker_threads";
import {once} from "node:events";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {randomUUID} from "node:crypto";
import {createAuthLaneCustody,bindAuthLaneCustody} from "./erafieldAuthLaneCustody.mjs";
import {createRememberedSessionVault} from "./erafieldRememberedSessionVault.mjs";
import {createAuthPreference} from "./erafieldAuthPreference.mjs";

if(!isMainThread){
 const {directory,profileId}=workerData;
 const lane=bindAuthLaneCustody(workerData);
 const opts={directory,profileId,assertCustody:lane.assertOwner};
 const pref=createAuthPreference(opts);
 const vault=createRememberedSessionVault({...opts,safeStorage:lane.safeStorage,
  asyncCrypto:true,assertPrivateFile:()=>true});
 parentPort.on("message",async action=>{
  try{
   if(action==="take")parentPort.postMessage(await vault.take());
   if(action==="replace")parentPort.postMessage(await vault.replace("fixture"));
   if(action==="status")parentPort.postMessage([lane.assertOwner(),pref.read().phase]);
  }catch{parentPort.postMessage("unavailable");}
 });
}else{
 function fixture(t,overrides={}){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"ef-delay-")));
  const profileId=randomUUID(),file=path.join(root,"remembered-session.bin");
  const app={getPath:()=>root,hasSingleInstanceLock:()=>true};
  const safeStorage={isAsyncEncryptionAvailable:async()=>true,
   encryptStringAsync:async()=>Buffer.from("synthetic"),
   decryptStringAsync:async()=>({shouldReEncrypt:false,result:JSON.stringify({
    schema:"erafield-native-session-vault/1",profileId,record:"fixture"})}),...overrides};
  const gate=createAuthLaneCustody({app,root,profileId,safeStorage});
  const transport=gate.transfer();
  const worker=new Worker(new URL(import.meta.url),{...transport,
   workerData:{...transport.workerData,directory:root,profileId}});
  t.after(async()=>{
   gate.revoke();await worker.terminate();
   if(fs.existsSync(file))fs.unlinkSync(file);
   fs.rmdirSync(root);
  });
  const send=async action=>{
   const pending=once(worker,"message");worker.postMessage(action);return (await pending)[0];
  };
  return {file,send,gate};
 }
 test("signed-out startup does not open OS storage to look for an absent session",async t=>{
  let probes=0;
  const x=fixture(t,{isAsyncEncryptionAvailable:async()=>{probes++;return false;}});
  const result=await x.send("take");
  assert.deepEqual([result,probes,await x.send("status")],[null,0,[true,"missing"]]);
  assert.equal(await x.send("replace"),"unavailable");
  assert.equal(probes,1);
  assert.equal(fs.existsSync(x.file),false);
 });
 test("a stalled OS storage call cannot disable profile reads or consume the saved session",async t=>{
  let unblock,attempts=0;
  const held=new Promise(resolve=>{unblock=resolve;});
  const x=fixture(t,{isAsyncEncryptionAvailable:async()=>{if(++attempts===1)await held;return true;}});
  fs.writeFileSync(x.file,"synthetic");
  assert.equal(await x.send("take"),"unavailable");
  const status=await x.send("status");
  unblock();
  assert.deepEqual(status,[true,"missing"]);
  assert.equal(fs.readFileSync(x.file,"utf8"),"synthetic");
  assert.equal(await x.send("take"),"fixture");
  assert.equal(fs.existsSync(x.file),false);
 });
 for(const action of ["take","replace"]){
  test("late "+action+" result cannot mutate storage, start another OS call or revoke ownership",async t=>{
   t.mock.timers.enable({apis:["setTimeout"]});
   let begin,release,calls=0;
   const entered=new Promise(resolve=>{begin=resolve;});
   const held=new Promise(resolve=>{release=resolve;});
   const method=action==="take"?"decryptStringAsync":"encryptStringAsync";
   const x=fixture(t,{[method]:async()=>{
    calls++;begin();await held;
    return action==="take"?{shouldReEncrypt:true,result:"ignored"}:Buffer.from("late");
   }});
   fs.writeFileSync(x.file,"original");
   const result=x.send(action);
   await entered;
   t.mock.timers.tick(4100);
   assert.equal(await result,"unavailable");
   assert.equal(await x.send(action),"unavailable");
   release();
   assert.deepEqual(await x.send("status"),[true,"missing"]);
   assert.equal(calls,1);
   assert.equal(fs.readFileSync(x.file,"utf8"),"original");
  });
 }
}
