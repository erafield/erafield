import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAlphaPlayerSessionRuntime} from '../client/alphaPlayerSessionRuntime.mjs';
import {encodeRememberedSession,decodeRememberedSession} from '../client/rememberedSessionRecord.mjs';
import {createAccountManagementClient} from '../client/accountManagementClient.mjs';
const origin='https://api.erafield.net',provider='https://dojiwnpjggufhpimpzmz.supabase.co',access='fixture.signed.token',id=randomUUID(),other=randomUUID(),key='sb_publishable_fixture',refresh='fixture-refresh',renewed='fixture-renewed',json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const verified=(accountId=id)=>({schemaVersion:1,accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false});
const projection=(accountId=id,username='Kernel_Player')=>({schemaVersion:1,accountId,username,nextRenameEpoch:null,linkedProviders:['email','google'],mfaSatisfied:false});
function memory(initial=null){
 let stored=initial;const ops=[];return {ops,get stored(){return stored;},failClear:false,failSave:false,failTake:false,take(){ops.push('take');if(this.failTake)throw Error();const v=stored;stored=null;return v;},replace(v){ops.push('replace');if(this.failSave)throw Error();stored=v;return true;},clear(){ops.push('clear');if(this.failClear)throw Error();stored=null;return true;}};
}
function fixture({vault=memory(),accountId=id,verifyStatus=200,refreshStatus=200,refreshError=null,logoutStatus=204,holdRefresh=null,holdVerification=null,management=false,social=null}={}){
 let callback,session=null,options,rotate=false,managedName='Kernel_Player',calls=[],requests=[];
 const auth={
  async signInWithPassword(){calls.push('signIn');session={access_token:access,refresh_token:refresh};callback('SIGNED_IN',session);return {data:{session}};},
  async refreshSession({refresh_token}){calls.push('refresh');assert.ok(refresh_token===refresh||refresh_token===renewed);const r=await options.global.fetch(provider+'/auth/v1/token?grant_type=refresh_token',{method:'POST'});if(holdRefresh)await holdRefresh;if(r.status!==200)return {error:{code:refreshError},data:{session:null}};session={access_token:access,refresh_token:renewed};callback('TOKEN_REFRESHED',session);return {data:{session}};},
  async getSession(){calls.push('getSession');if(rotate){rotate=false;await auth.refreshSession({refresh_token:session.refresh_token});}return {data:{session}};},
  async signOut(v){calls.push('signOut');assert.deepEqual(v,{scope:'local'});const r=await options.global.fetch(provider+'/auth/v1/logout?scope=local',{method:'POST'});session=null;callback('SIGNED_OUT',null);return {error:null};},
  async signUp(){return {data:{session:null}};},async verifyOtp(){return {data:{session:null}};},
  onAuthStateChange(fn){callback=fn;fn('INITIAL_SESSION',null);return {data:{subscription:{unsubscribe(){}}}};}
 };
 const x=createAlphaPlayerSessionRuntime({origin,publishableKey:key,productionAccounts:true,accountManagement:management,sessionVault:vault,socialFactory:social,createClient(_u,_k,o){options=o;return {auth};},fetchImpl:async r=>{
  requests.push(r);if(r.url===provider+'/auth/v1/token?grant_type=refresh_token'){assert.equal(vault.stored,null,'old durable record must be consumed before network');return json({},refreshStatus);}
  if(r.url===provider+'/auth/v1/logout?scope=local')return new Response(null,{status:logoutStatus});
  if(r.url===origin+'/v1/me/session'){if(holdVerification)await holdVerification();return json(verifyStatus===200?verified(accountId):{error:{code:'SESSION_INVALID'}},verifyStatus);}
  if(r.url===origin+'/v1/me/account'){
   if(r.method==='POST'){const v=await r.json();if(v.expectedUsername!==managedName)return json({error:{code:'USERNAME_CHANGED'}},409);managedName=v.username;}
   return json(projection(accountId,managedName));
  }
  throw Error('unexpected fixture request');
 }});
 return {x,vault,calls,requests,rotate(){rotate=true;},options:()=>options};
}
const signin=x=>x.signIn('fixture@example.invalid','Fixture!1','fixture-captcha');
const saved=()=>encodeRememberedSession({accountId:id,refreshToken:refresh});
test('remembered record is strict, bounded, issuer-scoped and expires after 30 days',()=>{
 const s=encodeRememberedSession({accountId:id,refreshToken:refresh,savedAt:10});assert.deepEqual(decodeRememberedSession(s,10),{accountId:id,refreshToken:refresh});
 for(const v of [s.replace('dojiwnpjggufhpimpzmz','other'),s.replace('"schema":','"extra":1,"schema":'),s.replace('"refreshToken":','"refreshToken":"duplicate","refreshToken":'),s.replace(refresh,'bad token')])assert.throws(()=>decodeRememberedSession(v,10));
 assert.throws(()=>decodeRememberedSession(s,9));assert.throws(()=>decodeRememberedSession(s,10+30*86400000+1));assert.throws(()=>encodeRememberedSession({accountId:id,refreshToken:'bad\nvalue'}));
});
test('explicit opt-in saves only freshly verified canonical refresh record; no access token, password or user metadata',async()=>{
 const f=fixture();assert.equal((await f.x.rememberSession()).phase,'unavailable');assert.equal((await signin(f.x)).phase,'signed_in_unverified');assert.equal(f.vault.stored,null);
 assert.equal((await f.x.rememberSession()).phase,'remembered');assert.deepEqual(decodeRememberedSession(f.vault.stored),{accountId:id,refreshToken:refresh});
 assert.ok(!f.vault.stored.includes(access)&&!f.vault.stored.includes('Fixture!1'));
 f.x.dispose();assert.ok(f.vault.stored,'normal disposal preserves explicit opt-in');
});
test('resume consumes before refresh, re-verifies exact canonical account, persists rotated token; normal signout removes vault',async()=>{
 const vault=memory(saved()),f=fixture({vault});assert.deepEqual(await f.x.restoreRememberedSession(),{phase:'restored'});
 assert.equal(f.x.sessionClient.getState().account.accountId,id);assert.equal(decodeRememberedSession(vault.stored).refreshToken,renewed);
 assert.deepEqual(vault.ops,['take','replace']);assert.deepEqual(f.calls,['refresh','getSession']);
 assert.equal((await f.x.signOut()).phase,'signed_out');assert.equal(vault.stored,null);f.x.dispose();
});
test('no remembered credential, malformed or expired record, and deterministic rejected refresh do not retry',async()=>{
 for(const value of [null,'bad',encodeRememberedSession({accountId:id,refreshToken:refresh,savedAt:1})]){
  const f=fixture({vault:memory(value)});assert.equal((await f.x.restoreRememberedSession()).phase,'sign_in_required');assert.equal(f.requests.length,0);assert.equal(f.vault.stored,null);assert.equal((await signin(f.x)).phase,'signed_in_unverified');f.x.dispose();
 }
 const f=fixture({vault:memory(saved()),refreshStatus:400,refreshError:'refresh_token_not_found'});assert.equal((await f.x.restoreRememberedSession()).phase,'sign_in_required');assert.equal(f.requests.length,1);assert.equal(f.vault.stored,null);f.x.dispose();
});
test('resume rejects canonical identity mismatch or unavailable verification and requires acknowledged revoke',async()=>{
 for(const opts of [{accountId:other},{verifyStatus:401},{verifyStatus:503}]){
  const f=fixture({...opts,vault:memory(saved())});assert.equal((await f.x.restoreRememberedSession()).phase,'sign_in_required');assert.equal(f.vault.stored,null);assert.equal(f.calls.filter(v=>v==='signOut').length,1);assert.equal(f.x.sessionClient.getState().account,null);f.x.dispose();
 }
 const g=fixture({accountId:other,vault:memory(saved()),logoutStatus:404});assert.equal((await g.x.restoreRememberedSession()).phase,'revocation_unconfirmed');assert.equal((await signin(g.x)).phase,'unavailable');g.x.dispose();
});
test('ambiguous refresh response fences and never resurrects consumed token',async()=>{
 const f=fixture({vault:memory(saved()),refreshStatus:503,refreshError:'unexpected'});assert.equal((await f.x.restoreRememberedSession()).phase,'revocation_unconfirmed');assert.equal(f.vault.stored,null);assert.equal((await f.x.restoreRememberedSession()).phase,'unavailable');assert.equal((await signin(f.x)).phase,'unavailable');assert.equal(f.requests.length,1);f.x.dispose();
});
test('refresh rotation removes old durable token before network; later canonical verify stores only fresh token',async()=>{
 const f=fixture();await signin(f.x);await f.x.rememberSession();f.rotate();await f.x.sessionClient.verify();assert.equal(f.vault.stored,null);
 assert.equal((await f.x.sessionClient.verify()).phase,'verified');assert.equal(decodeRememberedSession(f.vault.stored).refreshToken,renewed);f.x.dispose();
});
test('storage failure blocks new login/refresh, forget is explicit, signout still attempts provider revocation',async()=>{
 const f=fixture();f.vault.failClear=true;assert.equal((await signin(f.x)).phase,'storage_unavailable');assert.equal(f.calls.length,0);f.vault.failClear=false;
 await signin(f.x);await f.x.rememberSession();assert.equal((await f.x.forgetRememberedSession()).phase,'forgotten');assert.equal(f.vault.stored,null);assert.equal((await f.x.sessionClient.verify()).phase,'verified');assert.equal(f.vault.stored,null);
 await f.x.rememberSession();f.vault.failClear=true;f.rotate();assert.notEqual((await f.x.sessionClient.verify()).phase,'verified');assert.ok(!f.requests.some(r=>r.url.endsWith('grant_type=refresh_token')));
 assert.equal((await f.x.signOut()).phase,'revocation_unconfirmed');assert.equal(f.calls.filter(x=>x==='signOut').length,1);f.x.dispose();
});
test('successful restore without durable replacement remains a verified session only',async()=>{
 const vault=memory(saved());vault.failSave=true;const f=fixture({vault});assert.equal((await f.x.restoreRememberedSession()).phase,'restored_session_only');assert.equal(f.x.sessionClient.getState().account.accountId,id);assert.equal(vault.stored,null);f.x.dispose();
});
test('account management integrated through trusted runtime returns sanitized profile, optimistic rename and no account ID',async()=>{
 const f=fixture({management:true});assert.equal((await f.x.accountStatus()).phase,'unavailable');await signin(f.x);
 const status=await f.x.accountStatus();assert.deepEqual(status,{phase:'complete',username:'Kernel_Player',nextRenameEpoch:null,linkedProviders:['email','google'],mfaSatisfied:false});
 assert.equal((await f.x.renameAccount({expectedUsername:'Other_Player',username:'New_Player'})).phase,'username_changed');
 assert.equal((await f.x.renameAccount({expectedUsername:'Kernel_Player',username:'New_Player',accountId:id})).phase,'invalid_input');
 assert.equal((await f.x.renameAccount({expectedUsername:'Kernel_Player',username:'New_Player'})).username,'New_Player');await f.x.signOut();assert.equal((await f.x.accountStatus()).phase,'unavailable');f.x.dispose();
});
test('private social sign-in verifies existing account or revokes unlinked provider session',async()=>{
 for(const good of [true,false]){
  let revoked=0;const social=()=>({start:async()=>({phase:'signed_in_unverified'}),getSession:async()=>({data:{session:{access_token:access,refresh_token:refresh}}}),signOut:async()=>{revoked++;return {phase:'signed_out'};},cancel:async()=>({phase:'cancelled'}),dispose(){}});
  const f=fixture({management:true,social,verifyStatus:good?200:401});
  assert.equal((await f.x.signInSocial('google')).phase,good?'signed_in_unverified':'social_account_not_linked');assert.equal(revoked,good?0:1);f.x.dispose();
 }
});
test('management client refuses wrong account response, stale state, injected identity and unsupported provider projections',async()=>{
 const state=Object.freeze({phase:'verified',account:Object.freeze({accountId:id,emailVerified:true,profileComplete:true,mfaSatisfied:false})});let live=state,p=projection(),n=0;
 const c=createAccountManagementClient({origin,getSession:async()=>({data:{session:{access_token:access}}}),verify:async()=>state,getState:()=>live,assertCurrent:()=>true,request:async()=>{n++;return json(p);}});
 assert.equal((await c.status()).phase,'complete');p=projection(other);assert.equal((await c.status()).phase,'unavailable');p={...projection(),linkedProviders:['github']};assert.equal((await c.status()).phase,'unavailable');
 live={...state};assert.equal((await c.status()).phase,'session_invalid');assert.equal(n,3);c.dispose();assert.equal((await c.status()).phase,'unavailable');
});

test('pending restore verification cannot expose a different account to public callers',async()=>{let entered,release;const ready=new Promise(r=>entered=r),gate=new Promise(r=>release=r);const f=fixture({vault:memory(saved()),accountId:other,management:true,holdVerification:()=>{entered();return gate;}});try{const p=f.x.restoreRememberedSession();await ready;assert.equal(f.x.sessionClient.getState().account,null);assert.notEqual((await f.x.sessionClient.verify()).phase,'verified');assert.notEqual((await f.x.accountStatus()).phase,'complete');release();assert.equal((await p).phase,'sign_in_required');assert.equal(f.x.sessionClient.getState().account,null);assert.equal(f.vault.stored,null);}finally{release();f.x.dispose();}});

test('linked Google and Discord sessions use the existing persistence and same-account restore boundary',async()=>{
 for(const provider of ['google','discord']){
  let selected,revoked=0;const social=()=>({start:async p=>{selected=p;return {phase:'signed_in_unverified'};},getSession:async()=>({data:{session:{access_token:access,refresh_token:refresh}}}),signOut:async()=>{revoked++;return {phase:'signed_out'};},cancel:async()=>({phase:'cancelled'}),dispose(){}});
  const vault=memory(),f=fixture({management:true,social,vault});
  assert.equal((await f.x.signInSocial(provider)).phase,'signed_in_unverified');assert.equal(selected,provider);
  assert.equal((await f.x.sessionClient.verify()).account.accountId,id);
  assert.equal((await f.x.rememberSession()).phase,'remembered');assert.deepEqual(decodeRememberedSession(vault.stored),{accountId:id,refreshToken:refresh});f.x.dispose();
  const next=fixture({management:true,social,vault});assert.equal((await next.x.restoreRememberedSession()).phase,'restored');assert.equal(next.x.sessionClient.getState().account.accountId,id);assert.equal(decodeRememberedSession(vault.stored).refreshToken,renewed);
  assert.equal((await next.x.signOut()).phase,'signed_out');assert.equal(vault.stored,null);next.x.dispose();
  const denied=fixture({management:true,social,verifyStatus:401});assert.equal((await denied.x.signInSocial(provider)).phase,'social_account_not_linked');assert.equal(revoked,1);denied.x.dispose();
 }
});
