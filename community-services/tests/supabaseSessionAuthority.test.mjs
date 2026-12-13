import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createSupabaseSessionAuthority} from '../api/supabaseSessionAuthority.mjs';
import {createAuthenticatedCommunityService} from '../api/authenticatedCommunityService.mjs';
import {createPostgresCommunityWriteRepository} from '../api/postgresCommunityWriteRepository.mjs';
import {createInspectionDatabase} from '../admin/inspectionDatabase.mjs';
const issuer='https://abcdefghijklmnopqrst.supabase.co/auth/v1',subject=randomUUID(),sessionId=randomUUID(),accountId=randomUUID(),token='signed.fixture.token';
const now=1800000000000;
function fixture(overrides={}){
 let clock=now,claims={iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:subject,session_id:sessionId,aal:'aal1',iat:now/1000-60,exp:now/1000+120,...overrides.claims};
 let row={issuer,subject,sessionId,accountId,governanceRevision:'0',sessionCurrent:true,emailVerified:true,profileComplete:true,mfaCurrent:false,...overrides.row};
 let calls=0,lookups=0,keys=[],authError=null,dbError=null;
 const config={issuer,allowedSubjects:[subject],clock:()=>clock,auth:{async getClaims(t){calls++;assert.equal(t,token);if(authError)throw authError;return {data:{claims},error:null};}},async readCurrentBinding(key){lookups++;keys.push(key);if(dbError)throw dbError;return row;},...overrides.config};
 const authority=createSupabaseSessionAuthority(config);
 return {authority,config,setClaims:x=>{claims={...claims,...x};},setRow:x=>{row=x===null?null:{...row,...x};},setClock:x=>{clock=x;},setAuthError:x=>{authError=x;},setDbError:x=>{dbError=x;},stats:()=>({calls,lookups,keys})};
}
test('verified provider identity is mapped only through an exact current binding, not token metadata',async()=>{
 const x=fixture({claims:{user_metadata:{accountId:randomUUID(),role:'administrator',email_verified:true},app_metadata:{role:'administrator'}}});
 const s=await x.authority.resolve(token);
 assert.deepEqual(s,{accountId,governanceRevision:'0',emailVerified:true,profileComplete:true,mfaSatisfied:false,expiresAt:now+120000});
 assert.ok(Object.isFrozen(s));assert.deepEqual(x.stats().keys,[{issuer,subject,sessionId}]);
 assert.equal(await x.authority.isCurrent(token,s),true);assert.equal(x.stats().calls,1);assert.equal(x.stats().lookups,2);
});
test('closed alpha allows at most three exact subjects and defaults to deny for empty list',async()=>{
 const x=fixture({config:{allowedSubjects:[]}});assert.equal(await x.authority.resolve(token),null);assert.equal(x.stats().calls,0);
 for(const subjects of [undefined,[subject,subject],[randomUUID(),randomUUID(),randomUUID(),randomUUID()],['bad']])assert.throws(()=>fixture({config:{allowedSubjects:subjects}}),/INVALID_SUPABASE_SESSION_AUTHORITY/);
 assert.equal(await fixture({config:{allowedSubjects:[randomUUID()]}}).authority.resolve(token),null);
 assert.throws(()=>fixture({config:{issuer:issuer+'/'}}),/INVALID_SUPABASE_SESSION_AUTHORITY/);
});
test('rejects malformed, oversized or non-JWT-shaped input before calling provider',async()=>{
 const x=fixture();
 for(const t of [null,undefined,'','a'.repeat(64),'a.b','a.b.c.d','a.b.c\n','a.b.c d','a.b.c=','a'.repeat(8192)+'.b.c'])assert.equal(await x.authority.resolve(t),null);
 assert.equal(x.stats().calls,0);
});
test('rejects wrong issuer/audience/provider role/anonymous or malformed identity and assurance',async()=>{
 for(const claims of [{iss:issuer+'/'},{aud:'anon'},{aud:['authenticated','other']},{aud:[]},{role:'service_role'},{is_anonymous:true},{is_anonymous:undefined},{sub:randomUUID()},{sub:'00000000-0000-0000-0000-000000000000'},{session_id:undefined},{session_id:randomUUID().toUpperCase()},{aal:'aal3'}]){
  const x=fixture({claims});assert.equal(await x.authority.resolve(token),null,JSON.stringify(claims));assert.equal(x.stats().lookups,0);
 }
 assert.ok(await fixture({claims:{aud:['authenticated']}}).authority.resolve(token));
});
test('expiry and malformed issued-at/not-before fail closed independently of SDK result',async()=>{
 for(const claims of [{exp:now/1000},{exp:Infinity},{exp:Number.MAX_SAFE_INTEGER},{exp:now/1000+60,iat:now/1000+61},{iat:now/1000+31},{iat:'1'},{nbf:now/1000+1},{nbf:null}]){
  const x=fixture({claims});assert.equal(await x.authority.resolve(token),null);assert.equal(x.stats().lookups,0);
 }
 const x=fixture(),s=await x.authority.resolve(token);x.setClock(now+120000);assert.equal(await x.authority.isCurrent(token,s),false);
});
test('missing binding and revoked provider session fail closed even with valid unexpired token',async()=>{
 const x=fixture();x.setRow(null);assert.equal(await x.authority.resolve(token),null);
 const y=fixture(),s=await y.authority.resolve(token);y.setRow({sessionCurrent:false});assert.equal(await y.authority.isCurrent(token,s),false);assert.equal(await y.authority.resolve(token),null);
});
test('misbound and malformed database results never become principals',async()=>{
 for(const row of [{issuer:'other'},{subject:randomUUID()},{sessionId:randomUUID()},{accountId:'invalid'},{governanceRevision:'01'},{governanceRevision:'1\n'},{governanceRevision:'9223372036854775808'},{sessionCurrent:'true'},{emailVerified:1},{profileComplete:null},{mfaCurrent:undefined}]){
  const x=fixture({row});await assert.rejects(x.authority.resolve(token),/SESSION_AUTHORITY_UNAVAILABLE/);
 }
});
test('MFA requires verified aal2 AND current authoritative evidence; email/profile ignore token claims',async()=>{
 const x=fixture({claims:{aal:'aal2',email_verified:true,user_metadata:{profileComplete:true}},row:{emailVerified:false,profileComplete:false,mfaCurrent:false}});
 assert.equal(await x.authority.resolve(token),null);
 x.setRow({mfaCurrent:true});const s=await x.authority.resolve(token);
 assert.equal(s.emailVerified,false);assert.equal(s.profileComplete,false);assert.equal(s.mfaSatisfied,true);
 x.setRow({mfaCurrent:false});assert.equal(await x.authority.isCurrent(token,s),false);
});
test('snapshot cannot be copied, transferred to another authority or used with another token',async()=>{
 const x=fixture(),s=await x.authority.resolve(token),y=fixture();
 assert.equal(await x.authority.isCurrent(token,{...s}),false);
 assert.equal(await x.authority.isCurrent('other.fixture.token',s),false);
 assert.equal(await y.authority.isCurrent(token,s),false);
 x.setRow({governanceRevision:'1'});assert.equal(await x.authority.isCurrent(token,s),false);
});
test('provider rejection returns no session; infrastructure errors remain generic',async()=>{
 const x=fixture();x.setAuthError(Object.assign(Error('private provider details'),{status:401}));assert.equal(await x.authority.resolve(token),null);
 x.setAuthError(Error('private provider details'));await assert.rejects(x.authority.resolve(token),{message:'SESSION_AUTHORITY_UNAVAILABLE'});
 const y=fixture();y.setDbError(Error('private database details'));await assert.rejects(y.authority.resolve(token),{message:'SESSION_AUTHORITY_UNAVAILABLE'});
});
test('expiry during asynchronous binding lookup is rejected',async()=>{
 let time=now;const x=fixture({config:{clock:()=>time,async readCurrentBinding(){time=now+120000;return {issuer,subject,sessionId,accountId,governanceRevision:'0',sessionCurrent:true,emailVerified:true,profileComplete:true,mfaCurrent:false};}}});
 assert.equal(await x.authority.resolve(token),null);
});
let db,realAccount,scenario,repository;
before(async()=>{
 ({db}=await createInspectionDatabase());
 realAccount=(await db.query("SELECT account_id,governance_revision::text AS rev FROM erafield_private.accounts WHERE username='Demo_Player'")).rows[0];
 scenario=(await db.query("SELECT scenario_id FROM erafield_private.workshop_publications WHERE title LIKE '1912%'")).rows[0].scenario_id;
 repository=createPostgresCommunityWriteRepository(db);
});
after(async()=>{if(db)await db.close();});
const apiFixture=()=>fixture({row:{accountId:realAccount.account_id,governanceRevision:realAccount.rev}});
const request=()=>new Request('https://alpha.invalid/v1/workshop/rating',{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({scenarioId:scenario,stars:3})});
const make=(authority,repo=repository)=>createAuthenticatedCommunityService({readService:async()=>new Response('public'),repository:repo,sessionAuthority:authority});
const rating=async()=> (await db.query('SELECT stars FROM erafield_private.workshop_ratings WHERE account_id=$1 AND scenario_id=$2',[realAccount.account_id,scenario])).rows[0].stars;
test('async verified authority flows through real account-lock repository and real rating SQL',async()=>{
 const x=apiFixture(),r=await make(x.authority)(request());
 assert.equal(r.status,200);assert.deepEqual(await r.json(),{schemaVersion:1,stars:3});assert.equal(await rating(),3);
 assert.equal(x.stats().calls,1);assert.equal(x.stats().lookups,3);
});
test('provider logout between resolution and acquired account lock denies mutation',async()=>{
 const x=apiFixture(),prior=await rating();
 const repo={withAccount(id,fn){x.setRow({sessionCurrent:false});return repository.withAccount(id,fn);}};
 const r=await make(x.authority,repo)(request());assert.equal(r.status,401);assert.equal(await rating(),prior);
});
test('revocation after resource resolution but before mutation is rechecked',async()=>{
 const x=apiFixture(),prior=await rating();
 const repo={withAccount(id,fn){return repository.withAccount(id,(account,ops)=>fn(account,{...ops,async scenario(id){const result=await ops.scenario(id);x.setRow({sessionCurrent:false});return result;},rate(){throw Error('MUTATION_SHOULD_NOT_RUN');}}));}};
 const r=await make(x.authority,repo)(request());assert.equal(r.status,401);assert.equal(await rating(),prior);
});
test('authority unavailable before or inside account lock returns generic 503',async()=>{
 const x=apiFixture();x.setDbError(Error('SECRET'));
 let r=await make(x.authority)(request());assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:{code:'COMMUNITY_UNAVAILABLE'}});
 const y=apiFixture(),repo={withAccount(id,fn){y.setDbError(Error('SECRET'));return repository.withAccount(id,fn);}};
 r=await make(y.authority,repo)(request());assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:{code:'COMMUNITY_UNAVAILABLE'}});
});
test('API explicitly selects one authority and guest reads require neither',async()=>{
 const x=apiFixture(),readService=async()=>new Response('public');
 for(const opts of [{},{sessions:{resolve(){}},sessionAuthority:x.authority},{sessionAuthority:{resolve(){}}}])assert.throws(()=>createAuthenticatedCommunityService({readService,repository,...opts}),/INVALID_AUTHENTICATED_ADAPTER/);
 assert.equal(await (await make(x.authority)(new Request('https://alpha.invalid/v1/workshop'))).text(),'public');
 assert.equal(x.stats().calls,0);
});

test('pre-MFA AAL1 token cannot authorize after authoritative session upgrades',async()=>{
 const x=fixture(),s=await x.authority.resolve(token);assert.ok(s);
 x.setRow({mfaCurrent:true});assert.equal(await x.authority.isCurrent(token,s),false);
 assert.equal(await x.authority.resolve(token),null);
 x.setClaims({aal:'aal2'});assert.equal((await x.authority.resolve(token)).mfaSatisfied,true);
});

test('server write context uses only original verified ticket and authoritative binding',async()=>{
 const x=fixture(),s=await x.authority.resolve(token);
 const context=await x.authority.currentWriteContext(token,s);
 assert.deepEqual(context,{issuer,subject,sessionId,accountId,governanceRevision:'0',aal2:false,expiresEpoch:now/1000+120});
 assert.ok(Object.isFrozen(context));assert.equal(x.stats().calls,1);
 for(const [t,v] of [['other.fixture.token',s],[token,{...s}],[token,null]])assert.equal(await x.authority.currentWriteContext(t,v),null);
 assert.equal(await fixture().authority.currentWriteContext(token,s),null);
 x.setRow({governanceRevision:'1'});assert.equal(await x.authority.currentWriteContext(token,s),null);
});
test('write context denied after revocation, unverified email/profile or expiry',async()=>{
 for(const patch of [{sessionCurrent:false},{emailVerified:false},{profileComplete:false}]){
  const x=fixture(),s=await x.authority.resolve(token);x.setRow(patch);assert.equal(await x.authority.currentWriteContext(token,s),null);
 }
 const x=fixture({row:{emailVerified:false}}),s=await x.authority.resolve(token);assert.ok(s);assert.equal(await x.authority.currentWriteContext(token,s),null);
 const y=fixture(),z=await y.authority.resolve(token);y.setClock(now+120000);assert.equal(await y.authority.currentWriteContext(token,z),null);
});
