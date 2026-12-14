import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {createAuthLaneOwnerFence} from "./erafieldAuthLaneOwnerFence.mjs";
const account={accountId:"12345678-1234-4234-8234-123456789abc",emailVerified:true,profileComplete:true,mfaSatisfied:false};
const snapshot=(n=1)=>({revision:n,lifecycleGeneration:n,credentialGeneration:n,phase:"verified",account,username:"Fixture",persistence:"session_only",activity:"idle"});
class Worker extends EventEmitter{terminate(){return Promise.reject(Error("fixture termination rejected"));}}
test("late higher-generation old worker messages fenced before projector, new owner has new opaque epoch",async()=>{
 const manager=createAuthLaneOwnerFence(),old=manager.reserve(),w=new Worker();let revoked=0;old.bind(w,{revoke(){revoked++;}});
 const first=old.accept(w,{ownerEpoch:old.epoch,sequence:1,snapshot:snapshot()});assert.equal(first.phase,"verified");
 assert.equal(old.accept(w,{ownerEpoch:old.epoch,sequence:1,snapshot:snapshot(999)}),null);
 assert.equal(old.accept(new Worker(),{ownerEpoch:old.epoch,sequence:2,snapshot:snapshot(999)}),null);
 const frame=old.frameChanged();assert.equal(old.readForFrame(frame).view.presentationEpoch,first.presentationEpoch);assert.equal(old.readForFrame(frame-1),null);
 const closing=old.close();await new Promise(r=>setImmediate(r));assert.equal(revoked,1);assert.equal(manager.canReserve(),false);assert.throws(()=>manager.reserve());
 assert.equal(old.accept(w,{ownerEpoch:old.epoch,sequence:2,snapshot:snapshot(999)}),null);assert.equal(old.readForFrame(frame),null);
 w.emit("exit",1);assert.equal(await closing,true);assert.equal(manager.canReserve(),true);
 const next=manager.reserve(),nw=new Worker();next.bind(nw,{revoke(){}});assert.notEqual(next.epoch,old.epoch);
 assert.equal(next.accept(w,{ownerEpoch:old.epoch,sequence:1,snapshot:snapshot(999)}),null);
 const view=next.accept(nw,{ownerEpoch:next.epoch,sequence:1,snapshot:snapshot()});assert.notEqual(view.presentationEpoch,first.presentationEpoch);
 nw.emit("exit",0);
});
test("worker error fences immediately but does not permit successor until exit",()=>{
 const manager=createAuthLaneOwnerFence(),o=manager.reserve(),w=new Worker();let n=0;o.bind(w,{revoke(){n++;}});
 w.emit("error",Error("fixture"));assert.equal(n,1);assert.equal(o.isCurrent(),false);assert.equal(manager.canReserve(),false);w.emit("exit",1);assert.equal(manager.canReserve(),true);
});
test("reservation cannot be silently reused and explicit before-launch abandonment is bounded",()=>{
 const manager=createAuthLaneOwnerFence(),o=manager.reserve();assert.throws(()=>manager.reserve());o.abandonBeforeLaunch();assert.equal(manager.canReserve(),true);
 const b=manager.reserve(),w=new Worker();b.bind(w,{revoke(){}});assert.throws(()=>b.abandonBeforeLaunch());w.emit("exit",0);
});
