import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAlphaPlayerSessionRuntime} from '../client/alphaPlayerSessionRuntime.mjs';
const origin='https://alpha.invalid',provider='https://dojiwnpjggufhpimpzmz.supabase.co',token='signed.fixture.token',id=randomUUID(),key='sb_publishable_fixture';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const identity=()=>Response.json({schemaVersion:1,accountId:id,emailVerified:true,profileComplete:true,mfaSatisfied:false},{headers:{'Cache-Control':'no-store'}});
function fixture({signInError,signOutError,logoutStatus=204,skipLogout=false,holdRead,holdSignIn}={}){
 let callback,session=null,closed=0,revoked=false,options,calls=[],requests=[];
 const auth={
  async signInWithPassword(v){calls.push('signIn');assert.deepEqual(v,{email:'qa@example.invalid',password:'fixture-only'});if(holdSignIn)await holdSignIn.promise;
   if(signInError)return {error:signInError,data:{session:null}};session={access_token:token,refresh_token:'never-return-refresh'};callback('SIGNED_IN',session);return {data:{session},error:null};},
  async getSession(){calls.push('getSession');if(holdRead)await holdRead.promise;return {data:{session},error:null};},
  async signOut(v){calls.push('signOut');assert.deepEqual(v,{scope:'local'});session=null;callback('SIGNED_OUT',null);if(!skipLogout)await options.global.fetch(provider+'/auth/v1/logout?scope=local',{method:'POST'});return {error:signOutError??null};},
  onAuthStateChange(fn){callback=fn;fn('INITIAL_SESSION',null);return {data:{subscription:{unsubscribe(){closed++;}}}};}
 };
 const createClient=(u,k,o)=>{assert.equal(u,provider);assert.equal(k,key);options=o;return {auth};};
 const fetchImpl=async r=>{requests.push(r);if(r.url===origin+'/v1/me/session'){assert.equal(r.headers.get('authorization'),'Bearer '+token);return revoked?Response.json({error:{code:'SESSION_INVALID'}},{status:401}):identity();}if(r.url===provider+'/auth/v1/logout?scope=local')return new Response(null,{status:logoutStatus});return Response.json({ok:true});};
 const x=createAlphaPlayerSessionRuntime({origin,publishableKey:key,createClient,fetchImpl});
 return {x,options,calls,requests,auth,emit:(event,v)=>callback(event,v),revoke(){revoked=true;},closed:()=>closed};
}
const signin=x=>x.signIn('qa@example.invalid','fixture-only');
test('SDK options memory-only; sign-in is unverified until canonical backend; no refresh token or SDK identity exposed',async()=>{
 const f=fixture(),{x}=f;
 assert.deepEqual(f.options.auth,{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,debug:false});
 assert.deepEqual(await x.sessionClient.verify(),{phase:'signed_out',account:null});assert.deepEqual(f.calls,[]);
 let notices=0;const remove=x.subscribeSessionChange(()=>notices++);
 assert.deepEqual(await signin(x),{phase:'signed_in_unverified'});
 assert.equal(x.sessionClient.getState().account,null);assert.equal(f.requests.length,0);
 assert.deepEqual(await x.sessionClient.verify(),{phase:'verified',account:{accountId:id,emailVerified:true,profileComplete:true,mfaSatisfied:false}});
 assert.ok(notices>0);assert.deepEqual(await signin(x),{phase:'sign_out_required'});
 f.revoke();assert.deepEqual(await x.sessionClient.verify(),{phase:'session_invalid',account:null});
 assert.deepEqual(await x.signOut(),{phase:'signed_out'});assert.deepEqual(await x.sessionClient.verify(),{phase:'signed_out',account:null});
 remove();x.dispose();x.dispose();assert.equal(f.closed(),1);assert.deepEqual(f.calls,['signIn','getSession','getSession','signOut']);
});
test('lifecycle payload is never identity; pending SDK read cannot repopulate after logout',async()=>{
 const hold=deferred(),f=fixture({holdRead:hold}),{x}=f;
 f.emit('SIGNED_IN',{access_token:token,user:{id}});assert.equal((await x.sessionClient.verify()).phase,'signed_out');
 await signin(x);
 const pending=x.sessionClient.verify();await Promise.resolve();await Promise.resolve();
 assert.ok(f.calls.includes('getSession'));
 const out=x.signOut();assert.equal(x.sessionClient.getState().account,null);assert.equal(f.calls.includes('signOut'),false);
 hold.resolve();await pending;assert.deepEqual(await out,{phase:'signed_out'});assert.equal(f.requests.length,1);assert.equal(f.requests[0].url,provider+'/auth/v1/logout?scope=local');
 assert.equal((await x.sessionClient.verify()).phase,'signed_out');x.dispose();
});
test('concurrent sign-in denied; disposal fences late SDK success without implicit provider logout',async()=>{
 const hold=deferred(),f=fixture({holdSignIn:hold}),{x}=f;
 const a=signin(x);assert.deepEqual(await signin(x),{phase:'busy'});assert.deepEqual(await x.signOut(),{phase:'busy'});
 x.dispose();hold.resolve();assert.deepEqual(await a,{phase:'unavailable'});
 assert.equal((await x.sessionClient.verify()).phase,'unavailable');assert.deepEqual(f.calls,['signIn']);assert.equal(f.closed(),1);
});
test('bad input, denied login and ambiguous failures do not assert identity or permit silent session replacement',async()=>{
 const f=fixture({signInError:{code:'invalid_credentials',message:'private error'}}),{x}=f;
 for(const [email,password] of [['','x'],[' qa@example.invalid','x'],['qa@example.invalid',''],['qa@example.invalid','x'.repeat(1025)]])
  assert.deepEqual(await x.signIn(email,password),{phase:'invalid_input'});
 assert.equal(f.calls.length,0);assert.deepEqual(await signin(x),{phase:'sign_in_denied'});assert.equal((await x.sessionClient.verify()).phase,'signed_out');x.dispose();
 const g=fixture({signInError:{code:'unexpected',message:'private error'},skipLogout:true});
 assert.deepEqual(await signin(g.x),{phase:'unavailable'});assert.deepEqual(await signin(g.x),{phase:'unavailable'});
 assert.equal((await g.x.sessionClient.verify()).phase,'unavailable');assert.deepEqual(await g.x.signOut(),{phase:'revocation_unconfirmed'});g.x.dispose();
});
test('failed local logout is explicitly unconfirmed, never silently retries missing token or verifies old session',async()=>{
 const f=fixture({signOutError:{message:'private error'}}),{x}=f;
 await signin(x);await x.sessionClient.verify();
 assert.deepEqual(await x.signOut(),{phase:'revocation_unconfirmed'});assert.equal(x.sessionClient.getState().account,null);
 assert.equal((await x.sessionClient.verify()).phase,'unavailable');assert.deepEqual(await x.signOut(),{phase:'revocation_unconfirmed'});
 assert.deepEqual(await signin(x),{phase:'unavailable'});assert.equal(f.calls.filter(v=>v==='signOut').length,1);assert.equal(f.requests.length,2);x.dispose();
});
test('SDK success without observed 2xx remote logout is unconfirmed',async()=>{
 for(const config of [{logoutStatus:401},{logoutStatus:403},{logoutStatus:404},{skipLogout:true}]){
  const f=fixture(config);await signin(f.x);
  assert.deepEqual(await f.x.signOut(),{phase:'revocation_unconfirmed'});
  assert.equal((await f.x.sessionClient.verify()).phase,'unavailable');
  assert.deepEqual(await f.x.signOut(),{phase:'revocation_unconfirmed'});f.x.dispose();
 }
});
test('exact Auth routes only, redirects/cookies denied, bounded auth response and no ambient fetch',async()=>{
 const f=fixture(),fetch=f.options.global.fetch;
 for(const p of ['/auth/v1/token?grant_type=password','/auth/v1/token?grant_type=refresh_token','/auth/v1/logout?scope=local']){
  assert.equal((await fetch(provider+p,{method:'POST'})).status,p.includes('/logout')?204:200);
 }
 for(const [url,method,headers] of [[provider+'/auth/v1/user','GET'],[provider+'/auth/v1/signup','POST'],[provider+'/auth/v1/logout?scope=global','POST'],[provider+'/auth/v1/token?grant_type=password&x=y','POST'],['https://other.invalid/auth/v1/token?grant_type=password','POST'],[provider+'/auth/v1/token?grant_type=password','POST',{Cookie:'x'}],[provider+'/auth/v1/token?grant_type=password','GET']])
  await assert.rejects(fetch(url,{method,headers}),/PLAYER_SESSION_TRANSPORT_UNAVAILABLE/);
 assert.equal(f.requests.length,3);for(const r of f.requests){assert.equal(r.redirect,'error');assert.equal(r.credentials,'omit');assert.equal(r.cache,'no-store');}
 f.x.dispose();await assert.rejects(fetch(provider+'/auth/v1/token?grant_type=password',{method:'POST'}));
 let opts;
 const redirectRuntime=createAlphaPlayerSessionRuntime({origin,publishableKey:key,createClient(_u,_k,o){opts=o;return {auth:f.auth};},fetchImpl:async()=>Response.redirect('https://other.invalid/',302)});
 await assert.rejects(opts.global.fetch(provider+'/auth/v1/token?grant_type=password',{method:'POST'}),/PLAYER_SESSION_TRANSPORT_UNAVAILABLE/);redirectRuntime.dispose();
 const x=createAlphaPlayerSessionRuntime({origin,publishableKey:key,createClient(_u,_k,o){opts=o;return {auth:f.auth};},fetchImpl:async()=>new Response('x'.repeat(262145))});
 await assert.rejects(opts.global.fetch(provider+'/auth/v1/token?grant_type=password',{method:'POST'}),/PLAYER_SESSION_TRANSPORT_UNAVAILABLE/);x.dispose();
});
test('strict config and subscription failure; no SDK allocation on invalid config',()=>{
 let allocations=0;
 for(const cfg of [{origin:'http://alpha.invalid'},{origin:origin+'/'},{origin:provider},{publishableKey:'sb_secret_fixture'},{publishableKey:'sb_publishable_fixture\n'},{fetchImpl:undefined}]){
  assert.throws(()=>createAlphaPlayerSessionRuntime({origin,publishableKey:key,fetchImpl(){},createClient(){allocations++;},...cfg}),/INVALID_PLAYER_SESSION_CONFIGURATION/);
 }
 assert.equal(allocations,0);
 assert.throws(()=>createAlphaPlayerSessionRuntime({origin,publishableKey:key,fetchImpl(){},createClient(){return {auth:{}};}}),/INVALID_PLAYER_SESSION_ADAPTER/);
});
