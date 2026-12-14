import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAlphaPlayerSessionRuntime} from '../client/alphaPlayerSessionRuntime.mjs';
import {encodeRememberedSession} from '../client/rememberedSessionRecord.mjs';
const id=randomUUID(),origin='https://api.erafield.net',provider='https://dojiwnpjggufhpimpzmz.supabase.co',key='sb_publishable_fixture',token='synthetic.refresh.0';
const headers={'Cache-Control':'no-store'},j=(body,status=200)=>Response.json(body,{status,headers});
const gate=()=>{let entered,release;const waiting=new Promise(r=>entered=r),hold=new Promise(r=>release=r);return {waiting,release,async pause(){entered();await hold;}};};
function fixture({initial=null,holdTake=null,holdClear=null,holdReplace=null,holdWire=null,holdProfile=null,clearFails=false,oldCredential=false,takeFails=false,replaceOutcomeUnknown=false,replaceFalse=false,preDispatchRestore=false,socialFixture=false,holdProvider=null,holdLink=null,holdLogout=null,holdProfileRead=null,holdReplaceAt=null,providerCancelPhase="cancelled",logoutPhase="signed_out",onboarding=false,denyPasswordOnce=false,accountOverride=null}={}){
 let stored=initial,authSession=null,notify,opts,rotate=false,serial=0,mode='ok',closed=false,clearGate=null,failClear=clearFails,sessionHold=null,trace=[],profileCreated=!onboarding,providerCancelled=false;
 const counts={};const bump=k=>counts[k]=(counts[k]??0)+1;
 const credential=()=>({access_token:'fixture.access.t'+serial,refresh_token:'fixture-refresh-'+serial,expires_at:Math.floor(Date.now()/1000)+3600});
 const vault={
  async take(){bump('take');if(holdTake)await holdTake.pause();if(takeFails)throw Error('synthetic decrypt unavailable');const r=stored;stored=null;return r;},
  async clear(){bump('clear');if(clearGate)await clearGate.pause();else if(holdClear)await holdClear.pause();if(failClear==='throw')throw Error('synthetic clear failed');if(failClear==='after-unlink'){stored=null;throw Error('synthetic final absence proof failed');}if(failClear)return false;stored=null;trace.push('absence-confirmed');return true;},
  async replace(v){bump('replace');if(holdReplace)await holdReplace.pause();if(holdReplaceAt)await holdReplaceAt.pause();stored=v;trace.push('rename');if(replaceOutcomeUnknown)throw Error('synthetic post-rename confirmation failure');if(replaceFalse)return false;return true;}
 };
 const auth={
  async signInWithPassword(){bump("password");if(denyPasswordOnce){denyPasswordOnce=false;return {error:{code:"invalid_credentials"},data:{session:null}};}authSession=credential();notify('SIGNED_IN',authSession);return {data:{session:authSession}};},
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
 const x=createAlphaPlayerSessionRuntime({origin,publishableKey:key,productionAccounts:true,accountManagement:true,sessionVault:vault,...(socialFixture?{socialFactory:()=>({
 async start(){bump('social.start');if(holdProvider)await holdProvider.pause();if(providerCancelled&&providerCancelPhase==='cancelled')return {phase:'cancelled'};authSession=credential();return {phase:'signed_in_unverified'};},
 async getSession(){bump('social.sdk');return {data:{session:authSession}};},
 async signOut(){bump('social.logout');if(holdLogout)await holdLogout.pause();if(logoutPhase==='signed_out')authSession=null;return {phase:logoutPhase};},
 async cancel(){bump('social.cancel');providerCancelled=true;holdProvider?.release();return {phase:providerCancelPhase};},dispose(){}
 })}:{}),createClient(_u,_k,o){opts=o;return {auth};},async fetchImpl(r){
  const u=new URL(r.url);bump(u.pathname);
  if(u.origin===provider&&u.pathname==='/auth/v1/token'){trace.push('refresh-admission');assert.equal(stored,null,'consume before dispatch');if(holdWire)await holdWire.pause();return j({},200);}
  if(u.pathname==='/auth/v1/logout')return new Response(null,{status:204});
  if(u.pathname==='/v1/me/session'){if(holdLink&&counts['/v1/me/session']===1)await holdLink.pause();if(!profileCreated)return j({},401);if(sessionHold){const g=sessionHold;sessionHold=null;await g.pause();if(!socialFixture)return j({},503);}return mode==='offline'?j({},503):mode==='invalid'?j({},401):j({schemaVersion:1,accountId:accountOverride??id,emailVerified:true,profileComplete:true,mfaSatisfied:false});}
  if(u.pathname==='/v1/me/profile'){if(holdProfile)await holdProfile.pause();if(holdProfileRead)await holdProfileRead.pause();if(r.method==='POST'){profileCreated=true;return j({schemaVersion:1,phase:'complete',username:'Fixture_Player'});}return profileCreated?j({schemaVersion:1,phase:'complete',username:'Fixture_Player'}):j({schemaVersion:1,phase:'profile_required'});}
  if(u.pathname==='/v1/me/account')return j({schemaVersion:1,accountId:id,username:'Fixture_Player',nextRenameEpoch:null,linkedProviders:['google'],mfaSatisfied:false});
  throw Error('unexpected fixture route');
 }});
 return {x,counts,get stored(){return stored;},rotate(){rotate=true;},setClearGate(g){clearGate=g;},failClear(kind=true){failClear=kind;},offline(){mode='offline';},online(){mode='ok';},invalid(){mode='invalid';},holdNextSession(g){sessionHold=g;},switchAccount(v){accountOverride=v;},trace,closed:()=>closed};
}
const saved=()=>encodeRememberedSession({accountId:id,refreshToken:'fixture-refresh-0'});
const signin=x=>x.signIn('fixture@example.invalid','Fixture!1','fixture-captcha');
async function established(f){await f.x.initializePersistence({rememberOnFutureSignIn:true});await signin(f.x);await f.x.reconcilePresentation('user_check');assert.equal(f.x.getLifecycleSnapshot().phase,'verified');}


const chosen=(x,remember)=>x.signInChosen('fixture@example.invalid','Fixture!1','fixture-captcha',remember);
const initialized=async(f,remember=true)=>{await f.x.initializePersistence({rememberOnFutureSignIn:remember});};
const assertNoIdentity=x=>{const s=x.getLifecycleSnapshot();assert.notEqual(s.phase,'verified');assert.equal(s.account,null);assert.equal(s.username,null);};


test('terminal canonical rejection after provider success cannot return accepted continuation',async()=>{
 const f=fixture();try{await initialized(f,false);f.invalid();assert.equal((await chosen(f.x,true)).phase,'session_invalid');assert.equal(f.x.getLifecycleSnapshot().phase,'session_invalid');assert.equal(f.stored,null);assert.equal((await f.x.finishChosenSignIn()).phase,'unavailable');}finally{await f.x.dispose();}
});
test('rejected preference intent does not mutate prior runtime default',async()=>{
 const f=fixture({denyPasswordOnce:true});try{await initialized(f,true);assert.equal((await chosen(f.x,false)).phase,'sign_in_denied');assert.equal(f.x.getLifecycleSnapshot().persistence,'session_only');await signin(f.x);await f.x.reconcilePresentation('user_check');assert(f.stored);assert.equal(f.counts.replace,1);}finally{await f.x.dispose();}
});
test('explicit unchecked storage failure keeps opt-out intent without falsely claiming deletion',async()=>{
 const f=fixture();try{await initialized(f,true);f.failClear('throw');assert.equal((await chosen(f.x,false)).phase,'storage_unavailable');assert.equal(f.x.getLifecycleSnapshot().persistence,'unavailable');assert.equal(f.counts.password,undefined);}finally{await f.x.dispose();}
});
test('native cancellation marker before admission prevents provider work and vault mutation',async()=>{
 const f=fixture({socialFixture:true});try{await initialized(f,true);const clears=f.counts.clear;assert.equal((await f.x.signInSocialChosen('google',false,()=>true)).phase,'cancelled');assert.equal(f.counts.clear,clears);assert.equal(f.counts['social.start'],undefined);assert.equal(f.x.getLifecycleSnapshot().persistence,'session_only');}finally{await f.x.dispose();}
});
test('native cancellation marker after exchange before linking response returns fences identity and preference',async()=>{
 const g=gate(),f=fixture({socialFixture:true,holdLink:g});const flag=new Int32Array(new SharedArrayBuffer(4));let p;try{await initialized(f,false);p=f.x.signInSocialChosen('google',true,()=>Atomics.load(flag,0)===1);await g.waiting;Atomics.store(flag,0,1);g.release();assert.equal((await p).phase,'cancelled');assertNoIdentity(f.x);assert.equal(f.counts.replace,undefined);assert.equal(f.counts['social.logout'],1);assert.equal(f.stored,null);assert.equal(f.x.getLifecycleSnapshot().persistence,'opted_out');}finally{g.release();if(p)await p;await f.x.dispose();}
});
test('native marker during in-flight write cannot resurrect durable credential',async()=>{
 const g=gate(),f=fixture({socialFixture:true,holdReplaceAt:g});let cancel=false,p;try{await initialized(f,false);p=f.x.signInSocialChosen('discord',true,()=>cancel);await g.waiting;cancel=true;g.release();assert.equal((await p).phase,'cancelled');assertNoIdentity(f.x);assert.equal(f.counts.replace,1);assert.equal(f.stored,null);assert.equal(f.counts['social.logout'],1);}finally{g.release();if(p)await p;await f.x.dispose();}
});
test('native marker failed or nonboolean observation fails closed, no provider work',async()=>{
 for(const marker of [()=>{throw Error('fixture marker failure');},()=>Promise.resolve(false),()=>undefined]){
  const f=fixture({socialFixture:true});try{await initialized(f,true);assert.equal((await f.x.signInSocialChosen('google',true,marker)).phase,'cancelled');assert.equal(f.counts['social.start'],undefined);}finally{await f.x.dispose();}
 }
});
test('current canonical account mismatch after settled sign-in cannot reuse old proof or durable identity',async()=>{
 const f=fixture();try{await initialized(f,false);assert.equal((await chosen(f.x,true)).phase,'signed_in_unverified');assert(f.stored);const before=f.x.getLifecycleSnapshot();f.switchAccount(randomUUID());const r=await f.x.sessionClient.verify();assert.equal(r.phase,'unavailable');assertNoIdentity(f.x);assert(f.x.getLifecycleSnapshot().lifecycleGeneration>before.lifecycleGeneration);assert.equal(f.stored,null);assert.equal((await f.x.finishChosenSignIn()).phase,'unavailable');}finally{await f.x.dispose();}
});
test('native cancel marker after completed chosen sign-in is late and cannot implicitly revoke committed account',async()=>{
 const f=fixture({socialFixture:true});let cancel=false;try{await initialized(f,true);assert.equal((await f.x.signInSocialChosen('discord',true,()=>cancel)).phase,'signed_in_unverified');cancel=true;assert.equal((await f.x.cancelSocial()).phase,'unavailable');assert.equal(f.x.getLifecycleSnapshot().phase,'verified');assert(f.stored);assert.equal(f.counts['social.logout'],undefined);}finally{await f.x.dispose();}
});

test('settled background retry of chosen continuation is reused without redundant SDK, session, profile or vault operations',async()=>{
 const f=fixture();try{await initialized(f,false);f.offline();assert.equal((await chosen(f.x,true)).phase,'profile_unconfirmed');assert.equal(f.stored,null);f.online();await f.x.reconcilePresentation('user_check');assert.equal(f.x.getLifecycleSnapshot().phase,'verified');const before={...f.counts};assert.equal((await f.x.finishChosenSignIn()).phase,'signed_in_unverified');assert.deepEqual(f.counts,before);assert.equal(f.counts.replace,1);assert(f.stored);}finally{await f.x.dispose();}
});
test('pending chosen continuation cannot return success after sign-out and identity generation change',async()=>{
 const f=fixture();try{await initialized(f,false);f.offline();assert.equal((await chosen(f.x,true)).phase,'profile_unconfirmed');assert.equal((await f.x.signOut()).phase,'signed_out');const before={...f.counts};assert.equal((await f.x.finishChosenSignIn()).phase,'unavailable');assert.deepEqual(f.counts,before);assertNoIdentity(f.x);assert.equal(f.stored,null);}finally{await f.x.dispose();}
});
