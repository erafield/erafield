import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAlphaPlayerSessionRuntime} from '../client/alphaPlayerSessionRuntime.mjs';
import {encodeRememberedSession} from '../client/rememberedSessionRecord.mjs';
import {createAccountSessionClient} from '../client/accountSessionClient.mjs';
const id=randomUUID(),origin='https://api.erafield.net',provider='https://dojiwnpjggufhpimpzmz.supabase.co',key='sb_publishable_fixture',token='synthetic.refresh.0';
const headers={'Cache-Control':'no-store'},j=(body,status=200)=>Response.json(body,{status,headers});
const gate=()=>{let entered,release;const waiting=new Promise(r=>entered=r),hold=new Promise(r=>release=r);return {waiting,release,async pause(){entered();await hold;}};};
function fixture({initial=null,holdTake=null,holdClear=null,holdReplace=null,holdWire=null,holdProfile=null,clearFails=false,oldCredential=false,takeFails=false,replaceOutcomeUnknown=false,replaceFalse=false,preDispatchRestore=false}={}){
 let stored=initial,authSession=null,notify,opts,rotate=false,serial=0,mode='ok',closed=false,clearGate=null,failClear=clearFails,sessionHold=null,trace=[];
 const counts={};const bump=k=>counts[k]=(counts[k]??0)+1;
 const credential=()=>({access_token:'fixture.access.t'+serial,refresh_token:'fixture-refresh-'+serial,expires_at:Math.floor(Date.now()/1000)+3600});
 const vault={
  async take(){bump('take');if(holdTake)await holdTake.pause();if(takeFails)throw Error('synthetic decrypt unavailable');const r=stored;stored=null;return r;},
  async clear(){bump('clear');if(clearGate)await clearGate.pause();else if(holdClear)await holdClear.pause();if(failClear==='throw')throw Error('synthetic clear failed');if(failClear==='after-unlink'){stored=null;throw Error('synthetic final absence proof failed');}if(failClear)return false;stored=null;trace.push('absence-confirmed');return true;},
  async replace(v){bump('replace');if(holdReplace)await holdReplace.pause();stored=v;trace.push('rename');if(replaceOutcomeUnknown)throw Error('synthetic post-rename confirmation failure');if(replaceFalse)return false;return true;}
 };
 const auth={
  async signInWithPassword(){authSession=credential();notify('SIGNED_IN',authSession);return {data:{session:authSession}};},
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
 const x=createAlphaPlayerSessionRuntime({origin,publishableKey:key,productionAccounts:true,accountManagement:true,sessionVault:vault,createClient(_u,_k,o){opts=o;return {auth};},async fetchImpl(r){
  const u=new URL(r.url);bump(u.pathname);
  if(u.origin===provider&&u.pathname==='/auth/v1/token'){trace.push('refresh-admission');assert.equal(stored,null,'consume before dispatch');if(holdWire)await holdWire.pause();return j({},200);}
  if(u.pathname==='/auth/v1/logout')return new Response(null,{status:204});
  if(u.pathname==='/v1/me/session'){if(sessionHold){const g=sessionHold;sessionHold=null;await g.pause();return j({},503);}return mode==='offline'?j({},503):mode==='invalid'?j({},401):j({schemaVersion:1,accountId:id,emailVerified:true,profileComplete:true,mfaSatisfied:false});}
  if(u.pathname==='/v1/me/profile'){if(holdProfile)await holdProfile.pause();return j({schemaVersion:1,phase:'complete',username:'Fixture_Player'});}
  if(u.pathname==='/v1/me/account')return j({schemaVersion:1,accountId:id,username:'Fixture_Player',nextRenameEpoch:null,linkedProviders:['google'],mfaSatisfied:false});
  throw Error('unexpected fixture route');
 }});
 return {x,counts,get stored(){return stored;},rotate(){rotate=true;},setClearGate(g){clearGate=g;},failClear(kind=true){failClear=kind;},offline(){mode='offline';},online(){mode='ok';},invalid(){mode='invalid';},holdNextSession(g){sessionHold=g;},trace,closed:()=>closed};
}
const saved=()=>encodeRememberedSession({accountId:id,refreshToken:'fixture-refresh-0'});
const signin=x=>x.signIn('fixture@example.invalid','Fixture!1','fixture-captcha');
async function established(f){await f.x.initializePersistence({rememberOnFutureSignIn:true});await signin(f.x);await f.x.reconcilePresentation('user_check');assert.equal(f.x.getLifecycleSnapshot().phase,'verified');}
test('dispose while consuming remembered record cannot dispatch refresh after old owner is fenced',async()=>{
 const g=gate(),f=fixture({initial:saved(),holdTake:g}),p=f.x.initializePersistence({rememberOnFutureSignIn:true});await g.waiting;
 const drain=f.x.dispose();g.release();await Promise.all([p,drain]);assert.equal(f.counts['/auth/v1/token'],undefined);assert.equal(f.x.getLifecycleSnapshot().phase,'unavailable');assert(f.closed());
});
test('logout during delayed durable clear fences refresh before wire admission',async()=>{
 const f=fixture();try{await established(f);const g=gate();f.setClearGate(g);f.rotate();const p=f.x.reconcilePresentation('user_check');await g.waiting;
 const out=f.x.signOut();assert.equal(f.x.getLifecycleSnapshot().phase,'signed_out');g.release();await p;assert.equal((await out).phase,'signed_out');assert.equal(f.counts['/auth/v1/token'],undefined);assert.equal(f.stored,null);
 }finally{await f.x.dispose();}
});
test('dispose after refresh admission prevents late successful provider response from replacing credential',async()=>{
 const g=gate(),f=fixture({holdWire:g});try{await established(f);f.rotate();const p=f.x.reconcilePresentation('user_check');await g.waiting;assert.equal(f.stored,null);
 await f.x.dispose();g.release();await p;assert.equal(f.counts['/auth/v1/token'],1);assert.equal(f.counts.replace,1);assert.equal(f.stored,null);assert.equal(f.x.getLifecycleSnapshot().phase,'unavailable');
 }finally{await f.x.dispose();}
});
test('200 refresh response with unchanged returned refresh credential cannot republish old durable record',async()=>{
 const f=fixture({oldCredential:true});try{await established(f);f.rotate();await f.x.reconcilePresentation('user_check');assert.equal(f.stored,null);assert.equal(f.x.getLifecycleSnapshot().phase,'unavailable');assert.equal(f.counts['/auth/v1/token'],1);await f.x.reconcilePresentation('user_check');assert.equal(f.counts['/auth/v1/token'],1);}finally{await f.x.dispose();}
});
test('actual session response delayed across invalidation cannot return new authority to old caller',async()=>{
 const g=gate(),c=createAccountSessionClient({origin,getSession:async()=>({data:{session:{access_token:'fixture.access.token'}}}),request:async()=>{await g.pause();return j({schemaVersion:1,accountId:id,emailVerified:true,profileComplete:true,mfaSatisfied:false});}});
 const p=c.verifyFresh();await g.waiting;c.invalidate();g.release();assert.equal((await p).phase,'unavailable');assert.equal(c.getState().account,null);
});
test('late profile response after logout cannot publish username or verified snapshot',async()=>{
 const g=gate(),f=fixture({holdProfile:g});try{await f.x.initializePersistence({rememberOnFutureSignIn:true});await signin(f.x);await g.waiting;const p=f.x.reconcilePresentation('user_check');const out=await f.x.signOut();g.release();await p;assert.equal(out.phase,'signed_out');assert.equal(f.x.getLifecycleSnapshot().username,null);assert.equal(f.x.getLifecycleSnapshot().phase,'signed_out');assert.equal(f.stored,null);}finally{await f.x.dispose();}
});
test('failed fresh authorization must not authorize from an earlier presentation snapshot',async()=>{
 const f=fixture();try{await established(f);f.offline();const actual=await f.x.sessionClient.verify();assert.equal(actual.phase,'unavailable');assert.equal(actual.account,null);const details=await f.x.readPresentationDetails({force:true});assert.notEqual(details.detail.phase,'complete');assert.equal(f.counts['/v1/me/account'],undefined);}finally{await f.x.dispose();}
});
test('fresh verifier failure demotes verified presentation to non-authoritative phase',async()=>{
 const f=fixture();try{await established(f);f.offline();await f.x.sessionClient.verify();const s=f.x.getLifecycleSnapshot();assert.notEqual(s.phase,'verified','authoritative verification failed but presentation remains verified');assert.equal(s.account,null);}finally{await f.x.dispose();}
});
test('unconfirmed decrypt/take does not consume original record or dispatch refresh',async()=>{
 const original=saved(),f=fixture({initial:original,takeFails:true});
 try{await f.x.initializePersistence({rememberOnFutureSignIn:true});assert.equal(f.stored,original);assert.equal(f.counts['/auth/v1/token'],undefined);assert.equal(f.x.getLifecycleSnapshot().phase,'unavailable');}finally{await f.x.dispose();}
});
test('failed clear of confirmed remembered credential refuses rotation before dispatch',async()=>{
 const f=fixture();try{await established(f);const old=f.stored;f.failClear();f.rotate();await f.x.reconcilePresentation('user_check');assert.equal(f.stored,old);assert.equal(f.counts['/auth/v1/token'],undefined);assert.equal(f.x.getLifecycleSnapshot().phase,'unavailable');}finally{await f.x.dispose();}
});

test('uncertain post-rename replacement requires affirmative absence before rotation',async()=>{
 for(const option of [{replaceOutcomeUnknown:true},{replaceFalse:true}]){
  const f=fixture(option);try{
   await established(f);assert(f.stored);assert.equal(f.x.getLifecycleSnapshot().persistence,'unavailable');
   const clears=f.counts.clear;f.rotate();await f.x.reconcilePresentation('user_check');
   assert.equal(f.counts.clear,clears+1);assert.equal(f.counts['/auth/v1/token'],1);assert.equal(f.stored,null);
   assert.deepEqual(f.trace.slice(-3),['rename','absence-confirmed','refresh-admission']);
  }finally{await f.x.dispose();}
 }
});
test('uncertain replacement and failed clear (false, throw, post-unlink throw) deny every refresh admission',async()=>{
 for(const failure of [true,'throw','after-unlink']){
  const f=fixture({replaceOutcomeUnknown:true});try{await established(f);assert(f.stored);f.failClear(failure);f.rotate();await f.x.reconcilePresentation('user_check');
   assert.equal(f.counts['/auth/v1/token'],undefined);assert.equal(f.x.getLifecycleSnapshot().phase,'unavailable');assert.equal(f.x.getLifecycleSnapshot().persistence,'unavailable');
   await f.x.reconcilePresentation('user_check');assert.equal(f.counts['/auth/v1/token'],undefined);
  }finally{await f.x.dispose();}
 }
});
test('rotation joins an in-flight uncertain vault replacement before sending any refresh',async()=>{
 const g=gate(),f=fixture({holdReplace:g,replaceOutcomeUnknown:true});
 try{await f.x.initializePersistence({rememberOnFutureSignIn:true});await signin(f.x);await g.waiting;
  f.rotate();const p=f.x.sessionClient.verify();await new Promise(r=>setImmediate(r));assert.equal(f.counts['/auth/v1/token'],undefined);g.release();await p;await f.x.reconcilePresentation('user_check');
  assert.equal(f.counts['/auth/v1/token'],1);assert.equal(f.stored,null);assert.deepEqual(f.trace.slice(-3),['rename','absence-confirmed','refresh-admission']);
 }finally{g.release();await f.x.dispose();}
});
test('failed preservation after positively pre-dispatch restore rejection cannot trigger automatic replay',async()=>{
 const f=fixture({initial:saved(),preDispatchRestore:true,replaceOutcomeUnknown:true});
 try{await f.x.initializePersistence({rememberOnFutureSignIn:true});assert.equal(f.counts.refresh,1);assert.equal(f.counts['/auth/v1/token'],undefined);assert.equal(f.x.getLifecycleSnapshot().phase,'unavailable');
  assert.equal(f.x.getLifecycleSnapshot().persistence,'unavailable');assert(f.stored);await f.x.reconcilePresentation('user_check');assert.equal(f.counts.refresh,1);
 }finally{await f.x.dispose();}
});
test('current transient failure invalidates cached details, preserves durable record and recovers same lifecycle',async()=>{
 const f=fixture();try{await established(f);const before=f.x.getLifecycleSnapshot(),record=f.stored;
  assert.equal((await f.x.readPresentationDetails({force:true})).detail.phase,'complete');
  const accountReads=f.counts['/v1/me/account'],clears=f.counts.clear,writes=f.counts.replace,sessionReads=f.counts['/v1/me/session'];
  f.offline();const v=await f.x.sessionClient.verify();assert.equal(v.phase,'unavailable');const after=f.x.getLifecycleSnapshot();
  assert.equal(after.phase,'reconnecting');assert.equal(after.account,null);assert.equal(after.username,null);assert.equal(after.lifecycleGeneration,before.lifecycleGeneration);assert.equal(f.stored,record);
  assert.equal(f.counts['/v1/me/session'],sessionReads+1);assert.equal(f.counts.clear,clears);assert.equal(f.counts.replace,writes);
  assert.notEqual((await f.x.readPresentationDetails({force:false})).detail.phase,'complete');await f.x.reconcilePresentation('material_resume');assert.equal(f.counts['/v1/me/session'],sessionReads+1);
  f.online();await f.x.reconcilePresentation('user_check');const recovered=f.x.getLifecycleSnapshot();
  assert.equal(recovered.phase,'verified');assert.equal(recovered.lifecycleGeneration,before.lifecycleGeneration);assert.equal(recovered.username,'Fixture_Player');
  assert.equal((await f.x.readPresentationDetails({force:false})).detail.phase,'complete');assert.equal(f.counts['/v1/me/account'],accountReads+1);assert.equal(f.stored,record);assert.equal(f.counts.replace,writes);
 }finally{await f.x.dispose();}
});
test('superseded transient verification failure cannot demote later verified operation',async()=>{
 const f=fixture(),g=gate();try{await established(f);const before=f.x.getLifecycleSnapshot(),record=f.stored;
  f.holdNextSession(g);const first=f.x.sessionClient.verify();await g.waiting;
  assert.equal((await f.x.accountStatus()).phase,'complete');g.release();assert.equal((await first).phase,'unavailable');
  assert.equal(f.x.getLifecycleSnapshot().phase,'verified');assert.equal(f.x.getLifecycleSnapshot().lifecycleGeneration,before.lifecycleGeneration);assert.equal(f.stored,record);
 }finally{g.release();await f.x.dispose();}
});
test('explicit remember during current network failure preserves existing durable credential',async()=>{
 const f=fixture();try{await established(f);const record=f.stored,clears=f.counts.clear,writes=f.counts.replace;
  f.offline();assert.notEqual((await f.x.rememberSession()).phase,'remembered');assert.equal(f.x.getLifecycleSnapshot().phase,'reconnecting');assert.equal(f.stored,record);assert.equal(f.counts.clear,clears);assert.equal(f.counts.replace,writes);
 }finally{await f.x.dispose();}
});

test('explicit remember receiving authoritative 401 fences identity and clears durable credential',async()=>{
 const f=fixture();try{await established(f);const before=f.x.getLifecycleSnapshot();f.invalid();assert.equal((await f.x.rememberSession()).phase,'session_invalid');const s=f.x.getLifecycleSnapshot();assert.equal(s.phase,'session_invalid');assert.equal(s.account,null);assert(s.lifecycleGeneration>before.lifecycleGeneration);assert.equal(f.stored,null);}finally{await f.x.dispose();}
});
