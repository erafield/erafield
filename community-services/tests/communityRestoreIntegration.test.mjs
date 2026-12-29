import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createProductionWorkshopLifecycleService} from '../api/productionWorkshopLifecycleService.mjs';
import {createProductionBridge} from '../api/productionBridge.mjs';
import {createFilesystemObjectStore} from '../contracts/filesystemObjectStore.mjs';
import {communityMigration} from '../deploy/prepareCommunityAdministration.mjs';
import {fixturePng} from './publicContentFixture.mjs';
const owner='erafield_migration_owner',login='erafield_community_login',issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',origin='https://api.erafield.net';
const h='a'.repeat(64),id=()=>randomUUID(),sha=v=>createHash('sha256').update(v).digest('hex');
let db,dataDir,actor,creator,third,service,store,storeRoot,reset=Promise.resolve(),loseReviewReply=false;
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
const pool={async connect(){
 await reset;let reviewCommit=false;
 return {async query(s,p=[]){
  if(/^BEGIN|^SET LOCAL|^SET TRANSACTION|^ROLLBACK|^COMMIT/.test(s)){
   await db.exec(s+';');if(s.startsWith('BEGIN'))await db.exec('SET LOCAL SESSION AUTHORIZATION '+login);if(s==='COMMIT'&&reviewCommit&&loseReviewReply){loseReviewReply=false;throw Error('fixture lost commit acknowledgement');}return {rows:[],command:s.split(' ')[0]};
  }
  if(s.includes('perform_action')&&JSON.parse(p.at(-1)).operation==='reviewAppeal')reviewCommit=true;
  return db.query(s,p);
 },release(){reset=(async()=>{await db.close();db=new PGlite(dataDir);await db.waitReady;})().catch(e=>{throw e;});}};
}};
const tokenMap=new Map();
const authority={
 async resolve(t){const a=tokenMap.get(t);return a?{accountId:a.accountId,governanceRevision:a.revision??'0',emailVerified:true,profileComplete:true}:null;},
 async currentWriteContext(t,s){return context(tokenMap.get(t));},
 async isCurrent(){return true;}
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
 for(const name of ['content_writer','social_writer_versioned_upgrade','workshop_lifecycle','saved_scenarios','production_delivery','ordinary_workshop'])
  await db.exec(await readSql(name+'_candidate.sql'));
 // Same /12 predecessor as the ordinary Workshop suite. PGlite's postgres
 // is superuser, so use the real grant from the separate finalizer ACL repair.
 await db.exec("SET ROLE erafield_migration_owner; GRANT EXECUTE ON FUNCTION erafield_private.content_finalize_ordinary_workshop(uuid,uuid,text,integer,text,text) TO postgres; RESET ROLE;");
 for(const suffix of ['presentation','publication_artwork','discovery','download','transfer_totals'])
  await db.exec(await readSql('ordinary_workshop_'+suffix+'_candidate.sql'));
 await db.exec(await readSql('portable_cloud_candidate.sql'));
 const installFlag=name=>readFile(new URL('../deploy/'+name+'.sql',import.meta.url),'utf8').then(sql=>db.exec(sql));
 for(const name of ['flagPublishing','flagDiscovery'])await installFlag(name);
 const migration=await communityMigration();
 assert.equal(migration.match(/^COMMIT;$/gm).length,1);
 await assert.rejects(db.exec(migration),/Missing or conflicting Community/);
 await db.exec('ROLLBACK;');
 await installFlag('flagCollections');
 // Inject an error immediately before commit. No role, table or view change
 // from the failed run may survive, and the original bundle must still work.
 await assert.rejects(db.exec(migration.replace(/COMMIT;\s*$/,'SELECT 1/0; COMMIT;')),/division by zero/);
 await db.exec('ROLLBACK;');
 assert.equal((await one("SELECT to_regrole('erafield_community_login') IS NULL AND to_regclass('erafield_private.community_badge_events') IS NULL AS clean")).clean,true);
 await db.exec(migration);
 await assert.rejects(db.exec(migration),/Missing or conflicting Community/);
 await db.exec('ROLLBACK;');
 assert.equal((await one("SELECT rolcanlogin FROM pg_roles WHERE rolname='erafield_community_login'")).rolcanlogin,false);
 for(const [member,discordId] of [[actor,'123456789012345678'],[third,'123456789012345679']]){
  await as(owner,async()=>{
   await q("UPDATE erafield_private.accounts SET role='moderator' WHERE account_id=$1",[member.accountId]);
   member.revision=(await one("SELECT governance_revision::text AS revision FROM erafield_private.accounts WHERE account_id=$1",[member.accountId])).revision;
   await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[member.accountId,discordId,id(),h]);
  });
  const factor=id();
  await q("INSERT INTO auth.mfa_factors(id,user_id,status,factor_type) VALUES($1,$2,'verified','totp')",[factor,member.subject]);
  await q("UPDATE auth.sessions SET aal='aal2',factor_id=$1 WHERE id=$2",[factor,member.session]);
  await q("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'mfa/totp')",[member.session]);
  member.mfa=true;
 }
 storeRoot=await mkdtemp(join(tmpdir(),'erafield-restore-store-'));
 store=await createFilesystemObjectStore({root:storeRoot,kind:'public',ordinaryWorkshop:true});
 await db.exec('ALTER ROLE erafield_community_login LOGIN;'); // Disposable PGlite only, no password
 const community=createProductionBridge(pool,'community');
 service=createProductionWorkshopLifecycleService({origin,sessionAuthority:authority,pool,ordinaryWorkshop:true,community,publicStore:store,fallback:()=>{throw Error('wrong route');}});
 assert.equal(await community.probe(),true);await reset;
});
after(async()=>{
 if(store)await store.close();
 if(storeRoot)await rm(storeRoot,{recursive:true,force:true});
 if(db){await reset;await db.close();await rm(dataDir,{recursive:true,force:true});}});


// The normal social login never receives the Community operator's privileges.
const post=(who,payload)=>call(request(who+'.fixture.token','/v1/workshop/actions','POST',{operation:'community',payload}));
const ok=async(w,p)=>{const response=await post(w,p);assert.equal(response.status,200,JSON.stringify([p.operation,response]));return response.body.result;};

const value=async(sql,params=[])=>Object.values(await one(sql,params))[0];
async function fixtures(){
 const data=Buffer.from(JSON.stringify({schema:'erafield-scenario-bundle/2',scenario:{id:'fixture'},data:{}}));
 const s=await value('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[creator.accountId]);
 const v=await value("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes,media_type,ordinary_file) VALUES($1,1,'Ordinary',$2,$3,'application/json',true) RETURNING version_id",[s,sha(data),data.length]);
 const reservation=await value('SELECT erafield_private.reserve_publication($1,$2,$3,$4,null)',[creator.accountId,id(),s,v]);
 const scenario={kind:'scenario',scenarioId:s,versionId:v};
 // Leave the scenario object absent for the first restore attempt.
 await q("INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,storage_receipt_sha256,admission_kind) VALUES($1,$2,$3,'ordinary-file')",[s,v,h]);
 await q('SELECT erafield_private.finalize_publication($1,$2)',[creator.accountId,reservation]);

 const image=fixturePng();
 await store.stageFlag({sha256:sha(image),bytes:image.length,mediaType:'image/png',widthPx:2,heightPx:1},image);
 const subject=await value("INSERT INTO erafield_private.flag_subjects(subject_key,display_name,subject_kind) VALUES('sample-polity','A polity','polity') RETURNING subject_id");
 const metadata={requestId:id(),subjectId:subject,title:'Fixture',classification:'historical',flagType:'national',governmentKey:'republic',
  validFromYear:1900,validToYear:1950,tags:['history','national','fixture'],attribution:'Fixture',sourceReference:'Original work',licenseReference:'CC0 1.0'};
 const upload=await value('SELECT erafield_private.reserve_flag_upload($1,$2,0,$3,$4,$5,2,1,$6,$7)',[creator.accountId,metadata.requestId,metadata,sha(image),image.length,h,sha('fixture policy')]);
 const flagId=await value('SELECT erafield_private.finalize_flag_upload($1,$2,$3)',[creator.accountId,upload,sha('receipt')]);

 return {targets:[scenario,{kind:'flag',flagId}],data};
}

test('production handler rechecks private objects, commits once on a lost reply and replays the original receipt',async()=>{
 const {targets,data}=await as(owner,fixtures);
 for(const target of targets){
  const remove=await ok('actor',{operation:'direct',requestId:id(),target,rule:'Policy 1',reason:'Synthetic rule breach'});
  const appeal=await ok('creator',{operation:'appeal',requestId:id(),decisionId:remove.decisionId,explanation:'Review please'});
  const restore={operation:'reviewAppeal',requestId:id(),appealId:appeal.appealId,outcome:'restore',reason:'Reviewed the exact original'};
  assert.equal((await post('third',{...restore,restoreEvidence:{}})).status,400);
  assert.equal((await post('third',{operation:'prepareRestore',appealId:appeal.appealId})).status,400);
  if(target.kind==='scenario'){
   const missing=await post('third',restore);
   assert.equal(missing.status,409);
   await as(owner,async()=>{
    assert.equal(await value('SELECT count(*)::int FROM erafield_private.community_restore_checks WHERE appeal_id=$1',[appeal.appealId]),0);
    assert.equal(await value('SELECT visibility FROM erafield_private.scenarios WHERE scenario_id=$1',[target.scenarioId]),'unlisted');
   });
   await store.stageScenario({...target,bytes:data.length,mediaType:'application/json',sha256:sha(data)},data);
  }
  loseReviewReply=true;
  const lost=await post('third',restore);
  assert.notEqual(lost.status,200);
  assert.equal(loseReviewReply,false,JSON.stringify(lost));
  const result=await ok('third',restore);
  assert.deepEqual(result,{appealId:appeal.appealId,outcome:'restore'});
  assert.deepEqual(await ok('third',restore),result);
  assert.equal((await post('third',{...restore,reason:'Changed response'})).status,409);
  await as(owner,async()=>{
   for (const table of ['community_restore_checks','content_reinstatements','content_appeal_reviews']) {
    assert.equal(await value('SELECT count(*)::int FROM erafield_private.'+table+' WHERE appeal_id=$1',[appeal.appealId]),1,table);
   }
   assert.equal(await value('SELECT count(*)::int FROM erafield_private.community_receipts WHERE request_id=$1',[restore.requestId]),1);
   const visible=target.kind==='flag'
    ?await value('SELECT EXISTS(SELECT 1 FROM erafield_private.flag_catalogue WHERE flag_id=$1)',[target.flagId])
    :await value('SELECT EXISTS(SELECT 1 FROM erafield_private.workshop_distributable_publications WHERE version_id=$1)',[target.versionId]);
   assert.equal(visible,true);
  });
 }
});
