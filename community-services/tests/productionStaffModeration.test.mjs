import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createProductionStaffModerationService} from '../api/productionStaffModerationService.mjs';
import {createProductionBridge} from '../api/productionBridge.mjs';
import {createAlphaNodeReadIngress} from '../api/alphaNodeReadIngress.mjs';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
const owner='erafield_migration_owner',role='erafield_staff_moderator',login='erafield_staff_login',issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',origin='https://api.erafield.net';
const h='a'.repeat(64),asset='b'.repeat(64),id=()=>randomUUID(),sha=v=>createHash('sha256').update(v).digest('hex');
let db,dataDir,actor,creator,third,scenario,version,version2,review,review2,reportId,withdrawInput,profile,plan,service,reset=Promise.resolve(),current=true,ctxOverride=null,commitFailure=false,authCalls=0;
const q=(s,p=[])=>db.query(s,p),one=async(s,p=[])=>(await q(s,p)).rows[0];
const as=async(r,fn)=>{await db.exec('SET ROLE '+r);try{return await fn();}finally{await db.exec('RESET ROLE');}};
const readSql=f=>readFile(new URL('../database/access/'+f,import.meta.url),'utf8');
async function account(name){
 const subject=id(),session=id();
 const accountId=(await as(owner,()=>one('INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id',[name]))).account_id;
 await as(owner,()=>q('INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES($1,$2,$3)',[issuer,subject,accountId]));
 await q("INSERT INTO auth.users(id,aud,role,email_confirmed_at,is_anonymous,is_sso_user) VALUES($1,'authenticated','authenticated',statement_timestamp()-interval '1 minute',false,false)",[subject]);
 await q("INSERT INTO auth.sessions(id,user_id,aal,created_at,refresh_token_counter) VALUES($1,$2,'aal1',statement_timestamp()-interval '1 minute',0)",[session,subject]);
 await q("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'password')",[session]);
 return {accountId,subject,session};
}
const context=a=>({issuer,subject:a.subject,sessionId:a.session,accountId:a.accountId,governanceRevision:a.revision??'0',aal2:a.mfa??false,expiresEpoch:Math.floor(Date.now()/1000)+300});
async function publish(ordinal,expected){
 return as(owner,async()=>{
  const v=(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,$2,$3,$4,1000) RETURNING version_id",[scenario,ordinal,'Fixture v'+ordinal,h])).version_id;
  const r=(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5) AS id',[creator.accountId,id(),scenario,v,expected])).id;
  await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES($1,$2,$3,$3,$3)',[scenario,v,h]);
  await q('INSERT INTO erafield_private.scenario_dependency_bindings(scenario_id,version_id,owner_id,profile_sha256,package_sha256,package_bytes,plan_sha256,plan_json,asset_digests) VALUES($1,$2,$3,$4,$5,1000,$6,$7,ARRAY[$8]::text[])',[scenario,v,creator.accountId,sha(profile),h,sha(plan),plan,asset]);
  await q('SELECT erafield_private.finalize_publication($1,$2)',[creator.accountId,r]);return v;
 });
}
const pool={async connect(){
 await reset;let rolledBack=false;
 return {async query(s,p=[]){
  if(/^BEGIN|^SET LOCAL|^SET TRANSACTION|^ROLLBACK|^COMMIT/.test(s)){
   await db.exec(s+';');if(s==='ROLLBACK')rolledBack=true;if(s.startsWith('BEGIN'))await db.exec('SET LOCAL SESSION AUTHORIZATION '+login);if(s==='COMMIT'&&commitFailure){commitFailure=false;throw Error('fixture lost commit acknowledgement');}return {rows:[],command:s.split(' ')[0]};
  }return db.query(s,p);
 },release(){reset=(async()=>{await db.close();db=new PGlite(dataDir);await db.waitReady;})().catch(e=>{throw e;});}};
}};
const tokenMap=new Map();
const authority={
 async resolve(t){authCalls++;const a=tokenMap.get(t);return a?{accountId:a.accountId,governanceRevision:a.revision??'0',emailVerified:true,profileComplete:true}:null;},
 async currentWriteContext(t,s){return ctxOverride??context(tokenMap.get(t));},
 async isCurrent(){return current;}
};
const request=(a,path,method='GET',v=null,extra={})=>{
 const text=v===null?null:typeof v==='string'?v:JSON.stringify(v);
 return new Request(origin+path,{method,headers:{...(a?{Authorization:'Bearer '+a}:{}),...(text===null?{}:{'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(text))}),...extra},...(text===null?{}:{body:text})});
};
async function call(r){const response=await service.handle(r);await reset;return {status:response.status,body:await response.json()};}
const action=(who,operation,v)=>call(request(who,'/v1/staff/moderation','POST',{operation,...v}));
const expect=async(p,status,code)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));if(code)assert.equal(r.body.error?.code,code);return r.body.result??r.body;};
const publicPage=(v=version,extra='')=>call(request(null,'/v1/workshop/reviews?scenarioId='+scenario+'&versionId='+v+extra));
before(async()=>{
 dataDir=await mkdtemp(join(tmpdir(),'erafield-workshop-fixture-'));db=new PGlite(dataDir);
 await db.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE erafield_migration_owner NOLOGIN NOINHERIT NOBYPASSRLS; GRANT erafield_migration_owner TO postgres WITH INHERIT FALSE,SET TRUE; GRANT CREATE ON DATABASE postgres TO erafield_migration_owner; SET ROLE erafield_migration_owner; ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;");
 for(const f of (await readdir(new URL('../database/',import.meta.url))).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL('../database/'+f,import.meta.url),'utf8'));
 await db.exec('RESET ROLE; REVOKE CREATE ON DATABASE postgres FROM erafield_migration_owner;');
 const fixture=await readFile(new URL('./sessionReaderAccess.test.mjs',import.meta.url),'utf8'),shape=fixture.match(/await db\.exec\(("(?:[^"\\]|\\.)*CREATE SCHEMA auth;(?:[^"\\]|\\.)*")\);/);
 assert.ok(shape);await db.exec(JSON.parse(shape[1]));
 await db.exec('CREATE TABLE auth.identities(user_id uuid REFERENCES auth.users(id),provider text); ALTER TABLE auth.identities ENABLE ROW LEVEL SECURITY;');
 actor=await account('Reviewer_QA');creator=await account('Creator_QA');third=await account('Reporter_QA');
 tokenMap.set('actor.fixture.token',actor);tokenMap.set('creator.fixture.token',creator);tokenMap.set('third.fixture.token',third);
 for(const f of ['catalogue_reader_candidate.sql','session_reader_candidate.sql','runtime_reader_roles_candidate.sql','social_writer_candidate.sql','production_identity_candidate.sql','account_management_candidate.sql'])await db.exec(await readSql(f));
 await db.exec(await readSql('social_writer_versioned_upgrade_candidate.sql'));
 await db.exec(await readSql('workshop_lifecycle_candidate.sql'));
 await db.exec(await readSql('staff_moderation_candidate.sql'));
 assert.equal((await one("SELECT rolcanlogin FROM pg_roles WHERE rolname='erafield_staff_login'")).rolcanlogin,false);
 await as(owner,async()=>{
  await q("UPDATE erafield_private.accounts SET role='moderator' WHERE account_id=$1",[actor.accountId]);
  actor.revision=(await one("SELECT governance_revision::text AS revision FROM erafield_private.accounts WHERE account_id=$1",[actor.accountId])).revision;
  await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[actor.accountId,'123456789012345678',id(),h]);
 });
 const factor=id();await q("INSERT INTO auth.mfa_factors(id,user_id,status,factor_type) VALUES($1,$2,'verified','totp')",[factor,actor.subject]);
 await q("UPDATE auth.sessions SET aal='aal2',factor_id=$1 WHERE id=$2",[factor,actor.session]);
 await q("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'mfa/totp')",[actor.session]);actor.mfa=true;
 scenario=(await as(owner,()=>one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[creator.accountId]))).scenario_id;
 profile=JSON.stringify({schema:'erafield-runtime-default-profile/1',target:'desktop-nondefault-import'});plan='{}';
 await as(owner,async()=>{
  await q('INSERT INTO erafield_private.runtime_default_profiles(profile_sha256,profile_json) VALUES($1,$2)',[sha(profile),profile]);
  await q("INSERT INTO erafield_private.scenario_dependency_assets(asset_sha256,asset_kind,asset_bytes,technical_sha256,policy_sha256,storage_sha256) VALUES($1,'tiled-map',1000,$2,$2,$2)",[asset,h]);
 });
 version=await publish(1,null);
 await db.exec('ALTER ROLE erafield_staff_login LOGIN;'); // local fixture flag only, no password
 service=createProductionStaffModerationService({origin,sessionAuthority:authority,pool});
 assert.equal(await service.probe(),true);await reset;
});
after(async()=>{if(db){await reset;await db.close();await rm(dataDir,{recursive:true,force:true});}});

// Synthetic reports use existing canonical functions. No provider network.
const page=kind=>action('actor.fixture.token','page',{kind,afterId:null,limit:25});
let contentId,reviewId,decisionReq;
test('real restricted SQL bridge: queue, access control, exact decisions and replay',async()=>{
 await as(owner,async()=>{
 contentId=(await one("SELECT erafield_private.submit_content_report($1,$2,$3,$4,NULL,'content','fixture report') AS id",[third.accountId,id(),scenario,version])).id;
 const rev=(await one("SELECT erafield_private.write_workshop_review($1,$2,$3,$4,NULL,'fixture review') AS id",[third.accountId,id(),scenario,version])).id;
 reviewId=(await one("SELECT erafield_private.report_workshop_review($1,$2,$3,$4,$5,'content','fixture report') AS id",[creator.accountId,id(),scenario,version,rev])).id;
 });
 const cp=await expect(page('content'),200);assert.equal(cp.items.length,1);assert.equal(cp.items[0].reportId,contentId);assert.equal(Object.hasOwn(cp.items[0],'reporterId'),false);
 const rp=await expect(page('review'),200);assert.equal(rp.items[0].reportId,reviewId);assert.equal(rp.items[0].reviewBody,'fixture review');
 await expect(action('third.fixture.token','page',{kind:'content',afterId:null,limit:1}),403,'STAFF_MFA_REQUIRED');
 await expect(action(null,'page',{kind:'content',afterId:null,limit:1}),401,'SESSION_INVALID');
 await expect(action('actor.fixture.token','page',{kind:'content',afterId:null,limit:26}),400,'INVALID_BODY');
 await expect(action('actor.fixture.token','page',{kind:'content',afterId:null,limit:1,actorId:actor.accountId}),400,'INVALID_BODY');
 decisionReq={kind:'content',requestId:id(),reportId:contentId,outcome:'unlist',reason:'Fixture decision'};
 const d=await expect(action('actor.fixture.token','decide',decisionReq),200);
 assert.equal((await expect(action('actor.fixture.token','decide',decisionReq),200)).decisionId,d.decisionId);
 await expect(action('actor.fixture.token','decide',{...decisionReq,reason:'changed'}),409,'IDEMPOTENCY_CONFLICT');
 assert.equal((await expect(page('content'),200)).items.length,0);
 const d2=await expect(action('actor.fixture.token','decide',{kind:'review',requestId:id(),reportId:reviewId,outcome:'hide',reason:'Fixture review decision'}),200);
 assert.ok(d2.decisionId);assert.equal((await expect(page('review'),200)).items.length,0);
 await as(owner,async()=>{
 assert.equal((await one("SELECT visibility FROM erafield_private.scenarios WHERE scenario_id=$1",[scenario])).visibility,'unlisted');
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.moderation_audit')).n,1);
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.workshop_review_decisions')).n,1);
 });
});
test('revoked Discord observation, stale revision, and revoked factor fail closed',async()=>{
 await as(owner,()=>q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,false,$4)',[actor.accountId,'123456789012345678',id(),h]));
 await expect(page('content'),403,'STAFF_DISCORD_REQUIRED');
 await as(owner,()=>q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[actor.accountId,'123456789012345678',id(),h]));
 const old=actor.revision;actor.revision='0';await expect(page('content'),401,'SESSION_INVALID');actor.revision=old;
 await q("UPDATE auth.mfa_factors SET status='unverified' WHERE user_id=$1",[actor.subject]);
 await expect(page('content'),401,'SESSION_INVALID');
});
test('restricted role has only bridge access, not underlying tables or helper',async()=>{
 await as(role,async()=>{
 for(const sql of ['SELECT * FROM erafield_private.content_reports','SELECT * FROM auth.users','SELECT erafield_staff_bridge.require_staff(NULL,NULL,NULL,NULL,NULL,NULL,NULL)'])await assert.rejects(q(sql),{code:'42501'});
 });
 await as('authenticated',()=>assert.rejects(q('SELECT erafield_staff_bridge.report_page(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)'),{code:'42501'}));
});
