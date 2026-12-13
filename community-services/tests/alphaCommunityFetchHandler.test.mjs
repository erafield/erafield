import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAlphaCommunityFetchHandler} from '../api/alphaCommunityFetchHandler.mjs';
const origin='https://alpha.invalid',token='signed.fixture.token',issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',subject=randomUUID(),sessionId=randomUUID(),accountId=randomUUID(),scenarioId=randomUUID(),reportId=randomUUID();
const request=(path='/v1/workshop/rating',method='PUT',v={scenarioId,stars:4},extra={})=>new Request(origin+path,{method,headers:{Authorization:'Bearer '+token,...(method==='GET'?{}:{'Content-Type':'application/json'})},...(method==='GET'?{}:{body:typeof v==='string'?v:JSON.stringify(v)}),...extra});
function fixture({enabled=true,alias=false,failClose=false,wrongRole=false,sqlError=null}={}){
 let active=true;const events=[],params=[];
 function pool(kind){return {async connect(){
  events.push(kind+':connect');return {
   async query(s,p){
    if(s.trimStart().startsWith('WITH r AS')){events.push(kind+':guard');return {rows:[{ok:!(kind==='writer'&&wrongRole)}]};}
    if(s.startsWith('SELECT * FROM erafield_session_bridge.read_current_binding(')){
     assert.deepEqual(p,[issuer,subject,sessionId]);events.push('binding');return {rows:active?[{issuer,subject,sessionId,accountId,governanceRevision:'0',sessionCurrent:true,emailVerified:true,profileComplete:true,mfaCurrent:false}]:[]};
    }
    if(s.includes('search_distributable_workshop('))return {rows:[]};
    if(s.includes('erafield_social_bridge.')){
     assert.equal(kind,'writer');events.push('write');params.push(p);
     if(sqlError)throw Object.assign(Error(sqlError),{code:'23514'});
     return {rows:s.includes('list_bookmarks(')?[]:[{result:s.includes('submit_report(')?reportId:p[8]}]};
    }
    if(/^BEGIN|^SET LOCAL|^SET TRANSACTION|^ROLLBACK|^COMMIT/.test(s)){events.push(kind+':'+s.split(' ')[0]);return {rows:[],command:s.split(' ')[0]};}
    assert.fail('Unexpected SQL');
   },release(){events.push(kind+':release');}
  };
 }};}
 function scope(social){
  events.push(social?'social:open':'read:open');
  const cataloguePool=pool('catalogue'),sessionPool=pool('session');
  return {cataloguePool,sessionPool,...(social?{writerPool:alias?sessionPool:pool('writer')}:{}),allowedSubjects:[subject],auth:{async getClaims(t){assert.equal(t,token);events.push('claims');const n=Math.floor(Date.now()/1000);return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:subject,session_id:sessionId,aal:'aal1',iat:n-1,exp:n+300}}};}},async close(){events.push(social?'social:close':'read:close');if(failClose)throw Error('fixture');}};
 }
 const handler=createAlphaCommunityFetchHandler({origin,openReadScope:async()=>scope(false),enableSocial:enabled,...(enabled?{openSocialScope:async()=>scope(true)}:{})});
 return {handler,events,params,revoke(){active=false;}};
}
test('default read-only transport does not mount any social route',async()=>{
 const x=fixture({enabled:false});
 for(const p of ['/v1/workshop/rating','/v1/workshop/bookmark','/v1/me/bookmarks','/v1/reports'])assert.equal((await x.handler(request(p))).status,404);
 assert.deepEqual(x.events,[]);
 assert.equal((await x.handler(request('/v1/workshop','GET'))).status,200);
 assert.ok(x.events.includes('read:open'));assert.ok(!x.events.includes('writer:connect'));
});
test('all four exact social routes use fresh session and guarded writer, never catalogue',async()=>{
 const x=fixture();
 for(const [r,expected] of [
 [request(),{schemaVersion:1,stars:4}],
 [request('/v1/workshop/bookmark','PUT',{scenarioId,enabled:false}),{schemaVersion:1,enabled:false}],
 [request('/v1/me/bookmarks?limit=5','GET'),{schemaVersion:1,items:[]}],
 [request('/v1/reports','POST',{requestId:randomUUID(),scenarioId,versionId:randomUUID(),category:'rights',explanation:'Fixture report'}),{schemaVersion:1,reportId}]
 ]){
  const res=await x.handler(r);assert.equal(res.status,200);assert.deepEqual(await res.json(),expected);assert.equal(res.headers.get('cache-control'),'no-store');assert.equal(x.events.at(-1),'social:close');
 }
 assert.equal(x.events.filter(v=>v==='binding').length,8);assert.equal(x.events.filter(v=>v==='writer:guard').length,4);assert.equal(x.events.filter(v=>v==='writer:COMMIT').length,4);
 assert.ok(!x.events.includes('catalogue:connect'));assert.ok(!x.events.includes('read:open'));
 assert.deepEqual(x.params[0].slice(0,6),[issuer,subject,sessionId,accountId,'0',false]);
});
test('bad origin, method, cookie, media type, length, oversized body and missing auth rejected before scope',async()=>{
 const x=fixture();
 for(const [r,status] of [
 [new Request('https://other.invalid/v1/me/bookmarks',{headers:{Authorization:'Bearer '+token}}),403],
 [request('/v1/workshop/rating','POST'),405],
 [request(undefined,undefined,undefined,{headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Cookie:'x'}}),400],
 [request(undefined,undefined,undefined,{headers:{Authorization:'Bearer '+token,'Content-Type':'text/plain'}}),415],
 [request(undefined,undefined,undefined,{headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':'2'}}),400],
 [request(undefined,undefined,'x'.repeat(17000)),413],
 [request(undefined,undefined,undefined,{headers:{'Content-Type':'application/json'}}),401],
 [request('/v1/workshop/rating?actor=1'),400]
 ])assert.equal((await x.handler(r)).status,status);
 assert.deepEqual(x.events,[]);
});
test('malformed payload and revoked session never obtain writer connection',async()=>{
 const x=fixture();assert.equal((await x.handler(request(undefined,undefined,{scenarioId,stars:4,accountId}))).status,400);
 assert.ok(!x.events.includes('claims'));x.revoke();
 assert.equal((await x.handler(request())).status,401);assert.ok(!x.events.includes('writer:connect'));assert.equal(x.events.at(-1),'social:close');
});
test('alias, guard failure, domain errors and cleanup failure remain closed',async()=>{
 for(const [opts,status] of [[{alias:true},503],[{wrongRole:true},503],[{failClose:true},503],[{sqlError:'REPORT_RATE_LIMIT'},429],[{sqlError:'IDEMPOTENCY_CONFLICT'},409]]){
  const x=fixture(opts),r=await x.handler(request());assert.equal(r.status,status);assert.equal(x.events.at(-1),'social:close');
  if(opts.alias||opts.wrongRole)assert.ok(!x.events.includes('write'));
 }
});
test('social configuration explicit, not inferred from a supplied scope',()=>{
 const openReadScope=async()=>({}),openSocialScope=async()=>({});
 for(const config of [{enableSocial:true},{openSocialScope},{enableSocial:'true',openSocialScope}])assert.throws(()=>createAlphaCommunityFetchHandler({origin,openReadScope,...config}),/INVALID_SOCIAL_TRANSPORT_CONFIGURATION/);
});
