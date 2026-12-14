import test from "node:test";
import assert from "node:assert/strict";
import {createNativeLifecycleProjection} from "./erafieldAccountLifecycleProjection.mjs";
const accountId="12345678-1234-4234-8234-123456789012";
const verified=(over={})=>({revision:1,lifecycleGeneration:1,credentialGeneration:1,phase:"verified",account:{accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false},username:"FixturePlayer",persistence:"remembered",activity:"idle",...over});
const neutral=(phase,over={})=>verified({phase,account:null,username:null,...over});
test("same canonical lifecycle across credential rotation and reconcile preserves opaque epoch, strips all canonical IDs",()=>{
 const p=createNativeLifecycleProjection(),a=p.accept(verified()),b=p.accept(verified({revision:2,credentialGeneration:2}));
 assert.match(a.presentationEpoch,/^[a-f0-9]{32}$/);assert.equal(b.presentationEpoch,a.presentationEpoch);
 assert.equal(JSON.stringify(b).includes(accountId),false);assert.equal(Object.hasOwn(b,"credentialGeneration"),false);
 assert.equal(p.accept(verified({revision:2,credentialGeneration:2})),b);
});
test("transient reconnect retains display name only, drops assurance and renderer epoch, resumes same epoch",()=>{
 const p=createNativeLifecycleProjection(),a=p.accept(verified());
 const b=p.accept(neutral("reconnecting",{revision:2,activity:"reconciling"}));
 assert.equal(b.displayName,"FixturePlayer");assert.equal(b.assurance,null);assert.equal(b.presentationEpoch,null);
 assert.equal(p.accept(verified({revision:3,credentialGeneration:2})).presentationEpoch,a.presentationEpoch);
});
test("terminal invalidation fences old generation; subsequent account may reuse same username but never epoch",()=>{
 for(const phase of ["signed_out","session_invalid","unavailable"]){
 const p=createNativeLifecycleProjection(),a=p.accept(verified());
 assert.equal(p.accept(neutral(phase,{revision:2})).displayName,null);
 assert.equal(p.accept(verified({revision:3})).phase,"unavailable");
 const b=p.accept(verified({revision:4,lifecycleGeneration:2,account:{...verified().account,accountId:"22345678-1234-4234-8234-123456789012"}}));
 assert.equal(b.phase,"verified");assert.notEqual(b.presentationEpoch,a.presentationEpoch);
 }
});
test("stale revision cannot clear or publish over newer generation",()=>{
 const p=createNativeLifecycleProjection();p.accept(verified());
 const a=p.accept(verified({revision:3,lifecycleGeneration:2}));
 assert.equal(p.accept(neutral("signed_out",{revision:2})),null);assert.equal(p.getSnapshot(),a);
});
test("same revision conflict, generation regression, and cross-account same generation fail closed",()=>{
 const p=createNativeLifecycleProjection();p.accept(verified());
 assert.equal(p.accept(verified({username:"OtherPlayer"})).phase,"unavailable");
 const q=createNativeLifecycleProjection();q.accept(verified());
 assert.equal(q.accept(verified({revision:2,account:{...verified().account,accountId:"22345678-1234-4234-8234-123456789012"}})).assurance,null);
 const r=createNativeLifecycleProjection();r.accept(verified({credentialGeneration:2}));
 assert.equal(r.accept(verified({revision:2,credentialGeneration:1})).assurance,null);
});
test("restoring and incomplete profiles do not fabricate identity; malformed input cannot publish",()=>{
 const p=createNativeLifecycleProjection();
 assert.equal(p.accept(neutral("restoring",{revision:0,activity:"refreshing",persistence:"restoring"})).assurance,null);
 const a=p.accept(verified({account:{...verified().account,profileComplete:false},username:null}));
 assert.equal(a.phase,"verified");assert.equal(a.presentationEpoch,null);assert.equal(a.displayName,null);
 for(const bad of [{...verified(),token:"fake"},verified({username:" bad "}),neutral("reconnecting",{username:"FixturePlayer"}),verified({revision:NaN}),verified({account:{...verified().account,role:"admin"}})]){
 const q=createNativeLifecycleProjection();assert.equal(q.accept(bad).phase,"unavailable");
 }
});
