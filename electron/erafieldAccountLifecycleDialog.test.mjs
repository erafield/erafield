import test from "node:test";
import assert from "node:assert/strict";
import {createAccountLifecycleActions} from "./erafieldAccountLifecycleDialog.mjs";

const phase=phase=>({phase});
const qr=Array.from({length:21},(_,i)=>String(i%2).repeat(21));
const challenge=()=>({phase:"challenge_ready",expiresEpoch:Math.floor(Date.now()/1000)+120,qr});
const credentials={email:"fixture@example.invalid",password:"Fixture-only!"};
function fixture({enabled=true,runtime={},acquireChallenge}={}){
 const calls=[],done=[];
 const actions=createAccountLifecycleActions({
  authenticatorSetupEnabled:enabled,validateNewPassword:()=>false,onComplete:r=>done.push(r.phase),
  acquireChallenge:acquireChallenge??(async()=>{calls.push("security");return {phase:"solved",token:"fixture"};}),
  runtime:{
   sessionClient:{verify:async()=>phase("signed_out")},
   profileStatus:async()=>phase("unavailable"),completeProfile:async()=>phase("unavailable"),
   signIn:async()=>phase("unavailable"),signUp:async()=>phase("unavailable"),verifySignupEmail:async()=>phase("unavailable"),
   signOut:async()=>phase("signed_out"),rememberSession:async()=>{calls.push("remember");return phase("remembered");},
   signInChosen:async()=>{calls.push("login");return phase("signed_in_unverified");},
   finishChosenSignIn:async()=>phase("unavailable"),
   beginAuthenticatorSetup:async(mail,password,proof)=>{
    assert.deepEqual([mail,password,proof],[credentials.email,credentials.password,"fixture"]);
    calls.push("start");return challenge();
   },
   verifyAuthenticatorSetup:async code=>{assert.equal(code,"012345");calls.push("verify");return phase("verified");},
   cancelAuthenticatorSetup:async()=>{calls.push("cancel");return phase("cancelled");},
   ...runtime
  }
 });
 const send=(op,args={})=>actions.dispatch(op,args);
 const start=async()=>{
  assert.equal((await send("init")).authenticatorSetupEnabled,true);
  assert.equal((await send("open_setup")).screen,"setup_start");
  return send("setup_start",credentials);
 };
 return {actions,calls,done,send,start};
}

test("ordinary login and direct calls cannot enroll, even with an enabled host",async()=>{
 assert.throws(()=>fixture({runtime:{beginAuthenticatorSetup:undefined}}));
 for(const enabled of [false,true]){
  const {send,calls,done}=fixture({enabled});
  assert.equal((await send("init")).authenticatorSetupEnabled===true,enabled);
  if(!enabled)assert.equal((await send("open_setup")).phase,"invalid_input");
  assert.equal((await send("navigate",{screen:"setup_start"})).phase,"invalid_input");
  assert.equal((await send("setup_start",credentials)).phase,"invalid_input");
  assert.equal((await send("setup_verify",{code:"123456"})).phase,"invalid_input");
  await send("sign_in",{...credentials,authenticator:"012345",remember:false});
  assert.equal((await send("open_setup")).phase,"invalid_input");
  assert.deepEqual(calls,["security","login"]);
  assert.deepEqual(done,["signed_in_unverified"]);
 }
});

test("setup reauthenticates, validates the matrix, verifies a six-digit code and requires a separate sign-in",async()=>{
 const {send,calls,done,start}=fixture();
 const r=await start();
 assert.deepEqual(Object.keys(r).sort(),["expiresEpoch","phase","qr","screen"]);
 assert.equal(r.screen,"setup_verify");
 assert.deepEqual(r.qr,qr);
 for(const [op,args] of [["open_setup",{}],["navigate",{screen:"sign_in"}],["setup_verify",{code:"12345"}],
  ["setup_verify",{code:"012345",factor:"extra"}],["sign_in",{...credentials,remember:false}],["setup_start",credentials]]){
  assert.equal((await send(op,args)).phase,"invalid_input");
 }
 assert.deepEqual(await send("setup_verify",{code:"012345"}),{phase:"authenticator_added",screen:"sign_in"});
 assert.deepEqual(done,[]);
 assert.equal((await send("setup_verify",{code:"012345"})).phase,"invalid_input");
 await send("sign_in",{...credentials,remember:false,authenticator:"654321"});
 assert.deepEqual(calls,["security","start","verify","security","login"]);
 assert.deepEqual(done,["signed_in_unverified"]);
});

test("failed security checks, changed responses and existing factors never display a QR code",async()=>{
 const interrupted=fixture({acquireChallenge:async()=>phase("cancelled")});
 assert.equal((await interrupted.start()).phase,"challenge_cancelled");
 assert.deepEqual(interrupted.calls,[]);
 for(const value of [phase("existing_factor_requires_review"),phase("sign_in_denied"),{...challenge(),other:"private"},
  {...challenge(),qr:["<svg>"]},{...challenge(),qr:[...qr.slice(1),"x".repeat(21)]},{...challenge(),qr:new Array(21)},
  {...challenge(),expiresEpoch:1},{...challenge(),expiresEpoch:Math.floor(Date.now()/1000)+600}]){
  const f=fixture({runtime:{beginAuthenticatorSetup:async()=>value}});
  const r=await f.start();
  assert.deepEqual(Object.keys(r).sort(),["phase","screen"]);
  assert.equal(r.phase,value.phase==="challenge_ready"?"setup_unconfirmed":value.phase);
  assert.equal((await f.send("setup_verify",{code:"012345"})).phase,"invalid_input");
  assert.deepEqual(f.done,[]);
 }
});

test("close during enrollment drains the operation, signs out once and drops the late QR",async()=>{
 let start,finish;
 const entered=new Promise(r=>{start=r;});
 const result=new Promise(r=>{finish=r;});
 const f=fixture({runtime:{beginAuthenticatorSetup:()=>{start();return result;}}});
 const request=f.start();await entered;
 assert.equal((await f.send("setup_start",credentials)).phase,"busy");
 const closing=f.actions.close();finish(challenge());
 assert.equal(await closing,true);
 assert.deepEqual(await request,{phase:"outcome_unknown",screen:"setup_start"});
 await f.actions.close();
 assert.deepEqual(f.calls,["security","cancel"]);
 assert.deepEqual(f.done,[]);
});

test("renderer joins a slow expiry cancellation without leaving a blank pairing form",async t=>{
 t.mock.timers.enable({apis:["setTimeout","Date"],now:Date.now()});
 let release,cancelled=0;
 const cleanup=new Promise(resolve=>{release=resolve;});
 const f=fixture({runtime:{cancelAuthenticatorSetup:()=>{cancelled++;return cleanup;}}});
 await f.start();t.mock.timers.tick(121000);await new Promise(setImmediate);
 assert.equal(cancelled,1);
 const cancel=f.send("cancel_setup"),verify=f.send("setup_verify",{code:"012345"});
 release(phase("cancelled"));
 assert.deepEqual(await cancel,{phase:"setup_expired",screen:"sign_in"});
 assert.deepEqual(await verify,await cancel);
 assert.deepEqual(await f.send("open_setup"),{phase:"ready",screen:"setup_start"});
 assert.deepEqual(await f.send("cancel_setup"),{phase:"ready",screen:"sign_in"});
 assert.equal(cancelled,1);
 assert.deepEqual(f.calls,["security","start"]);
 await f.actions.close();
});

test("host cancels an abandoned setup on timeout, explicit cancellation or window close",async t=>{
 t.mock.timers.enable({apis:["setTimeout","Date"],now:Date.now()});
 for(const mode of ["timeout","cancel","close"]){
  const f=fixture();await f.start();
  if(mode==="timeout"){t.mock.timers.tick(121000);await new Promise(setImmediate);}
  if(mode==="cancel")assert.equal((await f.send("cancel_setup")).phase,"setup_cancelled");
  if(mode!=="close")assert.equal((await f.send("setup_verify",{code:"012345"})).phase,mode==="timeout"?"setup_expired":"invalid_input");
  await f.actions.close();
  assert.deepEqual(f.calls,["security","start","cancel"]);
  assert.deepEqual(f.done,[]);
 }
});
