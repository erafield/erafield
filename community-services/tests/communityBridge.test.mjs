import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createProductionWorkshopLifecycleService} from '../api/productionWorkshopLifecycleService.mjs';
import {createProductionBridge} from '../api/productionBridge.mjs';
const owner='erafield_migration_owner',role='erafield_community_operator',login='erafield_community_login',issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',origin='https://api.erafield.net';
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
 for (const name of ['flagDiscovery','flagCollections']) {
  const sql=await readFile(new URL('../deploy/'+name+'.sql',import.meta.url),'utf8');
  await db.exec(sql.split('ALTER FUNCTION')[0]+'RESET ROLE; COMMIT;');
 }
 for(const name of ['community_content','community_governance','community_bridge'])await db.exec(await readSql(name+'.sql'));
 assert.equal((await one("SELECT rolcanlogin FROM pg_roles WHERE rolname='erafield_community_login'")).rolcanlogin,false);
 await as(owner,async()=>{
  await q("UPDATE erafield_private.accounts SET role='administrator' WHERE account_id=$1",[actor.accountId]);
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
 await db.exec('ALTER ROLE erafield_community_login LOGIN;'); // local fixture flag only, no password
 const community=createProductionBridge(pool,'community');
 service=createProductionWorkshopLifecycleService({origin,sessionAuthority:authority,pool,ordinaryWorkshop:true,community,fallback:()=>{throw Error('wrong route');}});
 assert.equal(await community.probe(),true);await reset;
});
after(async()=>{if(db){await reset;await db.close();await rm(dataDir,{recursive:true,force:true});}});


// The normal social login never receives the Community operator's privileges.
const post=(who,payload)=>call(request(who+'.fixture.token','/v1/workshop/actions','POST',{operation:'community',payload}));
const ok=async(w,p)=>{const response=await post(w,p);assert.equal(response.status,200,JSON.stringify([p.operation,response]));return response.body.result;};
test('real session bridge, account assurance, staff audit, report replay and loss of authority',async()=>{
 const target={kind:'scenario',scenarioId:scenario,versionId:version};
 const report={operation:'report',target,requestId:id(),category:'content',explanation:'Private reporter text'};
 const self=await ok('third',{operation:'self'});
 assert.equal(self.role,null);
 assert.equal((await post('third',{operation:'queue'})).status,403);
 assert.equal((await post('third',{operation:'self',actor:actor.accountId})).status,400);
 assert.equal((await post('third',{...report,attestation:{}})).status,400);
 assert.equal((await post('creator',report)).status,403);
 assert.equal((await ok('actor',{operation:'self'})).role,'administrator');
 const {reportId}=await ok('third',report);
 assert.deepEqual(await ok('third',report),{reportId});
 assert.equal((await post('third',{...report,explanation:'Different'})).status,409);
 const {items}=await ok('actor',{operation:'queue'});
 assert.equal(items[0].reportId,reportId);
 assert.equal(items[0].target.title,'Fixture v1');
 assert.ok(!JSON.stringify(items).includes(third.accountId));
 const decide={operation:'decide',rule:'Rule 1',reason:'Synthetic QA decision',outcome:'remove',reportId,requestId:id()};
 assert.equal((await post('third',decide)).status,403);
 assert.equal((await post('actor',{...decide,rule:' '})).status,400);
 const removal=await ok('actor',decide);
 assert.deepEqual(await ok('actor',decide),removal);
 assert.equal((await ok('actor',{operation:'receipt',originalId:decide.requestId})).recorded,true);
 assert.equal((await ok('creator',{operation:'receipt',originalId:decide.requestId})).recorded,false);
 const audit=await ok('actor',{operation:'audit'});
 assert.equal(audit.items.length,1);
 assert.equal(audit.items[0].targetId,reportId);
 for(const command of ['DELETE FROM erafield_private.community_receipts',"UPDATE erafield_private.community_receipts SET reason='rewritten'"]){
  await assert.rejects(as(owner,()=>q(command+' WHERE request_id=$1',[decide.requestId])),{code:'23514',message:'IMMUTABLE_CLOUD_REVISION'});
 }
 assert.ok(!JSON.stringify(audit).includes(third.accountId));
 const notice=await ok('creator',{operation:'notices'});
 assert.equal(notice.items[0].decisionId,removal.decisionId);
 const appeal=await ok('creator',{operation:'appeal',requestId:id(),decisionId:removal.decisionId,explanation:'Review please'});
 assert.ok(appeal.appealId);
 assert.equal((await ok('actor',{operation:'appeals'})).items.length,0);
 const award={operation:'badge',badge:'closed_beta_tester',revision:'0',action:'award',accountId:third.accountId,reason:'Test participation',requestId:id()};
 assert.equal((await post('third',award)).status,403);
 const grant=await ok('actor',award);
 assert.deepEqual(await ok('actor',award),grant);
 const a=await ok('actor',{operation:'account',accountId:third.accountId});
 assert.equal(a.role,'player');assert.equal(a.badgeRevision,'1');
 await ok('third',{operation:'selectBadges',revision:'1',badges:[award.badge],requestId:id()});
 assert.deepEqual((await ok('third',{operation:'self'})).displayed,[award.badge]);
 assert.equal((await post('third',{operation:'audit'})).status,403);
 const people=await ok('creator',{operation:'indicators',accountIds:[third.accountId]});
 assert.deepEqual(people.items[0].displayed,[award.badge]);assert.equal(people.items[0].staffRole,null);
 await ok('actor',{...award,requestId:id(),revision:'2',action:'revoke'});
 assert.deepEqual((await ok('third',{operation:'self'})).displayed,[]);
 ctxOverride={...context(actor),aal2:false};
 assert.equal((await post('actor',{operation:'audit'})).status,401);ctxOverride=null;
 await as(owner,()=>q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,false,$4)',[actor.accountId,'123456789012345678',id(),h]));
 assert.deepEqual(await ok('actor',decide),removal);
 assert.equal((await ok('actor',{operation:'self'})).role,'administrator');
 await as(owner,()=>q("UPDATE erafield_private.accounts SET role='administrator' WHERE account_id=$1",[third.accountId]));
 await as(owner,()=>q("UPDATE erafield_private.accounts SET role='player' WHERE account_id=$1",[actor.accountId]));
 assert.ok([401,403].includes((await post('actor',decide)).status));
});
