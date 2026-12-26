import test from "node:test";
import assert from "node:assert/strict";
import {createAccountLifecycleActions} from "./erafieldAccountLifecycleDialog.mjs";
import {validLaneCall,validLaneReply} from "./erafieldAuthLaneProtocol.mjs";
const phase=phase=>({phase}),args={email:"qa@example.invalid",password:"fixture",remember:true},flags={recoveryEnabled:false,socialProviders:["google","discord"]};
function fixture(overrides={}){
 const calls=[],done=[];const fn=(k,result)=>async(...a)=>{calls.push([k,...a]);return result;};
 const runtime={signIn:fn("legacySignIn",phase("signed_in_unverified")),signInSocial:fn("legacySocial",phase("signed_in_unverified")),signInChosen:fn("chosen",phase("signed_in_unverified")),signInSocialChosen:fn("socialChosen",phase("signed_in_unverified")),finishChosenSignIn:fn("finish",phase("signed_in_unverified")),cancelSocial:fn("cancel",phase("revocation_unconfirmed")),signUp:fn("signup",phase("check_email")),verifySignupEmail:fn("otp",phase("email_verified_sign_in_required")),profileStatus:fn("profileStatus",phase("unavailable")),completeProfile:fn("completeProfile",{phase:"complete",username:"Example"}),signOut:fn("signOut",phase("signed_out")),rememberSession:fn("remember",phase("remembered")),getRememberPreference:fn("preference",{phase:"known",remember:false}),sessionClient:{verify:fn("verify",{phase:"verified",account:{emailVerified:true,profileComplete:true}})},...overrides};
 const a=createAccountLifecycleActions({runtime,acquireChallenge:async()=>({phase:"solved",token:"fixture-captcha"}),validateNewPassword:()=>true,socialProviders:flags.socialProviders,onComplete:r=>done.push(r)});
 return {a,done,calls,run:(k,args={})=>a.dispatch(k,args)};
}
test("chosen password and social completion do not invoke profile/verify/remember after settled proof",async()=>{
 for(const [method,input,expected] of [["sign_in",args,["chosen",args.email,args.password,"fixture-captcha",true]],["social",{provider:"discord",remember:false},["socialChosen","discord",false]]]){
  const x=fixture();assert.equal((await x.run("init")).rememberDefault,false);x.calls.length=0;assert.equal((await x.run(method,input)).screen,"finished");assert.deepEqual(x.calls,[expected]);assert.deepEqual(x.done,[phase("signed_in_unverified")]);await x.a.close();
 }
});
test("profile required and unconfirmed continue via exact noargs finish, no second verification",async()=>{
 const x=fixture({signInChosen:async()=>phase("profile_required")});await x.run("init");x.calls.length=0;assert.equal((await x.run("sign_in",args)).screen,"profile");assert.equal((await x.run("complete_profile",{username:"Example"})).screen,"finished");assert.deepEqual(x.calls,[["completeProfile","Example"],["finish"]]);assert.deepEqual(x.done,[phase("signed_in_unverified")]);
 const y=fixture({signInSocialChosen:async()=>phase("profile_unconfirmed"),finishChosenSignIn:async()=>phase("signed_in_session_only")});await y.run("init");y.calls.length=0;assert.equal((await y.run("social",{provider:"google",remember:true})).screen,"profile_check");assert.equal((await y.run("profile_check")).phase,"signed_in_session_only");assert.deepEqual(y.calls,[]);assert.deepEqual(y.done,[phase("signed_in_session_only")]);
});
test("social cancel preserves uncertainty until original terminal reply, never reports late commit as confirmed",async()=>{
 for(const terminal of ["cancelled","revocation_unconfirmed","signed_in_unverified"]){
  let entered,release;const waiting=new Promise(r=>entered=r),hold=new Promise(r=>release=r);
  const x=fixture({signInSocialChosen:async()=>{entered();await hold;return phase(terminal);}});await x.run("init");const p=x.run("social",{provider:"google",remember:true});await waiting;assert.equal((await x.run("cancel_operation")).phase,"revocation_unconfirmed");release();const r=await p;assert.equal(r.phase,terminal==="signed_in_unverified"?"outcome_unknown":terminal);assert.deepEqual(x.done,[]);await x.a.close();assert.equal(x.a.closeOutcome(),terminal==="signed_in_unverified"?"outcome_unknown":terminal);
 }
});
test("chosen RPC permits exact fixed args and phase-only result, never arbitrary authority",()=>{
 assert.ok(validLaneCall("finishChosenSignIn",[],flags));assert.equal(validLaneCall("finishChosenSignIn",["account-id"],flags),false);assert.equal(validLaneCall("signInChosen",[args.email,args.password,"test\x01",true],flags),false);
 for(const p of ["signed_in_unverified","signed_in_session_only","profile_required","profile_unconfirmed","revocation_unconfirmed","outcome_unknown"])assert.ok(validLaneReply("signInSocialChosen",phase(p)));
 assert.equal(validLaneReply("signInChosen",{phase:"signed_in_unverified",token:"fixture"}),false);assert.equal(validLaneReply("finishChosenSignIn",phase("arbitrary")),false);
});
test("unconfirmed social cleanup survives closing the fenced credential dialog",async()=>{const x=fixture({signInSocialChosen:async()=>phase("revocation_unconfirmed")});await x.run("init");assert.equal((await x.run("social",{provider:"discord",remember:true})).phase,"revocation_unconfirmed");await x.a.close();assert.equal(x.a.closeOutcome(),"revocation_unconfirmed");});
