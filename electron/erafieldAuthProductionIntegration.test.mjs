import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {installNativeAccountEventBridge} from "./erafieldAccountEventBridge.mjs";
import {validLaneCall,validLaneReply} from "./erafieldAuthLaneProtocol.mjs";
const flags={socialProviders:["google","discord"],recoveryEnabled:false};
const view=Object.freeze({phase:"signed_out",assurance:null,presentationEpoch:null,displayName:null,persistence:"opted_out",activity:"idle"});
test("typed worker contract excludes generic routing and preserves admitted read scope",()=>{
 for(const method of ["fetch","request","exec","staffModeration","stageUpload","cloudList","unknown","requestRecovery"])assert.equal(validLaneCall(method,[],flags),false);
 assert.equal(validLaneCall("catalogue",["/v1/workshop?limit=5"],flags),true);
 assert.equal(validLaneCall("catalogue",["/v1/me/session"],flags),false);
 assert.equal(validLaneCall("signInSocialChosen",["google",false],flags),true);
 assert.equal(validLaneCall("signInSocialChosen",["unknown",true],flags),false);
 assert.equal(validLaneCall("reconcilePresentation",["startup"],flags),false);
 assert.equal(validLaneReply("catalogue",{status:200,body:new Uint8Array(2000001)}),false);
});
test("native event read is local, explicit check is distinct, wrong frame and stale completion denied",async()=>{
 const handlers=new Map(),wc=new EventEmitter();wc.mainFrame={url:"http://127.0.0.1:4180/"};wc.isDestroyed=()=>false;wc.send=()=>{};let calls=0,resolve,notify;
 const r={getPresentation:()=>view,subscribePresentation:f=>{notify=f;return ()=>{};},reconcilePresentation:()=>{calls++;return new Promise(r=>resolve=r);},readPresentationDetails:async()=>({detail:{phase:"unavailable"}}),signOut:async()=>({phase:"signed_out"})};
 const b=installNativeAccountEventBridge({ipcMain:{handle:(k,f)=>handlers.set(k,f),removeHandler:k=>handlers.delete(k)},webContents:wc,runtime:r,openSignIn:async()=>({phase:"cancelled"})});
 const event={sender:wc,senderFrame:wc.mainFrame},read=handlers.get("erafield:account-status:read"),verify=handlers.get("erafield:account-status:verify");
 assert.equal(read(event).view,view);assert.equal(read(event).sequence,2);notify();assert.equal(calls,0);
 assert.equal(read({...event,senderFrame:{url:wc.mainFrame.url}}),null);assert.equal(read(event,"unwanted"),null);
 const p=verify(event);assert.equal(calls,1);wc.emit("did-start-loading");resolve();assert.equal(await p,null);wc.emit("did-stop-loading");assert.equal(read(event).view,view);b.dispose();assert.equal(handlers.size,0);
});

import {createAccountLifecycleActions} from "./erafieldAccountLifecycleDialog.mjs";
import {readFileSync} from "node:fs";
test("remember preference contract never converts unavailable into false",async()=>{
 assert.equal(validLaneCall("getRememberPreference",[],flags),true);
 assert.equal(validLaneCall("getRememberPreference",[false],flags),false);
 assert.equal(validLaneReply("getRememberPreference",{phase:"known",remember:false}),true);
 assert.equal(validLaneReply("getRememberPreference",{phase:"missing",remember:false}),false);
 assert.equal(validLaneReply("getRememberPreference",{phase:"unavailable",remember:false}),false);
 for(const pref of [{phase:"known",remember:false},{phase:"unavailable"}]){
  let invoked=0;
  const r={signIn:async()=>({phase:"unavailable"}),signUp:async()=>({phase:"unavailable"}),verifySignupEmail:async()=>({phase:"unavailable"}),profileStatus:async()=>({phase:"unavailable"}),completeProfile:async()=>({phase:"unavailable"}),signOut:async()=>({phase:"unavailable"}),signInSocial:async()=>({phase:"unavailable"}),cancelSocial:async()=>({phase:"cancelled"}),signInChosen:async()=>({phase:"unavailable"}),finishChosenSignIn:async()=>({phase:"unavailable"}),signInSocialChosen:async(p,b)=>{assert.equal(p,"google");assert.equal(b,false);invoked++;return {phase:"denied"};},rememberSession:async()=>({phase:"unavailable"}),getRememberPreference:async()=>pref,sessionClient:{verify:async()=>({phase:"unavailable"})}};
  const a=createAccountLifecycleActions({runtime:r,acquireChallenge:async()=>({phase:"unavailable"}),validateNewPassword:()=>true,socialProviders:flags.socialProviders});
  const init=await a.dispatch("init",{});assert.equal(init.rememberDefault,pref.phase==="known"?false:null);
  await a.dispatch("social",{provider:"google",remember:false});assert.equal(invoked,pref.phase==="known"?1:0);await a.close();
 }
});
test("worker detail capability is admitted by native desktop preload and not exported as arbitrary RPC",()=>{
 const d=readFileSync(new URL("./erafieldDesktopRuntime.cjs",import.meta.url),"utf8");
 assert.match(d,/typeof accountRuntime\.readPresentationDetails==="function"/);
 const p=readFileSync(new URL("./erafieldAccountStatusPreload.cjs",import.meta.url),"utf8");
 assert.doesNotMatch(p,/getRememberPreference/);
});
