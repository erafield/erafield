import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createErafieldAccountController,createErafieldAssuranceController,isErafieldAccountController} from "./erafieldAccountController.js";
const account=Object.freeze({accountId:randomUUID(),emailVerified:true,profileComplete:true,mfaSatisfied:false});
const verified=Object.freeze({phase:"verified",account});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function fixture(verify=async()=>verified){
 let change,invalidated=0,unsubscribed=0;
 const c=createErafieldAccountController({sessionClient:{verify,invalidate(){invalidated++;}},subscribeSessionChange(fn){change=fn;return ()=>unsubscribed++;}});
 return {c,change:()=>change(),counts:()=>({invalidated,unsubscribed})};
}
test("native account status is a separate admitted controller, no identity or secrets in presentation",async()=>{
 const x=fixture();assert.equal(isErafieldAccountController(x.c),true);assert.equal(isErafieldAccountController({...x.c}),false);
 const seen=[];const stop=x.c.subscribe(()=>seen.push(x.c.getSnapshot()));
 assert.equal(x.c.getSnapshot().phase,"not_checked");
 assert.deepEqual(await x.c.verify(),{phase:"verified",assurance:{emailVerified:true,profileComplete:true,mfaSatisfied:false}});
 assert.deepEqual(seen.map(v=>v.phase),["checking","verified"]);assert.ok(!JSON.stringify(seen).includes(account.accountId));
 assert.ok(Object.isFrozen(x.c.getSnapshot().assurance));stop();x.change();assert.equal(seen.length,2);
 x.c.dispose();assert.equal(isErafieldAccountController(x.c),false);assert.equal(x.counts().unsubscribed,1);
});
test("session changes invalidate late responses and do not claim new identity",async()=>{
 const d=deferred(),x=fixture(()=>d.promise);
 const first=x.c.verify(),joined=x.c.verify();assert.equal(joined,first);x.change();assert.equal(x.c.getSnapshot().phase,"not_checked");
 d.resolve(verified);assert.equal((await joined).phase,"not_checked");assert.equal((await first).phase,"not_checked");assert.equal(x.c.getSnapshot().assurance,null);
 x.c.dispose();
});
test("invalid or private payload cannot become verified state",async()=>{
 for(const v of [{...verified,token:"fixture"},{phase:"verified",account:{...account,role:"administrator"}},{phase:"verified",account:{...account,accountId:"bad"}},{phase:"verified",account:{...account,emailVerified:1}},null]){
  const x=fixture(async()=>v);assert.equal((await x.c.verify()).phase,"unavailable");x.c.dispose();
 }
 for(const phase of ["signed_out","session_invalid","unavailable"]){const x=fixture(async()=>({phase,account:null}));assert.equal((await x.c.verify()).phase,phase);x.c.dispose();}
});
test("dispose invalidates pending checks and cannot be revived",async()=>{
 const d=deferred(),x=fixture(()=>d.promise);const p=x.c.verify();x.c.dispose();d.resolve(verified);
 assert.equal((await p).phase,"not_checked");assert.equal((await x.c.verify()).phase,"not_checked");assert.equal(x.counts().unsubscribed,1);
});

test("synchronous invalidation during notification prevents stale verification from starting",async()=>{
 let calls=0;const x=fixture(async()=>{calls++;return verified;});
 const stop=x.c.subscribe(()=>{if(x.c.getSnapshot().phase==="checking")x.change();});
 assert.equal((await x.c.verify()).phase,"not_checked");assert.equal(calls,0);stop();x.c.dispose();
});


test("renderer assurance adapter shares admitted status semantics without canonical ID",async()=>{
 const assured={phase:"verified",assurance:{emailVerified:true,profileComplete:true,mfaSatisfied:false}};
 let change,unsub=0,invalid=0;
 const c=createErafieldAssuranceController({sessionClient:{verify:async()=>assured,invalidate:()=>invalid++},subscribeSessionChange(fn){change=fn;return ()=>unsub++;}});
 assert.equal(isErafieldAccountController(c),true);assert.deepEqual(await c.verify(),assured);
 assert.notEqual(c.getSnapshot().assurance,assured.assurance);
 change();assert.equal(c.getSnapshot().phase,"not_checked");assert.equal(invalid,1);
 c.dispose();assert.equal(unsub,1);assert.equal(isErafieldAccountController(c),false);
});
test("assurance adapter refuses canonical identifiers, token fields and nonboolean assertions",async()=>{
 for(const value of [verified,{phase:"verified",assurance:{...account}},{phase:"verified",assurance:{emailVerified:1,profileComplete:true,mfaSatisfied:true}},{phase:"verified",assurance:{emailVerified:true,profileComplete:true,mfaSatisfied:false},token:"fixture"}]){
  const c=createErafieldAssuranceController({sessionClient:{verify:async()=>value,invalidate(){}},subscribeSessionChange:()=>()=>{}});
  assert.equal((await c.verify()).phase,"unavailable");c.dispose();
 }
});
test("renderer adapter invalidates stale in-flight verification and reentrant callbacks",async()=>{
 const d=deferred();let change,calls=0;
 const c=createErafieldAssuranceController({sessionClient:{verify(){calls++;return d.promise;},invalidate(){}},subscribeSessionChange(fn){change=fn;return ()=>{};}});
 const p=c.verify();change();d.resolve({phase:"verified",assurance:{emailVerified:true,profileComplete:true,mfaSatisfied:true}});
 assert.equal((await p).phase,"not_checked");assert.equal(calls,1);
 const stop=c.subscribe(()=>{if(c.getSnapshot().phase==="checking")change();});
 assert.equal((await c.verify()).phase,"not_checked");assert.equal(calls,1);stop();c.dispose();
});

test("routine checks retain only the display name while authority remains checking; failure and invalidation clear it",async()=>{
 const assured={phase:"verified",assurance:{emailVerified:true,profileComplete:true,mfaSatisfied:false,username:"AtlasPlayer"}};
 let next=Promise.resolve(assured),change;
 const c=createErafieldAssuranceController({sessionClient:{verify:()=>next,invalidate(){}},subscribeSessionChange(fn){change=fn;return ()=>{};}});
 await c.verify();const d=deferred();next=d.promise;const p=c.verify({quiet:true});
 assert.deepEqual(c.getSnapshot(),{phase:"checking",assurance:null});assert.equal(c.getQuietDisplayName(),"AtlasPlayer");
 d.resolve({phase:"session_invalid",assurance:null});assert.equal((await p).phase,"session_invalid");assert.equal(c.getQuietDisplayName(),null);
 next=Promise.resolve(assured);await c.verify();const e=deferred();next=e.promise;const q=c.verify({quiet:true});change();assert.equal(c.getQuietDisplayName(),null);
 e.resolve(assured);assert.equal((await q).phase,"not_checked");assert.equal(c.getQuietDisplayName(),null);
 next=Promise.resolve(assured);await c.verify();const f=deferred();next=f.promise;const r=c.verify();assert.equal(c.getQuietDisplayName(),null);f.resolve(assured);await r;c.dispose();
});

test("opaque presentation epoch is retained only for an explicitly quiet check",async()=>{
 const epoch="1".repeat(32),v={phase:"verified",assurance:{emailVerified:true,profileComplete:true,mfaSatisfied:false,username:"AtlasPlayer"},presentationEpoch:epoch};
 let next=Promise.resolve(v),change;
 const c=createErafieldAssuranceController({sessionClient:{verify:()=>next,invalidate(){}},subscribeSessionChange(f){change=f;return ()=>{};}});
 await c.verify();assert.equal(c.getPresentationEpoch(),epoch);
 const d=deferred();next=d.promise;const p=c.verify({quiet:true}),joined=c.verify();assert.equal(p,joined);assert.equal(c.getSnapshot().assurance,null);assert.equal(c.getPresentationEpoch(),epoch);
 d.resolve(v);await p;assert.equal(c.getPresentationEpoch(),epoch);
 change();assert.equal(c.getPresentationEpoch(),null);
 next=Promise.resolve({...v,presentationEpoch:"invalid"});assert.equal((await c.verify()).phase,"unavailable");
 next=Promise.resolve({...v,assurance:{emailVerified:true,profileComplete:true,mfaSatisfied:false}});assert.equal((await c.verify()).phase,"unavailable");c.dispose();
});
