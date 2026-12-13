import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createSupabaseSessionAuthority} from '../api/supabaseSessionAuthority.mjs';
import {createAlphaSocialService} from '../api/alphaSocialService.mjs';
import {createPostgresSocialWriteRepository} from '../api/postgresSocialWriteRepository.mjs';
const origin='https://alpha.invalid',issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',subject=randomUUID(),sessionId=randomUUID(),accountId=randomUUID(),scenarioId=randomUUID(),token='signed.fixture.token';
const now=1800000000000;
const tuple={issuer,subject,sessionId,accountId,governanceRevision:'0',aal2:false,expiresEpoch:now/1000+120};
const req=(data={scenarioId,stars:4},path='/v1/workshop/rating',extra={})=>new Request(origin+path,{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:typeof data==='string'?data:JSON.stringify(data),...extra});
function fixture({guard=true,sqlError=null,invalidResult=false,revokeDuring=false}={}){
 let active=true,reads=0,claims=0;
 const events=[],params=[],reportId=randomUUID();
 const authority=createSupabaseSessionAuthority({issuer,allowedSubjects:[subject],clock:()=>now,auth:{async getClaims(){claims++;return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:subject,session_id:sessionId,aal:'aal1',iat:now/1000-1,exp:now/1000+120}}};}},async readCurrentBinding(){
  reads++;if(revokeDuring&&reads===2)active=false;
  return active?{issuer,subject,sessionId,accountId,governanceRevision:'0',sessionCurrent:true,emailVerified:true,profileComplete:true,mfaCurrent:false}:null;
 }});
 const pool={async connect(){events.push('connect');return {
  async query(sql,args){
   if(sql.trimStart().startsWith('WITH r AS')){events.push('guard');assert.deepEqual(args,['erafield_social_login','erafield_social_writer']);return {rows:[{ok:guard}]};}
   if(sql==='SELECT 1'){events.push('probe');assert.deepEqual(args,[]);return {rows:[{'?column?':1}]};}
   if(sql.includes(' FROM erafield_social_bridge.list_bookmarks(')||sql.startsWith('SELECT erafield_social_bridge.submit_report(')){events.push('write');params.push(args);if(sqlError)throw Object.assign(Error(sqlError),{code:'23514'});return {rows:sql.includes('list_bookmarks(')?[]:[{result:invalidResult?null:reportId}]};}
   if(sql.startsWith('SELECT erafield_social_bridge.set_')){events.push('write');params.push(args);if(sqlError)throw Object.assign(Error(sqlError),{code:'23514'});return {rows:[{result:invalidResult?null:args[8]}]};}
   if(/^BEGIN|^SET LOCAL|^ROLLBACK|^COMMIT/.test(sql)){events.push(sql.split(' ')[0]);return {rows:[],command:sql.split(' ')[0]};}
   assert.fail('Unexpected SQL');
  },release(d){events.push(['release',d]);}
 };}};
 const repository=createPostgresSocialWriteRepository(pool),handle=createAlphaSocialService({readService:async()=>new Response('guest'),sessionAuthority:authority,repository});
 return {handle,repository,events,params,reportId,stats:()=>({claims,reads}),revoke(){active=false;}};
}
test('exact canonical context and typed parameterized mutation only; committed before response',async()=>{
 const x=fixture(),r=await x.handle(req());assert.equal(r.status,200);assert.deepEqual(await r.json(),{schemaVersion:1,stars:4});
 assert.deepEqual(x.params,[[issuer,subject,sessionId,accountId,'0',false,now/1000+120,scenarioId,4]]);
 assert.deepEqual(x.stats(),{claims:1,reads:2});assert.ok(x.events.indexOf('guard')<x.events.indexOf('write'));assert.ok(x.events.includes('COMMIT'));
 const b=await x.handle(req({scenarioId,enabled:false},'/v1/workshop/bookmark'));assert.deepEqual(await b.json(),{schemaVersion:1,enabled:false});
 assert.deepEqual(Object.keys(x.repository).sort(),['bookmark','bookmarks','probe','rate','report']);
});
test('readiness probe checks the restricted role before a fixed SELECT and never exposes SQL mutation',async()=>{
 const x=fixture();assert.equal(await x.repository.probe(),true);
 assert.ok(x.events.indexOf('guard')<x.events.indexOf('probe'));
 assert.ok(x.events.indexOf('probe')<x.events.indexOf('COMMIT'));
 assert.equal(x.events.includes('write'),false);assert.deepEqual(x.params,[]);
 const y=fixture({guard:false});
 await assert.rejects(y.repository.probe(),/UNSAFE_RUNTIME_DATABASE_ROLE/);
 assert.ok(y.events.includes('ROLLBACK'));assert.ok(!y.events.includes('probe'));assert.ok(!y.events.includes('COMMIT'));
});
test('client actor/session injection, duplicate keys, invalid input and missing auth rejected before provider or SQL',async()=>{
 const x=fixture();
 for(const r of [req({...{scenarioId,stars:4},accountId}),req({scenarioId,stars:6}),req('{"scenarioId":"'+scenarioId+'","stars":3,"stars":4}'),req({scenarioId,enabled:'false'},'/v1/workshop/bookmark'),req({scenarioId,stars:4},'/v1/workshop/rating?actor=1')])assert.equal((await x.handle(r)).status,400);
 assert.equal((await x.handle(req({scenarioId,stars:4},undefined,{headers:{'Content-Type':'application/json'}}))).status,401);
 assert.equal((await x.handle(req({scenarioId,stars:4},undefined,{headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Cookie:'x'}}))).status,400);
 assert.equal((await x.handle(req('x'.repeat(17000)))).status,413);
 assert.deepEqual(x.stats(),{claims:0,reads:0});assert.deepEqual(x.events,[]);
});
test('revocation before write context prevents checkout; SQL revocation check mapped to 401',async()=>{
 const before=fixture();before.revoke();assert.equal((await before.handle(req())).status,401);assert.deepEqual(before.events,[]);assert.equal(before.stats().reads,1);
 const during=fixture({revokeDuring:true});assert.equal((await during.handle(req())).status,401);assert.deepEqual(during.events,[]);assert.equal(during.stats().reads,2);
 const y=fixture({sqlError:'SESSION_INVALID'});assert.equal((await y.handle(req())).status,401);assert.ok(y.events.includes('ROLLBACK'));assert.ok(!y.events.includes('COMMIT'));
});
test('role guard, malformed result, unknown SQL error fail closed; known domain errors retained',async()=>{
 for(const [opts,status] of [[{guard:false},503],[{invalidResult:true},503],[{sqlError:'internal fixture'},503],[{sqlError:'SELF_RATING_DENIED'},403],[{sqlError:'SCENARIO_NOT_PUBLIC'},404]]){
  const x=fixture(opts),r=await x.handle(req());assert.equal(r.status,status);assert.ok(x.events.includes('ROLLBACK'));assert.ok(!x.events.includes('COMMIT'));
  if(opts.guard===false)assert.ok(!x.events.includes('write'));
  if(status===503)assert.deepEqual(await r.json(),{error:{code:'COMMUNITY_UNAVAILABLE'}});
 }
});
test('invalid repository context cannot issue arbitrary SQL or obtain a connection',()=>{
 const x=fixture();
 for(const c of [{...tuple,issuer:'https://other.invalid/auth/v1'},{...tuple,accountId:'invalid'},{...tuple,governanceRevision:'01'},{...tuple,extra:true}])assert.throws(()=>x.repository.rate(c,scenarioId,3),/INVALID_SOCIAL_CONTEXT/);
 assert.throws(()=>x.repository.rate(tuple,scenarioId,0),/INVALID_RATING/);
 assert.deepEqual(x.events,[]);
});
test('guest routing preserved, unknown mutation routes not implemented here',async()=>{
 const x=fixture();assert.equal(await (await x.handle(new Request(origin+'/v1/workshop'))).text(),'guest');
 assert.equal(await (await x.handle(req({scenarioId},'/v1/reviews'))).text(),'guest');
 assert.deepEqual(x.events,[]);
});

const reportBody={requestId:randomUUID(),scenarioId,versionId:randomUUID(),category:'rights',explanation:'Fixture explanation'};
const reportReq=(v=reportBody,extra={})=>req(v,'/v1/reports',{method:'POST',...extra});
const listReq=(query='')=>new Request(origin+'/v1/me/bookmarks'+query,{headers:{Authorization:'Bearer '+token}});
test('own bookmark listing and exact scenario/flag report map to fixed operations',async()=>{
 const x=fixture();let r=await x.handle(listReq('?limit=5'));assert.equal(r.status,200);assert.deepEqual(await r.json(),{schemaVersion:1,items:[]});
 assert.deepEqual(x.params[0],[issuer,subject,sessionId,accountId,'0',false,now/1000+120,5]);
 r=await x.handle(reportReq());assert.equal(r.status,200);assert.deepEqual(await r.json(),{schemaVersion:1,reportId:x.reportId});
 assert.deepEqual(x.params[1],[issuer,subject,sessionId,accountId,'0',false,now/1000+120,reportBody.requestId,scenarioId,reportBody.versionId,null,'rights','Fixture explanation']);
 const flagId=randomUUID();r=await x.handle(reportReq({requestId:reportBody.requestId,flagId,category:'other',explanation:'Flag fixture'}));assert.equal(r.status,200);
 assert.deepEqual(x.params[2].slice(7),[reportBody.requestId,null,null,flagId,'other','Flag fixture']);
});
test('invalid bookmark query and report shape never reach authority or database',async()=>{
 const x=fixture();
 for(const path of ['?limit=0','?limit=51','?limit=1&limit=2','?accountId='+accountId,'?limit=%FF'])assert.equal((await x.handle(listReq(path))).status,400);
 for(const v of [{...reportBody,actorId:accountId},{...reportBody,flagId:randomUUID()},{...reportBody,explanation:' '},{...reportBody,explanation:'x'.repeat(2001)},{...reportBody,category:'invalid'},{...reportBody,requestId:'00000000-0000-0000-0000-000000000000'}])assert.equal((await x.handle(reportReq(v))).status,400);
 assert.deepEqual(x.stats(),{claims:0,reads:0});assert.deepEqual(x.events,[]);
});
test('report errors map exactly and rollback; unknown errors generic',async()=>{
 for(const [msg,status] of [['REPORT_TARGET_NOT_PUBLIC',404],['IDEMPOTENCY_CONFLICT',409],['REPORT_RATE_LIMIT',429],['SESSION_INVALID',401],['internal fixture',503]]){
  const x=fixture({sqlError:msg}),r=await x.handle(reportReq());assert.equal(r.status,status);assert.ok(x.events.includes('ROLLBACK'));assert.ok(!x.events.includes('COMMIT'));
 }
 const y=fixture({revokeDuring:true});assert.equal((await y.handle(listReq())).status,401);assert.deepEqual(y.events,[]);
});
