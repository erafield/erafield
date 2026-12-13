import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAlphaFetchHandler} from '../api/alphaFetchHandler.mjs';
const origin='https://alpha.invalid',token='signed.fixture.token',subject=randomUUID(),sessionId=randomUUID(),accountId=randomUUID(),issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1';
const req=(path='/v1/me/session',options={})=>new Request(origin+path,{headers:{Authorization:'Bearer '+token},...options});
function fixture({failOpen=false,failClose=false,revoked=false,wrongRole=false}={}){
 const events=[];let active=!revoked;
 function pool(kind){return {async connect(){
  events.push(kind+':connect');return {
   async query(sql,args){
    if(sql.trimStart().startsWith('WITH r AS')){events.push(kind+':guard');return {rows:[{ok:!wrongRole}]};}
    if(sql.startsWith('SELECT * FROM erafield_session_bridge.read_current_binding(')){
     assert.deepEqual(args,[issuer,subject,sessionId]);events.push('binding');return {rows:active?[{issuer,subject,sessionId,accountId,governanceRevision:'0',sessionCurrent:true,emailVerified:true,profileComplete:true,mfaCurrent:false}]:[]};
    }
    if(/^BEGIN|^SET LOCAL|^SET TRANSACTION|^ROLLBACK|^COMMIT/.test(sql))return {rows:[],command:sql.split(' ')[0]};
    if(sql.startsWith('WITH target AS (SELECT owner_id,creator_username FROM erafield_private.workshop_distributable_catalogue')){events.push('creator');return {rows:[]};}
    if(sql.includes('search_distributable_workshop(')){events.push('catalogue');return {rows:[]};}
    assert.fail('Unexpected SQL');
   },release(){events.push(kind+':release');}
  };
 }};}
 const handler=createAlphaFetchHandler({origin,async openScope(){
  events.push('open');if(failOpen)throw Error('internal fixture');
  return {cataloguePool:pool('catalogue'),sessionPool:pool('session'),allowedSubjects:[subject],auth:{async getClaims(t){assert.equal(t,token);events.push('claims');const n=Math.floor(Date.now()/1000);return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:subject,session_id:sessionId,aal:'aal1',iat:n-1,exp:n+300}}};}},async close(){events.push('close');if(failClose)throw Error('internal fixture');}};
 }});
 return {handler,events,revoke(){active=false;}};
}
test('real account composition: verified canonical identity; revoke old credential; every scope closed',async()=>{
 const x=fixture(),a=await x.handler(req());
 assert.equal(a.status,200);assert.deepEqual(await a.json(),{schemaVersion:1,accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false});assert.equal(a.headers.get('cache-control'),'no-store');
 assert.equal(x.events.filter(v=>v==='binding').length,2);assert.equal(x.events.filter(v=>v==='session:guard').length,2);assert.equal(x.events.at(-1),'close');
 x.revoke();const b=await x.handler(req());assert.equal(b.status,401);assert.equal(b.headers.get('www-authenticate'),'Bearer');assert.equal(x.events.filter(v=>v==='open').length,2);assert.equal(x.events.filter(v=>v==='close').length,2);
});
test('public request uses catalogue only and never calls provider',async()=>{
 const x=fixture(),r=await x.handler(req('/v1/workshop'));assert.equal(r.status,200);assert.deepEqual(await r.json(),{schemaVersion:1,items:[]});
 assert.ok(x.events.includes('catalogue'));assert.ok(!x.events.includes('claims'));assert.ok(!x.events.includes('session:connect'));assert.equal(x.events.at(-1),'close');
});
test('invalid origin, unknown route, mutations, cookies and malformed auth fail before opening resources',async()=>{
 const x=fixture();
 for(const [request,status] of [[new Request('https://other.invalid/v1/workshop'),403],[req('/v1/me/session?accountId=x'),400],[req('/v1/workshop/rating'),404],[req('/v1/me/session',{method:'POST'}),405],[req('/v1/me/session',{headers:{Cookie:'x'}}),400],[req('/v1/me/session',{headers:{Origin:'https://other.invalid',Authorization:'Bearer '+token}}),403],[req('/v1/me/session',{headers:{Authorization:'Bearer fake'}}),401],[req('/v1/me/session',{headers:{}}),401]]){
  assert.equal((await x.handler(request)).status,status);
 }
 assert.deepEqual(x.events,[]);
});
test('failed open, role guard or close returns generic unavailable, never identity',async()=>{
 for(const config of [{failOpen:true},{wrongRole:true},{failClose:true}]){
  const x=fixture(config),r=await x.handler(req());assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:{code:'COMMUNITY_UNAVAILABLE'}});
  if(!config.failOpen)assert.equal(x.events.at(-1),'close');
 }
});
test('HTTPS origin exact; no generic query, write or public fallback',()=>{
 for(const origin of ['http://alpha.invalid','https://alpha.invalid/','https://alpha.invalid/path',undefined])assert.throws(()=>createAlphaFetchHandler({origin,openScope(){}}),/INVALID_ALPHA_TRANSPORT/);
});

test('creator route remains a guest catalogue read, with no session lookup',async()=>{
 const x=fixture();const r=await x.handler(req('/v1/workshop/creator?scenarioId='+randomUUID()+'&versionId='+randomUUID()));assert.equal(r.status,404);assert.deepEqual(await r.json(),{error:{code:'SCENARIO_VERSION_NOT_PUBLIC'}});assert.ok(x.events.includes('creator'));assert.ok(!x.events.includes('claims'));assert.ok(!x.events.includes('session:connect'));assert.equal(x.events.at(-1),'close');
});
