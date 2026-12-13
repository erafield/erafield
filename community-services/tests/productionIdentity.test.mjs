import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createProductionProfileService} from '../api/productionProfileService.mjs';
import {createSupabaseSessionAuthority} from '../api/supabaseSessionAuthority.mjs';
import {createPostgresSupabaseBindingReader} from '../api/postgresSupabaseBindingReader.mjs';
const origin='https://api.erafield.net',issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',id=()=>randomUUID();
let db,existing,first,second,google,recovery,unconfirmed,sql;
const q=(s,p=[])=>db.query(s,p),one=async(s,p=[])=>(await q(s,p)).rows[0];
const as=async(r,fn)=>{await db.exec('SET ROLE '+r);try{return await fn();}finally{await db.exec('RESET ROLE');}};
const readSql=f=>readFile(new URL('../database/access/'+f,import.meta.url),'utf8');
async function identity(method,confirmed=true){
 const subject=id(),session=id();
 await q("INSERT INTO auth.users(id,aud,role,email_confirmed_at,is_anonymous,is_sso_user) VALUES($1,'authenticated','authenticated',CASE WHEN $2::boolean THEN statement_timestamp()-interval '1 minute' ELSE NULL END,false,false)",[subject,confirmed]);
 await q("INSERT INTO auth.sessions(id,user_id,aal,created_at,refresh_token_counter) VALUES($1,$2,'aal1',statement_timestamp()-interval '1 minute',0)",[session,subject]);
 await q('INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,$2)',[session,method]);
 if(method==='oauth')await q("INSERT INTO auth.identities(user_id,provider) VALUES($1,'google')",[subject]);
 return {subject,session};
}
const args=(v,name=null)=>[issuer,v.subject,v.session,false,Math.floor(Date.now()/1000)+300,name];
const invoke=(v,name)=>as('erafield_onboard',async()=>(await one('SELECT erafield_production_identity.profile($1,$2,$3,$4,$5,$6) AS result',args(v,name))).result);
before(async()=>{
 db=new PGlite();await db.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE erafield_migration_owner NOLOGIN NOINHERIT NOBYPASSRLS; GRANT erafield_migration_owner TO postgres WITH INHERIT FALSE,SET TRUE; GRANT CREATE ON DATABASE postgres TO erafield_migration_owner; SET ROLE erafield_migration_owner; ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;");
 for(const f of (await readdir(new URL('../database/',import.meta.url))).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL('../database/'+f,import.meta.url),'utf8'));
 await db.exec('RESET ROLE; REVOKE CREATE ON DATABASE postgres FROM erafield_migration_owner;');
 const fixture=await readFile(new URL('./sessionReaderAccess.test.mjs',import.meta.url),'utf8'),shape=fixture.match(/await db\.exec\(("(?:[^"\\]|\\.)*CREATE SCHEMA auth;(?:[^"\\]|\\.)*")\);/);
 assert.ok(shape);await db.exec(JSON.parse(shape[1]));await db.exec('CREATE TABLE auth.identities(user_id uuid REFERENCES auth.users(id),provider text); ALTER TABLE auth.identities ENABLE ROW LEVEL SECURITY;');
 existing=await identity('password');first=await identity('password');second=await identity('password');google=await identity('oauth');recovery=await identity('recovery');unconfirmed=await identity('password',false);
 await as('erafield_migration_owner',async()=>{const r=await one("INSERT INTO erafield_private.accounts(username) VALUES('Existing_User') RETURNING account_id");existing.accountId=r.account_id;await q('INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES($1,$2,$3)',[issuer,existing.subject,r.account_id]);});
 for(const f of ['catalogue_reader_candidate.sql','session_reader_candidate.sql','runtime_reader_roles_candidate.sql','social_writer_candidate.sql'])await db.exec(await readSql(f));
 sql=await readSql('production_identity_candidate.sql');
 await db.exec("CREATE FUNCTION public.qa_extra() RETURNS integer LANGUAGE sql AS 'SELECT 1';");
 await assert.rejects(db.exec(sql),/Unexpected ambient onboarding access/);await db.exec('ROLLBACK;');
 assert.equal((await one("SELECT to_regnamespace('erafield_production_identity') IS NULL AS absent")).absent,true);
 await db.exec('DROP FUNCTION public.qa_extra();');await db.exec(sql);
});
after(async()=>{if(db)await db.close();});
test('new verified identity claims exactly one canonical account, replay preserves existing binding, case-insensitive collision rolls back',async()=>{
 assert.deepEqual(await invoke(first,null),{schemaVersion:1,phase:'profile_required'});
 const result={schemaVersion:1,phase:'complete',username:'New_Player'};
 assert.deepEqual(await invoke(first,'New_Player'),result);assert.deepEqual(await invoke(first,'New_Player'),result);
 await assert.rejects(invoke(first,'Changed'),{code:'23514',message:'PROFILE_ALREADY_EXISTS'});
 await assert.rejects(invoke(second,'new_player'),{code:'23514',message:'USERNAME_UNAVAILABLE'});
 assert.deepEqual(await invoke(second,null),{schemaVersion:1,phase:'profile_required'});
 await assert.rejects(invoke(second,'admin'),{code:'23514',message:'INVALID_USERNAME'});
 assert.deepEqual(await invoke(existing,null),{schemaVersion:1,phase:'complete',username:'Existing_User'});
 const b=await as('erafield_session_reader',()=>one('SELECT * FROM erafield_session_bridge.read_current_binding($1,$2,$3)',args(existing).slice(0,3)));
 assert.equal(b.accountId,existing.accountId);
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.accounts')).n,2);
});
test('actual SQL refuses unverified, recovery, mismatched and revoked sessions, preserves Google subject binding',async()=>{
 for(const v of [recovery,unconfirmed,{subject:first.subject,session:second.session}])await assert.rejects(invoke(v,'Should_Fail'),{code:'23514',message:'SESSION_INVALID'});
 assert.deepEqual(await invoke(google,'Google_Player'),{schemaVersion:1,phase:'complete',username:'Google_Player'});
 await q('DELETE FROM auth.sessions WHERE id=$1',[google.session]);await assert.rejects(invoke(google,null),{code:'23514',message:'SESSION_INVALID'});
 assert.equal((await one("SELECT count(*)::int AS n FROM erafield_private.accounts WHERE username='Should_Fail'")).n,0);
});
test('onboarding role is disabled, exact projection only, no raw access, no provider role access',async()=>{
 assert.deepEqual(await one("SELECT rolcanlogin,rolconnlimit FROM pg_roles WHERE rolname='erafield_onboard_login'"),{rolcanlogin:false,rolconnlimit:2});
 await as('erafield_onboard',async()=>{for(const sql of ['SELECT * FROM auth.users','SELECT * FROM erafield_private.accounts','SELECT * FROM erafield_production_identity.current_identity(NULL,NULL,NULL)'])await assert.rejects(q(sql),{code:'42501'});});
 await as('authenticated',()=>assert.rejects(q('SELECT erafield_production_identity.profile(NULL,NULL,NULL,NULL,NULL,NULL)'),{code:'42501'}));
});
test('ordinary profile API accepts only verified bearer claims, never caller supplied identity; real SQL bootstrap then canonical session',async()=>{
 const v=second,token='fixture.signed.token';let calls=0;
 const auth={async getClaims(t){assert.equal(t,token);calls++;return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:v.subject,session_id:v.session,aal:'aal1',iat:Math.floor(Date.now()/1000)-1,exp:Math.floor(Date.now()/1000)+300,user_metadata:{role:'administrator',accountId:id()}}}};}};
 const bridge={transaction:fn=>as('erafield_onboard',()=>fn({query:q}))};
 const handle=createProductionProfileService({origin,auth,bridge});
 const req=(data,method='POST',extra={})=>{const b=JSON.stringify(data);return new Request(origin+'/v1/me/profile',{method,headers:{Authorization:'Bearer '+token,...(method==='POST'?{'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(b))}:{}),...extra},...(method==='POST'?{body:b}:{})});};
 assert.equal((await handle(req({username:'Second_User',role:'administrator'}))).status,400);assert.equal(calls,0);
 assert.deepEqual(await (await handle(req(null,'GET'))).json(),{schemaVersion:1,phase:'profile_required'});
 assert.deepEqual(await (await handle(req({username:'Second_User'}))).json(),{schemaVersion:1,phase:'complete',username:'Second_User'});
 const authority=createSupabaseSessionAuthority({auth,issuer,admission:'public-verified',readCurrentBinding:createPostgresSupabaseBindingReader({query:(s,p)=>as('erafield_session_reader',()=>q(s,p))})});
 const snapshot=await authority.resolve(token);assert.ok(snapshot.accountId);assert.equal(snapshot.emailVerified,true);assert.equal(await authority.isCurrent(token,snapshot),true);
 assert.equal((await one('SELECT role FROM erafield_private.accounts WHERE account_id=$1',[snapshot.accountId])).role,'player');
 await q('DELETE FROM auth.sessions WHERE id=$1',[v.session]);assert.equal(await authority.isCurrent(token,snapshot),false);assert.equal((await handle(req(null,'GET'))).status,401);
 assert.throws(()=>createSupabaseSessionAuthority({auth,issuer,admission:'public-verified',allowedSubjects:[],readCurrentBinding:()=>null}));
});


import {createProductionBridge} from '../api/productionBridge.mjs';
import {createProductionDeliveryRepository,createProductionCloudRepository,createProductionDependencyRepository} from '../api/productionRepositories.mjs';
const roleNames={profile:'erafield_onboard_login',delivery:'erafield_delivery_login',cloud:'erafield_cloud_read_login',dependency:'erafield_dependency_login'};
const pool=d=>({connect:async()=>({query:async(sql,args=[])=>sql.startsWith('SET LOCAL statement_timeout')?(await d.exec(sql),{rows:[]}):d.query(sql,args),release(){}})});
async function runtime(kind,run,drift=false){
 const clone=new PGlite({loadDataDir:await db.dumpDataDir()});
 try{await clone.waitReady;const role=roleNames[kind];if(drift)await clone.exec("CREATE FUNCTION public.qa_extra_runtime() RETURNS integer LANGUAGE sql AS 'SELECT 1';");await clone.exec('ALTER ROLE '+role+' LOGIN; SET SESSION AUTHORIZATION '+role);return await run(createProductionBridge(pool(clone),kind));}finally{await clone.close();}
}
test('production delivery candidate installs with scoped disabled roles; runtime guards execute under exact restricted logins',async()=>{
 await db.exec(await readSql('production_delivery_candidate.sql'));
 for(const kind of Object.keys(roleNames)){
  assert.equal((await one('SELECT rolcanlogin FROM pg_roles WHERE rolname=$1',[roleNames[kind]])).rolcanlogin,false);
  await assert.rejects(createProductionBridge(pool(db),kind).probe(),/UNSAFE_RUNTIME_DATABASE_ROLE/);
  await runtime(kind,async bridge=>assert.equal(await bridge.probe(),true));
 }
 await runtime('profile',bridge=>assert.rejects(bridge.probe(),/UNSAFE_RUNTIME_DATABASE_ROLE/),true);
});
test('production readers cannot read raw tables, hide missing targets, and enforce private session ownership',async()=>{
 await runtime('delivery',async bridge=>{
  const r=createProductionDeliveryRepository(bridge);
  assert.equal(await r.withScenario(id(),id(),v=>v),null);
  assert.equal(await r.withFlag(id(),v=>v),null);
 });
 await runtime('dependency',async bridge=>{
  const r=createProductionDependencyRepository(bridge);
  assert.deepEqual((await r.query('SELECT * FROM erafield_private.resolve_tiled_dependency($1,$2,$3)',[null,null,'a'.repeat(64)])).rows,[]);
  await assert.rejects(r.query('SELECT 1',[]),/INVALID_DEPENDENCY_QUERY/);
 });
 await runtime('cloud',async bridge=>{
  const c={issuer,subject:existing.subject,sessionId:existing.session,accountId:existing.accountId,governanceRevision:'0',aal2:false,expiresEpoch:Math.floor(Date.now()/1000)+300};
  const r=createProductionCloudRepository(bridge);
  await r.withSession(c,async(account,ops)=>{
   assert.equal(account.accountId,existing.accountId);
   assert.equal(await ops.revision(id()),null);
   assert.deepEqual((await ops.snapshot()).pins,[]);
  });
  await assert.rejects(r.withSession({...c,accountId:id()},()=>assert.fail('wrong owner')),e=>e.code==='23514');
 });
 for(const role of ['erafield_delivery','erafield_cloud_reader','erafield_dependency_reader'])await as(role,async()=>assert.rejects(q('SELECT * FROM erafield_private.accounts'),{code:'42501'}));
});


import {createProductionAccountManagementService} from '../api/productionAccountManagementService.mjs';
test('account management migration adds isolated disabled role, canonical read/rename and closed Google binding policy',async()=>{
 const migration=await readSql('account_management_candidate.sql');await db.exec(migration);
 await q("INSERT INTO auth.identities(user_id,provider) VALUES($1,'email')",[existing.subject]);
 const query='SELECT erafield_production_account.manage($1,$2,$3,$4,$5,$6,$7,$8,$9) AS result';
 const ctx=[issuer,existing.subject,existing.session,existing.accountId,'0',false,Math.floor(Date.now()/1000)+300];
 const manage=(expected=null,name=null,override=ctx)=>as('erafield_account_manager',async()=>(await one(query,[...override,expected,name])).result);
 const status=await manage();assert.deepEqual(status,{schemaVersion:1,accountId:existing.accountId,username:'Existing_User',nextRenameEpoch:null,linkedProviders:['email'],mfaSatisfied:false});
 assert.deepEqual(await manage('Existing_User','Existing_User'),status);
 await assert.rejects(manage('Wrong_Name','Kernel_Ready'),{code:'23514',message:'USERNAME_CHANGED'});
 await assert.rejects(manage('Existing_User','new_player'),{code:'23514',message:'USERNAME_UNAVAILABLE'});
 await assert.rejects(manage('Existing_User','admin'),{code:'23514',message:'INVALID_USERNAME'});
 for(const c of [[...ctx.slice(0,3),id(),...ctx.slice(4)],[...ctx.slice(0,4),'1',...ctx.slice(5)],[...ctx.slice(0,5),true,ctx[6]],[...ctx.slice(0,6),1]])await assert.rejects(manage(null,null,c),{code:'23514',message:'SESSION_INVALID'});
 const renamed=await manage('Existing_User','Kernel_Ready');assert.equal(renamed.accountId,existing.accountId);assert.equal(renamed.username,'Kernel_Ready');assert.ok(renamed.nextRenameEpoch>=Math.floor(Date.now()/1000)+720*3600-2);
 await assert.rejects(manage('Kernel_Ready','Another_Name'),{code:'23514',message:'USERNAME_COOLDOWN'});
 assert.deepEqual(await manage('Kernel_Ready','Kernel_Ready'),renamed);
 assert.deepEqual(await invoke(existing,null),{schemaVersion:1,phase:'complete',username:'Kernel_Ready'});
 await as('erafield_account_manager',async()=>{for(const sql of ['SELECT * FROM auth.users','SELECT * FROM erafield_private.accounts','UPDATE erafield_private.accounts SET username=\'Bypass\'','SELECT erafield_production_identity.profile(NULL,NULL,NULL,NULL,NULL,NULL)'])await assert.rejects(q(sql),{code:'42501'});});
 await as('authenticated',()=>assert.rejects(q(query,[...ctx,null,null]),{code:'42501'}));
 assert.equal((await one("SELECT rolcanlogin FROM pg_roles WHERE rolname='erafield_account_login'")).rolcanlogin,false);
 // A genuinely linked Google identity uses the SAME managed subject.
 await q("INSERT INTO auth.identities(user_id,provider) VALUES($1,'google')",[existing.subject]);
 const linked={subject:existing.subject,session:id()};
 await q("INSERT INTO auth.sessions(id,user_id,aal,created_at,refresh_token_counter) VALUES($1,$2,'aal1',statement_timestamp()-interval '1 minute',0)",[linked.session,linked.subject]);
 await q("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'oauth')",[linked.session]);
 assert.deepEqual(await invoke(linked,null),{schemaVersion:1,phase:'complete',username:'Kernel_Ready'});
 const linkedCtx=[issuer,linked.subject,linked.session,existing.accountId,'0',false,ctx[6]];
 assert.deepEqual((await manage(null,null,linkedCtx)).linkedProviders,['email','google']);
 await q("INSERT INTO auth.identities(user_id,provider) VALUES($1,'discord')",[existing.subject]);
 await assert.rejects(invoke(linked,null),{code:'23514',message:'SESSION_INVALID'});
 await q("DELETE FROM auth.identities WHERE user_id=$1 AND provider='discord'",[existing.subject]);
 const unbound=await identity('oauth');await q("INSERT INTO auth.identities(user_id,provider) VALUES($1,'email')",[unbound.subject]);
 await assert.rejects(invoke(unbound,'Duplicate_Player'),{code:'23514',message:'SESSION_INVALID'});
 assert.equal((await one("SELECT count(*)::int AS n FROM erafield_private.accounts WHERE username='Duplicate_Player'")).n,0);
 await q("DELETE FROM auth.identities WHERE user_id=$1 AND provider='email'",[existing.subject]);
 await assert.rejects(invoke(linked,null),{code:'23514',message:'SESSION_INVALID'});
 await q("INSERT INTO auth.identities(user_id,provider) VALUES($1,'email')",[existing.subject]);
 await q("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'password')",[linked.session]);
 await assert.rejects(invoke(linked,null),{code:'23514',message:'SESSION_INVALID'});
 await q('DELETE FROM auth.sessions WHERE id=$1',[linked.session]);
 await assert.rejects(manage(null,null,linkedCtx),{code:'23514',message:'SESSION_INVALID'});
 // Existing password profile remains compatible with original onboard guard.
 await runtime('profile',async bridge=>assert.equal(await bridge.probe(),true));
 roleNames.account='erafield_account_login';
 await runtime('account',async bridge=>assert.equal(await bridge.probe(),true));
 await runtime('account',bridge=>assert.rejects(bridge.probe(),/UNSAFE_RUNTIME_DATABASE_ROLE/),true);
});
test('account self-management HTTP service derives canonical context and rejects caller identity, malformed body and stale session',async()=>{
 const token='fixture.signed.token';
 const auth={async getClaims(t){assert.equal(t,token);const n=Math.floor(Date.now()/1000);return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:existing.subject,session_id:existing.session,aal:'aal1',iat:n-1,exp:n+300}}};}};
 const authority=createSupabaseSessionAuthority({auth,issuer,admission:'public-verified',readCurrentBinding:createPostgresSupabaseBindingReader({query:(s,p)=>as('erafield_session_reader',()=>q(s,p))})});
 const handle=createProductionAccountManagementService({origin,sessionAuthority:authority,bridge:{transaction:fn=>as('erafield_account_manager',()=>fn({query:q}))}});
 const req=(v=null,method=v===null?'GET':'POST',path='/v1/me/account',extra={})=>{const b=v===null?null:typeof v==='string'?v:JSON.stringify(v);return new Request(origin+path,{method,headers:{Authorization:'Bearer '+token,...(b===null?{}:{'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(b))}),...extra},...(b===null?{}:{body:b})});};
 const get=await handle(req());assert.equal(get.status,200);const status=await get.json();assert.equal(status.username,'Kernel_Ready');assert.equal(status.accountId,existing.accountId);
 assert.equal((await handle(req({expectedUsername:'Kernel_Ready',username:'New_Name',accountId:id()}))).status,400);
 assert.equal((await handle(req('{"expectedUsername":"Kernel_Ready","username":"Xyz","username":"Abc"}'))).status,400);
 assert.equal((await handle(req(null,'GET','/v1/me/account?x=1'))).status,400);
 assert.equal((await handle(req(null,'GET','/v1/me/account',{Cookie:'x=y'}))).status,400);
 const result=await handle(req({expectedUsername:'Kernel_Ready',username:'Another_Name'}));assert.equal(result.status,409);assert.deepEqual(await result.json(),{error:{code:'USERNAME_COOLDOWN'}});
 await q('DELETE FROM auth.sessions WHERE id=$1',[existing.session]);assert.equal((await handle(req())).status,401);
});
