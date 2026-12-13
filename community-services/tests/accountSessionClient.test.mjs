import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAccountSessionClient} from '../client/accountSessionClient.mjs';
import {createAccountSessionReadService} from '../api/accountSessionReadService.mjs';
const origin='https://alpha.invalid',token='signed.fixture.token',id=randomUUID();
const identity={schemaVersion:1,accountId:id,emailVerified:true,profileComplete:true,mfaSatisfied:false};
const response=(body=identity,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
const session=(t=token)=>({data:{session:{access_token:t,user:{id:randomUUID()}}},error:null});
const fixture=opts=>createAccountSessionClient({origin,getSession:async()=>session(),request:async()=>response(),...opts});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
test('verified identity is exclusively the backend canonical projection',async()=>{
 const seen=[];const client=fixture({request:async r=>{seen.push(r);return response();}});
 assert.equal(client.getState().phase,'signed_out');
 const result=await client.verify();
 assert.deepEqual(result,{phase:'verified',account:{accountId:id,emailVerified:true,profileComplete:true,mfaSatisfied:false}});
 assert.ok(Object.isFrozen(result)&&Object.isFrozen(result.account));
 assert.equal(seen.length,1);const r=seen[0];assert.equal(r.url,origin+'/v1/me/session');assert.equal(r.method,'GET');assert.equal(r.headers.get('authorization'),'Bearer '+token);assert.equal(r.credentials,'omit');assert.equal(r.redirect,'error');assert.equal(r.cache,'no-store');
 assert.equal(JSON.stringify(result).includes(token),false);
});
test('no provider session never issues an API request',async()=>{
 const c=fixture({getSession:async()=>({data:{session:null}}),request:()=>assert.fail()});
 assert.equal((await c.verify()).phase,'signed_out');
});
test('provider errors/malformed credentials are not identity proof',async()=>{
 for(const data of [{error:Error('fixture details')},{data:{session:{access_token:'bad'}}},{data:{}},null]){
  const c=fixture({getSession:async()=>data,request:()=>assert.fail()});assert.deepEqual(await c.verify(),{phase:'unavailable',account:null});
 }
});
test('401 clears identity; service outage or malformed response never leaves stale identity',async()=>{
 for(const res of [response({},401),response({},503),response({...identity,role:'admin'}),response({...identity,accountId:'invalid'}),response({...identity,mfaSatisfied:'true'}),new Response(JSON.stringify(identity),{headers:{'Content-Type':'application/json'}}),new Response('x'.repeat(4097),{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}})]){
  let next=response();const c=fixture({request:async()=>next});
  assert.equal((await c.verify()).phase,'verified');next=res;
  const state=await c.verify();assert.equal(state.account,null);assert.equal(state.phase,res.status===401?'session_invalid':'unavailable');
 }
});
test('sign-out while provider lookup is pending prevents a subsequent request',async()=>{
 const d=deferred(),c=fixture({getSession:()=>d.promise,request:()=>assert.fail()});
 const p=c.verify();assert.equal(c.getState().phase,'checking');c.invalidate();d.resolve(session());
 assert.equal((await p).phase,'signed_out');
});
test('sign-out while backend lookup pending aborts transport and ignores late result',async()=>{
 const started=deferred(),pending=deferred();
 const c=fixture({request:r=>{started.resolve(r);return pending.promise;}});
 const p=c.verify(),r=await started.promise;c.invalidate();assert.equal(r.signal.aborted,true);pending.resolve(response());
 assert.equal((await p).phase,'signed_out');assert.equal(c.getState().account,null);
});
test('new verification supersedes older result even if the request adapter ignores abort',async()=>{
 const started=deferred(),pending=deferred();let count=0;const second=randomUUID();
 const c=fixture({request:r=>{if(++count===1){started.resolve(r);return pending.promise;}return Promise.resolve(response({...identity,accountId:second}));}});
 const p=c.verify();const r=await started.promise;assert.equal((await c.verify()).account.accountId,second);assert.equal(r.signal.aborted,true);
 pending.resolve(response());assert.equal((await p).account.accountId,second);assert.equal(c.getState().account.accountId,second);
});
test('real API contract integration rejects revoked session and leaves guest access separate',async()=>{
 let active=true;const snapshot=Object.freeze({accountId:id,emailVerified:true,profileComplete:true,mfaSatisfied:false});
 const handle=createAccountSessionReadService({readService:async()=>new Response('guest'),sessionAuthority:{async resolve(t){return active&&t===token?snapshot:null;},async isCurrent(){return active;}}});
 const c=fixture({request:handle});assert.equal((await c.verify()).account.accountId,id);
 active=false;assert.deepEqual(await c.verify(),{phase:'session_invalid',account:null});
 assert.equal(await (await handle(new Request(origin+'/v1/workshop'))).text(),'guest');
});
test('trusted configuration requires a canonical HTTPS origin',()=>{
 for(const v of ['http://alpha.invalid','https://alpha.invalid/','https://user@alpha.invalid','https://alpha.invalid/path','https://alpha.invalid?x=1',undefined])assert.throws(()=>fixture({origin:v}),/INVALID_ACCOUNT_CLIENT_CONFIGURATION/);
});
