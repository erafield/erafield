import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createSessionControlClient} from '../client/sessionControlClient.mjs';
import {createAlphaPlayerSessionRuntime} from '../client/alphaPlayerSessionRuntime.mjs';
import {createConnectedContentTransport} from '../client/connectedContentTransport.mjs';
const origin='https://api.erafield.net',provider='https://dojiwnpjggufhpimpzmz.supabase.co',token='fixture.signed.token',id=randomUUID,accountId=id(),other=id(),target=id();
const state=(a=accountId)=>Object.freeze({phase:'verified',account:Object.freeze({accountId:a,emailVerified:true,profileComplete:true,mfaSatisfied:false})});
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const listResult=(a=accountId)=>({schemaVersion:1,accountId:a,operation:'list',sessions:[{sessionId:target,createdEpoch:123,current:false,access:'eligible'}],nextAfterId:null,mfaSatisfied:false,verifiedTotpFactors:0,otherVerifiedFactors:0,canRevoke:true});
const event=(r,a=accountId)=>({schemaVersion:1,accountId:a,operation:'attempt',requestId:r.requestId,outcome:'application_revoked',action:r.operation,targetSessionId:r.targetSessionId??null,cutoffEpoch:123});
function fixture(send){let s=state(),calls=[];const c=createSessionControlClient({origin,getSession:async()=>({data:{session:{access_token:token}}}),verify:async()=>s,getState:()=>s,assertCurrent:()=>true,request:async r=>{assert.equal(r.url,origin+'/v1/me/sessions');assert.equal(r.headers.get('authorization'),'Bearer '+token);const v=await r.json();calls.push(v);return send(v,s.account.accountId);}});return {c,calls,switch(a){s=state(a);c.invalidate();}};}
test('trusted client projects only sanitized owner session data; validates identity, result shape and mutation',async()=>{
 const f=fixture((r,a)=>json(r.operation==='list'?listResult(a):event(r,a)));
 const l=await f.c.list();assert.equal(l.phase,'complete');assert.equal(l.sessions[0].sessionId,target);assert.equal(l.accountId,undefined);assert.equal(l.verifiedTotpFactors,0);
 const v=await f.c.revokeSession(target);assert.equal(v.phase,'application_revoked');assert.equal(v.targetSessionId,target);assert.equal(v.requestId,f.calls[1].requestId);assert.equal(v.accountId,undefined);
 assert.equal((await f.c.revokeSession({sessionId:target})).phase,'invalid_input');
 const bad=fixture(()=>json({...listResult(),refreshToken:'no'}));assert.equal((await bad.c.list()).phase,'unavailable');
 const wrong=fixture(()=>json(listResult(other)));assert.equal((await wrong.c.list()).phase,'unavailable');
});
test('lost mutation is never automatically retried; missing attempt remains fenced, exact durable acknowledgement releases it',async()=>{
 let original,ack=false;const f=fixture(r=>{if(r.operation==='revokeOthers'){original=r;throw Error('response lost');}if(r.operation==='attempt')return json(ack?event(original):{schemaVersion:1,accountId,operation:'attempt',requestId:r.requestId,outcome:'not_recorded'});return json(listResult());});
 const lost=await f.c.revokeOthers();assert.equal(lost.phase,'reconciliation_required');assert.equal(lost.requestId,original.requestId);
 assert.deepEqual(await f.c.revokeSession(target),lost);assert.equal(f.calls.length,1);
 assert.deepEqual(await f.c.attempt(lost.requestId),lost);assert.equal(f.calls.length,2);
 ack=true;assert.equal((await f.c.attempt(lost.requestId)).phase,'application_revoked');assert.equal(f.calls.length,3);
 assert.equal((await f.c.list()).phase,'complete');
});
test('pending request IDs are account bound and not leaked to a different canonical account',async()=>{
 const f=fixture((r,a)=>{if(r.operation==='list')return json(listResult(a));if(a===accountId)throw Error();return json(event(r,a));});
 const lost=await f.c.revokeOthers();f.switch(other);
 assert.equal((await f.c.list()).phase,'complete');const done=await f.c.revokeSession(target);assert.equal(done.phase,'application_revoked');assert.notEqual(done.requestId,lost.requestId);
 f.switch(accountId);assert.deepEqual(await f.c.revokeSession(target),lost);
});
test('runtime capability is explicit, ordinary session verification stays authoritative, no ambient provider operation',async()=>{
 let callback,session=null,calls=[];
 const auth={async signInWithPassword(){session={access_token:token};callback('SIGNED_IN',session);return {data:{session}};},async getSession(){return {data:{session}};},async signOut(){return {error:null};},async signUp(){},async verifyOtp(){},onAuthStateChange(fn){callback=fn;fn('INITIAL_SESSION',null);return {data:{subscription:{unsubscribe(){}}}};}};
 const opts={origin,publishableKey:'sb_publishable_fixture',productionAccounts:true,accountManagement:true,createClient:()=>({auth}),fetchImpl:async r=>{calls.push(r.url);if(r.url===origin+'/v1/me/session')return json({schemaVersion:1,accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false});if(r.url===origin+'/v1/me/sessions'){const v=await r.json();return json(v.operation==='list'?listResult():event(v));}throw Error('unexpected');}};
 const old=createAlphaPlayerSessionRuntime(opts);assert.equal(old.listSessions,undefined);old.dispose();
 assert.throws(()=>createAlphaPlayerSessionRuntime({...opts,accountManagement:false,sessionControl:true}));
 const rt=createAlphaPlayerSessionRuntime({...opts,sessionControl:true});try{assert.equal((await rt.listSessions()).phase,'unavailable');assert.equal((await rt.signIn('fixture@example.invalid','Fixture!1','captcha')).phase,'signed_in_unverified');assert.equal((await rt.listSessions()).phase,'complete');assert.equal((await rt.revokeOtherSessions()).phase,'application_revoked');assert.ok(calls.every(s=>s.startsWith(origin)));}finally{rt.dispose();}
});
test('trusted HTTPS transport does not admit new route without exact explicit capability',async()=>{
 let sent=0;const make=opts=>createConnectedContentTransport({...opts,request:()=>{sent++;throw Error('wire fixture');},lookup(){throw Error();}});
 const r=()=>new Request(origin+'/v1/me/sessions',{method:'POST',headers:{Authorization:'Bearer '+token,Accept:'application/json','Content-Type':'application/json','Content-Length':'2'},body:'{}',credentials:'omit',cache:'no-store',redirect:'error'});
 const old=make({productionAccounts:true,accountManagement:true});await assert.rejects(old.request(r()));assert.equal(sent,0);old.dispose();
 assert.throws(()=>make({productionAccounts:true,sessionControl:true}));
 const next=make({productionAccounts:true,accountManagement:true,sessionControl:true});await assert.rejects(next.request(r()));assert.equal(sent,1);next.dispose();
});
