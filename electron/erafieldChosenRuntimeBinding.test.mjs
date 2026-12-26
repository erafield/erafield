// Production native chosen-operation bodies + exact trusted owner, synthetic
// SDK/HTTPS/vault dependencies. No live provider or real account access.
import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import fs from "node:fs";
import {createAlphaPlayerSessionRuntime} from "../community-services/client/alphaPlayerSessionRuntime.mjs";
import {createAccountLifecycleActions} from "./erafieldAccountLifecycleDialog.mjs";
const worker=fs.readFileSync(new URL("./erafieldConnectedAuthWorker.mjs",import.meta.url),"utf8"),a=worker.indexOf("const chosenAccepted="),b=worker.indexOf("let workshopContract;",a);
assert.ok(a>0&&b>a);
const bind=(runtime,remember)=>{
 let preference=remember,writes=0;
 const pref={read:()=>({phase:"known",remember:preference}),write:v=>{writes++;preference=v;return true;}};
 const run=new Function("runtime","pref",'let started=true,starting=null,activeSocial=null,closing=false;const ordinaryWorkshopPort=null,ordinaryControl=null;const owns=()=>true,laneUnavailable=()=>({phase:"unavailable"}),socialCancelled=s=>s.cancelled,denyBrowser=()=>{};'+worker.slice(a,b)+';return run;')({accountRuntime:runtime},pref);
 return {run,get preference(){return preference;},get writes(){return writes;}};
};
const id=randomUUID(),origin='https://api.erafield.net',provider='https://dojiwnpjggufhpimpzmz.supabase.co',key='sb_publishable_fixture',token='synthetic.refresh.0';
const headers={'Cache-Control':'no-store'},j=(body,status=200)=>Response.json(body,{status,headers});
const gate=()=>{let entered,release;const waiting=new Promise(r=>entered=r),hold=new Promise(r=>release=r);return {waiting,release,async pause(){entered();await hold;}};};
function fixture({initial=null,holdTake=null,holdClear=null,holdReplace=null,holdWire=null,holdProfile=null,clearFails=false,oldCredential=false,takeFails=false,replaceOutcomeUnknown=false,replaceFalse=false,preDispatchRestore=false,socialFixture=false}={}){
 let stored=initial,authSession=null,notify,opts,rotate=false,serial=0,mode='ok',closed=false,clearGate=null,failClear=clearFails,sessionHold=null,trace=[];
 const counts={};const bump=k=>counts[k]=(counts[k]??0)+1;
 const credential=()=>({access_token:'fixture.access.t'+serial,refresh_token:'fixture-refresh-'+serial,expires_at:Math.floor(Date.now()/1000)+3600});
 const vault={
  async take(){bump('take');if(holdTake)await holdTake.pause();if(takeFails)throw Error('synthetic decrypt unavailable');const r=stored;stored=null;return r;},
  async clear(){bump('clear');if(clearGate)await clearGate.pause();else if(holdClear)await holdClear.pause();if(failClear==='throw')throw Error('synthetic clear failed');if(failClear==='after-unlink'){stored=null;throw Error('synthetic final absence proof failed');}if(failClear)return false;stored=null;trace.push('absence-confirmed');return true;},
  async replace(v){bump('replace');if(holdReplace)await holdReplace.pause();stored=v;trace.push('rename');if(replaceOutcomeUnknown)throw Error('synthetic post-rename confirmation failure');if(replaceFalse)return false;return true;}
 };
 const auth={
  async signInWithPassword(){bump("password");authSession=credential();notify('SIGNED_IN',authSession);return {data:{session:authSession}};},
  async getSession(){bump('sdk');if(rotate){rotate=false;try{await auth.refreshSession({refresh_token:authSession.refresh_token});}catch{} }return {data:{session:authSession}};},
  async refreshSession(){bump('refresh');if(preDispatchRestore){preDispatchRestore=false;return {error:{code:'synthetic_predispatch'},data:{session:null}};}const req=()=>opts.global.fetch(provider+'/auth/v1/token?grant_type=refresh_token',{method:'POST',body:JSON.stringify({refresh_token:authSession?.refresh_token??'fixture-refresh-0'})});
   const r=await req();if(r.status!==200)return {error:{code:'unexpected_failure'},data:{session:null}};
   if(!oldCredential){serial++;authSession=credential();notify('TOKEN_REFRESHED',authSession);}
   return {data:{session:authSession}};
  },
  async signOut(){bump('logout');await opts.global.fetch(provider+'/auth/v1/logout?scope=local',{method:'POST'});authSession=null;notify('SIGNED_OUT');return {error:null};},
  async signUp(){throw Error('not admitted');},async verifyOtp(){throw Error('not admitted');},
  onAuthStateChange(fn){notify=fn;fn('INITIAL_SESSION');return {data:{subscription:{unsubscribe(){closed=true;}}}};}
 };
 const x=createAlphaPlayerSessionRuntime({origin,publishableKey:key,productionAccounts:true,accountManagement:true,sessionVault:vault,...(socialFixture?{socialFactory:()=>({async start(){authSession=credential();return {phase:'signed_in_unverified'};},async getSession(){return {data:{session:authSession}};},async signOut(){authSession=null;return {phase:'signed_out'};},async cancel(){bump('social.cancel');return {phase:'unavailable'};},dispose(){}})}:{}),createClient(_u,_k,o){opts=o;return {auth};},async fetchImpl(r){
  const u=new URL(r.url);bump(u.pathname);
  if(u.origin===provider&&u.pathname==='/auth/v1/token'){trace.push('refresh-admission');assert.equal(stored,null,'consume before dispatch');if(holdWire)await holdWire.pause();return j({},200);}
  if(u.pathname==='/auth/v1/logout')return new Response(null,{status:204});
  if(u.pathname==='/v1/me/session'){if(sessionHold){const g=sessionHold;sessionHold=null;await g.pause();if(!socialFixture)return j({},503);}return mode==='offline'?j({},503):mode==='invalid'?j({},401):j({schemaVersion:1,accountId:id,emailVerified:true,profileComplete:true,mfaSatisfied:false});}
  if(u.pathname==='/v1/me/profile'){if(holdProfile)await holdProfile.pause();return j({schemaVersion:1,phase:'complete',username:'Fixture_Player'});}
  if(u.pathname==='/v1/me/account')return j({schemaVersion:1,accountId:id,username:'Fixture_Player',nextRenameEpoch:null,linkedProviders:['google'],mfaSatisfied:false});
  throw Error('unexpected fixture route');
 }});
 return {x,counts,get stored(){return stored;},rotate(){rotate=true;},setClearGate(g){clearGate=g;},failClear(kind=true){failClear=kind;},offline(){mode='offline';},online(){mode='ok';},invalid(){mode='invalid';},holdNextSession(g){sessionHold=g;},trace,closed:()=>closed};
}

const input=["fixture@example.invalid","Fixture!1","fixture-captcha"];
const phase=phase=>({phase});
test("checked and unchecked chosen native password settle exactly once, including previous opt-out",async()=>{
 for(const [prior,remember] of [[false,true],[true,false],[true,true]]){
  const f=fixture();try{
   await f.x.initializePersistence({rememberOnFutureSignIn:prior});const w=bind(f.x,prior),initialClear=f.counts.clear??0;
   const r=await w.run(1,"signInChosen",[...input,remember]);
   assert.deepEqual(r,phase("signed_in_unverified"));assert.equal(w.preference,remember);assert.equal(w.writes,1);
   assert.equal(f.x.getLifecycleSnapshot().phase,"verified");assert.equal(f.counts.sdk,1);assert.equal(f.counts["/v1/me/session"],1);assert.equal(f.counts["/v1/me/profile"],1);
   assert.equal(f.counts.clear-initialClear,1);assert.equal(f.counts.replace??0,remember?1:0);assert.equal(Boolean(f.stored),remember);
  }finally{await f.x.dispose();}
 }
});
test("competing native choice cannot write preference while trusted owner clears old credential",async()=>{
 const f=fixture(),g=gate();let first;try{
  await f.x.initializePersistence({rememberOnFutureSignIn:true});const w=bind(f.x,true);f.setClearGate(g);first=w.run(1,"signInChosen",[...input,false]);await g.waiting;
  assert.deepEqual(await w.run(2,"signInChosen",[...input,true]),phase("busy"));assert.equal(w.writes,0);assert.equal(f.counts.password,undefined);g.release();
  assert.deepEqual(await first,phase("signed_in_unverified"));assert.equal(w.preference,false);assert.equal(f.stored,null);assert.equal(f.counts.replace,undefined);
 }finally{g.release();if(first)await first;await f.x.dispose();}
});
test("actual credential dialog + native chosen owner avoids all redundant canonical reads and persistence",async()=>{
 const f=fixture();try{
  await f.x.initializePersistence({rememberOnFutureSignIn:false});const w=bind(f.x,false),runtime={...f.x,getRememberPreference:async()=>({phase:"known",remember:false}),signInChosen:(...args)=>w.run(1,"signInChosen",args),finishChosenSignIn:()=>w.run(2,"finishChosenSignIn",[])};
  const d=createAccountLifecycleActions({runtime,acquireChallenge:async()=>({phase:"solved",token:input[2]}),validateNewPassword:()=>true});
  assert.equal((await d.dispatch("init",{})).screen,"sign_in");const start=f.counts.clear??0;const r=await d.dispatch("sign_in",{email:input[0],password:input[1],remember:true});
  assert.deepEqual(r,{phase:"signed_in_unverified",screen:"finished"});assert.equal(f.x.getLifecycleSnapshot().phase,"verified");assert.equal(f.counts.sdk,1);assert.equal(f.counts["/v1/me/session"],1);assert.equal(f.counts["/v1/me/profile"],1);assert.equal(f.counts.replace,1);assert.equal(f.counts.clear-start,1);assert.equal(w.preference,true);assert.ok(f.stored);await d.close();
 }finally{await f.x.dispose();}
});
test("cancel during canonical linking through exact native worker bodies prevents late identity or remembered write",async()=>{
 const f=fixture({socialFixture:true}),g=gate();let pending;try{
  await f.x.initializePersistence({rememberOnFutureSignIn:true});const w=bind(f.x,true);f.holdNextSession(g);
  pending=w.run(1,"signInSocialChosen",["google",true]);await g.waiting;assert.equal((await w.run(2,"cancelSocial",[])).phase,"revocation_unconfirmed");g.release();
  const outcome=await pending;assert.equal(outcome.phase,"cancelled");assert.equal(f.x.getLifecycleSnapshot().phase,"signed_out");assert.equal(f.stored,null);assert.equal(f.counts.replace,undefined);assert.equal(w.writes,0);
 }finally{g.release();if(pending)await pending;await f.x.dispose();}
});