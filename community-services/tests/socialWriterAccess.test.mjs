import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {createPostgresSocialWriteRepository} from '../api/postgresSocialWriteRepository.mjs';
import {createAlphaCommunityFetchHandler} from '../api/alphaCommunityFetchHandler.mjs';
import {createAccountSessionClient} from '../client/accountSessionClient.mjs';
import {createWorkshopSocialClient} from '../client/workshopSocialClient.mjs';
const role='erafield_social_writer',owner='erafield_migration_owner',issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1';
const subject=randomUUID(),sid=randomUUID(),h='a'.repeat(64),asset='b'.repeat(64);
let db,actor,creator,scenario,version,sql,reportKey,reportId,flag,flagKey,flagReportId;
const q=(s,p=[])=>db.query(s,p),one=async(s,p=[])=> (await q(s,p)).rows[0];
const as=async(r,fn)=>{await db.exec('SET ROLE '+r);try{return await fn();}finally{await db.exec('RESET ROLE');}};
const sha=s=>createHash('sha256').update(s).digest('hex');
const tuple=()=>[issuer,subject,sid,actor,'0',false,Math.floor(Date.now()/1000)+300,scenario];
const rate=(stars=4,p=tuple())=>as(role,()=>one('SELECT erafield_social_bridge.set_rating($1,$2,$3,$4,$5,$6,$7,$8,$9) AS result',[...p,stars]));
const mark=(enabled=true,p=tuple())=>as(role,()=>one('SELECT erafield_social_bridge.set_bookmark($1,$2,$3,$4,$5,$6,$7,$8,$9) AS result',[...p,enabled]));
const list=(limit=24,p=tuple())=>as(role,async()=>(await q('SELECT * FROM erafield_social_bridge.list_bookmarks($1,$2,$3,$4,$5,$6,$7,$8)',[...p.slice(0,7),limit])).rows);
const report=(key,s,v,f=null,text='QA report',p=tuple())=>as(role,()=>one('SELECT erafield_social_bridge.submit_report($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) AS result',[...p.slice(0,7),key,s,v,f,'rights',text]));
const deny=async(fn,code)=>assert.rejects(fn,{code:'23514',message:code});
const count=async table=>Number((await one('SELECT count(*) AS n FROM erafield_private.'+table)).n);
before(async()=>{
 db=new PGlite();
 await db.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE erafield_migration_owner NOLOGIN NOINHERIT NOBYPASSRLS; GRANT erafield_migration_owner TO postgres WITH INHERIT FALSE,SET TRUE; GRANT CREATE ON DATABASE postgres TO erafield_migration_owner; SET ROLE erafield_migration_owner; ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;");
 for(const f of (await readdir(new URL('../database/',import.meta.url))).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL('../database/'+f,import.meta.url),'utf8'));
 actor=(await one("INSERT INTO erafield_private.accounts(username) VALUES('Social_QA') RETURNING account_id")).account_id;
 creator=(await one("INSERT INTO erafield_private.accounts(username) VALUES('Creator_QA') RETURNING account_id")).account_id;
 await q('INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES($1,$2,$3)',[issuer,subject,actor]);
 scenario=(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[creator])).scenario_id;
 version=(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,1,'Social QA scenario',$2,1000) RETURNING version_id",[scenario,h])).version_id;
 const reservation=(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,NULL) AS id',[creator,randomUUID(),scenario,version])).id;
 await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES($1,$2,$3,$3,$3)',[scenario,version,h]);
 await q('SELECT erafield_private.finalize_publication($1,$2)',[creator,reservation]);
 await db.exec('RESET ROLE; REVOKE CREATE ON DATABASE postgres FROM erafield_migration_owner;');
 const fixture=await readFile(new URL('./sessionReaderAccess.test.mjs',import.meta.url),'utf8');
 const shape=fixture.match(/await db\.exec\(("(?:[^"\\]|\\.)*CREATE SCHEMA auth;(?:[^"\\]|\\.)*")\);/);
 assert.ok(shape);await db.exec(JSON.parse(shape[1]));
 await q("INSERT INTO auth.users(id,aud,role,email_confirmed_at,is_anonymous,is_sso_user) VALUES($1,'authenticated','authenticated',statement_timestamp()-interval '1 minute',false,false)",[subject]);
 await q("INSERT INTO auth.sessions(id,user_id,aal,created_at,refresh_token_counter) VALUES($1,$2,'aal1',statement_timestamp()-interval '1 minute',0)",[sid,subject]);
 await q("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'password')",[sid]);
 for(const f of ['catalogue_reader_candidate.sql','session_reader_candidate.sql','runtime_reader_roles_candidate.sql'])await db.exec(await readFile(new URL('../database/access/'+f,import.meta.url),'utf8'));
 // Hosted ACL-shape fixture: inert local stubs, not Supabase source.
 await db.exec("CREATE FUNCTION auth.email() RETURNS text LANGUAGE sql AS 'SELECT NULL::text'; CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS 'SELECT NULL::jsonb'; CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS 'SELECT NULL::text'; CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid'; GRANT EXECUTE ON FUNCTION auth.email(),auth.jwt(),auth.role(),auth.uid() TO PUBLIC;");
 sql=await readFile(new URL('../database/access/social_writer_candidate.sql',import.meta.url),'utf8');
 const old=await readFile(new URL('../qa-fixtures/social-writer-original-disabled.sql',import.meta.url),'utf8');
 assert.equal(sha(old),'4cd0a41db2e627c8e6999e947d24b9835d7e025d67fc6f029543b0de556cba38');
 await assert.rejects(db.exec(old),/Unexpected disabled writer login object access/);await db.exec('ROLLBACK;');
 assert.equal((await one("SELECT count(*)::int AS n FROM pg_roles WHERE rolname IN('erafield_social_login','erafield_social_writer')")).n,0);
 await db.exec("CREATE FUNCTION auth.uid(integer) RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid'; GRANT EXECUTE ON FUNCTION auth.uid(integer) TO PUBLIC;");
 await assert.rejects(db.exec(sql),/Unexpected disabled writer login object access/);await db.exec('ROLLBACK;');
 await db.exec('DROP FUNCTION auth.uid(integer);');
 // Ambient grant drift must abort transaction, including new role and functions.
 await db.exec('GRANT USAGE ON SCHEMA auth TO PUBLIC;');
 await assert.rejects(db.exec(sql),/Unexpected social writer privilege/);await db.exec('ROLLBACK;');
 assert.equal((await one("SELECT count(*)::int AS n FROM pg_roles WHERE rolname='erafield_social_writer'")).n,0);
 await db.exec('REVOKE USAGE ON SCHEMA auth FROM PUBLIC;');
 // Exact previous hosted event-trigger shape, plus injected ambient drift.
 const definition=(await readFile(new URL('../qa-fixtures/reviewed-supabase-rls-event-trigger.sql',import.meta.url),'utf8')).trimEnd();
 assert.equal(sha(definition.replace(/\r\n/g,'\n')),'57b81bdc0f5e5d17d43f1c935b82ff2b14b2f83bf46a06f58310d1d5f6b9be1b');
 await db.exec(definition+';');
 await db.exec("CREATE EVENT TRIGGER ensure_rls ON ddl_command_end WHEN TAG IN ('CREATE TABLE','CREATE TABLE AS','SELECT INTO') EXECUTE FUNCTION public.rls_auto_enable();");
 await db.exec("CREATE FUNCTION public.qa_extra() RETURNS integer LANGUAGE sql AS 'SELECT 1';");
 await assert.rejects(db.exec(sql),/Unexpected ambient writer login access/);await db.exec('ROLLBACK;');
 assert.equal((await one("SELECT count(*)::int AS n FROM pg_roles WHERE rolname IN('erafield_social_login','erafield_social_writer')")).n,0);
 await db.exec('DROP FUNCTION public.qa_extra();');
 await db.exec("ALTER EVENT TRIGGER ensure_rls DISABLE;");
 await assert.rejects(db.exec(sql),/Unexpected ambient writer login access/);await db.exec('ROLLBACK;');
 await db.exec("ALTER EVENT TRIGGER ensure_rls ENABLE;");
 await db.exec(sql);
 assert.deepEqual(await one("SELECT rolcanlogin,rolconnlimit FROM pg_roles WHERE rolname='erafield_social_login'"),{rolcanlogin:false,rolconnlimit:2});
 await as(role,async()=>{for(const name of ['email','jwt','role','uid'])await assert.rejects(q('SELECT auth.'+name+'()'),{code:'42501'});});
 const a=await one("SELECT has_schema_privilege('erafield_social_login','auth','USAGE') AS usage,(SELECT count(*)::int FROM pg_proc p WHERE p.pronamespace='auth'::regnamespace AND has_function_privilege('erafield_social_login',p.oid,'EXECUTE')) AS routines");
 assert.deepEqual(a,{usage:false,routines:4});
});
after(async()=>{if(db)await db.close();});
test('unbound legacy publication cannot acquire new rating or bookmark',async()=>{
 await deny(()=>rate(),'SCENARIO_NOT_PUBLIC');await deny(()=>mark(),'SCENARIO_NOT_PUBLIC');
 await deny(()=>report(randomUUID(),scenario,version),'REPORT_TARGET_NOT_PUBLIC');assert.deepEqual(await list(),[]);
 assert.equal(await count('workshop_ratings'),0);assert.equal(await count('workshop_bookmarks'),0);
});
test('ordinary live canonical player rates and bookmarks exact distributable projection, idempotently',async()=>{
 await as(owner,async()=>{
  // Synthetic projection fixture only, not actual asset/rights admission.
  const profile=JSON.stringify({schema:'erafield-runtime-default-profile/1',target:'desktop-nondefault-import'}),plan='{}';
  await q('INSERT INTO erafield_private.runtime_default_profiles(profile_sha256,profile_json) VALUES($1,$2)',[sha(profile),profile]);
  await q("INSERT INTO erafield_private.scenario_dependency_assets(asset_sha256,asset_kind,asset_bytes,technical_sha256,policy_sha256,storage_sha256) VALUES($1,'tiled-map',1000,$2,$2,$2)",[asset,h]);
  await q('INSERT INTO erafield_private.scenario_dependency_bindings(scenario_id,version_id,owner_id,profile_sha256,package_sha256,package_bytes,plan_sha256,plan_json,asset_digests) VALUES($1,$2,$3,$4,$5,1000,$6,$7,ARRAY[$8]::text[])',[scenario,version,creator,sha(profile),h,sha(plan),plan,asset]);
 });
 assert.equal((await rate()).result,4);assert.equal((await rate()).result,4);
 assert.equal((await mark()).result,true);assert.equal((await mark()).result,true);
 assert.equal(await count('workshop_ratings'),1);assert.equal(await count('workshop_bookmarks'),1);
 assert.equal((await one('SELECT account_id FROM erafield_private.workshop_ratings')).account_id,actor);
 assert.equal((await rate(2)).result,2);await deny(()=>rate(6),'INVALID_RATING');
});


test('bookmark list is own exact distributable projection and bounded',async()=>{
 await as(owner,()=>q('SELECT erafield_private.set_workshop_bookmark($1,$2,true)',[creator,scenario]));
 const rows=await list(24);assert.equal(rows.length,1);assert.equal(rows[0].scenario_id,scenario);
 assert.equal(rows[0].version_id,version);assert.equal(Object.hasOwn(rows[0],'account_id'),false);
 assert.equal(Object.hasOwn(rows[0],'package_sha256'),false);
 const p=tuple();p[3]=creator;await deny(()=>list(24,p),'SESSION_INVALID');
 await deny(()=>list(51),'INVALID_CATALOGUE_QUERY');
 await mark(false);assert.deepEqual(await list(24),[]);
 await as(owner,()=>q('SELECT erafield_private.set_workshop_bookmark($1,$2,false)',[creator,scenario]));await mark(true);
});
test('report exact version, idempotency, actor isolation and original abuse limit',async()=>{
 await deny(()=>report(randomUUID(),scenario,randomUUID()),'REPORT_TARGET_NOT_PUBLIC');
 const p=tuple();p[3]=creator;await deny(()=>report(randomUUID(),scenario,version,null,'QA report',p),'SESSION_INVALID');
 await deny(()=>report(randomUUID(),scenario,version,randomUUID()),'INVALID_REPORT_TARGET');
 await deny(()=>report(randomUUID(),scenario,version,null,' '),'INVALID_REPORT_TARGET');
 reportKey=randomUUID();reportId=(await report(reportKey,scenario,version)).result;
 assert.equal((await report(reportKey,scenario,version)).result,reportId);
 await deny(()=>report(reportKey,scenario,version,null,'Changed text'),'IDEMPOTENCY_CONFLICT');
 const flagSubject=await as(owner,()=>one("INSERT INTO erafield_private.flag_subjects(subject_key,display_name,subject_kind) VALUES('qa-social-polity','QA polity','polity') RETURNING subject_id"));
 await as(owner,async()=>{
  await q("INSERT INTO erafield_private.flag_assets(asset_sha256,image_bytes,media_type,width_px,height_px,validation_sha256,storage_sha256) VALUES($1,2048,'image/png',300,200,$1,$1)",[h]);
  flag=(await one("SELECT erafield_private.publish_community_flag($1,$2,$3,$4,'QA flag','historical','national','republic',1900,1950,ARRAY['history','national','fixture'],'QA credit','QA source','QA rights',$4) AS id",[creator,randomUUID(),flagSubject.subject_id,h])).id;
 });
 flagKey=randomUUID();flagReportId=(await report(flagKey,null,null,flag)).result;
 for(let i=0;i<8;i++)await report(randomUUID(),scenario,version);
 assert.equal(await count('content_reports'),10);
 await deny(()=>report(randomUUID(),scenario,version),'REPORT_RATE_LIMIT');
 assert.equal((await report(flagKey,null,null,flag)).result,flagReportId);
 await as(owner,()=>q("INSERT INTO erafield_private.flag_unlistings(flag_id,actor_id,reason) VALUES($1,$2,'Disposable QA hold')",[flag,creator]));
 await deny(()=>report(randomUUID(),null,null,flag),'REPORT_TARGET_NOT_PUBLIC');
 assert.equal((await report(flagKey,null,null,flag)).result,flagReportId);
});
test('actual SQL runtime role guard accepts only exact fixture login; drift and swapped roles fail closed',async()=>{
 // Disposable login flag only. No password, network connection or hosted role.
 await db.exec('ALTER ROLE erafield_social_login LOGIN;');
 const closing=[],events=[];
 function pool(login){
  return {async connect(){
   const connection=new PGlite({loadDataDir:await db.dumpDataDir()});
   try{await connection.exec('SET SESSION AUTHORIZATION '+login+';');}catch(e){await connection.close();throw e;}
   return {
    async query(s,p=[]){
     events.push(s);
     if(/^BEGIN|^SET LOCAL|^SET TRANSACTION|^ROLLBACK|^COMMIT/.test(s)){
      await connection.exec(s+';');return {rows:[],command:s.split(' ')[0]};
     }
     return connection.query(s,p);
    },
    release(){closing.push(connection.close());}
   };
  }};
 }
 const context={issuer,subject,sessionId:sid,accountId:actor,governanceRevision:'0',aal2:false,expiresEpoch:Math.floor(Date.now()/1000)+300};
 const withRepo=async(login,fn)=>{
  try{return await fn(createPostgresSocialWriteRepository(pool(login)));}finally{await Promise.all(closing.splice(0));}
 };
 try{
  assert.equal(await withRepo('erafield_social_login',r=>r.rate(context,scenario,3)),3);
  assert.equal(await withRepo('erafield_social_login',r=>r.bookmark(context,scenario,true)),true);
  const rows=await withRepo('erafield_social_login',r=>r.bookmarks(context,24));assert.equal(rows.length,1);assert.equal(rows[0].scenarioId,scenario);assert.equal(typeof rows[0].ratingCount,'number');
  assert.equal(await withRepo('erafield_social_login',r=>r.report(context,{requestId:reportKey,scenarioId:scenario,versionId:version,flagId:null,category:'rights',explanation:'QA report'})),reportId);
  for(const login of [role,'postgres','erafield_catalogue_login','erafield_session_login']){
   events.length=0;await assert.rejects(withRepo(login,r=>r.rate(context,scenario,3)),/UNSAFE_RUNTIME_DATABASE_ROLE/);
   assert.ok(!events.some(s=>s.startsWith('SELECT erafield_social_bridge.set_rating(')));
  }
  for(const [grant,revoke] of [
   ['GRANT USAGE ON SCHEMA auth TO erafield_social_login;','REVOKE USAGE ON SCHEMA auth FROM erafield_social_login;'],
   ['GRANT EXECUTE ON FUNCTION auth.uid() TO erafield_social_login;','REVOKE EXECUTE ON FUNCTION auth.uid() FROM erafield_social_login;'],
   ["CREATE FUNCTION auth.uid(integer) RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid'; GRANT EXECUTE ON FUNCTION auth.uid(integer) TO PUBLIC;",'DROP FUNCTION auth.uid(integer);']
  ]){
   await db.exec(grant);
   try{events.length=0;await assert.rejects(withRepo('erafield_social_login',r=>r.rate(context,scenario,3)),/UNSAFE_RUNTIME_DATABASE_ROLE/);assert.ok(!events.some(s=>s.startsWith('SELECT erafield_social_bridge.set_rating(')));}
   finally{await db.exec(revoke);}
  }
  await as(owner,()=>db.exec('GRANT SELECT(username) ON erafield_private.accounts TO erafield_social_login;'));
  try{
   events.length=0;await assert.rejects(withRepo('erafield_social_login',r=>r.rate(context,scenario,3)),/UNSAFE_RUNTIME_DATABASE_ROLE/);
   assert.ok(!events.some(s=>s.startsWith('SELECT erafield_social_bridge.set_rating(')));
  }finally{await as(owner,()=>db.exec('REVOKE SELECT(username) ON erafield_private.accounts FROM erafield_social_login;'));}
  assert.equal(await withRepo('erafield_social_login',r=>r.rate(context,scenario,3)),3);
  // Compose real guarded SQL readers/writer through the Fetch boundary.
  // All logins are disposable simulation flags; no credentials or network.
  await db.exec('ALTER ROLE erafield_session_login LOGIN; ALTER ROLE erafield_catalogue_login LOGIN;');
  try{
   const token='signed.fixture.token',origin='https://alpha.invalid';
   const auth={async getClaims(t){assert.equal(t,token);const n=Math.floor(Date.now()/1000);return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:subject,session_id:sid,aal:'aal1',iat:n-1,exp:n+300}}};}};
   const make=()=>({cataloguePool:pool('erafield_catalogue_login'),sessionPool:pool('erafield_session_login'),auth,allowedSubjects:[subject],async close(){await Promise.all(closing.splice(0));}});
   const handle=createAlphaCommunityFetchHandler({origin,openReadScope:async()=>make(),enableSocial:true,openSocialScope:async()=>({...make(),writerPool:pool('erafield_social_login')})});
   const getSession=async()=>({data:{session:{access_token:token}}});
   const sessionClient=createAccountSessionClient({origin,getSession,request:handle});
   assert.equal((await sessionClient.verify()).account.accountId,actor);
   const social=createWorkshopSocialClient({origin,getSession,request:handle,getAccountState:sessionClient.getState});
   assert.deepEqual(await social.rate(scenario,3),{phase:'accepted',value:3});
   assert.deepEqual(await social.bookmark(scenario,true),{phase:'accepted',value:true});
   const list=await social.bookmarks();assert.equal(list.phase,'accepted');assert.equal(list.value[0].scenarioId,scenario);
   assert.deepEqual(await social.report({requestId:reportKey,scenarioId:scenario,versionId:version,category:'rights',explanation:'QA report'}),{phase:'accepted',value:reportId});
   await q("UPDATE auth.sessions SET not_after=statement_timestamp()-interval '1 second' WHERE id=$1",[sid]);
   try{
    events.length=0;assert.equal((await social.rate(scenario,3)).phase,'session_invalid');
    assert.ok(!events.some(s=>s.startsWith('SELECT erafield_social_bridge.set_rating(')));
   }finally{await q('UPDATE auth.sessions SET not_after=NULL WHERE id=$1',[sid]);}
  }finally{await Promise.all(closing.splice(0));await db.exec('ALTER ROLE erafield_session_login NOLOGIN; ALTER ROLE erafield_catalogue_login NOLOGIN;');}
 }finally{await db.exec('ALTER ROLE erafield_social_login NOLOGIN;');}
 assert.equal((await one('SELECT stars FROM erafield_private.workshop_ratings')).stars,2);
});
test('wrong actor, revision, session, issuer, assurance, expiry and null input denied',async()=>{
 for(const [index,value] of [[0,'https://other.invalid/auth/v1'],[1,randomUUID()],[2,randomUUID()],[3,creator],[4,'1'],[5,true],[6,Math.floor(Date.now()/1000)-1],[5,null]]){
  const p=tuple();p[index]=value;await deny(()=>rate(5,p),'SESSION_INVALID');await deny(()=>mark(false,p),'SESSION_INVALID');
 }
 assert.equal((await one('SELECT stars FROM erafield_private.workshop_ratings')).stars,2);assert.equal(await count('workshop_bookmarks'),1);
});
test('revoked provider session and inactive or staff account denied',async()=>{
 await q("UPDATE auth.sessions SET not_after=statement_timestamp()-interval '1 second' WHERE id=$1",[sid]);
 await deny(()=>rate(5),'SESSION_INVALID');await deny(()=>list(),'SESSION_INVALID');await deny(()=>report(reportKey,scenario,version),'SESSION_INVALID');await q('UPDATE auth.sessions SET not_after=NULL WHERE id=$1',[sid]);
 await q("UPDATE erafield_private.accounts SET status='banned' WHERE account_id=$1",[actor]);
 const p=tuple();p[4]='1';await deny(()=>rate(5,p),'SESSION_INVALID');
 await q("UPDATE erafield_private.accounts SET status='active',role='moderator' WHERE account_id=$1",[actor]);
 p[4]='2';await deny(()=>rate(5,p),'SESSION_INVALID');
 await q("UPDATE erafield_private.accounts SET role='player' WHERE account_id=$1",[actor]);
 assert.equal((await one('SELECT governance_revision::text AS rev FROM erafield_private.accounts WHERE account_id=$1',[actor])).rev,'3');
});
test('dependency revoked: new rating/bookmark denied but own removal still permitted',async()=>{
 await as(owner,()=>q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA hold',$2)",[asset,h]));
 const p=tuple();p[4]='3';await deny(()=>rate(5,p),'SCENARIO_NOT_PUBLIC');await deny(()=>mark(true,p),'SCENARIO_NOT_PUBLIC');
 assert.deepEqual(await list(24,p),[]);await deny(()=>report(randomUUID(),scenario,version,null,'QA report',p),'REPORT_TARGET_NOT_PUBLIC');assert.equal((await report(reportKey,scenario,version,null,'QA report',p)).result,reportId);
 assert.equal((await mark(false,p)).result,false);assert.equal((await mark(false,p)).result,false);assert.equal(await count('workshop_bookmarks'),0);
});
test('writer cannot read private tables, call unguarded helpers, change schema or use session-reader capability',async()=>{
 await as(role,async()=>{
  for(const s of ['SELECT * FROM auth.users','SELECT * FROM erafield_private.accounts','SELECT * FROM erafield_private.workshop_bookmarks','SELECT erafield_private.social_lock_player(NULL,NULL)','SELECT erafield_session_bridge.read_current_binding(NULL,NULL,NULL)','SELECT erafield_social_bridge.require_player_session(NULL,NULL,NULL,NULL,NULL,NULL,NULL)','CREATE TABLE erafield_social_bridge.escape(id int)'])await assert.rejects(q(s),{code:'42501'});
 });
 for(const r of ['anon','authenticated','service_role','erafield_catalogue_reader','erafield_session_reader','erafield_catalogue_login','erafield_session_login',owner]){
  const v=await one("SELECT has_schema_privilege($1,'erafield_social_bridge','USAGE') AS usage,has_function_privilege($1,'erafield_social_bridge.set_rating(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,integer)','EXECUTE') AS execute",[r]);assert.deepEqual(v,{usage:false,execute:false});
 }
 await assert.rejects(db.exec(sql),/Social writer already exists/);await db.exec('ROLLBACK;');
});
