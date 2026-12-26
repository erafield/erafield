import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAlphaPlayerSessionRuntime} from '../client/alphaPlayerSessionRuntime.mjs';
import {encodeRememberedSession} from '../client/rememberedSessionRecord.mjs';
const id=randomUUID(),origin='https://api.erafield.net',provider='https://dojiwnpjggufhpimpzmz.supabase.co',key='sb_publishable_fixture',token='synthetic.refresh.0';
const headers={'Cache-Control':'no-store'},j=(body,status=200)=>Response.json(body,{status,headers});
const gate=()=>{let entered,release;const waiting=new Promise(r=>entered=r),hold=new Promise(r=>release=r);return {waiting,release,async pause(){entered();await hold;}};};
function fixture({initial=null,holdTake=null,holdClear=null,holdReplace=null,holdWire=null,holdProfile=null,clearFails=false,oldCredential=false,takeFails=false,replaceOutcomeUnknown=false,replaceFalse=false,preDispatchRestore=false,socialFixture=false,holdProvider=null,holdLink=null,holdLogout=null,holdProfileRead=null,holdReplaceAt=null,providerCancelPhase="cancelled",logoutPhase="signed_out",onboarding=false,contentRequest=null}={}){
 let stored=initial,authSession=null,notify,opts,rotate=false,serial=0,mode='ok',closed=false,clearGate=null,failClear=clearFails,sessionHold=null,trace=[],profileCreated=!onboarding,providerCancelled=false;
 const counts={};const bump=k=>counts[k]=(counts[k]??0)+1;
 const credential=()=>({access_token:'fixture.access.t'+serial,refresh_token:'fixture-refresh-'+serial,expires_at:Math.floor(Date.now()/1000)+3600});
 const vault={
  async take(){bump('take');if(holdTake)await holdTake.pause();if(takeFails)throw Error('synthetic decrypt unavailable');const r=stored;stored=null;return r;},
  async clear(){bump('clear');if(clearGate)await clearGate.pause();else if(holdClear)await holdClear.pause();if(failClear==='throw')throw Error('synthetic clear failed');if(failClear==='after-unlink'){stored=null;throw Error('synthetic final absence proof failed');}if(failClear)return false;stored=null;trace.push('absence-confirmed');return true;},
  async replace(v){bump('replace');if(holdReplace)await holdReplace.pause();if(holdReplaceAt)await holdReplaceAt.pause();stored=v;trace.push('rename');if(replaceOutcomeUnknown)throw Error('synthetic post-rename confirmation failure');if(replaceFalse)return false;return true;}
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
 const x=createAlphaPlayerSessionRuntime({origin,publishableKey:key,productionAccounts:true,accountManagement:true,sessionVault:vault,contentRequest,...(socialFixture?{socialFactory:()=>({
 async start(){bump('social.start');if(holdProvider)await holdProvider.pause();if(providerCancelled&&providerCancelPhase==='cancelled')return {phase:'cancelled'};authSession=credential();return {phase:'signed_in_unverified'};},
 async getSession(){bump('social.sdk');return {data:{session:authSession}};},
 async signOut(){bump('social.logout');if(holdLogout)await holdLogout.pause();if(logoutPhase==='signed_out')authSession=null;return {phase:logoutPhase};},
 async cancel(){bump('social.cancel');providerCancelled=true;holdProvider?.release();return {phase:providerCancelPhase};},dispose(){}
 })}:{}),createClient(_u,_k,o){opts=o;return {auth};},async fetchImpl(r){
  const u=new URL(r.url);bump(u.pathname);
  if(u.origin===provider&&u.pathname==='/auth/v1/token'){trace.push('refresh-admission');assert.equal(stored,null,'consume before dispatch');if(holdWire)await holdWire.pause();return j({},200);}
  if(u.pathname==='/auth/v1/logout')return new Response(null,{status:204});
  if(u.pathname==='/v1/me/session'){if(holdLink&&counts['/v1/me/session']===1)await holdLink.pause();if(!profileCreated)return j({},401);if(sessionHold){const g=sessionHold;sessionHold=null;await g.pause();if(!socialFixture)return j({},503);}return mode==='offline'?j({},503):mode==='invalid'?j({},401):j({schemaVersion:1,accountId:id,emailVerified:true,profileComplete:true,mfaSatisfied:false});}
  if(u.pathname==='/v1/me/profile'){if(holdProfile)await holdProfile.pause();if(holdProfileRead)await holdProfileRead.pause();if(r.method==='POST'){profileCreated=true;return j({schemaVersion:1,phase:'complete',username:'Fixture_Player'});}return profileCreated?j({schemaVersion:1,phase:'complete',username:'Fixture_Player'}):j({schemaVersion:1,phase:'profile_required'});}
  if(u.pathname==='/v1/me/account')return j({schemaVersion:1,accountId:id,username:'Fixture_Player',nextRenameEpoch:null,linkedProviders:['google'],mfaSatisfied:false});
  throw Error('unexpected fixture route');
 }});
 return {x,counts,get stored(){return stored;},rotate(){rotate=true;},setClearGate(g){clearGate=g;},failClear(kind=true){failClear=kind;},offline(){mode='offline';},online(){mode='ok';},invalid(){mode='invalid';},holdNextSession(g){sessionHold=g;},trace,closed:()=>closed};
}
const saved=()=>encodeRememberedSession({accountId:id,refreshToken:'fixture-refresh-0'});
const signin=x=>x.signIn('fixture@example.invalid','Fixture!1','fixture-captcha');
async function established(f){await f.x.initializePersistence({rememberOnFutureSignIn:true});await signin(f.x);await f.x.reconcilePresentation('user_check');assert.equal(f.x.getLifecycleSnapshot().phase,'verified');}


const chosen=(x,remember)=>x.signInChosen('fixture@example.invalid','Fixture!1','fixture-captcha',remember);
const initialized=async(f,remember=true)=>{await f.x.initializePersistence({rememberOnFutureSignIn:remember});};
const assertNoIdentity=x=>{const s=x.getLifecycleSnapshot();assert.notEqual(s.phase,'verified');assert.equal(s.account,null);assert.equal(s.username,null);};
test('INT-02: checked choice after prior opt-out commits canonical remembered session in one operation',async()=>{
 const f=fixture();try{await initialized(f,false);const r=await chosen(f.x,true);assert.equal(r.phase,'signed_in_unverified');assert.equal(f.x.getLifecycleSnapshot().phase,'verified');assert.equal(f.x.getLifecycleSnapshot().persistence,'remembered');assert(f.stored);assert.equal(f.counts.sdk,1);assert.equal(f.counts['/v1/me/session'],1);assert.equal(f.counts['/v1/me/profile'],1);assert.equal(f.counts.replace,1);}finally{await f.x.dispose();}
});
test('unchecked chosen sign-in cannot inherit true rememberDefault; future legacy sign-in stays session only',async()=>{
 const f=fixture();try{await initialized(f,true);assert.equal((await chosen(f.x,false)).phase,'signed_in_unverified');assert.equal(f.stored,null);assert.equal(f.counts.replace,undefined);assert.equal(f.x.getLifecycleSnapshot().persistence,'opted_out');assert.equal((await f.x.signOut()).phase,'signed_out');await signin(f.x);await f.x.reconcilePresentation('user_check');assert.equal(f.stored,null);}finally{await f.x.dispose();}
});
test('chosen input rejected before setting intent; busy chosen call cannot override admitted intent',async()=>{
 const f=fixture(),g=gate();let first;try{await initialized(f,false);assert.equal((await f.x.signInChosen('bad','Fixture!1','fixture-captcha',true)).phase,'invalid_input');f.setClearGate(g);first=chosen(f.x,false);await g.waiting;assert.equal((await chosen(f.x,true)).phase,'busy');g.release();assert.equal((await first).phase,'signed_in_unverified');assert.equal(f.stored,null);assert.equal(f.counts.password,1);}finally{g.release();if(first)await first;await f.x.dispose();}
});
test('INT-04: chosen social existing-account link proof reused, one SDK/session/profile and one vault write',async()=>{
 const f=fixture({socialFixture:true});try{await initialized(f,false);assert.equal((await f.x.signInSocialChosen('google',true)).phase,'signed_in_unverified');assert.equal(f.x.getLifecycleSnapshot().phase,'verified');assert.equal(f.counts['social.sdk'],1);assert.equal(f.counts['/v1/me/session'],1);assert.equal(f.counts['/v1/me/profile'],1);assert.equal(f.counts.replace,1);assert(f.stored);assert.equal((await f.x.finishChosenSignIn()).phase,'unavailable');}finally{await f.x.dispose();}
});
test('chosen completion does not grant later operation authority; account status still performs fresh verification',async()=>{
 const f=fixture();try{await initialized(f,true);assert.equal((await chosen(f.x,true)).phase,'signed_in_unverified');const n=f.counts['/v1/me/session'];f.offline();assert.notEqual((await f.x.accountStatus()).phase,'complete');assert.equal(f.counts['/v1/me/session'],n+1);assert.equal(f.counts['/v1/me/account'],undefined);assert.equal(f.x.getLifecycleSnapshot().phase,'reconnecting');assert(f.stored);}finally{await f.x.dispose();}
});
test('requested remember failure is session-only, never reports remembered or retries the write',async()=>{
 const f=fixture({replaceOutcomeUnknown:true});try{await initialized(f,false);assert.equal((await chosen(f.x,true)).phase,'signed_in_session_only');assert.equal(f.x.getLifecycleSnapshot().phase,'verified');assert.equal(f.x.getLifecycleSnapshot().persistence,'unavailable');assert.equal(f.counts.replace,1);assert.equal((await f.x.finishChosenSignIn()).phase,'unavailable');}finally{await f.x.dispose();}
});
test('explicit profile onboarding preserves chosen intent and finish joins same reconciliation',async()=>{
 const f=fixture({socialFixture:true,onboarding:true});try{await initialized(f,false);assert.equal((await f.x.signInSocialChosen('discord',true)).phase,'profile_required');assert.equal(f.stored,null);assert.equal(f.counts.replace,undefined);assert.equal((await f.x.completeProfile('Fixture_Player')).phase,'complete');assert.equal((await f.x.finishChosenSignIn()).phase,'signed_in_unverified');assert.equal(f.x.getLifecycleSnapshot().phase,'verified');assert(f.stored);assert.equal(f.counts.replace,1);assert.equal(f.counts['/v1/me/session'],2);assert.equal((await f.x.finishChosenSignIn()).phase,'unavailable');}finally{await f.x.dispose();}
});
test('transient chosen password verification returns profile_unconfirmed and later retries same operation',async()=>{
 const f=fixture();try{await initialized(f,true);f.offline();assert.equal((await chosen(f.x,true)).phase,'profile_unconfirmed');assertNoIdentity(f.x);assert.equal(f.stored,null);f.online();assert.equal((await f.x.finishChosenSignIn()).phase,'signed_in_unverified');assert.equal(f.x.getLifecycleSnapshot().phase,'verified');assert.equal(f.counts.password,1);assert.equal(f.counts.replace,1);}finally{await f.x.dispose();}
});
test('INT-01: cancellation during vault clear before provider start prevents any exchange',async()=>{
 const f=fixture({socialFixture:true}),g=gate();let p;try{await initialized(f,true);f.setClearGate(g);p=f.x.signInSocialChosen('google',true);await g.waiting;assert.equal((await f.x.cancelSocial()).phase,'cancelled');g.release();assert.equal((await p).phase,'cancelled');assert.equal(f.counts['social.start'],undefined);assertNoIdentity(f.x);assert.equal(f.stored,null);}finally{g.release();if(p)await p;await f.x.dispose();}
});
test('cancel during waiting browser fences provider result; known cancellation stays signed out',async()=>{
 const g=gate(),f=fixture({socialFixture:true,holdProvider:g});let p;try{await initialized(f,true);p=f.x.signInSocialChosen('google',true);await g.waiting;assert.equal((await f.x.cancelSocial()).phase,'cancelled');assert.equal((await p).phase,'cancelled');assert.equal(f.x.getLifecycleSnapshot().phase,'signed_out');assert.equal(f.counts['/v1/me/session'],undefined);assert.equal(f.stored,null);}finally{g.release();if(p)await p;await f.x.dispose();}
});
test('exchange may issue session despite cancellation: no linking/remembering; explicit revoke result only',async()=>{
 const g=gate(),f=fixture({socialFixture:true,holdProvider:g,providerCancelPhase:'revocation_unconfirmed',logoutPhase:'revocation_unconfirmed'});let p;try{await initialized(f,true);p=f.x.signInSocialChosen('google',true);await g.waiting;assert.equal((await f.x.cancelSocial()).phase,'revocation_unconfirmed');assert.equal((await p).phase,'revocation_unconfirmed');assertNoIdentity(f.x);assert.equal(f.counts['/v1/me/session'],undefined);assert.equal(f.counts['social.logout'],1);assert.equal(f.stored,null);assert.equal((await chosen(f.x,true)).phase,'unavailable');}finally{g.release();if(p)await p;await f.x.dispose();}
});
test('cancel during canonical linking denies late success, confirmed existing revoke clears session',async()=>{
 const g=gate(),f=fixture({socialFixture:true,holdLink:g});let p;try{await initialized(f,true);p=f.x.signInSocialChosen('google',true);await g.waiting;assert.equal((await f.x.cancelSocial()).phase,'revocation_unconfirmed');assertNoIdentity(f.x);g.release();assert.equal((await p).phase,'cancelled');assert.equal(f.x.getLifecycleSnapshot().phase,'signed_out');assert.equal(f.counts['social.logout'],1);assert.equal(f.counts.replace,undefined);assert.equal(f.stored,null);await f.x.reconcilePresentation('user_check');assertNoIdentity(f.x);}finally{g.release();if(p)await p;await f.x.dispose();}
});
test('cancel after canonical linking during profile response cannot publish identity or persist',async()=>{
 const g=gate(),f=fixture({socialFixture:true,holdProfileRead:g});let p;try{await initialized(f,true);p=f.x.signInSocialChosen('google',true);await g.waiting;assert.equal((await f.x.cancelSocial()).phase,'revocation_unconfirmed');g.release();assert.equal((await p).phase,'cancelled');assertNoIdentity(f.x);assert.equal(f.counts.replace,undefined);assert.equal(f.stored,null);}finally{g.release();if(p)await p;await f.x.dispose();}
});
test('cancel while encrypted replacement in flight cannot resurrect remembered credential',async()=>{
 const g=gate(),f=fixture({socialFixture:true,holdReplaceAt:g});let p;try{await initialized(f,true);p=f.x.signInSocialChosen('google',true);await g.waiting;assert.equal((await f.x.cancelSocial()).phase,'revocation_unconfirmed');assertNoIdentity(f.x);g.release();assert.equal((await p).phase,'cancelled');assert.equal(f.counts.replace,1);assert.equal(f.stored,null);assertNoIdentity(f.x);}finally{g.release();if(p)await p;await f.x.dispose();}
});
test('cancelled partially committed write plus failed clear cannot claim definitive cancellation',async()=>{
 const g=gate(),f=fixture({socialFixture:true,holdReplaceAt:g,replaceOutcomeUnknown:true});let p;try{await initialized(f,true);p=f.x.signInSocialChosen('google',true);await g.waiting;await f.x.cancelSocial();f.failClear('throw');g.release();assert.equal((await p).phase,'revocation_unconfirmed');assertNoIdentity(f.x);assert.equal(f.x.getLifecycleSnapshot().persistence,'unavailable');assert.equal((await chosen(f.x,true)).phase,'unavailable');}finally{g.release();if(p)await p;await f.x.dispose();}
});
test('cancel after completed chosen operation cannot implicitly revoke committed sign-in',async()=>{
 const f=fixture({socialFixture:true});try{await initialized(f,true);assert.equal((await f.x.signInSocialChosen('google',true)).phase,'signed_in_unverified');assert.equal((await f.x.cancelSocial()).phase,'unavailable');assert.equal(f.x.getLifecycleSnapshot().phase,'verified');assert(f.stored);assert.equal(f.counts['social.logout'],undefined);}finally{await f.x.dispose();}
});
test('legacy social cancellation during canonical linking also fences late success',async()=>{
 const g=gate(),f=fixture({socialFixture:true,holdLink:g});let p;try{await initialized(f,true);p=f.x.signInSocial('google');await g.waiting;assert.equal((await f.x.cancelSocial()).phase,'revocation_unconfirmed');g.release();assert.equal((await p).phase,'cancelled');assertNoIdentity(f.x);assert.equal(f.stored,null);}finally{g.release();if(p)await p;await f.x.dispose();}
});
test('dispose during chosen linking cannot publish a successful result or write credential',async()=>{
 const g=gate(),f=fixture({socialFixture:true,holdLink:g});let p;try{await initialized(f,true);p=f.x.signInSocialChosen('google',true);await g.waiting;await f.x.dispose();g.release();assert.notEqual((await p).phase,'signed_in_unverified');assertNoIdentity(f.x);assert.equal(f.stored,null);}finally{g.release();if(p)await p;await f.x.dispose();}
});

test('chosen settlement keeps public authority and competing explicit remember/profile actions fenced',async()=>{
 const g=gate(),f=fixture({socialFixture:true,holdProfileRead:g});let p;try{await initialized(f,true);p=f.x.signInSocialChosen('google',true);await g.waiting;
  assert.equal(f.x.sessionClient.getState().phase,'unavailable');assert.equal((await f.x.sessionClient.verify()).phase,'unavailable');assert.equal((await f.x.rememberSession()).phase,'busy');assert.equal((await f.x.forgetRememberedSession()).phase,'busy');assert.equal((await f.x.profileStatus()).phase,'busy');assert.equal((await f.x.accountStatus()).phase,'busy');assert.equal((await f.x.signOut()).phase,'busy');
  g.release();assert.equal((await p).phase,'signed_in_unverified');assert.equal(f.counts['/v1/me/session'],1);assert.equal(f.counts['/v1/me/profile'],1);assert.equal(f.counts.replace,1);assert.equal(f.x.sessionClient.getState().phase,'verified');
 }finally{g.release();if(p)await p;await f.x.dispose();}
});
test('cancel then worker disposal drains durable cleanup even before pending response settles',async()=>{
 const g=gate(),f=fixture({socialFixture:true,holdReplaceAt:g});let p;try{await initialized(f,true);p=f.x.signInSocialChosen('google',true);await g.waiting;
  await f.x.cancelSocial();const drain=f.x.dispose();g.release();await drain;assert.equal(f.stored,null);assert.notEqual((await p).phase,'signed_in_unverified');assertNoIdentity(f.x);
 }finally{g.release();if(p)await p;await f.x.dispose();}
});

test('cancel during already-dispatched canonical-rejection revocation does not replay logout',async()=>{
 for(const logoutPhase of ['signed_out','revocation_unconfirmed']){
  const g=gate(),f=fixture({socialFixture:true,holdLogout:g,logoutPhase});let p;try{await initialized(f,true);f.invalid();p=f.x.signInSocialChosen('google',true);await g.waiting;assert.equal((await f.x.cancelSocial()).phase,'revocation_unconfirmed');g.release();assert.equal((await p).phase,logoutPhase==='signed_out'?'cancelled':'revocation_unconfirmed');assert.equal(f.counts['social.logout'],1);assertNoIdentity(f.x);assert.equal(f.stored,null);}finally{g.release();if(p)await p;await f.x.dispose();}
 }
});

test('Workshop writer cannot use canonical session while chosen profile or credential write is unsettled',async()=>{
 const pending=gate();let dispatches=0;const f=fixture({holdReplaceAt:pending,contentRequest:async()=>{dispatches++;return j({});}}),x=f.x;
 const meta={requestId:randomUUID(),scenarioId:null,expectedVersionId:null,title:'Synthetic QA',sha256:'a'.repeat(64),bytes:1,categories:['historical'],tags:[],profileId:randomUUID(),localScenarioId:'fixture',nativeSourceId:randomUUID(),reviewId:randomUUID(),localProjectionSha256:'b'.repeat(64),licenseDeclarationSha256:'c'.repeat(64),licenseNoticeSha256:'d'.repeat(64),submissionEvidenceSha256:'e'.repeat(64)};
 const intent=x.contentWriter.prepare('workshop',id,meta);
 let signIn;try{
  await initialized(f,false);signIn=chosen(x,true);await pending.waiting;
  assert.equal((await x.contentWriter.reserve(intent)).phase,'sign_in_required');assert.equal(dispatches,0);
  pending.release();assert.equal((await signIn).phase,'signed_in_unverified');
  assert.equal(x.getLifecycleSnapshot().account.accountId,id);
 }finally{pending.release();if(signIn)await signIn;await x.dispose();}
});
