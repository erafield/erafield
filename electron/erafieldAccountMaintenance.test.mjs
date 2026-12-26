import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {createNativeAccountPresentation,getNativeAccountSecurity,getNativeAccountDetails,nativeAccountDetailsDue,startNativeAccountMaintenance} from "../src/runtime/erafieldNativeAccountPresentation.js";
import {installNativeAccountStatusBridge,ACCOUNT_STATUS_VERIFY,ACCOUNT_SIGN_IN,ACCOUNT_SIGN_OUT} from "./erafieldAccountStatusBridge.mjs";
const origin="http://127.0.0.1:4180",id="12345678-1234-4234-8234-123456789012",epoch="a".repeat(32),details={phase:"complete",username:"FixturePlayer",nextRenameEpoch:null,linkedProviders:["google"],mfaSatisfied:false};
const presented=(e=epoch)=>({phase:"verified",assurance:{emailVerified:true,profileComplete:true,mfaSatisfied:false,username:"FixturePlayer"},presentationEpoch:e});
const delay=()=>new Promise(setImmediate);
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
test("renderer joins details, retains them across same-account quiet verification, invalidates on change",async()=>{
 let next=Promise.resolve(presented()),change,calls=0;const d=deferred();
 const controller=createNativeAccountPresentation({desktop:true,currentOrigin:origin,bridge:{verify:()=>next,subscribeSessionChange(f){change=f;return ()=>{};}},security:{accountStatus(){calls++;return d.promise;},renameAccount:async()=>details}});
 await controller.verify();const security=getNativeAccountSecurity(controller),a=security.accountStatus(),b=security.accountStatus();
 await delay();assert.equal(calls,1);d.resolve(details);assert.deepEqual(await a,details);assert.deepEqual(await b,details);assert.deepEqual(getNativeAccountDetails(controller),details);assert.equal(nativeAccountDetailsDue(controller),false);
 const d2=deferred();next=d2.promise;const pending=controller.verify({quiet:true});assert.equal(controller.getSnapshot().assurance,null);assert.deepEqual(getNativeAccountDetails(controller),details);
 d2.resolve(presented());await pending;assert.deepEqual(getNativeAccountDetails(controller),details);
 next=Promise.resolve(presented("b".repeat(32)));await controller.verify({quiet:true});assert.equal(getNativeAccountDetails(controller),null);
 change();assert.equal(controller.getPresentationEpoch(),null);controller.dispose();
});
test("maintenance is once per composition, due-driven with bounded retry and no focus churn",async()=>{
 let now=0,calls=0,change,next=presented(),serial=0;const timers=new Map();
 const document=new EventTarget(),window=new EventTarget();document.visibilityState="visible";
 const c=createNativeAccountPresentation({desktop:true,currentOrigin:origin,bridge:{verify:async()=>{calls++;return next;},subscribeSessionChange(f){change=f;return ()=>{};}}});
 const stop=startNativeAccountMaintenance({controller:c,document,window,clock:()=>now,schedule:(f,ms)=>{timers.set(++serial,{f,at:now+ms});return serial;},cancel:i=>timers.delete(i)});
 async function tick(t){now=t;for(const [i,v] of [...timers])if(v.at<=now){timers.delete(i);v.f();}await delay();}
 await tick(0);assert.equal(calls,1);
 for(let i=0;i<20;i++){window.dispatchEvent(new Event("focus"));document.dispatchEvent(new Event("visibilitychange"));}
 await tick(1000);assert.equal(calls,1);await tick(899999);assert.equal(calls,1);
 document.visibilityState="hidden";document.dispatchEvent(new Event("visibilitychange"));await tick(900000);assert.equal(calls,1);
 document.visibilityState="visible";document.dispatchEvent(new Event("visibilitychange"));next={phase:"unavailable",assurance:null};await tick(900000);assert.equal(calls,2);
 await tick(929999);assert.equal(calls,2);await tick(930000);assert.equal(calls,3);
 await tick(989999);assert.equal(calls,3);next=presented();await tick(990000);assert.equal(calls,4);
 next={phase:"signed_out",assurance:null};change();await tick(990249);assert.equal(calls,4);await tick(990250);assert.equal(calls,5);assert.equal(timers.size,0);
 stop();change();await tick(2000000);assert.equal(calls,5);c.dispose();
});
function nativeFixture({restore=async()=>({phase:"restored"}),restoreOnStartup=true}={}){
 const wc=new EventEmitter(),handlers=new Map(),listeners=new Set();let reads=0,restores=0,notices=0,session={phase:"verified",account:{accountId:id,emailVerified:true,profileComplete:true,mfaSatisfied:false}};
 const event=()=>({sender:wc,senderFrame:wc.mainFrame});wc.mainFrame={url:origin+"/"};wc.isDestroyed=()=>false;wc.send=()=>notices++;
 const change=()=>{for(const f of [...listeners])f();};
 const runtime={sessionClient:{verify:async()=>{reads++;return session;},getState:()=>session,invalidate(){}},subscribeSessionChange(f){listeners.add(f);return ()=>listeners.delete(f);},profileStatus:async()=>({phase:"complete",username:"FixturePlayer"}),restoreRememberedSession:async()=>{restores++;change();const r=await restore();change();return r;},signOut:async()=>{session={phase:"signed_out",account:null};change();return {phase:"signed_out"};}};
 const bridge=installNativeAccountStatusBridge({ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents:wc,runtime,restoreOnStartup,openSignIn:async()=>({phase:"signed_in_unverified"})});
 return {bridge,invoke:(k,...args)=>handlers.get(k)(event(),...args),stats:()=>({reads,restores,notices}),wc};
}
test("gated native startup restoration joins, verifies after restore, and never repeats after sign-out",async()=>{
 const d=deferred(),x=nativeFixture({restore:()=>d.promise});
 try{const a=x.invoke(ACCOUNT_STATUS_VERIFY),b=x.invoke(ACCOUNT_STATUS_VERIFY);await delay();assert.deepEqual(x.stats(),{reads:0,restores:1,notices:0});d.resolve({phase:"restored"});assert.equal((await a).phase,"verified");assert.equal((await b).phase,"verified");assert.equal(x.stats().restores,1);assert.equal(x.stats().reads,2);
 assert.equal((await x.invoke(ACCOUNT_SIGN_OUT)).phase,"signed_out");assert.equal((await x.invoke(ACCOUNT_STATUS_VERIFY)).phase,"signed_out");assert.equal(x.stats().restores,1);}finally{x.bridge.dispose();}
});
test("unconfirmed restore stays unavailable rather than signed-out or replaying refresh",async()=>{
 const x=nativeFixture({restore:async()=>({phase:"revocation_unconfirmed"})});
 try{assert.equal((await x.invoke(ACCOUNT_STATUS_VERIFY)).phase,"unavailable");assert.equal((await x.invoke(ACCOUNT_STATUS_VERIFY)).phase,"unavailable");assert.equal(x.stats().restores,1);assert.equal(x.stats().reads,0);assert.equal((await x.invoke(ACCOUNT_SIGN_IN)).phase,"signed_in_unverified");assert.equal((await x.invoke(ACCOUNT_STATUS_VERIFY)).phase,"verified");}finally{x.bridge.dispose();}
});
test("restore capability is not inferred; gated-off native bridge makes no restore calls",async()=>{
 const x=nativeFixture({restoreOnStartup:false});try{assert.equal((await x.invoke(ACCOUNT_STATUS_VERIFY)).phase,"verified");assert.equal(x.stats().restores,0);}finally{x.bridge.dispose();}
});

test("explicit successful sign-in before first startup check prevents subsequent restore",async()=>{
 const x=nativeFixture();try{assert.equal((await x.invoke(ACCOUNT_SIGN_IN)).phase,"signed_in_unverified");assert.equal((await x.invoke(ACCOUNT_STATUS_VERIFY)).phase,"verified");assert.equal(x.stats().restores,0);}finally{x.bridge.dispose();}
});
