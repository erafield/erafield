import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createSecureContext} from 'node:tls';
import {createAlphaDirectReadRuntime} from '../api/alphaDirectReadRuntime.mjs';
const ca=await readFile(new URL('../qa-fixtures/alpha-postgres-ca.pem',import.meta.url),'utf8');
const subject=randomUUID(),sessionId=randomUUID(),accountId=randomUUID(),project='dojiwnpjggufhpimpzmz',provider='https://'+project+'.supabase.co',issuer=provider+'/auth/v1',origin='https://alpha.invalid';
const config={origin,cataloguePassword:'C'.repeat(40),sessionPassword:'S'.repeat(40),ca,publishableKey:'sb_publishable_fixture',allowedSubjects:[subject]};
const token='signed.fixture.token';
const request=(path='/v1/me/session')=>new Request(origin+path,{headers:{Authorization:'Bearer '+token}});
function fixture({failSecond=false,failEnd=false,idleError=false,revoked=false}={}){
 const events=[],options=[],sdk=[],requests=[];
 let live=!revoked;
 class Pool{
  constructor(opts){options.push(opts);this.kind=opts.user.startsWith('erafield_catalogue')?'catalogue':'session';if(failSecond&&this.kind==='session')throw Error('fixture');events.push('new:'+this.kind);}
  on(name,callback){assert.equal(name,'error');this.onError=callback;}
  async end(){events.push('end:'+this.kind);if(failEnd&&this.kind==='session')throw Error('fixture');}
  async connect(){
   events.push('connect:'+this.kind);
   if(idleError)this.onError();
   return {query:async(sql,args)=>{
    if(sql.trimStart().startsWith('WITH r AS'))return {rows:[{ok:true}]};
    if(sql.startsWith('SELECT * FROM erafield_session_bridge.read_current_binding(')){
     assert.deepEqual(args,[issuer,subject,sessionId]);return {rows:live?[{issuer,subject,sessionId,accountId,governanceRevision:'0',sessionCurrent:true,emailVerified:true,profileComplete:true,mfaCurrent:false}]:[]};
    }
    if(/^BEGIN|^SET LOCAL|^SET TRANSACTION|^ROLLBACK|^COMMIT/.test(sql))return {rows:[],command:sql.split(' ')[0]};
    if(sql.includes('search_distributable_workshop('))return {rows:[]};
    assert.fail('Unexpected SQL');
   },release:()=>events.push('release:'+this.kind)};
  }
 }
 const createClient=(url,key,opts)=>{
  sdk.push({url,key,opts});return {auth:{async getClaims(t){
   assert.equal(t,token);const n=Math.floor(Date.now()/1000);
   return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:subject,session_id:sessionId,aal:'aal1',iat:n-1,exp:n+300}}};
  }}};
 };
 const fetchImpl=async r=>{requests.push(r);return new Response('{}');};
 const handler=createAlphaDirectReadRuntime({config,Pool,createClient,fetchImpl});
 return {handler,events,options,sdk,requests,Pool,createClient,fetchImpl,revoke(){live=false;}};
}
test('exact CA is accepted by Node TLS; credentials and connection limit pinned to distinct roles',async()=>{
 assert.ok(createSecureContext({ca}));const x=fixture(),r=await x.handler(request());
 assert.equal(r.status,200);assert.equal((await r.json()).accountId,accountId);
 assert.equal(x.options.length,2);
 for(const [i,role] of ['erafield_catalogue_login','erafield_session_login'].entries()){
  const p=x.options[i];assert.equal(p.user,role+'.'+project);assert.equal(p.host,'aws-1-eu-west-1.pooler.supabase.com');assert.equal(p.database,'postgres');assert.equal(p.port,5432);assert.equal(p.max,1);
  assert.deepEqual(p.ssl,{ca,rejectUnauthorized:true,servername:p.host});assert.equal(p.password,i?config.sessionPassword:config.cataloguePassword);
 }
 assert.equal(x.sdk.length,1);assert.equal(x.sdk[0].url,provider);assert.equal(x.sdk[0].key,config.publishableKey);
 assert.deepEqual(x.sdk[0].opts.auth,{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false});
 assert.ok(x.events.includes('end:catalogue')&&x.events.includes('end:session'));assert.ok(!x.events.includes('connect:catalogue'));
 x.revoke();assert.equal((await x.handler(request())).status,401);assert.equal(x.options.length,4);assert.equal(x.sdk.length,2);
});
test('public catalogue requires no provider SDK or session connection',async()=>{
 const x=fixture();assert.equal((await x.handler(request('/v1/workshop'))).status,200);assert.deepEqual(x.sdk,[]);assert.ok(x.events.includes('connect:catalogue'));assert.ok(!x.events.includes('connect:session'));assert.ok(x.events.includes('end:session'));
});
test('provider network scope allows only fixed Auth origin, rejects redirects',async()=>{
 const x=fixture();await x.handler(request());const f=x.sdk[0].opts.global.fetch;
 await f(provider+'/auth/v1/.well-known/jwks.json');assert.equal(x.requests.length,1);assert.equal(x.requests[0].redirect,'error');
 for(const url of ['https://other.invalid/auth/v1/user',provider+'/rest/v1/users',provider+'/auth/v1/../rest',provider+'/auth/v1'])assert.throws(()=>f(url),/AUTH_ORIGIN_NOT_ALLOWED/);
 assert.equal(x.requests.length,1);
});
test('configuration rejects altered certificate, shared or invalid credentials, wrong key and subject drift shape',()=>{
 const x=fixture();
 for(const bad of [{ca:ca+'x'},{sessionPassword:config.cataloguePassword},{sessionPassword:'short'},{publishableKey:'sb_secret_fixture'},{allowedSubjects:[subject,subject]},{allowedSubjects:['not-uuid']},{extra:true},{origin:'http://alpha.invalid'}]){
  assert.throws(()=>createAlphaDirectReadRuntime({config:{...config,...bad},Pool:x.Pool,createClient:x.createClient,fetchImpl:x.fetchImpl}),/INVALID_ALPHA_/);
 }
 assert.equal(x.options.length,0);
});
test('partial allocation, close or idle pool failure cannot report success',async()=>{
 for(const bad of [{failSecond:true},{failEnd:true},{idleError:true}]){
  const x=fixture(bad),r=await x.handler(request());assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:{code:'COMMUNITY_UNAVAILABLE'}});
  assert.ok(x.events.includes('end:catalogue'));
  if(!bad.failSecond)assert.ok(x.events.includes('end:session'));
 }
});
