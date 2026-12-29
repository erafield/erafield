// Offline only. A second fixture superuser renames PGlite's bootstrap role,
// so the actual installer sees a managed-style, nonsuperuser postgres role.
// No SQL substitutions, real accounts, credentials or provider requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {createHash,randomUUID as uuid} from 'node:crypto';
import {createPostgresPublicCatalogueReadRepository} from '../api/postgresPublicCatalogueReadRepository.mjs';
import {createCommunityReadService} from '../api/communityReadService.mjs';
import {actionInput,actionProjection,mutation} from '../api/workshopLifecycleContract.mjs';
import {communityMigration} from '../deploy/prepareCommunityAdministration.mjs';

const read=file=>readFile(new URL(file,import.meta.url),'utf8');
const issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1';
const owner='erafield_migration_owner';
const login='erafield_community_login';
const entry='erafield_community_bridge.perform_action(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb)';
const binding='erafield_session_bridge.read_current_binding(text,uuid,uuid)';

async function predecessor(db,subject,session,factor){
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
  CREATE TABLE auth.identities(user_id uuid REFERENCES auth.users(id),provider text);
  ALTER TABLE auth.identities ENABLE ROW LEVEL SECURITY;
  GRANT USAGE ON SCHEMA auth TO postgres;
  GRANT SELECT(id,aud,role,email_confirmed_at,deleted_at,banned_until,is_anonymous,is_sso_user) ON auth.users TO postgres;
  GRANT SELECT(id,user_id,aal,factor_id,not_after,created_at,oauth_client_id,refresh_token_counter) ON auth.sessions TO postgres;
  GRANT SELECT(id,user_id,status,factor_type) ON auth.mfa_factors TO postgres;
  GRANT SELECT(session_id,authentication_method) ON auth.mfa_amr_claims TO postgres;
  GRANT SELECT(session_id,user_id,revoked) ON auth.refresh_tokens TO postgres;
  GRANT SELECT(user_id,provider) ON auth.identities TO postgres;
 `);
 await db.query("INSERT INTO auth.users(id,aud,role,email_confirmed_at,is_anonymous,is_sso_user) VALUES($1,'authenticated','authenticated',now()-interval '2 minutes',false,false)",[subject]);
 await db.query("INSERT INTO auth.mfa_factors(id,user_id,status,factor_type) VALUES($1,$2,'verified','totp')",[factor,subject]);
 await db.query("INSERT INTO auth.sessions(id,user_id,aal,factor_id,created_at,refresh_token_counter) VALUES($1,$2,'aal2',$3,now()-interval '1 minute',0)",[session,subject,factor]);
 await db.query("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'password'),($1,'mfa/totp')",[session]);
 await db.exec(`
  SET SESSION AUTHORIZATION postgres;
  SET ROLE erafield_migration_owner;
  ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
  ALTER DEFAULT PRIVILEGES GRANT USAGE ON SCHEMAS TO postgres;
 `);
 for (const file of (await readdir(new URL('../database/',import.meta.url))).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort()){
  await db.exec(await read('../database/'+file));
 }
 const actor=(await db.query("INSERT INTO erafield_private.accounts(username) VALUES('LocalFixture') RETURNING account_id")).rows[0].account_id;
 await db.query('INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES($1,$2,$3)',[issuer,subject,actor]);
 await db.query("UPDATE erafield_private.accounts SET role='moderator' WHERE account_id=$1",[actor]);
 await db.query("SELECT erafield_private.record_staff_discord_observation($1,'111222333444555666',$2,true,$3)",[actor,uuid(),'c'.repeat(64)]);
 const revision=(await db.query('SELECT governance_revision::text FROM erafield_private.accounts WHERE account_id=$1',[actor])).rows[0].governance_revision;
 // The catalogue preflight resolves private regclass objects before the session bridge repeats this grant.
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
 return {actor,revision};
}

test('managed postgres installs the atomic Community bundle with restricted ownership, session lookup and rollback',async t=>{
 const db=new PGlite();
 t.after(()=>db.close());
 const query=async (sql,params=[])=>(await db.query(sql,params)).rows;
 const one=async (sql,params=[])=>Object.values((await query(sql,params))[0])[0];
 const subject=uuid(),session=uuid(),factor=uuid();
 const {actor,revision}=await predecessor(db,subject,session,factor);
 const sql=await communityMigration();
 assert.equal(await one("SELECT current_user='postgres' AND session_user='postgres' AND NOT rolsuper AND rolcreaterole AND rolbypassrls FROM pg_roles WHERE rolname=current_user"),true);
 assert.equal(await one("SELECT pg_has_role('postgres',$1,'SET') AND NOT pg_has_role('postgres',$1,'USAGE')",[owner]),true);
 assert.equal(await one('SELECT "mfaCurrent" FROM erafield_session_bridge.read_current_binding($1,$2,$3)',[issuer,subject,session]),true);
 const admin=async sql=>{
  await db.exec('SET SESSION AUTHORIZATION qa_bootstrap;');
  try{await db.exec(sql);}finally{await db.exec('SET SESSION AUTHORIZATION postgres;');}
 };
 const definer='erafield_private.community_dispatch(uuid,bigint,boolean,boolean,jsonb)';
 const oldViews=()=>query(`SELECT c.relname,c.relowner::regrole::text,c.relacl::text,pg_get_viewdef(c.oid)
  FROM pg_class c WHERE c.relnamespace='erafield_private'::regnamespace
  AND c.relname IN ('flag_catalogue','workshop_visible_reviews') ORDER BY c.relname`);
 const prior=await oldViews();
 const clean=async()=>{
  assert.equal(await one(`SELECT to_regrole('erafield_community_login') IS NULL
   AND to_regrole('erafield_community_operator') IS NULL AND to_regnamespace('erafield_community_bridge') IS NULL
   AND to_regclass('erafield_private.community_receipts') IS NULL
   AND to_regclass('erafield_private.community_rulings') IS NULL
   AND to_regclass('erafield_private.community_badge_events') IS NULL
   AND to_regprocedure($1) IS NULL`,[definer]),true);
  assert.deepEqual(await oldViews(),prior);
  assert.equal(await one(`SELECT attnotnull FROM pg_attribute WHERE attrelid='erafield_private.content_reports'::regclass
    AND attname='reporter_id'`),true);
 };
 const stop=async (statement,pattern)=>{
  try{await assert.rejects(db.exec(statement),pattern);}
  finally{await db.exec('ROLLBACK;');}
  await clean();
 };
 // An interrupted install must not leave the report schema partially changed.
 assert.deepEqual(sql.match(/^(?:BEGIN|COMMIT|ROLLBACK);$/gm),['BEGIN;','COMMIT;']);
 await stop(sql.replace(/COMMIT;\s*$/,'SELECT 1/0; COMMIT;'),/division by zero/);
 await admin('ALTER ROLE postgres NOCREATEROLE;');
 await stop(sql,/role|permission|predecessor|administrative|privilege/i);
 await admin('ALTER ROLE postgres CREATEROLE;');
 await admin('REVOKE erafield_migration_owner FROM postgres;');
 await stop(sql,/predecessor|owner|administrative|membership/i);
 await admin('GRANT erafield_migration_owner TO postgres WITH INHERIT FALSE,SET TRUE;');
 // Simulate schema drift without changing the shipped migration.
 await db.exec('SET ROLE erafield_migration_owner; ALTER VIEW erafield_private.flag_catalogue RENAME COLUMN pack_memberships TO qa_prior_metadata; RESET ROLE;');
 try{await assert.rejects(db.exec(sql),/predecessor|catalogue|pack/i);}
 finally{await db.exec('ROLLBACK; SET ROLE erafield_migration_owner; ALTER VIEW erafield_private.flag_catalogue RENAME COLUMN qa_prior_metadata TO pack_memberships; RESET ROLE;');}
 await clean();
 await admin('ALTER ROLE postgres NOBYPASSRLS;');
 await stop(sql,/session privileges/);
 await admin('ALTER ROLE postgres BYPASSRLS; REVOKE SELECT(authentication_method) ON auth.mfa_amr_claims FROM postgres;');
 await stop(sql,/session privileges/);
 await admin('GRANT SELECT(authentication_method) ON auth.mfa_amr_claims TO postgres;');
 for (const [role,privileges] of [
  [owner,'EXECUTE ON FUNCTIONS'],[owner,'SELECT ON TABLES'],['postgres','EXECUTE ON FUNCTIONS'],['postgres','USAGE ON SCHEMAS']
 ]){
  await db.exec('SET ROLE '+role+'; ALTER DEFAULT PRIVILEGES GRANT '+privileges+' TO erafield_catalogue_reader; RESET ROLE;');
  await stop(sql,/ownership or grants/);
  await db.exec('SET ROLE '+role+'; ALTER DEFAULT PRIVILEGES REVOKE '+privileges+' FROM erafield_catalogue_reader; RESET ROLE;');
 }
 // Explicitly remove a required definer grant inside the synthetic rehearsal.
 const withoutGrant=sql.replace('GRANT EXECUTE ON FUNCTION erafield_private.community_dispatch(uuid,bigint,boolean,boolean,jsonb) TO postgres;','');
 assert.notEqual(withoutGrant,sql);
 await stop(withoutGrant,/ownership or grants/);
 await stop(sql.replace('ALTER TABLE erafield_private.community_receipts ENABLE ROW LEVEL SECURITY;',''),/ownership or grants/);
 await db.exec(sql);
 assert.equal(await one("SELECT has_function_privilege($1,$2,'EXECUTE')",[login,entry]),true);
 assert.equal(await one("SELECT has_function_privilege('postgres',$1,'EXECUTE') AND has_function_privilege('postgres',$2,'EXECUTE')",[definer,binding]),true);
 assert.equal(await one(`SELECT COUNT(*)=2 AND bool_and(NOT (rolcanlogin OR rolbypassrls OR rolcreaterole OR rolsuper OR rolcreatedb OR rolreplication OR rolinherit))
  FROM pg_roles WHERE rolname IN ('erafield_community_login','erafield_community_operator')`),true);
 assert.equal(await one(`SELECT COUNT(*)=1 AND bool_and(inherit_option AND NOT set_option AND NOT admin_option
   AND roleid='erafield_community_operator'::regrole)
  FROM pg_auth_members WHERE member='erafield_community_login'::regrole`),true);
 assert.equal(await one(`SELECT has_schema_privilege($1,'erafield_community_bridge','USAGE')
  AND NOT has_schema_privilege($1,'erafield_community_bridge','CREATE')
  AND NOT has_schema_privilege($1,'erafield_private','USAGE,CREATE')
  AND NOT has_schema_privilege($1,'auth','USAGE,CREATE')
  AND NOT has_schema_privilege($1,'erafield_session_bridge','USAGE,CREATE')`,[login]),true);
 for (const [fn,role] of [[entry,'postgres'],[binding,'postgres'],[definer,owner]]){
  assert.equal(await one(`SELECT proowner=$2::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
    FROM pg_proc WHERE oid=$1::regprocedure`,[fn,role]),true,fn);
 }
 const privateTables=['public_pack_reports','community_rulings','community_extra_appeals','community_extra_reviews',
  'community_restore_checks','community_badge_events','community_receipts'];
 assert.equal(await one(`SELECT count(*)::int FROM pg_class WHERE relnamespace='erafield_private'::regnamespace
  AND relname=ANY($1) AND relowner=$2::regrole AND relrowsecurity AND NOT relforcerowsecurity AND relkind='r'`,
  [privateTables,owner]),privateTables.length);
 const restricted=['anon','authenticated','service_role','erafield_catalogue_login','erafield_social_login','erafield_content_login',login];
 for (const role of restricted){
  assert.equal(await one("SELECT has_function_privilege($1,$2,'EXECUTE')",[role,entry]),role===login,role);
  assert.equal(await one(`SELECT EXISTS(SELECT 1 FROM pg_proc WHERE pronamespace='erafield_private'::regnamespace
    AND proname LIKE 'community_%' AND has_function_privilege($1,oid,'EXECUTE'))`,[role]),false,role);
  assert.equal(await one(`SELECT EXISTS(SELECT 1 FROM pg_class WHERE relnamespace='erafield_private'::regnamespace
    AND relname=ANY($2) AND (has_table_privilege($1,oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_any_column_privilege($1,oid,'SELECT,INSERT,UPDATE,REFERENCES')))`,[role,privateTables]),false,role);
 }
 await assert.rejects(db.exec(sql),/predecessor|conflict|already/i);
 await db.exec('ROLLBACK;');
 // No login is enabled. Impersonate the fixture role for a transaction to
 // exercise both definer boundaries and real session identity verification.
 const invoke=async (overrides={})=>{
  const {account=actor,rev=revision,mfa=true,sessionId=session,operation='queue'}=overrides;
  await db.exec('BEGIN; SET LOCAL SESSION AUTHORIZATION erafield_community_login;');
  try{
   assert.equal(await one('SELECT session_user=current_user AND current_user=$1',[login]),true);
   return await one('SELECT erafield_community_bridge.perform_action($1,$2,$3,$4,$5,$6,$7,$8)',
    [issuer,subject,sessionId,account,rev,mfa,Math.floor(Date.now()/1000)+180,{operation}]);
  }finally{await db.exec('ROLLBACK;');}
 };
 assert.deepEqual(await invoke(),{items:[],nextId:null});
 assert.equal((await invoke({operation:'self'})).role,'moderator');
 for(const wrong of [{account:uuid()},{sessionId:uuid()},{mfa:false},{rev:String(Number(revision)+1)}]){
  await assert.rejects(invoke(wrong),/SESSION_INVALID/);
 }
 // Denied provider access must not permit staff reads after an install.
 await admin('REVOKE SELECT(authentication_method) ON auth.mfa_amr_claims FROM postgres;');
 await assert.rejects(invoke(),/permission denied/);
 await admin('GRANT SELECT(authentication_method) ON auth.mfa_amr_claims TO postgres;');
 assert.deepEqual(await invoke(),{items:[],nextId:null});
 await admin('ALTER ROLE postgres NOBYPASSRLS;');
 await assert.rejects(invoke(),/SESSION_INVALID/);
 await admin('ALTER ROLE postgres BYPASSRLS;');
 assert.deepEqual(await invoke(),{items:[],nextId:null});
});

test('staff curate five slots and verify only the reviewed version through the managed database',async t=>{
 const db=new PGlite();
 t.after(()=>db.close());
 const subject=uuid(),session=uuid();
 const {actor,revision}=await predecessor(db,subject,session,uuid());
 const query=async (sql,params=[])=>(await db.query(sql,params)).rows;
 const one=async (...args)=>Object.values((await query(...args))[0])[0];
 await db.exec(await communityMigration());
 await db.exec(await read('../database/access/community_badge_catalog.sql'));
 const migration=await read('../database/access/community_editorial.sql');
 await assert.rejects(db.exec(migration.replace(/^COMMIT;$/m,'SELECT 1/0; COMMIT;')),/division by zero/);
 await db.exec('ROLLBACK;');
 assert.equal(await one("SELECT to_regclass('erafield_private.scenario_verification_events')"),null);
 await db.exec(migration);
 await assert.rejects(db.exec(migration),/predecessor|already exists/);
 await db.exec('ROLLBACK; SET ROLE erafield_migration_owner;');
 const hash='a'.repeat(64);
 const sha = value => createHash('sha256').update(value).digest('hex');
 const asset = 'b'.repeat(64);
 const profile = JSON.stringify({ schema: 'erafield-runtime-default-profile/1', target: 'desktop-nondefault-import' });
 await query('INSERT INTO erafield_private.runtime_default_profiles(profile_sha256,profile_json) VALUES($1,$2)', [sha(profile), profile]);
 async function publish(author,old){
  const scenario=old?.scenarioId??await one(
    'INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id', [author]);
  const { version_id: version } = (await query(`
    INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes)
    VALUES($1,$3,'Visible scenario',$2,1000) RETURNING version_id`, [scenario, hash,old?2:1]))[0];
  const reservation = await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5) AS reservation',
    [author, uuid(), scenario, version,old?.versionId??null]);
  await query(`INSERT INTO erafield_private.scenario_admissions(
    scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256)
    VALUES($1,$2,$3,$3,$3)`, [scenario, version, hash]);
  await query(`INSERT INTO erafield_private.scenario_dependency_assets(
    asset_sha256,asset_kind,asset_bytes,technical_sha256,policy_sha256,storage_sha256)
    VALUES($1,'tiled-map',1000,$2,$2,$2) ON CONFLICT DO NOTHING`, [asset, hash]);
  await query(`INSERT INTO erafield_private.scenario_dependency_bindings(scenario_id,version_id,owner_id,
    profile_sha256,package_sha256,package_bytes,plan_sha256,plan_json,asset_digests)
    VALUES($1,$2,$3,$4,$5,1000,$6,$7,ARRAY[$8]::text[])`,
    [scenario, version, author, sha(profile), hash, sha('{}'), '{}', asset]);
  await query('SELECT erafield_private.finalize_publication($1,$2)', [author, reservation]);
  return {kind:'scenario',scenarioId:scenario,versionId:version};
 }
 const author=await one("INSERT INTO erafield_private.accounts(username) VALUES('OtherCreator') RETURNING account_id");
 const worlds=[];
 for(let i=0;i<5;i++)worlds.push(await publish(await one(
  'INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id',['Author_'+i])));
 worlds.push(await publish(author));
 const command=(operation,target,expectedId=null)=>({operation,target,expectedId,requestId:uuid(),reason:'Editorial review'});
 const act=async(p,assured=true,who=actor,rev=revision)=>{
  const input={operation:'community',payload:p};
  actionInput(input);
  assert.equal(mutation(input),!!p.requestId);
  const result=await one('SELECT erafield_private.community_dispatch($1,$2,$3,false,$4::jsonb)',[who,rev,assured,p]);
  return actionProjection(result,input);
 };
 const list=()=>query('SELECT scenario_id,version_id,featured_slot,is_verified FROM erafield_private.workshop_distributable_featured ORDER BY featured_slot');
 const first=worlds[0],placement=command('feature',first);
 await assert.rejects(act(placement,false),/FORBIDDEN/);
 await assert.rejects(act(placement,true,author,'0'),/STAFF|FORBIDDEN/);
 await assert.rejects(act(command('verify',await publish(actor))),/CONFLICT_OF_INTEREST/);
 for(const bad of [{...placement,role:'administrator'},{...placement,expectedId:uuid()},{...placement,reason:''},
  {...placement,operation:'unfeature'},{...placement,target:{kind:'flag',flagId:uuid()}}]){
  assert.throws(()=>actionInput({operation:'community',payload:bad}));
 }
 await db.exec('RESET ROLE; BEGIN; SET LOCAL SESSION AUTHORIZATION erafield_community_login;');
 const initial=await one('SELECT erafield_community_bridge.perform_action($1,$2,$3,$4,$5,$6,$7,$8)',
  [issuer,subject,session,actor,revision,true,Math.floor(Date.now()/1000)+180,placement]);
 await db.exec('COMMIT; SET ROLE erafield_migration_owner;');
 assert.deepEqual(await act(placement),initial);
 await assert.rejects(act({...placement,reason:'other'}),/IDEMPOTENCY_CONFLICT/);
 for(const w of worlds.slice(1,5))await act(command('feature',w));
 await assert.rejects(act(command('feature',worlds[5])),/FEATURED_CONFLICT/);
 assert.deepEqual((await list()).map(r=>r.featured_slot),[1,2,3,4,5]);
 const {eventId}=await act(command('verify',first));
 const info=await act({operation:'editorial',target:first});
 assert.equal(info.featuredId,initial.eventId);
 assert.equal(info.verifiedId,eventId);
 assert.equal((await list())[0].is_verified,true);
 await assert.rejects(act(command('unverify',first,uuid())),/STALE_VERIFICATION/);
 await act(command('unverify',first,eventId));
 assert.equal((await list())[0].is_verified,false);
 await act(command('verify',first));
 await act(command('verify',worlds[5]));
 await assert.rejects(act(command('unfeature',first,uuid())),/STALE_FEATURE/);
 await act(command('unfeature',first,initial.eventId));
 await act(command('feature',worlds[5]));
 assert.equal((await list())[0].scenario_id,worlds[5].scenarioId);
 assert.equal((await list())[0].is_verified,true);
 assert.equal((await list()).length,5);
 assert.equal((await act({operation:'audit'})).items.length,11);
 assert.equal(await one("SELECT has_table_privilege('erafield_catalogue_login','erafield_private.scenario_verification_events','SELECT')"),false);
 await db.exec('RESET ROLE; SET ROLE erafield_catalogue_reader;');
 const readPublic=createCommunityReadService(createPostgresPublicCatalogueReadRepository(db,{ordinaryWorkshop:true}));
 for(const path of ['/v1/workshop','/v1/workshop/featured','/v1/workshop/creator?scenarioId='+first.scenarioId+'&versionId='+first.versionId]){
  const url='https://example.invalid'+path;
  const legacy=await (await readPublic(new Request(url))).json();
  assert.ok(legacy.items.length>0);
  assert.ok(legacy.items.every(r=>!('isFeatured' in r)&&!('isVerified' in r)));
  const response=await readPublic(new Request(url+(path.includes('?')?'&':'?')+'editorial=1'));
  assert.equal(response.status,200,path);
  const {items}=await response.json();
  assert.equal(items.length,legacy.items.length);
  assert.ok(items.every(r=>typeof r.isVerified==='boolean'&&typeof r.isFeatured==='boolean'&&!('actorId' in r)));
  assert.equal(items.filter(r=>r.isVerified).length,path==='/v1/workshop'?2:1);
  if(path.endsWith('/featured'))assert.ok(items.every(r=>r.isFeatured));
  assert.equal((await readPublic(new Request(url+(path.includes('?')?'&':'?')+'editorial=2'))).status,400);
 }
 const rows=await query("SELECT scenario_id,is_featured,is_verified FROM erafield_private.search_distributable_workshop('new')");
 assert.equal(rows.find(r=>r.scenario_id===first.scenarioId).is_featured,false);
 assert.equal(rows.find(r=>r.scenario_id===first.scenarioId).is_verified,true);
 await db.exec('RESET ROLE; SET ROLE erafield_migration_owner;');
 const updated=await publish(author,worlds[5]);
 assert.equal((await list())[0].version_id,updated.versionId);
 assert.equal((await list())[0].is_verified,false);
 await assert.rejects(act(command('verify',worlds[5])),/STALE_SCENARIO/);
 // Upgrade over a populated Community database. A moderator cannot curate
 // their own work, even if a client tries to call the staff bridge directly.
 const own=await publish(actor);
 const adminUpgrade=await read('../database/access/community_editorial_admin.sql');
 const before=await list();
 await db.exec('RESET ROLE;');
 await assert.rejects(db.exec(adminUpgrade.replace(/^COMMIT;$/m,'SELECT 1/0; COMMIT;')),/division by zero/);
 await db.exec('ROLLBACK;');
 await db.exec(adminUpgrade);
 await assert.rejects(db.exec(adminUpgrade),/predecessor/);
 await db.exec('ROLLBACK; SET ROLE erafield_migration_owner;');
 assert.deepEqual(await list(),before);
 const details={operation:'editorial',target:own};
 const add=command('feature',own),verify=command('verify',own);
 for(const p of [details,add,verify])await assert.rejects(act(p),/CONFLICT_OF_INTEREST/);
 await assert.rejects(one(`SELECT erafield_private.schedule_featured($1,$2,$3,$4,1,now(),now()+interval '1 day','Review')`,
  [actor,uuid(),own.scenarioId,own.versionId]),/SELF_FEATURE_DENIED/);
 const role=async name=>one('UPDATE erafield_private.accounts SET role=$1 WHERE account_id=$2 RETURNING governance_revision::text',[name,actor]);
 const adminRev=await role('administrator');
 const asAdmin=async payload=>{
  await db.exec('RESET ROLE; BEGIN; SET LOCAL SESSION AUTHORIZATION erafield_community_login;');
  try{
   const result=await one('SELECT erafield_community_bridge.perform_action($1,$2,$3,$4,$5,$6,$7,$8)',
    [issuer,subject,session,actor,adminRev,true,Math.floor(Date.now()/1000)+180,payload]);
   await db.exec('COMMIT;');
   return actionProjection(result,{operation:'community',payload});
  }catch(error){await db.exec('ROLLBACK;');throw error;}
  finally{await db.exec('SET ROLE erafield_migration_owner;');}
 };
 assert.deepEqual(await asAdmin(details),{featuredId:null,verifiedId:null,featuredUntil:null});
 for(const p of [add,verify])await assert.rejects(act(p,false,actor,adminRev),/FORBIDDEN/);
 await assert.rejects(asAdmin(add),/FEATURED_CONFLICT/);
 const other=worlds[1];
 await asAdmin(command('unfeature',other,(await asAdmin({operation:'editorial',target:other})).featuredId));
 const placementId=(await asAdmin(add)).eventId;
 assert.equal((await asAdmin(add)).eventId,placementId);
 const verifiedId=(await asAdmin(verify)).eventId;
 assert.equal((await asAdmin(verify)).eventId,verifiedId);
 assert.equal((await list()).length,5);
 assert.equal((await list()).find(r=>r.version_id===own.versionId).is_verified,true);
 const remove=command('unfeature',own,placementId),revoke=command('unverify',own,verifiedId);
 await asAdmin(remove);
 await asAdmin(revoke);
 assert.deepEqual(await asAdmin(details),{featuredId:null,verifiedId:null,featuredUntil:null});
 // The exception must disappear immediately on demotion.
 const replacement=(await asAdmin(command('feature',own))).eventId;
 const review=(await asAdmin(command('verify',own))).eventId;
 await query("UPDATE erafield_private.accounts SET role='administrator' WHERE account_id=$1",[author]);
 const modRev=await role('moderator');
 await assert.rejects(asAdmin(details),/SESSION_INVALID|CONFLICT_OF_INTEREST/);
 for(const p of [details,command('feature',own),command('verify',own),command('unfeature',own,replacement),command('unverify',own,review)]){
  await assert.rejects(act(p,true,actor,modRev),/CONFLICT_OF_INTEREST/);
 }
 assert.equal((await act({operation:'editorial',target:other},true,actor,modRev)).featuredId,null);
});
