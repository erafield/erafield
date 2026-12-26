import test from "node:test";
import assert from "node:assert/strict";
import {createErafieldEventAssuranceController,isErafieldAccountController} from "./erafieldAccountController.js";
import {startNativeAccountMaintenance} from "./erafieldNativeAccountPresentation.js";
const tick=()=>new Promise(r=>setImmediate(r));
const base={phase:"signed_out",assurance:null,presentationEpoch:null,displayName:null,persistence:"opted_out",activity:"idle"};
test("event presentation has no foreground polling or signal verification; stale result cannot override successor",async()=>{
 let reads=0,verifies=0,notify,packet={sequence:1,view:base},resolve;
 const c=createErafieldEventAssuranceController({read:async()=>{reads++;return packet;},verify:()=>{verifies++;return new Promise(r=>resolve=r);},subscribeSessionChange:f=>{notify=f;return ()=>{};}});
 await tick();assert.equal(c.getSnapshot().phase,"signed_out");assert.equal(isErafieldAccountController(c),true);
 const stop=startNativeAccountMaintenance({controller:c,document:{addEventListener(){throw Error("unexpected");}},window:{addEventListener(){throw Error("unexpected");}},schedule(){throw Error("unexpected timer");}});stop();
 const p=c.verify();await tick();packet={sequence:3,view:{...base,phase:"reconnecting",displayName:"Fixture"}};notify();await tick();assert.equal(c.getSnapshot().phase,"reconnecting");assert.equal(c.getQuietDisplayName(),"Fixture");assert.equal(c.getPresentationEpoch(),null);
 resolve({sequence:2,view:base});await p;assert.equal(c.getSnapshot().phase,"reconnecting");assert.equal(verifies,1);assert.equal(reads,2);c.dispose();assert.equal(isErafieldAccountController(c),false);
});
