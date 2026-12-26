import test from "node:test";
import assert from "node:assert/strict";
import {Worker} from "node:worker_threads";
import {once} from "node:events";
import path from "node:path";
import {createAuthLaneCustody,bindAuthLaneCustody} from "./erafieldAuthLaneCustody.mjs";
const delay=()=>new Promise(r=>setImmediate(r));
const profileId="12345678-1234-4234-8234-123456789abc";
function fixture(t,overrides={}){
 const root=path.resolve("synthetic-profile"),state={lock:true,root,encrypt:0,decrypt:0},safeStorage={
  async isAsyncEncryptionAvailable(){return true;},async encryptStringAsync(s){state.encrypt++;return Buffer.from(s);},async decryptStringAsync(b){state.decrypt++;return {result:b.toString(),shouldReEncrypt:false};},...overrides};
 const gate=createAuthLaneCustody({root,profileId,app:{hasSingleInstanceLock:()=>state.lock,getPath:()=>state.root},safeStorage});
 const w=new Worker(new URL("./erafieldAuthLaneCustodyFixture.mjs",import.meta.url),gate.transfer());assert.throws(()=>gate.transfer());
 t.after(async()=>{gate.revoke();await w.terminate();});
 const send=async m=>{const p=once(w,"message");w.postMessage(m);return (await p)[0];};
 return {state,gate,w,send};
}
test("fresh native lock proof for each worker operation, exact crypto round trip, no main-thread waiting",async t=>{
 const x=fixture(t);assert.throws(()=>bindAuthLaneCustody({}));
 assert.deepEqual(await x.send("owner"),{owner:true});assert.deepEqual(await x.send("roundtrip"),{ok:true});assert.equal(x.state.encrypt,1);assert.equal(x.state.decrypt,1);
 x.state.lock=false;assert.deepEqual(await x.send("owner"),{owner:false});assert.equal(x.gate.isLive(),false);
 x.state.lock=true;assert.deepEqual(await x.send("owner"),{owner:false});
});
test("profile change and explicit revocation permanently fence worker",async t=>{
 const x=fixture(t);assert.deepEqual(await x.send("owner"),{owner:true});x.state.root=path.resolve("another");
 assert.deepEqual(await x.send("available"),{ok:false});x.state.root=path.resolve("synthetic-profile");assert.deepEqual(await x.send("owner"),{owner:false});
});
test("late crypto result is not returned after native lifetime revoked",async t=>{
 let begin,complete;const started=new Promise(r=>begin=r),blocked=new Promise(r=>complete=r);
 const x=fixture(t,{async encryptStringAsync(){begin();await blocked;return Buffer.from("synthetic");}});
 const p=x.send("roundtrip");await started;x.gate.revoke();complete();assert.deepEqual(await p,{ok:false});await delay();assert.equal(x.gate.isLive(),false);
});
test("malformed proof sequence permanently denies even correctly shaped later calls",async t=>{
 const root=path.resolve("synthetic-profile"),gate=createAuthLaneCustody({root,profileId,app:{hasSingleInstanceLock:()=>true,getPath:()=>root},safeStorage:{async isAsyncEncryptionAvailable(){return true;},async encryptStringAsync(){return Buffer.from("x");},async decryptStringAsync(){return {result:"x",shouldReEncrypt:false};}}});
 const {workerData}=gate.transfer();t.after(()=>{gate.revoke();workerData.proofPort.close();workerData.cryptoPort.close();});
 workerData.proofPort.postMessage({id:2});for(let i=0;i<100&&gate.isLive();i++)await new Promise(r=>setTimeout(r,5));assert.equal(gate.isLive(),false);
});

test("unscoped encryption is rejected without dispatch and wrong-profile envelope fences broker",async t=>{const x=fixture(t);assert.deepEqual(await x.send("unscoped"),{ok:false});assert.equal(x.state.encrypt,0);assert.deepEqual(await x.send("wrongProfile"),{ok:false});assert.equal(x.state.encrypt,0);assert.equal(x.gate.isLive(),false);});
