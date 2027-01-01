import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAlphaPlayerSessionRuntime} from '../client/alphaPlayerSessionRuntime.mjs';
import {encodeRememberedSession,decodeRememberedSession} from '../client/rememberedSessionRecord.mjs';
const origin='https://api.erafield.net',provider='https://dojiwnpjggufhpimpzmz.supabase.co',key='sb_publishable_fixture',id=randomUUID(),other=randomUUID(),headers={'Cache-Control':'no-store'};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const json=(v,status=200)=>Response.json(v,{status,headers});
const nextTick=()=>new Promise(r=>setImmediate(r));
function fixture({workshopRequest=null,initial=null,preDispatch=false,refreshFailure=false,asyncVault=true}={}){
 let stored=initial,session=null,notify,opts,rotate=false,serial=0,canonical=id,failStatus=200,accountStatus=200,hold=null,entry=null,replaceHold=null,replaceEntry=null,closed=false,retry=refreshFailure;
 const counts={};const bump=k=>counts[k]=(counts[k]??0)+1;
 const clearCounts=()=>{for(const k of Object.keys(counts))delete counts[k];};
 const credential=()=>({access_token:'fixture.access.t'+serial,refresh_token:'fixture-refresh-'+serial,expires_at:Math.floor(Date.now()/1000)+3600});
 const vault={
  async take(){bump('take');if(asyncVault)await nextTick();const value=stored;stored=null;return value;},
  async clear(){bump('clear');if(asyncVault)await nextTick();stored=null;return true;},
  async replace(v){bump('replace');if(replaceHold){const g=replaceHold;replaceEntry.resolve();await g.promise;}if(asyncVault)await nextTick();stored=v;return true;}
 };
 const auth={
  async signInWithPassword(){bump('password');session=credential();notify('SIGNED_IN',session);return {data:{session}};},
  async getSession(){bump('sdk');if(rotate){rotate=false;await auth.refreshSession({refresh_token:session.refresh_token});}return {data:{session}};},
  async refreshSession(){bump('refresh');if(preDispatch){preDispatch=false;return {error:{code:'fixture_before_dispatch'},data:{session:null}};}
   const req=()=>opts.global.fetch(provider+'/auth/v1/token?grant_type=refresh_token',{method:'POST'});
   const r=await req();
   if(retry){retry=false;await assert.rejects(req());return {error:{code:'fixture_ambiguous'},data:{session:null}};}
   assert.equal(r.status,200);serial++;session=credential();notify('TOKEN_REFRESHED',session);return {data:{session}};
  },
  async signOut(){bump('logout');await opts.global.fetch(provider+'/auth/v1/logout?scope=local',{method:'POST'});session=null;notify('SIGNED_OUT');return {error:null};},
  async signUp(){throw Error('not admitted');},async verifyOtp(){throw Error('not admitted');},
  onAuthStateChange(fn){notify=fn;fn('INITIAL_SESSION');return {data:{subscription:{unsubscribe(){closed=true;}}}};}
 };
 const x=createAlphaPlayerSessionRuntime({ordinaryWorkshop:!!workshopRequest,workshopRequest,origin,publishableKey:key,productionAccounts:true,accountManagement:true,sessionVault:vault,createClient(_u,_k,o){opts=o;return {auth};},async fetchImpl(r){
  const u=new URL(r.url);bump(u.pathname);
  if(u.origin===provider&&u.pathname==='/auth/v1/token'){assert.equal(stored,null,'consume before dispatch');return json({},refreshFailure?503:200);}
  if(u.pathname==='/auth/v1/logout')return new Response(null,{status:204});
  if(u.pathname==='/v1/me/session'){
   if(hold){const g=hold;entry?.resolve();await g.promise;}
   if(failStatus!==200)return json({error:{code:'SESSION_INVALID'}},failStatus);
   return json({schemaVersion:1,accountId:canonical,emailVerified:true,profileComplete:true,mfaSatisfied:false});
  }
  if(u.pathname==='/v1/me/profile')return json({schemaVersion:1,phase:'complete',username:'Fixture_Player'});
  if(u.pathname==='/v1/me/account')return accountStatus!==200?json({error:{code:'SESSION_INVALID'}},accountStatus):json({schemaVersion:1,accountId:canonical,username:'Fixture_Player',nextRenameEpoch:null,linkedProviders:['google'],mfaSatisfied:false});
  throw Error('unexpected fixture route');
 }});
 return {x,counts,clearCounts,get stored(){return stored;},rotate(){rotate=true;},setCanonical(v){canonical=v;},setStatus(v){failStatus=v;},setAccountStatus(v){accountStatus=v;},holdReplace(){replaceHold=deferred();replaceEntry=deferred();return {entered:replaceEntry.promise,release(){replaceHold.resolve();replaceHold=null;}};},hold(){hold=deferred();entry=deferred();return {entered:entry.promise,release(){hold.resolve();hold=null;}};},closed:()=>closed};
}
const signin=x=>x.signIn('fixture@example.invalid','Fixture!1','fixture-captcha');
async function established(f){await f.x.initializePersistence({rememberOnFutureSignIn:true});assert.equal((await signin(f.x)).phase,'signed_in_unverified');await f.x.reconcilePresentation('user_check');assert.equal(f.x.getLifecycleSnapshot().phase,'verified');}
test('future sign-in remembers once; 10 concurrent reconciles and detail reads join; warm and focus churn zero requests/writes',async()=>{
 const f=fixture(),{x}=f,events=[];const unsub=x.subscribeLifecycleChange(e=>events.push(e));
 try{
  await established(f);assert.equal(x.getLifecycleSnapshot().persistence,'remembered');assert.equal(f.counts.replace,1);assert.equal(f.counts.sdk,1);assert.equal(f.counts['/v1/me/session'],1);assert.equal(f.counts['/v1/me/profile'],1);
  const old=x.getLifecycleSnapshot();f.clearCounts();
  await Promise.all(Array.from({length:10},()=>x.reconcilePresentation('material_resume')));assert.deepEqual(f.counts,{});
  await Promise.all(Array.from({length:10},()=>x.reconcilePresentation('user_check')));assert.deepEqual(f.counts,{sdk:1,'/v1/me/session':1});
  assert.equal(x.getLifecycleSnapshot().lifecycleGeneration,old.lifecycleGeneration);assert.equal(x.getLifecycleSnapshot().username,'Fixture_Player');
  f.clearCounts();const results=await Promise.all(Array.from({length:10},()=>x.readPresentationDetails({force:true})));
  assert(results.every(v=>v.detail.phase==='complete'));assert.deepEqual(f.counts,{sdk:1,'/v1/me/session':1,'/v1/me/account':1});
  f.clearCounts();assert.equal((await x.readPresentationDetails({force:false})).detail.phase,'complete');assert.deepEqual(f.counts,{});
  assert(events.every(e=>Object.keys(e).sort().join(',')==='kind,revision'));assert(events.every((e,i)=>i===0||e.revision>events[i-1].revision));
 }finally{unsub();await x.dispose();}
});
test('async vault restore once uses settled canonical proof; no duplicate SDK or session request',async()=>{
 const f=fixture({initial:encodeRememberedSession({accountId:id,refreshToken:'fixture-refresh-0'})});
 try{await Promise.all([f.x.initializePersistence({rememberOnFutureSignIn:true}),f.x.initializePersistence({rememberOnFutureSignIn:true})]);
 assert.equal(f.x.getLifecycleSnapshot().phase,'verified');assert.deepEqual(f.counts,{take:1,refresh:1,'/auth/v1/token':1,sdk:1,'/v1/me/session':1,replace:1,'/v1/me/profile':1});
 assert.equal(decodeRememberedSession(f.stored).refreshToken,'fixture-refresh-1');
 }finally{await f.x.dispose();}
});
test('expected refresh notification fences old read, same account survives, old token consumed once and new token stored once',async()=>{
 const f=fixture();try{await established(f);const before=f.x.getLifecycleSnapshot();f.clearCounts();f.rotate();await f.x.reconcilePresentation('user_check');
 const after=f.x.getLifecycleSnapshot();assert.equal(after.phase,'verified');assert.equal(after.lifecycleGeneration,before.lifecycleGeneration);assert(after.credentialGeneration>before.credentialGeneration);
 assert.equal(f.counts['/auth/v1/token'],1);assert.equal(f.counts.clear,1);assert.equal(f.counts.replace,1);assert.equal(f.counts['/v1/me/profile'],undefined);assert.equal(decodeRememberedSession(f.stored).refreshToken,'fixture-refresh-1');
 }finally{await f.x.dispose();}
});
test('ambiguous dispatched refresh denies retry and never resurrects old durable credential',async()=>{
 const f=fixture({initial:encodeRememberedSession({accountId:id,refreshToken:'fixture-refresh-0'}),refreshFailure:true});
 try{await f.x.initializePersistence({rememberOnFutureSignIn:true});assert.equal(f.x.getLifecycleSnapshot().phase,'unavailable');assert.equal(f.counts['/auth/v1/token'],1);assert.equal(f.stored,null);await f.x.reconcilePresentation('user_check');assert.equal(f.counts['/auth/v1/token'],1);}
 finally{await f.x.dispose();}
});
test('positively pre-dispatch failure preserves exact original age and retry is bounded',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:Date.now()});
 const original=encodeRememberedSession({accountId:id,refreshToken:'fixture-refresh-0'}),f=fixture({initial:original,preDispatch:true});
 try{await f.x.initializePersistence({rememberOnFutureSignIn:true});assert.equal(f.x.getLifecycleSnapshot().phase,'reconnecting');assert.equal(f.stored,original);assert.equal(f.counts['/auth/v1/token'],undefined);
 await f.x.reconcilePresentation('material_resume');assert.equal(f.counts.refresh,1);
 t.mock.timers.setTime(Date.now()+59999);await f.x.reconcilePresentation('reconnect');assert.equal(f.counts.refresh,1);
 t.mock.timers.setTime(Date.now()+1);await f.x.reconcilePresentation('reconnect');
 assert.equal(f.x.getLifecycleSnapshot().phase,'verified');assert.equal(f.counts.refresh,2);assert.equal(f.counts['/auth/v1/token'],1);
 }finally{await f.x.dispose();t.mock.timers.reset();}
});
test('expiry and 15 minute deadline ignore focus churn, due reconciliation never fetches username again',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:Date.now()});const f=fixture();
 try{await established(f);f.clearCounts();t.mock.timers.setTime(Date.now()+899999);await f.x.reconcilePresentation('material_resume');assert.deepEqual(f.counts,{});
 t.mock.timers.setTime(Date.now()+1);await f.x.reconcilePresentation('material_resume');assert.deepEqual(f.counts,{sdk:1,'/v1/me/session':1});
 // Simulate suspend across token expiry: one due reconciliation, one refresh.
 f.clearCounts();f.rotate();t.mock.timers.setTime(Date.now()+3600000);await f.x.reconcilePresentation('material_resume');assert.equal(f.counts['/auth/v1/token'],1);assert.equal(f.counts.replace,1);
 }finally{await f.x.dispose();t.mock.timers.reset();}
});
test('sign-out fences late presentation and clears durable credential; no restore or maintenance afterwards',async()=>{
 const f=fixture();try{await established(f);const old=f.x.getLifecycleSnapshot(),gate=f.hold(),p=f.x.reconcilePresentation('user_check');await gate.entered;const out=await f.x.signOut();assert.equal(out.phase,'signed_out');gate.release();await p;assert.equal(f.stored,null);assert.equal(f.x.getLifecycleSnapshot().phase,'signed_out');assert(f.x.getLifecycleSnapshot().lifecycleGeneration>old.lifecycleGeneration);f.clearCounts();await f.x.reconcilePresentation('due');assert.deepEqual(f.counts,{});}
 finally{await f.x.dispose();}
});
test('same username cannot authorize changed canonical account, 401 clears presentation and stops routine retries',async()=>{
 for(const change of [f=>f.setCanonical(other),f=>f.setStatus(401)]){const f=fixture();try{await established(f);const old=f.x.getLifecycleSnapshot();change(f);await f.x.reconcilePresentation('user_check');const next=f.x.getLifecycleSnapshot();assert(['session_invalid','unavailable'].includes(next.phase));assert.equal(next.account,null);assert.equal(next.username,null);assert(next.lifecycleGeneration>old.lifecycleGeneration);assert.equal(f.stored,null);f.clearCounts();await f.x.reconcilePresentation('material_resume');assert.deepEqual(f.counts,{});}finally{await f.x.dispose();}}
});
test('explicit forget prevents future default remembering; initialization is future-only for already session-only sign-in',async()=>{
 const f=fixture();try{await signin(f.x);await f.x.initializePersistence({rememberOnFutureSignIn:true});assert.equal(f.stored,null);assert.equal((await f.x.rememberSession()).phase,'remembered');assert.equal((await f.x.forgetRememberedSession()).phase,'forgotten');assert.equal(f.stored,null);await f.x.signOut();await signin(f.x);await f.x.reconcilePresentation('user_check');assert.equal(f.stored,null);assert.equal(f.x.getLifecycleSnapshot().persistence,'opted_out');}finally{await f.x.dispose();}
});
test('dispose fences pending read and allows native owner to await vault drain without implicit logout',async()=>{
 const f=fixture();await established(f);const gate=f.hold(),p=f.x.reconcilePresentation('user_check');await gate.entered;await f.x.dispose();gate.release();await p;assert.equal(f.x.getLifecycleSnapshot().phase,'unavailable');assert(f.closed());assert.equal(f.counts.logout,undefined);assert(f.stored);
});

test('native terminal generation is never reused for verified presentation; profile GET does not invalidate authority',async()=>{
 const f=fixture(),seen=[f.x.getLifecycleSnapshot()];const unsub=f.x.subscribeLifecycleChange(()=>seen.push(f.x.getLifecycleSnapshot()));
 try{await established(f);const state=f.x.sessionClient.getState();assert.equal((await f.x.profileStatus()).phase,'complete');assert.equal(f.x.sessionClient.getState(),state);
 let fenced=-1;for(const x of seen){if(['signed_out','session_invalid','unavailable'].includes(x.phase))fenced=Math.max(fenced,x.lifecycleGeneration);if(x.phase==='verified')assert(x.lifecycleGeneration>fenced);}
 assert(!JSON.stringify(seen).includes('fixture-refresh-'));assert(!JSON.stringify(seen).includes('fixture.access.'));
 }finally{unsub();await f.x.dispose();}
});
test('async vault replace in flight cannot survive explicit logout or resurrect prior credential',async()=>{
 const f=fixture();try{await f.x.initializePersistence({rememberOnFutureSignIn:true});const g=f.holdReplace();await signin(f.x);await g.entered;
 const logout=f.x.signOut();await nextTick();assert.equal(f.x.getLifecycleSnapshot().phase,'signed_out');g.release();assert.equal((await logout).phase,'signed_out');await f.x.reconcilePresentation('user_check');assert.equal(f.stored,null);assert.equal(f.x.getLifecycleSnapshot().phase,'signed_out');
 }finally{await f.x.dispose();}
});
test('actual account route 401 fences identity and durable record, not a local race or timeout',async()=>{
 const f=fixture();try{await established(f);const before=f.x.getLifecycleSnapshot();f.setAccountStatus(401);const d=await f.x.readPresentationDetails({force:true});assert.notEqual(d.detail.phase,'complete');assert.equal(f.x.getLifecycleSnapshot().phase,'session_invalid');assert(f.x.getLifecycleSnapshot().lifecycleGeneration>before.lifecycleGeneration);await nextTick();await nextTick();assert.equal(f.stored,null);}
 finally{await f.x.dispose();}
});
test('strict internal verification never returns the successor result to a superseded caller',async()=>{
 const {createAccountSessionClient}=await import('../client/accountSessionClient.mjs');const entered=deferred(),gate=deferred();let count=0;
 const c=createAccountSessionClient({origin,getSession:async()=>({data:{session:{access_token:'fixture.access.token'}}}),request:async()=>{if(++count===1){entered.resolve();await gate.promise;}return json({schemaVersion:1,accountId:count===1?id:other,emailVerified:true,profileComplete:true,mfaSatisfied:false});}});
 const first=c.verifyFresh();await entered.promise;assert.equal((await c.verifyFresh()).account.accountId,other);gate.resolve();assert.equal((await first).phase,'unavailable');
});
test('actual pinned SDK retry cannot perform second wire dispatch after uncertain rotation',async()=>{
 const {createClient}=await import('@supabase/supabase-js');let record=encodeRememberedSession({accountId:id,refreshToken:'fixture-refresh-0'}),attempts=0,wire=0,rejected=0;
 const x=createAlphaPlayerSessionRuntime({origin,publishableKey:key,productionAccounts:true,accountManagement:true,sessionVault:{take(){const r=record;record=null;return r;},clear(){record=null;return true;},replace(v){record=v;return true;}},createClient(u,k,o){const original=o.global.fetch;return createClient(u,k,{...o,global:{fetch:async(...a)=>{attempts++;try{return await original(...a);}catch{rejected++;return json({code:'refresh_token_not_found',msg:'synthetic terminal fixture'},400);}}}});},async fetchImpl(r){assert.equal(new URL(r.url).pathname,'/auth/v1/token');assert.equal(record,null);wire++;return json({code:'unexpected_failure',msg:'synthetic retryable failure'},503);}});
 try{await x.initializePersistence({rememberOnFutureSignIn:true});assert.equal(attempts,2);assert.equal(rejected,1);assert.equal(wire,1);assert.equal(record,null);assert.equal(x.getLifecycleSnapshot().phase,'unavailable');}finally{await x.dispose();}
});

test('verified Workshop reads go straight to the authenticated endpoint, writes still verify first',async()=>{
 const paths=[],target={scenarioId:randomUUID(),versionId:randomUUID()};
 let denied=false;
 const f=fixture({workshopRequest:async r=>{
  const path=new URL(r.url).pathname;
  paths.push(path);
  assert.equal(r.headers.get('authorization'),'Bearer fixture.access.t0');
  if(path==='/v1/me/session')return json({schemaVersion:1,accountId:id,emailVerified:true,profileComplete:true,mfaSatisfied:false});
  assert.equal(path,'/v1/workshop/actions');
  if(denied)return json({error:{code:'SESSION_INVALID'}},401);
  const {operation}=await r.json();
  const result=operation==='ownPublications'?{items:[],next:null}:
   {...target,ownRating:4,bookmarked:false,canRate:true,metrics:{ratingCount:1,averageRating:4,verifiedDownloadAccounts:0}};
  return json({schemaVersion:1,operation,result});
 }});
 const {x}=f,lookup=()=>x.workshopAction({operation:'ownPublications',afterId:null,limit:25});
 try{
  await established(f);f.clearCounts();
  for(let i=0;i<5;i++)assert.equal((await lookup()).phase,'accepted');
  assert.deepEqual(paths.splice(0),Array(5).fill('/v1/workshop/actions'));
  assert.deepEqual(f.counts,{});
  assert.equal((await x.workshopAction({operation:'rate',...target,stars:4})).phase,'accepted');
  assert.deepEqual(paths.splice(0),['/v1/me/session','/v1/workshop/actions']);
  const now=Date.now;
  try{
   Date.now=()=>now()+16*60000;
   assert.equal((await lookup()).phase,'accepted');
   assert.deepEqual(paths.splice(0),['/v1/me/session','/v1/workshop/actions']);
  }finally{Date.now=now;}
  denied=true;
  assert.equal((await lookup()).phase,'session_invalid');
  assert.deepEqual(paths.splice(0),['/v1/workshop/actions']);
  assert.equal((await lookup()).phase,'session_invalid');
  assert.deepEqual(paths.splice(0),['/v1/me/session','/v1/workshop/actions']);
  await x.signOut();
  assert.notEqual((await lookup()).phase,'accepted');
  assert.deepEqual(paths,[]);
 }finally{await x.dispose();}
});
test('in-flight Workshop reads cannot cross token rotation or sign-out',async()=>{
 const entered=deferred(),release=deferred(),tokens=[];
 const f=fixture({workshopRequest:async r=>{
  tokens.push(r.headers.get('authorization'));
  entered.resolve();await release.promise;
  return json({schemaVersion:1,operation:'ownPublications',result:{items:[],next:null}});
 }});
 const {x}=f,lookup=()=>x.workshopAction({operation:'ownPublications',afterId:null,limit:25});
 try{
  await established(f);
  const pending=lookup();await entered.promise;
  f.rotate();await x.reconcilePresentation('user_check');
  release.resolve();
  assert.equal((await pending).phase,'session_changed');
  assert.equal((await lookup()).phase,'accepted');
  await x.signOut();
  assert.notEqual((await lookup()).phase,'accepted');
  assert.deepEqual(tokens,['Bearer fixture.access.t0','Bearer fixture.access.t1']);
 }finally{release.resolve();await x.dispose();}
});
