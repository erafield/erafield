import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAlphaPlayerSessionRuntime} from '../community-services/client/alphaPlayerSessionRuntime.mjs';
import {encodeRememberedSession} from '../community-services/client/rememberedSessionRecord.mjs';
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
 return {x,counts,get stored(){return stored;},rotate(){rotate=true;},setClearGate(g){clearGate=g;},failClear(kind=true){failClear=kind;},offline(){mode='offline';},online(){mode='ok';},invalid(){mode='invalid';},holdNextSession(g){sessionHold=g;},trace,closed:()=>closed};
}
const saved=()=>encodeRememberedSession({accountId:id,refreshToken:'fixture-refresh-0'});
const signin=x=>x.signIn('fixture@example.invalid','Fixture!1','fixture-captcha');
async function established(f){await f.x.initializePersistence({rememberOnFutureSignIn:true});await signin(f.x);await f.x.reconcilePresentation('user_check');assert.equal(f.x.getLifecycleSnapshot().phase,'verified');}


const chosen=(x,remember)=>x.signInChosen('fixture@example.invalid','Fixture!1','fixture-captcha',remember);
const initialized=async(f,remember=true)=>{await f.x.initializePersistence({rememberOnFutureSignIn:remember});};
const assertNoIdentity=x=>{const s=x.getLifecycleSnapshot();assert.notEqual(s.phase,'verified');assert.equal(s.account,null);assert.equal(s.username,null);};

import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {validLaneCall,validLaneReply} from './erafieldAuthLaneProtocol.mjs';
const q=path.dirname(fileURLToPath(import.meta.url)),candidate=path.dirname(q);
const read=f=>fs.readFileSync(f);
const worker=read(path.join(candidate,'electron/erafieldConnectedAuthWorker.mjs')).toString(),start=worker.indexOf('const chosenAccepted='),end=worker.indexOf('let workshopContract;',start);assert(start>0&&end>start);
function bind(x,remember=false,{writeFails=false,cancelDuringWrite=false}={}){
 const flag=new Int32Array(new SharedArrayBuffer(4)),writes=[];let preference=remember;
 const pref={read:()=>({phase:'known',remember:preference}),write:v=>{writes.push(v);if(cancelDuringWrite)Atomics.store(flag,0,1);if(writeFails)return false;preference=v;return true;}};
 const body=worker.slice(start,end);assert.ok(body.includes('const result=await (marker?a[method](...args,remember,()=>socialCancelled(marker)):a[method](...args,remember,...(authenticator===undefined?[]:[authenticator])));'));
 const methods=new Function('runtime','pref','owns','laneUnavailable','flag','denyBrowser',
  "let started=true,starting=null,closing=false,activeSocial=null;const ordinaryWorkshopPort=null,ordinaryControl=null;const socialCancelled=s=>s.cancelled||Atomics.load(flag,0)===s.id;"+body+";return {run};")({accountRuntime:x},pref,()=>true,()=>({phase:'unavailable'}),flag,()=>{});
 return {...methods,writes,get preference(){return preference;},cancelSignal(id=1){Atomics.store(flag,0,id);}};
}
test('convergence control: exact native transaction and chosen password settle once, checked after opt-out',async()=>{
 const f=fixture();try{await initialized(f,false);const w=bind(f.x,false);const r=await w.run(1,'signInChosen',['fixture@example.invalid','Fixture!1','fixture-captcha',true]);assert.equal(r.phase,'signed_in_unverified');assert.deepEqual(w.writes,[true]);assert(f.stored);assert.equal(f.counts.sdk,1);assert.equal(f.counts['/v1/me/session'],1);assert.equal(f.counts['/v1/me/profile'],1);assert.equal(f.counts.replace,1);}finally{await f.x.dispose();}
});
test('terminal canonical 401 after provider success must not be accepted as profile continuation or commit preference',async()=>{
 const f=fixture();try{await initialized(f,false);const w=bind(f.x,false);f.invalid();const r=await w.run(1,'signInChosen',['fixture@example.invalid','Fixture!1','fixture-captcha',true]);console.log('TERMINAL_TRACE',JSON.stringify({result:r,snapshot:f.x.getLifecycleSnapshot().phase,writes:w.writes}));assert.equal(f.x.getLifecycleSnapshot().phase,'session_invalid');assert(!['profile_unconfirmed','profile_required','signed_in_unverified','signed_in_session_only'].includes(r.phase));assert.deepEqual(w.writes,[]);assert.equal(f.stored,null);}finally{await f.x.dispose();}
});
test('denied chosen password must retain previous runtime default consistent with unchanged native preference',async()=>{
 const f=fixture({denyPasswordOnce:true});try{await initialized(f,true);const w=bind(f.x,true);const r=await w.run(1,'signInChosen',['fixture@example.invalid','Fixture!1','fixture-captcha',false]);console.log('DENIED_TRACE',JSON.stringify({result:r,writes:w.writes,persistence:f.x.getLifecycleSnapshot().persistence}));assert.equal(r.phase,'sign_in_denied');assert.deepEqual(w.writes,[]);assert.equal(f.x.getLifecycleSnapshot().persistence,'session_only');await signin(f.x);await f.x.reconcilePresentation('user_check');assert(f.stored);}finally{await f.x.dispose();}
});
test('actual native-only callback binding: shared cancellation is set before canonical response returns, but cancel RPC is not delivered yet',async()=>{
 const g=gate(),f=fixture({socialFixture:true,holdProfileRead:g});let p;try{await initialized(f,false);const w=bind(f.x,false,{});p=w.run(1,'signInSocialChosen',['google',true]);await g.waiting;w.cancelSignal();g.release();const r=await p;console.log('ATOMIC_TRACE',JSON.stringify({result:r,phase:f.x.getLifecycleSnapshot().phase,stored:!!f.stored,writes:w.writes}));assert(!['signed_in_unverified','signed_in_session_only'].includes(r.phase));assertNoIdentity(f.x);assert.equal(f.stored,null);assert.deepEqual(w.writes,[]);}finally{g.release();if(p)await p;await f.x.dispose();}
});
test('native preference write failure after accepted proof is uncertain, not replayed',async()=>{
 const f=fixture();try{await initialized(f,false);const w=bind(f.x,false,{writeFails:true});const r=await w.run(1,'signInChosen',['fixture@example.invalid','Fixture!1','fixture-captcha',true]);assert.equal(r.phase,'outcome_unknown');assert.deepEqual(w.writes,[true]);assert.equal(f.counts.password,1);assert.equal(f.counts.replace,1);assert.equal(f.x.getLifecycleSnapshot().phase,'verified');}finally{await f.x.dispose();}
});
test('native busy chosen operation rejected before preference side effects',async()=>{
 const f=fixture(),g=gate();let p;try{await initialized(f,false);const w=bind(f.x,false);f.setClearGate(g);p=w.run(1,'signInChosen',['fixture@example.invalid','Fixture!1','fixture-captcha',false]);await g.waiting;assert.equal((await w.run(2,'signInChosen',['fixture@example.invalid','Fixture!1','fixture-captcha',true])).phase,'busy');assert.deepEqual(w.writes,[]);g.release();assert.equal((await p).phase,'signed_in_unverified');assert.deepEqual(w.writes,[false]);assert.equal(f.counts.password,1);assert.equal(f.stored,null);}finally{g.release();if(p)await p;await f.x.dispose();}
});

test('actual callback binding: cancel signal during in-flight replacement clears durable state before preference commit',async()=>{
 const g=gate(),f=fixture({socialFixture:true,holdReplaceAt:g});let p;try{await initialized(f,false);const w=bind(f.x,false,{});p=w.run(1,'signInSocialChosen',['discord',true]);await g.waiting;w.cancelSignal();g.release();assert.equal((await p).phase,'cancelled');assertNoIdentity(f.x);assert.equal(f.stored,null);assert.deepEqual(w.writes,[]);assert.equal(f.counts['social.logout'],1);}finally{g.release();if(p)await p;await f.x.dispose();}
});
test('INT-05 exact host startup seam: offline no work, reconnect and explicit check join one initialization',async()=>{
 const host=read(path.join(candidate,'electron/erafieldConnectedAuthWorkerHost.mjs')).toString(),a=host.indexOf(' function clearStartupRetry(){'),b=host.indexOf(' function startLocalReady(report){',a);assert(a>0&&b>a);
 const seam=new Function('hold',`
 let started=false,starting=null,startupTimer=null,startupRetry=0,localReady=true,ready=true,online=false;
 let view;const calls=[],viewListeners=new Set(),current=()=>true,isOnline=()=>online,unavailableView=()=>({}),notify=()=>{};
 const send=async(method,args)=>{calls.push(method);if(method==='startPersistence'){await hold.pause();return true;}return null;};
 `+host.slice(a,b)+`
 return {ensurePersistence,reconcilePresentation,withPersistence,resume,clearStartupRetry,online:()=>{online=true;},calls};
 `);
 const g=gate(),h=seam(g);try{h.resume();assert.deepEqual(h.calls,[]);assert.equal(await h.reconcilePresentation('user_check'),null);assert.deepEqual(h.calls,[]);h.online();const p=h.reconcilePresentation('user_check');await g.waiting;const p2=h.reconcilePresentation('user_check'),p3=h.ensurePersistence();h.resume();assert.deepEqual(h.calls,['startPersistence']);g.release();await Promise.all([p,p2,p3]);assert.deepEqual(h.calls,['startPersistence']);await h.reconcilePresentation('user_check');assert.deepEqual(h.calls,['startPersistence','reconcilePresentation']);}finally{g.release();h.clearStartupRetry();}
});

test('late cancellation after trusted commit, during native preference commit, is outcome_unknown and never implicit logout',async()=>{
 const f=fixture({socialFixture:true});try{await initialized(f,false);const w=bind(f.x,false,{cancelDuringWrite:true});const v=await w.run(1,'signInSocialChosen',['google',true]);assert.equal(v.phase,'signed_in_unverified');assert.deepEqual(w.writes,[true]);assert.equal(f.x.getLifecycleSnapshot().phase,'verified');assert(f.stored);assert.equal(f.counts['social.logout'],undefined);
 const host=read(path.join(candidate,'electron/erafieldConnectedAuthWorkerHost.mjs')).toString(),start=host.indexOf('  if(p.cancelled&&socialMethods.has(p.method)){'),end=host.indexOf('  p.resolve(p.cancelled||',start);assert(start>0&&end>start);const settle=new Function('p','m','socialMethods',host.slice(start,end));let out;settle({cancelled:true,method:'signInSocialChosen',resolve:r=>out=r},{type:'result',value:v},new Set(['signInSocialChosen']));assert.deepEqual(out,{phase:'outcome_unknown'});assert.equal((await f.x.cancelSocial()).phase,'unavailable');assert(f.stored);
 }finally{await f.x.dispose();}
});

test('terminal canonical rejection remains a phase-only native reply, never a new RPC argument or authority',()=>{const flags={socialProviders:['google','discord'],recoveryEnabled:false};for(const m of ['signInChosen','signInSocialChosen','finishChosenSignIn']){assert.equal(validLaneReply(m,{phase:'session_invalid'}),true);assert.equal(validLaneReply(m,{phase:'session_invalid',account:'fixture'}),false);}assert.equal(validLaneReply('cancelSocial',{phase:'session_invalid'}),false);assert.equal(validLaneCall('signInSocialChosen',['google',true,()=>false],flags),false);});
