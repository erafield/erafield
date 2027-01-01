// Offline only. A second fixture superuser renames PGlite's bootstrap role,
// so the actual installer sees a managed-style, nonsuperuser postgres role.
// No SQL substitutions, real accounts, credentials or provider requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID as uuid} from 'node:crypto';
import {communityMigration} from '../deploy/prepareCommunityAdministration.mjs';
import {actionInput,actionProjection} from '../api/workshopLifecycleContract.mjs';

const read=file=>readFile(new URL(file,import.meta.url),'utf8');
const issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1';
const owner='erafield_migration_owner';
const login='erafield_discord_login';
const entry='erafield_discord_bridge.perform_action(jsonb)';


async function predecessor(db){
 const authFixture=await read('./sessionReaderAccess.test.mjs');
 const shape=authFixture.match(/await db\.exec\(("(?:[^"\\]|\\.)*CREATE SCHEMA auth;(?:[^"\\]|\\.)*")\);/);
 assert.ok(shape,'offline provider fixture must exist');
 await db.exec(`
  CREATE ROLE qa_bootstrap SUPERUSER;
  SET SESSION AUTHORIZATION qa_bootstrap;
  ALTER ROLE postgres RENAME TO qa_original;
  CREATE ROLE postgres LOGIN CREATEROLE NOSUPERUSER BYPASSRLS;
  ALTER DATABASE postgres OWNER TO postgres;
  CREATE ROLE anon NOLOGIN;
  CREATE ROLE authenticated NOLOGIN;
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
  CREATE ROLE erafield_migration_owner NOLOGIN NOINHERIT NOBYPASSRLS;
  GRANT erafield_migration_owner TO postgres WITH INHERIT FALSE,SET TRUE;
  GRANT CREATE ON DATABASE postgres TO erafield_migration_owner;
  ${JSON.parse(shape[1])}
  CREATE TABLE auth.identities(user_id uuid REFERENCES auth.users(id),provider text,provider_id text,identity_data jsonb);
  ALTER TABLE auth.identities ENABLE ROW LEVEL SECURITY;
  GRANT USAGE ON SCHEMA auth TO postgres;
  GRANT SELECT(id,aud,role,email_confirmed_at,deleted_at,banned_until,is_anonymous,is_sso_user) ON auth.users TO postgres;
  GRANT SELECT(id,user_id,aal,factor_id,not_after,created_at,oauth_client_id,refresh_token_counter) ON auth.sessions TO postgres;
  GRANT SELECT(id,user_id,status,factor_type) ON auth.mfa_factors TO postgres;
  GRANT SELECT(session_id,authentication_method) ON auth.mfa_amr_claims TO postgres;
  GRANT SELECT(session_id,user_id,revoked) ON auth.refresh_tokens TO postgres;
  GRANT SELECT(user_id,provider,provider_id,identity_data) ON auth.identities TO postgres;
 `);
 await db.exec(`
  SET SESSION AUTHORIZATION postgres;
  SET ROLE erafield_migration_owner;
  ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
  ALTER DEFAULT PRIVILEGES GRANT USAGE ON SCHEMAS TO postgres;
 `);
 for (const file of (await readdir(new URL('../database/',import.meta.url))).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort()){
  await db.exec(await read('../database/'+file));
 }
 await db.exec('RESET ROLE; REVOKE CREATE ON DATABASE postgres FROM erafield_migration_owner;');
 const access=['catalogue_reader','session_reader','runtime_reader_roles','social_writer','production_identity',
  'account_management','content_writer','social_writer_versioned_upgrade','workshop_lifecycle','saved_scenarios',
  'production_delivery','ordinary_workshop','ordinary_workshop_finalizer_acl','ordinary_workshop_presentation',
  'ordinary_workshop_publication_artwork','ordinary_workshop_discovery','ordinary_workshop_download',
  'ordinary_workshop_transfer_totals','portable_cloud'];
 const paths=[...access.map(name=>'../database/access/'+name+'_candidate.sql'),
  ...['flagPublishing','flagDiscovery','flagCollections'].map(name=>'../deploy/'+name+'.sql')];
 for(const path of paths){
  try{await db.exec(await read(path));}
  catch(e){throw Error(path+' '+e.code+' '+e.message+' '+(e.detail??''));}
 }
 await db.exec(await communityMigration());
}


let db,alice,mod,admin,reader;
const sql=await read('../database/access/community_discord.sql');
const run=(query,params=[])=>db.query(query,params);
const value=async(query,params=[])=>Object.values((await run(query,params)).rows[0])[0];
async function actAs(role,callback){
 await db.exec(role===owner?'SET ROLE erafield_migration_owner;':'SET SESSION AUTHORIZATION '+role+';');
 try{return await callback();}finally{await db.exec(role===owner?'RESET ROLE;':'SET SESSION AUTHORIZATION postgres;');}
}
async function account(name,number,role='player'){
 const subject=uuid();
 const accountId=await actAs(owner,async()=>{
  const id=await value('INSERT INTO erafield_private.accounts(username) VALUES ($1) RETURNING account_id',[name]);
  if(role!=='player')await run('UPDATE erafield_private.accounts SET role=$2 WHERE account_id=$1',[id,role]);
  await run('INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES($1,$2,$3)',[issuer,subject,id]);
  return id;
 });
 await actAs('qa_bootstrap',async()=>{
  await run("INSERT INTO auth.users(id,aud,role,email_confirmed_at,is_anonymous,is_sso_user) VALUES($1,'authenticated','authenticated',now()-interval '1 minute',false,false)",[subject]);
  if(number)await run("INSERT INTO auth.identities VALUES($1,'discord',$2,$3)",[subject,number,{sub:number,email_verified:true,email:'synthetic@example.invalid'}]);
 });
 return {accountId,subject,discordId:number};
}
const call=(operation,extra={})=>actAs(login,()=>value('SELECT erafield_discord_bridge.perform_action($1)',[{operation,...extra}]));
const page=(operation,after=null,limit=1)=>call(operation,{after,limit});
const profile=person=>call('profile',{discordId:person.discordId});
const summary=person=>call('summary',{discordId:person.discordId});
const blocked=(command)=>assert.rejects(command,{code:'23514',message:'INVALID_DISCORD_QUERY'});
const privateText='Private words must not be sent to Discord';
const badge=(action,revision,earned,displayed=[])=>actAs(owner,()=>run(
 'INSERT INTO erafield_private.community_badge_events(actor_id,request_id,account_id,revision,action,earned,displayed,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
 [action==='select'?alice.accountId:admin.accountId,uuid(),alice.accountId,revision,action,earned,displayed,action==='select'?null:privateText]));

test.describe('Base Discord projection', {concurrency:false},()=>{
test.before(async()=>{
 db=new PGlite();
 await predecessor(db);
 alice=await account('PlayerQA','100000000000000001');
 mod=await account('StaffQA','99999999999999999','moderator');
 admin=await account('OwnerQA','111111111111111111','administrator');
 reader=await account('NoConnection',null);
 await badge('award',1,['closed_beta_tester']);
 // Simulate an unsafe default inherited from a managed database.
 await db.exec('SET ROLE erafield_migration_owner; ALTER DEFAULT PRIVILEGES GRANT SELECT ON TABLES TO erafield_catalogue_reader; RESET ROLE;');
 await assert.rejects(db.exec(sql),/Unexpected Discord reader privileges/);
 await db.exec('ROLLBACK;');
 assert.equal(await value("SELECT to_regrole('erafield_discord_login') IS NULL AND to_regclass('erafield_private.discord_feed') IS NULL"),true);
 await db.exec('SET ROLE erafield_migration_owner; ALTER DEFAULT PRIVILEGES REVOKE SELECT ON TABLES FROM erafield_catalogue_reader; RESET ROLE;');
 await db.exec(sql);
});
test.after(async()=>{if(db)await db.close();});

test('one read-only entry point, inactive roles, empty new feed and atomic duplicate denial',async()=>{
 assert.equal(await value('SELECT NOT (rolsuper OR rolcanlogin OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit) AND rolconnlimit=2 FROM pg_roles WHERE rolname=$1',[login]),true);
 for(const role of ['anon','authenticated','service_role','erafield_catalogue_login','erafield_community_login',login]){
  assert.equal(await value("SELECT has_function_privilege($1,$2,'EXECUTE')",[role,entry]),role===login);
 }
 for(const source of ['auth.identities','erafield_private.accounts','erafield_private.discord_feed','erafield_discord_bridge.linked']){
  await assert.rejects(actAs(login,()=>run('SELECT * FROM '+source)),{code:'42501'});
 }
 assert.deepEqual(await page('events'),{items:[],next:null});
 await assert.rejects(db.exec(sql),/predecessor/);
 await db.exec('ROLLBACK;');
 await blocked(call('report',{actor:uuid()}));
 await blocked(page('events','-1'));
 await blocked(page('roles',null,101));
 await blocked(page('events','9223372036854775808',25));
 await blocked(call('profile',{discordId:alice.discordId,actor:uuid()}));
});

test('ordered numeric role snapshot uses verified subjects and earned badges only, excluding unlinked accounts',async()=>{
 const initial=await page('roles');
 assert.deepEqual(initial,{items:[{discordId:mod.discordId,moderator:true,qaTester:false,verified:true}],next:mod.discordId});
 const rest=await page('roles',initial.next,100);
 assert.deepEqual(rest,{items:[{discordId:alice.discordId,moderator:false,qaTester:true,verified:true},
  {discordId:admin.discordId,moderator:false,qaTester:false,verified:true}],next:null});
 assert.deepEqual(await profile(alice),{username:'PlayerQA',moderator:false,qaTester:true,verified:true,displayed:[]});
 assert.equal(await summary(alice),null);
 assert.deepEqual(await summary(admin),{reports:0,appeals:0});
 assert.deepEqual(await summary(mod),{reports:0,appeals:0});
});

test('provider ambiguity, mutable metadata, bans, account loss and unlinking cannot grant roles',async()=>{
 const auth=fn=>actAs('qa_bootstrap',fn);
 const alter=patch=>auth(()=>run("UPDATE auth.identities SET identity_data=identity_data||$2::jsonb WHERE user_id=$1",[alice.subject,patch]));
 await alter({email_verified:false});
 assert.equal(await profile(alice),null);
 await alter({email_verified:true,sub:mod.discordId});
 assert.equal(await profile(alice),null);
 await alter({sub:alice.discordId,moderator:true,trustee:true});
 assert.equal((await profile(alice)).moderator,false);
 await auth(()=>run("INSERT INTO auth.identities VALUES($1,'discord',$2,'{}')",[reader.subject,alice.discordId]));
 assert.equal(await profile(alice),null);
 await auth(()=>run("DELETE FROM auth.identities WHERE user_id=$1",[reader.subject]));
 await auth(()=>run("INSERT INTO auth.identities VALUES($1,'discord','200000000000000000','{}')",[alice.subject]));
 assert.equal(await profile(alice),null);
 await auth(()=>run("DELETE FROM auth.identities WHERE user_id=$1 AND provider_id<>$2",[alice.subject,alice.discordId]));
 await auth(()=>run("UPDATE auth.users SET banned_until=now()+interval '1 hour' WHERE id=$1",[alice.subject]));
 assert.equal(await profile(alice),null);
 await auth(()=>run('UPDATE auth.users SET banned_until=null WHERE id=$1',[alice.subject]));
 await actAs(owner,()=>run("UPDATE erafield_private.accounts SET status='disabled' WHERE account_id=$1",[alice.accountId]));
 assert.equal(await profile(alice),null);
 await actAs(owner,()=>run("UPDATE erafield_private.accounts SET status='active' WHERE account_id=$1",[alice.accountId]));
 await auth(()=>run("DELETE FROM auth.identities WHERE user_id=$1",[mod.subject]));
 assert.equal(await profile(mod),null);
 assert.equal(await summary(mod),null);
 assert.equal((await page('roles',null,100)).items.length,2);
 await auth(()=>run("INSERT INTO auth.identities VALUES($1,'discord',$2,$3)",[mod.subject,mod.discordId,{email_verified:true,email:'fixture@example.invalid'}]));
 assert.equal((await profile(mod)).moderator,true);
});

test('one committed feed id per event, hidden badge preference, admin transitions and fresh starts',async()=>{
 await actAs(owner,async()=>{
  await db.exec('BEGIN;');
  await run("UPDATE erafield_private.accounts SET role='administrator' WHERE account_id=$1",[reader.accountId]);
  await db.exec('ROLLBACK;');
 });
 assert.deepEqual(await page('events'),{items:[],next:null});
 await badge('select',2,['closed_beta_tester'],['closed_beta_tester']);
 assert.deepEqual((await profile(alice)).displayed,['closed_beta_tester']);
 assert.deepEqual(await page('events'),{items:[],next:null});
 await badge('revoke',3,[]);
 assert.equal((await profile(alice)).qaTester,false);
 await badge('award',4,['closed_beta_tester']);
 assert.equal((await profile(alice)).qaTester,true);
 await actAs(owner,async()=>{
  await run("UPDATE erafield_private.accounts SET role='administrator' WHERE account_id=$1",[reader.accountId]);
  await run("UPDATE erafield_private.accounts SET role='player' WHERE account_id=$1",[reader.accountId]);
 });
 const first=await page('events','0',2);
 assert.equal(first.next,'2');
 assert.deepEqual(first.items.map(x=>x.type),['badge_revoke','badge_award']);
 assert.deepEqual(await page('events','0',2),first);
 const rest=await page('events',first.next,25);
 assert.equal(rest.next,null);
 assert.deepEqual(rest.items.map(x=>x.type),['appoint_administrator','revoke_administrator']);
 for(const row of [...first.items,...rest.items]){
  assert.deepEqual(Object.keys(row).sort(),['category','channel','createdAt','id','type']);
  assert.equal(row.channel,'log');
  assert.equal(row.category,'account');
  assert.equal(new Date(row.createdAt).toISOString(),row.createdAt);
 }
});

test('redacted flag, pack, review, sanction and appeal records remain independent of Discord delivery',async()=>{
 const {accountId:creator}=alice,{accountId:reporter}=reader,{accountId:staff}=mod;
 const write=(query,params=[])=>actAs(owner,()=>value(query,params));
 const subject=await write("INSERT INTO erafield_private.flag_subjects(subject_key,display_name,subject_kind) VALUES('fixture','Fixture','polity') RETURNING subject_id");
 const hash='f'.repeat(64);
 await actAs(owner,()=>run("INSERT INTO erafield_private.flag_assets(asset_sha256,image_bytes,media_type,width_px,height_px,validation_sha256,storage_sha256) VALUES($1,1234,'image/png',300,200,$1,$1)",[hash]));
 const flag=await write("SELECT erafield_private.publish_community_flag($1,$2,$3,$4,'Flag','historical','national','republic',1900,1950,ARRAY['history','national','fixture'],'Fixture','Fixture source','Fixture rights',$4)",[creator,uuid(),subject,hash]);
 const report=await write("SELECT erafield_private.submit_content_report($1,$2,null,null,$3,'content',$4)",[reporter,uuid(),flag,privateText]);
 assert.deepEqual(await summary(mod),{reports:1,appeals:0});
 await actAs(owner,()=>run('INSERT INTO erafield_private.flag_unlistings(flag_id,actor_id,reason) VALUES($1,$2,$3)',[flag,staff,privateText]));
 const decision=await write("INSERT INTO erafield_private.content_decisions(report_id,actor_id,affected_owner_id,request_id,outcome,reason) VALUES($1,$2,$3,$4,'unlist',$5) RETURNING decision_id",[report,staff,creator,uuid(),privateText]);
 const appeal=await write('SELECT erafield_private.submit_content_appeal($1,$2,$3,$4)',[creator,uuid(),decision,privateText]);
 assert.deepEqual(await summary(mod),{reports:0,appeals:1});
 await write("INSERT INTO erafield_private.content_appeal_reviews(appeal_id,actor_id,request_id,outcome,reason) VALUES($1,$2,$3,'uphold',$4) RETURNING appeal_id",[appeal,admin.accountId,uuid(),privateText]);
 const pack=await write("INSERT INTO erafield_private.public_flag_packs(pack_id,owner_id,title,members) VALUES($1,$2,'Collection',$3) RETURNING pack_id",[uuid(),creator,[flag]]);
 const incident=await write("INSERT INTO erafield_private.public_pack_reports(direct_staff,request_id,pack_id,title,members,category,explanation) VALUES($1,$2,$3,'Collection',$4,'content',$5) RETURNING report_id",[staff,uuid(),pack,[flag],privateText]);
 const packDecision=await write("INSERT INTO erafield_private.community_rulings(decision_id,report_id,actor_id,owner_id,request_id,target,outcome,rule,reason) VALUES($1,$2,$3,$4,$5,$6,'remove','Rule 1',$7) RETURNING decision_id",[uuid(),incident,staff,creator,uuid(),{kind:'pack',packId:pack},privateText]);
 const packAppeal=await write("INSERT INTO erafield_private.community_extra_appeals(decision_id,appellant_id,request_id,explanation) VALUES($1,$2,$3,$4) RETURNING appeal_id",[packDecision,creator,uuid(),privateText]);
 await write("INSERT INTO erafield_private.community_extra_reviews(appeal_id,actor_id,request_id,outcome,reason) VALUES($1,$2,$3,'restore',$4) RETURNING appeal_id",[packAppeal,admin.accountId,uuid(),privateText]);
 const sanction=await write("INSERT INTO erafield_private.account_governance_events(actor_id,target_id,request_id,action,old_role,new_role,old_status,new_status,old_revision,new_revision,reason) VALUES($1,$2,$3,'ban','player','player','active','banned',0,1,$4) RETURNING event_id",[admin.accountId,creator,uuid(),privateText]);
 const objection=await write("INSERT INTO erafield_private.account_sanction_appeals(sanction_event_id,sanction_revision,appellant_id,request_id,explanation) VALUES($1,1,$2,$3,$4) RETURNING appeal_id",[sanction,creator,uuid(),privateText]);
 await write("INSERT INTO erafield_private.account_sanction_reviews(appeal_id,actor_id,request_id,outcome,reason,old_revision,new_revision,old_status,new_status) VALUES($1,$2,$3,'uphold',$4,1,1,'banned','banned') RETURNING event_id",[objection,staff,uuid(),privateText]);
 const scenario=await write("INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id",[creator]);
 const version=await write("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes,media_type,ordinary_file) VALUES($1,1,'Fixture',$2,1234,'application/json',true) RETURNING version_id",[scenario,hash]);
 await write("INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,storage_receipt_sha256,admission_kind) VALUES($1,$2,$3,'ordinary-file') RETURNING version_id",[scenario,version,hash]);
 const revision=await write("INSERT INTO erafield_private.workshop_review_revisions(revision_id,scenario_id,reviewed_version_id,author_id,ordinal,body) VALUES($1,$2,$3,$4,1,$5) RETURNING revision_id",[uuid(),scenario,version,creator,privateText]);
 const review=await write("INSERT INTO erafield_private.workshop_review_reports(reporter_id,request_id,revision_id,displayed_version_id,category,explanation) VALUES($1,$2,$3,$4,'spam',$5) RETURNING report_id",[reporter,uuid(),revision,version,privateText]);
 await write("INSERT INTO erafield_private.workshop_review_decisions(report_id,actor_id,request_id,outcome,reason) VALUES($1,$2,$3,'dismiss',$4) RETURNING decision_id",[review,staff,uuid(),privateText]);
 const feed=await page('events','4',25);
 assert.deepEqual(feed.items.map(x=>x.type+'/'+x.category),['report/flag','remove/flag','appeal/flag','uphold/flag',
  'direct_remove/pack','appeal/pack','restore/pack','ban/account','appeal/account','uphold/account','report/review','dismiss/review']);
 assert.deepEqual(feed.items.filter(x=>x.channel==='reports').map(x=>x.caseId),[report,appeal,packAppeal,objection,review]);
 for(const token of [privateText,creator,reporter,staff,admin.accountId,alice.discordId,mod.discordId,hash,'Fixture','PlayerQA','example.invalid']){
  assert.ok(!JSON.stringify(feed).includes(token));
 }
 assert.deepEqual(await summary(admin),{reports:0,appeals:0});
 assert.deepEqual(await page('events',feed.items.at(-1).id),{items:[],next:null});
});

test('a failed optional projection leaves the game ledger and account change intact',async()=>{
 const before=await page('events',null,25);
 await actAs(owner,async()=>{
  await db.exec("ALTER TABLE erafield_private.discord_feed ADD CONSTRAINT fixture_failure CHECK(false) NOT VALID;");
  await run("UPDATE erafield_private.accounts SET role='administrator' WHERE account_id=$1",[reader.accountId]);
  assert.equal(await value('SELECT role FROM erafield_private.accounts WHERE account_id=$1',[reader.accountId]),'administrator');
  await db.exec("ALTER TABLE erafield_private.discord_feed DROP CONSTRAINT fixture_failure;");
 });
 assert.deepEqual(await page('events',null,25),before);
});

test('actual unlinked appointment and revocation remain effective without Discord observation',async()=>{
 const member=await account('IndependentQA',null);
 const assign=(action,role,revision)=>actAs(owner,()=>value(
  "SELECT erafield_private.apply_account_governance($1,$2,$3,$4,$5,'active',null,$6,null,$7)",
  [admin.accountId,uuid(),member.accountId,action,role,revision,privateText]));
 const latest=await page('events',null,25);
 const cursor=latest.items.at(-1).id;
 await assign('appoint_moderator','player',0);
 await actAs(owner,()=>run('SELECT erafield_private.lock_moderation_staff($1)',[member.accountId]));
 assert.equal((await page('roles',null,100)).items.length,3);
 const newLink='333333333333333333';
 await actAs('qa_bootstrap',()=>run("INSERT INTO auth.identities VALUES($1,'discord',$2,$3)",[member.subject,newLink,
  {sub:newLink,email_verified:true,email:'synthetic@example.invalid'}]));
 assert.equal((await profile({discordId:newLink})).moderator,true);
 await assign('revoke_moderator','moderator',1);
 assert.equal((await profile({discordId:newLink})).moderator,false);
 assert.equal(await summary({discordId:newLink}),null);
 assert.deepEqual((await page('events',cursor,25)).items.map(row=>row.type),['appoint_moderator','revoke_moderator']);
 await assert.rejects(actAs(owner,()=>run('SELECT erafield_private.lock_moderation_staff($1)',[member.accountId])),/STAFF_REQUIRED/);
});

test('the only reader procedure works in a read-only transaction and excludes missing profile data',async()=>{
 await actAs(login,async()=>{
  await db.exec('BEGIN READ ONLY;');
  try{
   for(const payload of [{operation:'profile',discordId:alice.discordId},{operation:'summary',discordId:admin.discordId},
     {operation:'roles',limit:100,after:null},{operation:'events',limit:25,after:null}]){
    assert.ok(await value('SELECT erafield_discord_bridge.perform_action($1)',[payload]));
   }
  }finally{await db.exec('ROLLBACK;');}
 });
 assert.equal(await profile({discordId:'777777777777777777'}),null);
});
});

const reasonsMigration=await read('../database/access/community_discord_reasons.sql');
const reportsMigration=await read('../database/access/community_discord_reports.sql');
const commentsMigration=await read('../database/access/community_discord_report_comments.sql');
const redactIdsMigration=await read('../database/access/community_discord_report_uuid_redaction.sql');
const namesMigration=await read('../database/access/community_discord_names.sql');
test.describe('Private decision labels', {concurrency:false},()=>{
const move=role=>actAs(owner,()=>run("UPDATE erafield_private.accounts SET role=$1 WHERE account_id=$2",[role,reader.accountId]));
const getFeed=async(after=null)=> (await page('events',after,25)).items;
const assertNoNames=row=>{
 assert.equal(Object.hasOwn(row,'targetUsername'),false);
 assert.equal(Object.hasOwn(row,'actorUsername'),false);
};
const checkLabels=(row,target,actor)=>{
 assert.equal(row.channel,'log');
 assert.equal(row.targetUsername,target,row.type+' target');
 assert.equal(row.actorUsername,actor,row.type+' actor');
};
const transactionTest=async(t,history)=>{
 db=new PGlite();
 t.after(()=>db.close());
 await predecessor(db);
 alice=await account('PlayerQA','100000000000000001');
 mod=await account('StaffQA','99999999999999999','moderator');
 admin=await account('OwnerQA','111111111111111111');
 reader=await account('NoConnection',null);
 await db.exec(sql);
 if(history>0) await actAs(owner,()=>run("UPDATE erafield_private.accounts SET role='administrator' WHERE account_id=$1",[admin.accountId]));
 if(history>1){await move('administrator');await move('player');}
 if(history===1){
  await db.exec("ALTER ROLE erafield_discord_login LOGIN;");
  await db.exec("GRANT EXECUTE ON FUNCTION erafield_discord_bridge.perform_action(jsonb) TO erafield_catalogue_reader;");
  await assert.rejects(db.exec(namesMigration),/Unexpected Discord reader privileges/);
  await db.exec('ROLLBACK;');
  await db.exec("REVOKE EXECUTE ON FUNCTION erafield_discord_bridge.perform_action(jsonb) FROM erafield_catalogue_reader;");
 }
 const before=await getFeed();
 assert.equal(before.length,history);
 assert.deepEqual(namesMigration.match(/^(?:BEGIN|COMMIT|ROLLBACK);$/gm),['BEGIN;','COMMIT;']);
 const broken=namesMigration.replace(/^COMMIT;$/m,'SELECT 1/0; COMMIT;');
 assert.notEqual(broken,namesMigration);
 await assert.rejects(db.exec(broken),/division by zero/);
 await db.exec('ROLLBACK;');
 assert.equal(await value("SELECT COUNT(*)::int FROM pg_attribute WHERE attrelid='erafield_private.discord_feed'::regclass AND attname IN ('actor_label','target_label') AND NOT attisdropped"),0);
 assert.deepEqual(await getFeed(),before);
 await db.exec(namesMigration);
 assert.equal(await value('SELECT rolcanlogin FROM pg_roles WHERE rolname=$1',[login]),history===1);
 assert.deepEqual(await getFeed(),before);
 for(const row of before)assertNoNames(row);
 const retained=await actAs(owner,()=>value('SELECT count(*)::int FROM erafield_private.discord_feed WHERE actor_label IS NULL AND target_label IS NULL'));
 assert.equal(retained,history);
 await assert.rejects(db.exec(namesMigration));
 await db.exec('ROLLBACK;');
 assert.deepEqual(await getFeed(),before);
 for(const role of ['anon','authenticated','service_role','erafield_catalogue_login','erafield_community_login',login]){
  assert.equal(await value("SELECT has_function_privilege($1,$2,'EXECUTE')",[role,entry]),role===login);
  for(const col of ['target_label','actor_label']){
   assert.equal(await value("SELECT has_column_privilege($1,'erafield_private.discord_feed',$2,'SELECT,INSERT,UPDATE')",[role,col]),false);
  }
 }
 if(history>0)await assert.rejects(actAs(owner,()=>run("UPDATE erafield_private.discord_feed SET actor_label='Changed' WHERE id=1")));
 assert.deepEqual(await getFeed(),before);
};
test('single existing administrator event remains untouched, migration rollback, replay and read isolation',async t=>{
 await transactionTest(t,1);
 await move('administrator');
 await move('player');
 const rows=await getFeed('1');
 assert.deepEqual(rows.map(x=>x.type),['appoint_administrator','revoke_administrator']);
 for(const row of rows)checkLabels(row,'NoConnection','Supabase');
});
test('multiple existing events remain anonymous and future governance and recognition labels are immutable',async t=>{
 await transactionTest(t,3);
 await badge('award',1,['closed_beta_tester']);
 await badge('select',2,['closed_beta_tester'],['closed_beta_tester']);
 await badge('revoke',3,[]);
 const assign=(action,role,revision)=>actAs(owner,()=>value(
  "SELECT erafield_private.apply_account_governance($1,$2,$3,$4,$5,'active',null,$6,null,$7)",
  [admin.accountId,uuid(),alice.accountId,action,role,revision,privateText]));
 await assign('appoint_moderator','player',0);
 await assign('revoke_moderator','moderator',1);
 const records=await getFeed('3');
 assert.deepEqual(records.map(x=>x.type),['badge_award','badge_revoke','appoint_moderator','revoke_moderator']);
 for(const row of records)checkLabels(row,'PlayerQA','OwnerQA');
 await actAs(owner,async()=>{
  await run("UPDATE erafield_private.accounts SET username='PlayerRenamed' WHERE account_id=$1",[alice.accountId]);
  await run("UPDATE erafield_private.accounts SET username='OwnerRenamed' WHERE account_id=$1",[admin.accountId]);
 });
 assert.deepEqual(await getFeed('3'),records);
 await badge('award',4,['closed_beta_tester']);
 checkLabels((await getFeed('7'))[0],'PlayerRenamed','OwnerRenamed');
});
async function beforeReasons(){
 for(const name of ['community_badge_catalog','community_discord_badges','community_editorial',
   'community_discord_editorial','community_discord_titles','community_editorial_admin']){
  await db.exec(await read('../database/access/'+name+'.sql'));
 }
}

test('private reasons upgrade preserves events, operator boundaries and transactional admin notes',async t=>{
 await transactionTest(t,1);
 await assert.rejects(db.exec(reasonsMigration),/predecessor/);
 await db.exec('ROLLBACK;');
 await beforeReasons();
 await move('administrator');
 const initial=await getFeed();
 await db.exec('GRANT EXECUTE ON FUNCTION erafield_discord_bridge.perform_action(jsonb) TO erafield_catalogue_reader;');
 await assert.rejects(db.exec(reasonsMigration),/Unexpected Discord reader privileges/);
 await db.exec('ROLLBACK;');
 await db.exec('REVOKE EXECUTE ON FUNCTION erafield_discord_bridge.perform_action(jsonb) FROM erafield_catalogue_reader;');
 assert.equal(await value("SELECT COUNT(*)::int FROM pg_attribute WHERE attrelid='erafield_private.discord_feed'::regclass AND attname='decision_reason' AND NOT attisdropped"),0);
 await db.exec(reasonsMigration);
 await assert.rejects(db.exec(reasonsMigration),/predecessor/);
 await db.exec('ROLLBACK;');
 assert.deepEqual(await getFeed(),initial);
 for(const role of ['anon','authenticated','service_role','erafield_catalogue_login','erafield_community_login',login]){
  for(const [table,col] of [['discord_feed','decision_reason'],['community_admin_history','reason']]){
   assert.equal(await value("SELECT has_column_privilege($1,$2,$3,'SELECT,INSERT,UPDATE')",
    [role,'erafield_private.'+table,col]),false);
  }
 }
 const change=async(role,note)=>{
  await db.exec('BEGIN; SET LOCAL ROLE erafield_migration_owner;');
  try{
   if(note!==null)await run("SELECT set_config('erafield.admin_reason',$1,true)",[note]);
   await run('UPDATE erafield_private.accounts SET role=$1 WHERE account_id=$2',[role,reader.accountId]);
   await db.exec('COMMIT;');
  }catch(e){await db.exec('ROLLBACK;');throw e;}
 };
 await change('player','  End of term  ');
 await change('administrator',null);
 await change('player',null);
 await assert.rejects(change('administrator','x'.repeat(1001)),{code:'23514'});
 await change('administrator','Operations coverage');
 const rows=await getFeed(initial.at(-1).id);
 assert.deepEqual(rows.map(x=>[x.type,x.decisionReason]),[
  ['revoke_administrator','End of term'],['appoint_administrator',undefined],
  ['revoke_administrator',undefined],['appoint_administrator','Operations coverage']]);
 for(const row of rows)checkLabels(row,'NoConnection','Supabase');
 const history=await actAs(owner,()=>run(
  'SELECT reason FROM erafield_private.community_admin_history WHERE account_id=$1 ORDER BY reason NULLS LAST',[reader.accountId]));
 assert.deepEqual(history.rows.map(x=>x.reason),['End of term','Operations coverage',null,null,null]);
 await assert.rejects(actAs(owner,()=>run("UPDATE erafield_private.community_admin_history SET reason='replacement' WHERE account_id=$1",[reader.accountId])));
 assert.ok(!JSON.stringify(await profile(admin)).includes('Operations coverage'));
 for(const event of ['report','appeal']){
  await assert.rejects(actAs(owner,()=>run("INSERT INTO erafield_private.discord_feed(id,event_type,category,decision_reason) VALUES(500,$1,'flag','ShouldNotLeak')",[event])),{code:'23514'});
 }
});

test('fresh install mirrors only editorial, badge and governance decision reasons in private logs',async t=>{
 await transactionTest(t,0);
 await beforeReasons();
 await db.exec(await read('../database/access/community_directory.sql'));
 await db.exec(await read('../database/access/community_staff_setup.sql'));
 await db.exec(reasonsMigration);
 const {staff,creator,write,scenario,version}=await ordinaryFixture();
 const target={kind:'scenario',scenarioId:scenario,versionId:version};
 const change=async(operation,expectedId=null)=>{
  const payload={operation,target,requestId:uuid(),reason:'Editorial '+operation,expectedId};
  const apply=()=>write('SELECT erafield_private.community_dispatch(account_id,governance_revision,true,false,$2::jsonb) FROM erafield_private.accounts WHERE account_id=$1',[staff,payload]);
  const receipt=await apply();
  assert.deepEqual(await apply(),receipt);
  return receipt.eventId;
 };
 const feature=await change('feature'),verification=await change('verify');
 await change('unfeature',feature);
 await change('unverify',verification);
 const rows=await getFeed();
 assert.deepEqual(rows.map(x=>x.type),['feature','verify','unfeature','unverify']);
 for(const row of rows){
  checkLabels(row,'PlayerQA','StaffQA');
  assert.equal(row.decisionReason,'Editorial '+row.type);
  assert.equal(row.scenarioTitle,'Fixture');
  assert.equal(row.scenarioOrdinal,1);
 }
 await actAs(owner,()=>run("UPDATE erafield_private.accounts SET role='administrator' WHERE account_id=$1",[admin.accountId]));
 const after=(await getFeed()).at(-1).id;
 const dispatch=(payload,actor=admin.accountId,assured=true)=>write(
  'SELECT erafield_private.community_dispatch(account_id,governance_revision,$2,false,$3::jsonb) FROM erafield_private.accounts WHERE account_id=$1',
  [actor,assured,payload]);
 const directory=()=>dispatch({operation:'directory',query:'PlayerQA',after:null});
 const [entry]=(await directory()).items;
 assert.equal(entry.accountId,creator);
 for(const [action,revision] of [['award','0'],['revoke','1']]){
  await dispatch({operation:'badge',badge:'developer',action,revision,accountId:entry.accountId,requestId:uuid(),reason:'Badge '+action});
 }
 const ask={operation:'self',staffSetup:true};
 for(const [action,revision] of [['appoint_moderator','0'],['revoke_moderator','1'],['restrict_publishing','2']]){
  const request={operation:'govern',action,accountId:entry.accountId,requestId:uuid(),revision,reason:'Staff '+action};
  if(action==='restrict_publishing')request.days=4;
  const receipt=await dispatch(request);
  assert.deepEqual(await dispatch(request),receipt);
  assert.equal((await dispatch(ask,creator,false)).staffSetup,action==='appoint_moderator');
 }
 assert.ok(!JSON.stringify(await directory()).includes('Staff restrict_publishing'));
 const decisions=await getFeed(after);
 assert.deepEqual(decisions.map(x=>[x.type,x.decisionReason,x.badge]),[
  ['badge_award','Badge award','developer'],['badge_revoke','Badge revoke','developer'],
  ['appoint_moderator','Staff appoint_moderator',undefined],['revoke_moderator','Staff revoke_moderator',undefined],
  ['restrict_publishing','Staff restrict_publishing',undefined]]);
 for(const row of decisions) checkLabels(row,'PlayerQA','OwnerQA');
});

for(const includeReasons of [false,true]) test('private flag, pack, review, sanction and appeal records, reasons '+includeReasons,async t=>{
 await transactionTest(t,1);
 if(includeReasons){await beforeReasons();await db.exec(reasonsMigration);}
 const note=includeReasons?'Staff decision':privateText;
 const {accountId:creator}=alice,{accountId:reporter}=reader,{accountId:staff}=mod;
 const write=(query,params=[])=>actAs(owner,()=>value(query,params));
 const subject=await write("INSERT INTO erafield_private.flag_subjects(subject_key,display_name,subject_kind) VALUES('fixture','Fixture','polity') RETURNING subject_id");
 const hash='f'.repeat(64);
 await actAs(owner,()=>run("INSERT INTO erafield_private.flag_assets(asset_sha256,image_bytes,media_type,width_px,height_px,validation_sha256,storage_sha256) VALUES($1,1234,'image/png',300,200,$1,$1)",[hash]));
 const flag=await write("SELECT erafield_private.publish_community_flag($1,$2,$3,$4,'Flag','historical','national','republic',1900,1950,ARRAY['history','national','fixture'],'Fixture','Fixture source','Fixture rights',$4)",[creator,uuid(),subject,hash]);
 const report=await write("SELECT erafield_private.submit_content_report($1,$2,null,null,$3,'content',$4)",[reporter,uuid(),flag,privateText]);
 assert.deepEqual(await summary(mod),{reports:1,appeals:0});
 await actAs(owner,()=>run('INSERT INTO erafield_private.flag_unlistings(flag_id,actor_id,reason) VALUES($1,$2,$3)',[flag,staff,note]));
 const decision=await write("INSERT INTO erafield_private.content_decisions(report_id,actor_id,affected_owner_id,request_id,outcome,reason) VALUES($1,$2,$3,$4,'unlist',$5) RETURNING decision_id",[report,staff,creator,uuid(),note]);
 const appeal=await write('SELECT erafield_private.submit_content_appeal($1,$2,$3,$4)',[creator,uuid(),decision,privateText]);
 assert.deepEqual(await summary(mod),{reports:0,appeals:1});
 await write("INSERT INTO erafield_private.content_appeal_reviews(appeal_id,actor_id,request_id,outcome,reason) VALUES($1,$2,$3,'uphold',$4) RETURNING appeal_id",[appeal,admin.accountId,uuid(),note]);
 const pack=await write("INSERT INTO erafield_private.public_flag_packs(pack_id,owner_id,title,members) VALUES($1,$2,'Collection',$3) RETURNING pack_id",[uuid(),creator,[flag]]);
 const incident=await write("INSERT INTO erafield_private.public_pack_reports(direct_staff,request_id,pack_id,title,members,category,explanation) VALUES($1,$2,$3,'Collection',$4,'content',$5) RETURNING report_id",[staff,uuid(),pack,[flag],privateText]);
 const packDecision=await write("INSERT INTO erafield_private.community_rulings(decision_id,report_id,actor_id,owner_id,request_id,target,outcome,rule,reason) VALUES($1,$2,$3,$4,$5,$6,'remove','Rule 1',$7) RETURNING decision_id",[uuid(),incident,staff,creator,uuid(),{kind:'pack',packId:pack},note]);
 const packAppeal=await write("INSERT INTO erafield_private.community_extra_appeals(decision_id,appellant_id,request_id,explanation) VALUES($1,$2,$3,$4) RETURNING appeal_id",[packDecision,creator,uuid(),privateText]);
 await write("INSERT INTO erafield_private.community_extra_reviews(appeal_id,actor_id,request_id,outcome,reason) VALUES($1,$2,$3,'restore',$4) RETURNING appeal_id",[packAppeal,admin.accountId,uuid(),note]);
 const sanction=await write("INSERT INTO erafield_private.account_governance_events(actor_id,target_id,request_id,action,old_role,new_role,old_status,new_status,old_revision,new_revision,reason) VALUES($1,$2,$3,'ban','player','player','active','banned',0,1,$4) RETURNING event_id",[admin.accountId,creator,uuid(),note]);
 const objection=await write("INSERT INTO erafield_private.account_sanction_appeals(sanction_event_id,sanction_revision,appellant_id,request_id,explanation) VALUES($1,1,$2,$3,$4) RETURNING appeal_id",[sanction,creator,uuid(),privateText]);
 await write("INSERT INTO erafield_private.account_sanction_reviews(appeal_id,actor_id,request_id,outcome,reason,old_revision,new_revision,old_status,new_status) VALUES($1,$2,$3,'uphold',$4,1,1,'banned','banned') RETURNING event_id",[objection,staff,uuid(),note]);
 const scenario=await write("INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id",[creator]);
 const version=await write("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes,media_type,ordinary_file) VALUES($1,1,'Fixture',$2,1234,'application/json',true) RETURNING version_id",[scenario,hash]);
 await write("INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,storage_receipt_sha256,admission_kind) VALUES($1,$2,$3,'ordinary-file') RETURNING version_id",[scenario,version,hash]);
 const revision=await write("INSERT INTO erafield_private.workshop_review_revisions(revision_id,scenario_id,reviewed_version_id,author_id,ordinal,body) VALUES($1,$2,$3,$4,1,$5) RETURNING revision_id",[uuid(),scenario,version,creator,privateText]);
 const review=await write("INSERT INTO erafield_private.workshop_review_reports(reporter_id,request_id,revision_id,displayed_version_id,category,explanation) VALUES($1,$2,$3,$4,'spam',$5) RETURNING report_id",[reporter,uuid(),revision,version,privateText]);
 await write("INSERT INTO erafield_private.workshop_review_decisions(report_id,actor_id,request_id,outcome,reason) VALUES($1,$2,$3,'dismiss',$4) RETURNING decision_id",[review,staff,uuid(),note]);
 const feed=await page('events','1',25);
 assert.deepEqual(feed.items.map(x=>x.type+'/'+x.category),['report/flag','remove/flag','appeal/flag','uphold/flag',
  'direct_remove/pack','appeal/pack','restore/pack','ban/account','appeal/account','uphold/account','report/review','dismiss/review']);
 assert.deepEqual(feed.items.filter(x=>x.channel==='reports').map(x=>x.caseId),[report,appeal,packAppeal,objection,review]);
 for(const token of [privateText,creator,reporter,staff,admin.accountId,alice.discordId,mod.discordId,hash,'Fixture','NoConnection','example.invalid']){
  assert.ok(!JSON.stringify(feed).includes(token));
 }
 const actors=['StaffQA','OwnerQA','StaffQA','OwnerQA','OwnerQA','StaffQA','StaffQA'];
 const decisions=feed.items.filter(x=>x.channel==='log');
 assert.equal(decisions.length,actors.length);
 for (const [index,row] of decisions.entries()) checkLabels(row,'PlayerQA',actors[index]);
 for(const row of decisions)assert.equal(row.decisionReason,includeReasons?note:undefined);
 for(const row of feed.items.filter(x=>x.channel==='reports')){
  assertNoNames(row);assert.ok(!Object.hasOwn(row,'decisionReason'));
 }
 for(const event of ['report','appeal']){
  await assert.rejects(actAs(owner,()=>run("INSERT INTO erafield_private.discord_feed(id,event_type,category,target_label) VALUES(500,$1,'flag','ShouldNotLeak')",[event])),{code:'23514'});
 }
 assert.deepEqual(await summary(admin),{reports:0,appeals:0});
 assert.deepEqual(await page('events',feed.items.at(-1).id),{items:[],next:null});
 if(includeReasons){
  await db.exec(reportsMigration);
  const after=(await page('events','1',25)).items;
  assert.deepEqual(after.map(({reportDetails,...rest})=>rest),feed.items);
  assert.deepEqual(after.filter(x=>x.reportDetails).map(x=>[x.caseId,x.reportDetails]),[
   [report,{title:'Flag',creator:'PlayerQA',category:'content'}],
   [review,{title:'Fixture',version:1,creator:'PlayerQA',category:'spam'}]
  ]);
  const packReport=await write("INSERT INTO erafield_private.public_pack_reports(reporter_id,request_id,pack_id,title,members,category,explanation) VALUES($1,$2,$3,'Reported pack title',$4,'rights',$5) RETURNING report_id",[reporter,uuid(),pack,[flag],privateText]);
  const [newReport]=await getFeed(after.at(-1).id);
  assert.equal(newReport.caseId,packReport);
  assert.deepEqual(newReport.reportDetails,{title:'Reported pack title',creator:'PlayerQA',category:'rights'});
  assert.doesNotMatch(JSON.stringify([...after,newReport]),/NoConnection|example\.invalid/);
  assert.ok(!JSON.stringify([...after,newReport]).includes(privateText));
  await db.exec(commentsMigration);
  await db.exec(redactIdsMigration);
  const withComments=await getFeed('1');
  assert.deepEqual(withComments,[...after,newReport].map(row=>row.type==='report'?
   {...row,reportDetails:{...row.reportDetails,comment:privateText}}:row));
 }
});


async function ordinaryFixture(){
 const creator=alice.accountId,staff=mod.accountId,hash='b'.repeat(64);
 const write=(query,params=[])=>actAs(owner,()=>value(query,params));
 const scenario=await write("INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id",[creator]);
 const version=await write("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes,media_type,ordinary_file) VALUES($1,1,'Fixture',$2,1234,'application/json',true) RETURNING version_id",[scenario,hash]);
 const reservation=await write('SELECT erafield_private.reserve_publication($1,$2,$3,$4,null)',[creator,uuid(),scenario,version]);
 await write("INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,storage_receipt_sha256,admission_kind) VALUES($1,$2,$3,'ordinary-file') RETURNING version_id",[scenario,version,hash]);
 await write('SELECT erafield_private.finalize_publication($1,$2)',[creator,reservation]);
 return {creator,staff,hash,write,scenario,version};
}

test('Discord report details use the reported listing, preserve the cursor and never expose the reporter',async t=>{
 await transactionTest(t,1);
 await beforeReasons();
 await assert.rejects(db.exec(reportsMigration),/predecessor/);
 await db.exec('ROLLBACK;');
 await db.exec(reasonsMigration);
 const {creator,write,scenario,version,hash}=await ordinaryFixture();
 const editTitle=(revision,title,date)=>write(`INSERT INTO erafield_private.workshop_listing_edits
  (scenario_id,version_id,owner_id,request_id,payload_sha256,revision,title,description,categories,tags,edited_at)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,'{}','{}',$9) RETURNING revision`,
  [scenario,version,creator,uuid(),hash,revision,title,privateText,date]);
 await editTitle(1,'Public title','2024-01-01');
 const report=await write(`INSERT INTO erafield_private.content_reports
  (reporter_id,request_id,scenario_id,version_id,category,explanation,created_at)
  VALUES($1,$2,$3,$4,'metadata',$5,'2024-01-02') RETURNING report_id`,[reader.accountId,uuid(),scenario,version,privateText]);
 await editTitle(2,'Newer title','2024-01-03');
 const before=await getFeed();
 await actAs(owner,()=>db.exec('GRANT SELECT ON erafield_private.discord_feed TO erafield_discord_reader;'));
 await assert.rejects(db.exec(reportsMigration),/Unexpected Discord reader privileges/);
 await db.exec('ROLLBACK;');
 await actAs(owner,()=>db.exec('REVOKE SELECT ON erafield_private.discord_feed FROM erafield_discord_reader;'));
 await db.exec(reportsMigration);
 await assert.rejects(db.exec(reportsMigration),/predecessor/);
 await db.exec('ROLLBACK;');
 for(const role of ['anon','authenticated','service_role','erafield_discord_reader',login]){
  assert.equal(await value("SELECT has_table_privilege($1,'erafield_private.discord_report_details','SELECT')",[role]),false);
 }
 const after=await getFeed();
 assert.deepEqual(after.map(({reportDetails,...rest})=>rest),before);
 const last=after.at(-1);
 assert.equal(last.caseId,report);
 assert.deepEqual(last.reportDetails,{title:'Public title',version:1,creator:'PlayerQA',category:'metadata'});
 assert.deepEqual(await page('events',before.at(-2).id,1),{items:[last],next:null});
 assert.deepEqual(await page('events',last.id),{items:[],next:null});
 for(const secret of [privateText,reader.accountId,'NoConnection','Newer title',creator,version,scenario])
  assert.ok(!JSON.stringify(last).includes(secret));
 const revision=await write(`INSERT INTO erafield_private.workshop_review_revisions
  (revision_id,scenario_id,reviewed_version_id,author_id,ordinal,body) VALUES($1,$2,$3,$4,1,$5) RETURNING revision_id`,
  [uuid(),scenario,version,mod.accountId,privateText]);
 await write(`INSERT INTO erafield_private.workshop_review_reports
  (reporter_id,request_id,revision_id,displayed_version_id,category,explanation)
  VALUES($1,$2,$3,$4,'harassment',$5) RETURNING report_id`,[reader.accountId,uuid(),revision,version,privateText]);
 const [review]=await getFeed(last.id);
 assert.deepEqual(review.reportDetails,{title:'Newer title',version:1,creator:'StaffQA',category:'harassment'});
 assert.ok(!JSON.stringify(review).includes(privateText));
 const nextHash='c'.repeat(64);
 const second=await write(`INSERT INTO erafield_private.scenario_versions
  (scenario_id,ordinal,title,package_sha256,package_bytes,media_type,ordinary_file)
  VALUES($1,2,'Second edition',$2,1234,'application/json',true) RETURNING version_id`,[scenario,nextHash]);
 const reservation=await write('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5)',[creator,uuid(),scenario,second,version]);
 await write(`INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,storage_receipt_sha256,admission_kind)
  VALUES($1,$2,$3,'ordinary-file') RETURNING version_id`,[scenario,second,nextHash]);
 await write('SELECT erafield_private.finalize_publication($1,$2)',[creator,reservation]);
 assert.deepEqual(await getFeed(),[...after,review]);
 // Even if a self-report reaches the ledger, never send the reporter's username.
 await write(`INSERT INTO erafield_private.content_reports(reporter_id,request_id,scenario_id,version_id,category,explanation)
  VALUES($1,$2,$3,$4,'other',$5) RETURNING report_id`,[creator,uuid(),scenario,second,privateText]);
 const [self]=await getFeed(review.id);
 assert.deepEqual(self.reportDetails,{title:'Second edition',version:2,category:'other'});
 assert.ok(!JSON.stringify(self).includes('PlayerQA'));
});

test('only private reports carry filtered comments, without granting access to reporter data',async t=>{
 await transactionTest(t,1);
 await beforeReasons();
 await db.exec(reasonsMigration);
 await assert.rejects(db.exec(commentsMigration),/predecessor/);
 await db.exec('ROLLBACK;');
 await db.exec(reportsMigration);
 await assert.rejects(db.exec(redactIdsMigration),/predecessor/);
 await db.exec('ROLLBACK;');
 const {scenario,version,write}=await ordinaryFixture();
 const submit=explanation=>write(`INSERT INTO erafield_private.content_reports
  (reporter_id,request_id,scenario_id,version_id,category,explanation)
  VALUES($1,$2,$3,$4,'content',$5) RETURNING report_id`,[reader.accountId,uuid(),scenario,version,explanation]);
 const plain='There are too many horses here.';
 await submit(plain);
 await submit('Previous report: abcdefab-abcd-4abc-8abc-abcdefabcdef');
 const before=await getFeed();
 await db.exec(commentsMigration);
 await assert.rejects(db.exec(commentsMigration),/predecessor/);
 await db.exec('ROLLBACK;');
 const viewAcl=()=>value("SELECT relacl::text FROM pg_class WHERE oid='erafield_private.discord_report_details'::regclass");
 const grants=await viewAcl();
 await db.exec(redactIdsMigration);
 assert.equal(await viewAcl(),grants);
 await assert.rejects(db.exec(redactIdsMigration),/predecessor/);
 await db.exec('ROLLBACK;');
 const after=await getFeed();
 assert.equal(after.at(-2).reportDetails.comment,plain);
 assert.equal(after.at(-1).reportDetails.comment,'Previous report: [redacted]');
 delete after.at(-2).reportDetails.comment;
 delete after.at(-1).reportDetails.comment;
 assert.deepEqual(after,before);
 for(const role of ['anon','authenticated','service_role','erafield_discord_reader',login]){
  assert.equal(await value("SELECT has_table_privilege($1,'erafield_private.discord_report_details','SELECT')",[role]),false);
 }
 await submit('Flagged by NOconnecTION and No\u200bConnection contact me@example.invalid <@123456789012345678> https://example.invalid/path +371 1234 5678 '+reader.accountId);
 const [row]=await getFeed(before.at(-1).id);
 assert.equal(row.reportDetails.comment,'Flagged by [redacted] and [redacted] contact [redacted] [redacted] [redacted] [redacted] [redacted]');
 assert.ok(!JSON.stringify(row).includes(reader.accountId));
 // A random UUID can be partly masked by the phone filter. Check the whole
 // comment, including fixed IDs with long numeric runs at either end.
 const ids=[
  'abcdefab-abcd-4abc-8abc-abcdefabcdef','ABCDEFAB-ABCD-4ABC-8ABC-ABCDEFABCDEF',
  '12345678-abcd-4abc-8abc-abcdefabcdef','abcdefab-abcd-4abc-8abc-123456789012',
  'abcdefab-abcd-4abc-8abc-\u200babcdefabcdef','abcdefababcd4abc8abcabcdefabcdef',
  'abcdefab-abcd-4abc-8abcabcdefabcdef'
 ];
 const original='Keep this '+ids.join(' and ')+' intact.';
 const report=await submit(original);
 const [filtered]=await getFeed(row.id);
 assert.equal(filtered.caseId,report);
 assert.equal(filtered.reportDetails.comment,'Keep this '+ids.map(()=>'[redacted]').join(' and ')+' intact.');
 assert.equal(await write('SELECT explanation FROM erafield_private.content_reports WHERE report_id=$1',[report]),original);
 const long='\u{1f40e}'.repeat(2000);
 await submit(long);
 assert.equal((await getFeed(filtered.id))[0].reportDetails.comment,long);
});

test('editorial changes log once to private decisions without exposing reasons or account IDs',async t=>{
 await transactionTest(t,0);
 const migration=await read('../database/access/community_discord_editorial.sql');
 await assert.rejects(db.exec(migration),/predecessor/);
 await db.exec('ROLLBACK;');
 for(const name of ['community_badge_catalog','community_discord_badges','community_editorial']){
  await db.exec(await read('../database/access/'+name+'.sql'));
 }
 await db.exec(migration);
 await assert.rejects(db.exec(migration),/predecessor/);
 await db.exec('ROLLBACK;');
 const titles=await read('../database/access/community_discord_titles.sql');
 await db.exec(titles);
 await assert.rejects(db.exec(titles),/predecessor/);
 await db.exec('ROLLBACK;');
 const {staff,creator,write,scenario,version}=await ordinaryFixture();
 const target={kind:'scenario',scenarioId:scenario,versionId:version};
 const change=async(operation,expectedId=null,who=staff)=>{
  const payload={operation,target,requestId:uuid(),reason:privateText,expectedId};
  const apply=()=>write('SELECT erafield_private.community_dispatch(account_id,governance_revision,true,false,$2::jsonb) FROM erafield_private.accounts WHERE account_id=$1',[who,payload]);
  const receipt=await apply();
  assert.deepEqual(await apply(),receipt);
  return receipt.eventId;
 };
 const feature=await change('feature'),verification=await change('verify');
 await change('unfeature',feature);
 await change('unverify',verification);
 const rows=await getFeed();
 assert.deepEqual(rows.map(x=>x.type),['feature','verify','unfeature','unverify']);
 for(const row of rows){
  checkLabels(row,'PlayerQA','StaffQA');
  assert.equal(row.category,'scenario');
  assert.equal(row.caseId,version);
  assert.equal(row.scenarioTitle,'Fixture');
  assert.equal(row.scenarioOrdinal,1);
 }
 await db.exec(await read('../database/access/community_editorial_admin.sql'));
 await actAs(owner,()=>run("UPDATE erafield_private.accounts SET role='administrator' WHERE account_id=$1",[creator]));
 const from=(await getFeed()).at(-1).id;
 await change('feature',null,creator);
 await change('verify',null,creator);
 const own=await getFeed(from);
 assert.deepEqual(own.map(x=>x.type),['feature','verify']);
 for(const row of own)checkLabels(row,'PlayerQA','PlayerQA');
 for(const secret of [privateText,creator,staff,alice.discordId,mod.discordId])assert.ok(!JSON.stringify([...rows,...own]).includes(secret));
});

test('direct moderation of an ordinary scenario, private appeal and independent restoration',async t=>{
 await transactionTest(t,0);
 const {creator,staff,hash,write,scenario,version}=await ordinaryFixture();
 const action=(actor,payload)=>write('SELECT erafield_private.community_content($1,$2)',[actor,{...payload,requestId:uuid()}]);
 const response=await action(staff,{operation:'direct',target:{kind:'scenario',scenarioId:scenario,versionId:version},rule:'Rule 1',reason:privateText});
 const appeal=await action(creator,{operation:'appeal',decisionId:response.decisionId,explanation:privateText});
 await actAs(owner,()=>run("UPDATE erafield_private.accounts SET role='moderator' WHERE account_id=$1",[admin.accountId]));
 await write("SELECT erafield_private.review_content_appeal($1,$2,$3,'recommend_reinstatement',$4)",[admin.accountId,uuid(),appeal.appealId,privateText]);
 await write("SELECT erafield_private.reinstate_content($1,$2,$3,$4,$4,$4,$4,$5)",[admin.accountId,uuid(),appeal.appealId,hash,privateText]);
 const rows=await getFeed();
 assert.deepEqual(rows.map(x=>x.type),['direct_remove','appeal','restore']);
 checkLabels(rows[0],'PlayerQA','StaffQA');
 assertNoNames(rows[1]);
 checkLabels(rows[2],'PlayerQA','OwnerQA');
 assert.ok(rows.every(x=>x.category==='scenario'));
 assert.ok(!JSON.stringify(rows).includes(privateText));
});

test('administrator badge manager preserves historical identities, opt-in reads and private decision labels',async t=>{
 await transactionTest(t,1);
 const migration=await read('../database/access/community_badge_manager.sql');
 const discord=await read('../database/access/community_discord_badge_manager.sql');
 const art=await read('../database/access/community_discord_badge_art.sql');
 await assert.rejects(db.exec(migration),/predecessor/);
 await db.exec('ROLLBACK;');
 // Before the fixed three-key catalogue, an award had no explicit badge key.
 await badge('award',1,['closed_beta_tester']);
 await beforeReasons();
 await db.exec(await read('../database/access/community_directory.sql'));
 await db.exec(await read('../database/access/community_staff_setup.sql'));
 for(const step of [reasonsMigration,reportsMigration,commentsMigration,redactIdsMigration])await db.exec(step);
 const existing=await getFeed();
 for(const step of [migration,discord,art]){
  await db.exec(step);
  await assert.rejects(db.exec(step),/predecessor/);
  await db.exec('ROLLBACK;');
 }
 assert.deepEqual(await getFeed(),existing);
 const illustrated=async(after=null)=>(await call('events',{after,limit:25,badgeArt:true})).items;
 assert.deepEqual(await illustrated(),existing);
 for(const bad of [false,null,'true',1])await assert.rejects(call('events',{limit:1,badgeArt:bad}),/INVALID_DISCORD_QUERY/);
 await assert.rejects(call('roles',{limit:1,badgeArt:true}),/INVALID_DISCORD_QUERY/);
 const query=async(payload,actor=admin,assured=true)=>{
  const result=await actAs(owner,()=>value(
   'SELECT erafield_private.community_dispatch(account_id,governance_revision,$2,true,$3) FROM erafield_private.accounts WHERE account_id=$1',
   [actor.accountId,assured,payload]));
  // Exercise the same strict request/response contract as the desktop API.
  return actionProjection(result,actionInput({operation:'community',payload}));
 };
 const catalog=(manage=true)=>query({operation:'badgeCatalog',manage});
 const self=(badgeCatalog=true)=>query({operation:'self',...(badgeCatalog?{badgeCatalog}:{})},alice,false);
 const holders=(badge,queryText='',after=null)=>query({operation:'badgeHolders',badge,query:queryText,after});
 const history=(badge,afterId=null)=>query({operation:'badgeHistory',badge,afterId});
 const initial=await catalog();
 // Exercise the real session-bound entry as well as the private dispatcher.
 const session=uuid(),factor=uuid();
 const revision=await actAs(owner,()=>value('SELECT governance_revision::text FROM erafield_private.accounts WHERE account_id=$1',[admin.accountId]));
 const sessionCatalog=aal2=>actAs('erafield_community_login',()=>value(
  'SELECT erafield_community_bridge.perform_action($1,$2,$3,$4,$5,$6,$7,$8)',
  [issuer,admin.subject,session,admin.accountId,revision,aal2,Math.floor(Date.now()/1000)+300,{operation:'badgeCatalog',manage:true}]));
 await actAs('qa_bootstrap',async()=>{
  await run("INSERT INTO auth.sessions(id,user_id,aal,created_at,refresh_token_counter) VALUES($1,$2,'aal1',now()-interval '1 minute',0)",[session,admin.subject]);
  await run("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'password')",[session]);
 });
 await assert.rejects(sessionCatalog(false),/COMMUNITY_FORBIDDEN/);
 await assert.rejects(sessionCatalog(true),/SESSION_INVALID/);
 await actAs('qa_bootstrap',async()=>{
  await run("INSERT INTO auth.mfa_factors(id,user_id,status,factor_type) VALUES($1,$2,'verified','totp')",[factor,admin.subject]);
  await run("UPDATE auth.sessions SET aal='aal2',factor_id=$1 WHERE id=$2",[factor,session]);
  await run("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'mfa/totp')",[session]);
 });
 assert.deepEqual(await sessionCatalog(true),initial);
 assert.deepEqual(initial.items.map(x=>[x.key,x.holders]),[['developer',0],['verified_designer',0],['closed_beta_tester',1]]);
 assert.ok((await catalog(false)).items.every(x=>!('holders' in x)));
 assert.equal((await history('closed_beta_tester')).items[0].action,'award');
 assert.equal((await holders('closed_beta_tester')).items[0].username,'PlayerQA');
 assert.equal((await self()).catalogRevision,initial.revision);
 assert.equal((await self(false)).catalogRevision,undefined);
 const image='iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAJ0lEQVR4nO3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAAAAAAAAAAIB3A0BAAAGP8slRAAAAAElFTkSuQmCC';
 const reason='For the playtest.';
 const fields={name:'Playtester',description:'Joined the playtest.',color:'#1597aa',priority:999,image};
 const create={operation:'badgeManage',action:'create',badge:null,revision:'0',...fields,reason,requestId:uuid()};
 for(const payload of [create,{operation:'badgeCatalog',manage:true},{operation:'badgeHolders',badge:'developer',query:'',after:null},
    {operation:'badgeHistory',badge:'developer',afterId:null},
    {operation:'badgeBatch',badge:'developer',action:'award',accountIds:[alice.accountId],revision:'1',requestId:uuid(),reason}]){
  await assert.rejects(query(payload,mod),/ADMIN_REQUIRED/);
  await assert.rejects(query(payload,alice),/STAFF_REQUIRED/);
  await assert.rejects(query(payload,admin,false),/COMMUNITY_FORBIDDEN/);
 }
 assert.equal((await query({operation:'badgeCatalog',manage:false},alice,false)).items[0].holders,undefined);
 await assert.rejects(query({operation:'badgeCatalog',manage:'true'},alice,false),/COMMUNITY_INVALID/);
 for(const role of ['authenticated','service_role',login,'erafield_community_login']){
  assert.equal(await value("SELECT has_function_privilege($1,'erafield_private.community_badge_manage(uuid,jsonb)','EXECUTE')",[role]),false);
  assert.equal(await value("SELECT has_table_privilege($1,'erafield_private.community_badges','SELECT,INSERT,UPDATE,DELETE')",[role]),false);
  assert.equal(await value("SELECT has_table_privilege($1,'erafield_private.discord_badge_art','SELECT,INSERT,UPDATE,DELETE')",[role]),false);
 }
 for(const change of [{name:'aDMInistrator'},{name:'MoDe rator'},{name:'developer'},{image:null},{image:'a'.repeat(12292)},
   {image:'a'.repeat(88)},{image:image.replace('AEAAA','AFAAA')},{reason:'a'.repeat(501)},{reason:' '},{priority:1000}]){
  await assert.rejects(query({...create,...change}),{code:'23514'});
 }
 const receipt=await query(create);
 assert.deepEqual(await query(create),receipt);
 await assert.rejects(query({...create,name:'Something else'}),/IDEMPOTENCY_CONFLICT/);
 await assert.rejects(query({...create,requestId:uuid(),accountId:reader.accountId}),/COMMUNITY_INVALID/);
 const item=(await catalog()).items[0];
 const key=item.key;
 assert.match(key,/^custom_[0-9a-f]{32}$/);
 assert.deepEqual(await query({operation:'badgeArt',artId:item.artId},alice,false),{image});
 assert.equal((await history(key)).items[0].eventId,receipt.eventId);
 assert.equal((await history(key)).items[0].actorUsername,'OwnerQA');
 const change=(action,revision='1',extra={})=>query({operation:'badgeManage',action,badge:key,revision,reason,requestId:uuid(),...extra});
 const batch=(action,targets,revision='1')=>({operation:'badgeBatch',badge:key,action,
  accountIds:targets.map(a=>a.accountId),revision,requestId:uuid(),reason});
 const grant=batch('award',[alice,reader]);
 await assert.rejects(change('delete'),/INVALID_BADGE_ACTION/);
 await assert.rejects(query(batch('award',[alice,alice])),/INVALID_BADGE_TARGET/);
 await assert.rejects(query(batch('award',[alice,admin])),/INVALID_BADGE_TARGET/);
 await assert.rejects(query(batch('award',[alice],'0')),/STALE_BADGE_TARGET/);
 await assert.rejects(query(batch('award',[])),/COMMUNITY_INVALID/);
 await assert.rejects(query(batch('award',Array(26).fill(alice))),/COMMUNITY_INVALID/);
 const awarded=await query(grant);
 assert.deepEqual(await query(grant),awarded);
 assert.equal((await holders(key)).items.length,2);
 const select=(revision,badges,modern=true)=>query({operation:'selectBadges',requestId:uuid(),revision,badges,
  ...(modern?{badgeCatalog:true}:{})},alice,false);
 await assert.rejects(select('1',[key]),/STALE_BADGE_TARGET/);
 await assert.rejects(select('2',['administrator']),/BADGE_NOT_EARNED/);
 await assert.rejects(select('2',[key,key]),/BADGE_NOT_EARNED/);
 await assert.rejects(select('2',[key],false),/BADGE_NOT_EARNED/);
 await assert.rejects(query(batch('revoke',[reader,mod])),/INVALID_BADGE_ACTION/);
 assert.equal((await holders(key,'noconn')).items.length,1);
 assert.equal((await holders(key,alice.accountId)).items.length,1);
 await select('2',[key]);
 assert.deepEqual((await self()).displayed,[key]);
 assert.deepEqual((await self(false)).displayed,[]);
 assert.deepEqual((await profile(alice)).badgeNames,{[key]:fields.name});
 await select('3',['closed_beta_tester'],false);
 assert.deepEqual((await self()).displayed,['closed_beta_tester',key]);
 const visible=async(operation,extra,v2=true)=>query({operation,...extra,...(v2?{badgeCatalog:true}:{})});
 for(const v2 of [false,true]){
  const expected=v2?['closed_beta_tester',key]:['closed_beta_tester'];
  assert.deepEqual((await visible('directory',{query:'play',after:null},v2)).items[0].badges,expected);
  assert.deepEqual((await visible('account',{accountId:alice.accountId},v2)).badges,expected);
  assert.deepEqual((await visible('indicators',{accountIds:[alice.accountId]},v2)).items[0].displayed,expected);
 }
 assert.equal((await profile(alice)).qaTester,true);
 await change('edit','1',{...fields,name:'Past Playtester',image:null});
 await change('retire','2');
 assert.equal((await catalog()).items[0].artId,item.artId);
 await assert.rejects(change('restore','2'),/STALE_BADGE_TARGET/);
 await assert.rejects(query(batch('award',[mod],'3')),/INVALID_BADGE_TARGET/);
 assert.deepEqual((await self()).displayed,['closed_beta_tester',key]);
 await select('4',[key,'closed_beta_tester']);
 await change('restore','3');
 await change('retire','4');
 await query(batch('revoke',[reader],'5'));
 await change('delete','5');
 assert.deepEqual((await self()).displayed,['closed_beta_tester']);
 assert.deepEqual((await profile(alice)).displayed,['closed_beta_tester']);
 assert.deepEqual((await history(key)).items.map(x=>x.action),
  ['delete','revoke','retire','restore','retire','edit','award','award','create']);
 await assert.rejects(query({operation:'badgeArt',artId:item.artId},alice),/INVALID_BADGE_TARGET/);
 await assert.rejects(query(batch('award',[reader],'5')),/INVALID_BADGE_TARGET/);
 await assert.rejects(holders(key),/INVALID_BADGE_TARGET/);
 await assert.rejects(select('5',[key]),/BADGE_NOT_EARNED/);
 await assert.rejects(actAs(owner,()=>run('DELETE FROM erafield_private.community_badge_changes')),{code:'23514'});
 const labelled=(await visible('audit',{})).items;
 assert.ok(labelled.every(x=>x.actorUsername==='OwnerQA' && x.reason===reason));
 assert.deepEqual(labelled.map(x=>[x.operation,x.detailAction,x.subjectName]),[
  ['badgeManage','delete','Past Playtester'],['badgeBatch','revoke','Past Playtester'],['badgeManage','retire','Past Playtester'],
  ['badgeManage','restore','Past Playtester'],['badgeManage','retire','Past Playtester'],['badgeManage','edit','Past Playtester'],
  ['badgeBatch','award','Playtester'],['badgeManage','create','Playtester']]);
 assert.equal((await visible('audit',{},false)).items.length,0);
 const entries=await getFeed(existing.at(-1).id);
 assert.deepEqual(entries.map(row=>row.type),['badge_create','badge_award','badge_award','badge_edit','badge_retire',
  'badge_restore','badge_retire','badge_revoke','badge_delete']);
 assert.equal(entries[0].badgeName,fields.name);
 assert.equal(entries[1].badgeName,fields.name);
 assert.equal(entries.at(-1).badgeName,'Past Playtester');
 assert.ok(entries.every(e=>e.category==='account' && e.actorUsername==='OwnerQA' && e.decisionReason===reason));
 assert.equal(entries[0].targetUsername,undefined);
 assert.equal(entries[1].targetUsername,'PlayerQA');
 assert.ok(!JSON.stringify(entries).includes(image));
 assert.deepEqual(await illustrated(existing.at(-1).id),entries.map(e=>({...e,badgeImage:image})));
 const iconCount=()=>actAs(owner,()=>value('SELECT count(*)::int FROM erafield_private.discord_badge_art'));
 assert.equal(await iconCount(),1); // No per-recipient or rename copies. Deletion preserves the private log.

 // The same protected membership path handles individual account changes
 // and batches. History still resolves after a retired key is removed.
 const solo=(action,revision)=>query({operation:'badge',badge:'developer',action,
  accountId:alice.accountId,revision,reason,requestId:uuid()});
 await solo('award','5');
 await assert.rejects(solo('revoke','5'),/STALE_BADGE_TARGET/);
 await solo('revoke','6');
 const recent=(await visible('audit',{})).items[0];
 assert.equal(recent.detailAction,'revoke');
 assert.equal(recent.subjectName,'PlayerQA');
 assert.equal((await visible('audit',{},false)).items[0].detailAction,undefined);
 await change('retire','1',{badge:'developer'});
 await assert.rejects(change('delete','2',{badge:'developer'}),/INVALID_BADGE_ACTION/);
 await change('restore','2',{badge:'developer'});
 await change('edit','3',{...fields,badge:'developer',name:'Developer',image:null});
 await change('edit','4',{...fields,badge:'developer',name:'Developer',image});
 await change('edit','5',{...fields,badge:'developer',name:'Developer',image:null});
 const replacement='iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAkklEQVR4nO3QQREAAAiAMPuX1hh7yBJwzD43OkBrgA7QGqADtAboAK0BOkBrgA7QGqADtAboAK0BOkBrgA7QGqADtAboAK0BOkBrgA7QGqADtAboAK0BOkBrgA7QGqADtAboAK0BOkBrgA7QGqADtAboAK0BOkBrgA7QGqADtAboAK0BOkBrgA7QGqADtAboAO0ARtDDsqXe37wAAAAASUVORK5CYII=';
 await change('edit','6',{...fields,badge:'developer',name:'Developer',image:replacement});
 const delayed=await illustrated(entries.at(-1).id);
 assert.deepEqual(delayed.map(e=>e.badgeImage),[undefined,undefined,undefined,undefined,undefined,image,image,replacement]);
 assert.equal(await iconCount(),3);
 assert.ok(!JSON.stringify(await profile(alice)).includes(image));

 // Cursor order is stable, and the second page is scoped to the same badge.
 const players=(await actAs(owner,()=>run("INSERT INTO erafield_private.accounts(username) SELECT 'Member_'||n FROM generate_series(101,126) n RETURNING account_id"))).rows
  .map(({account_id:accountId})=>({accountId}));
 const award=group=>query({...batch('award',group),badge:'verified_designer'});
 await award(players.slice(0,25));
 await award(players.slice(25));
 const first=await holders('verified_designer','member_');
 assert.equal(first.items.length,25);
 assert.equal(first.next,'member_125');
 const last=await holders('verified_designer','member_',first.next);
 assert.deepEqual(last,{items:[{...players.at(-1),username:'Member_126',status:'active'}],next:null});
 const h=await history('verified_designer'),rest=await history('verified_designer',h.next);
 assert.equal(h.items.length,25);
 assert.equal(h.next,h.items.at(-1).eventId);
 assert.equal(rest.items.length,1);
 assert.equal(rest.next,null);
 assert.equal(new Set([...h.items,...rest.items].map(x=>x.eventId)).size,26);
 await assert.rejects(history('developer',h.next),/COMMUNITY_INVALID/);
 await actAs(owner,()=>run("UPDATE erafield_private.accounts SET status='banned' WHERE account_id=$1",[players.at(-1).accountId]));
 assert.equal((await holders('verified_designer','member_126')).items[0].status,'banned');
 await assert.rejects(query({...batch('revoke',players.slice(-1)),badge:'verified_designer'}),/INVALID_BADGE_TARGET/);

 // Audit details come from public title snapshots and decision ledgers.
 const {scenario,version}=await ordinaryFixture();
 const target={kind:'scenario',scenarioId:scenario,versionId:version};
 await query({operation:'verify',target,expectedId:null,reason,requestId:uuid()},mod);
 const report=await query({operation:'report',target,category:'metadata',explanation:privateText,requestId:uuid()},reader);
 await query({operation:'decide',reportId:report.reportId,outcome:'dismiss',rule:'Rule 1',reason,requestId:uuid()},mod);
 const decisions=(await visible('audit',{})).items.slice(0,2);
 assert.deepEqual(decisions.map(x=>[x.operation,x.detailAction,x.subjectName,x.actorUsername]),
  [['decide','dismiss','Fixture','StaffQA'],['verify','verify','Fixture','StaffQA']]);
 for(const token of [reader.accountId,'NoConnection',privateText])assert.ok(!JSON.stringify(decisions).includes(token));

 for(let i=0;i<29;i++)await query({...create,name:'Playtester '+i,requestId:uuid()});
 // Replacing an image invalidates its immutable cache key and stale edits.
 const candidate=(await catalog()).items.find(b=>b.name==='Playtester 0');
 await change('edit','1',{...fields,name:'Renamed Playtester',badge:candidate.key});
 const replaced=(await catalog()).items.find(b=>b.key===candidate.key);
 assert.notEqual(replaced.artId,candidate.artId);
 await assert.rejects(query({operation:'badgeArt',artId:candidate.artId},alice),/INVALID_BADGE_TARGET/);
 await assert.rejects(change('edit','1',{...fields,badge:candidate.key}),/STALE_BADGE_TARGET/);
 assert.equal((await catalog(false)).items.length,32);
 await assert.rejects(query({...create,name:'Extra badge',requestId:uuid()}),/INVALID_BADGE_ACTION/);
});

test('each cosmetic badge is logged by name and only Closed Beta Tester affects role sync',async t=>{
 await transactionTest(t,1);
 const migration=await read('../database/access/community_discord_badges.sql');
 await assert.rejects(db.exec(migration),/predecessor/);
 await db.exec('ROLLBACK;');
 await db.exec(await read('../database/access/community_badge_catalog.sql'));
 const initial=await getFeed();
 await db.exec(migration);
 await assert.rejects(db.exec(migration),/predecessor/);
 await db.exec('ROLLBACK;');
 assert.deepEqual(await getFeed(),initial);
 const change=(actor,command)=>actAs(owner,()=>value('SELECT erafield_private.community_governance($1,$2)',[
   actor.accountId,{requestId:uuid(),...command}]));
 const modify=(badge,revision,action='award')=>change(admin,{operation:'badge',badge,reason:privateText,
   revision:String(revision),accountId:alice.accountId,action});
 const select=(revision,badges)=>change(alice,{operation:'selectBadges',revision:String(revision),badges});
 const developer='developer', designer='verified_designer', beta='closed_beta_tester';
 await modify(developer,0);
 await modify(designer,1);
 await select(2,[designer,developer]);
 assert.deepEqual((await profile(alice)).displayed,[designer,developer]);
 assert.equal((await profile(alice)).qaTester,false);
 assert.equal((await profile(alice)).staffRole,null);
 assert.equal((await profile(admin)).staffRole,'administrator');
 assert.equal((await profile(mod)).staffRole,'moderator');
 await modify(beta,3);
 assert.equal((await profile(alice)).qaTester,true);
 await modify(designer,4,'revoke');
 assert.deepEqual((await profile(alice)).displayed,[developer]);
 const events=(await getFeed()).slice(initial.length);
 assert.deepEqual(events.map(x=>[x.type,x.badge]),[
  ['badge_award',developer],['badge_award',designer],['badge_award',beta],['badge_revoke',designer]]);
 for (const e of events) checkLabels(e,'PlayerQA','OwnerQA');
 assert.ok(!JSON.stringify(events).includes(privateText));
});
});
