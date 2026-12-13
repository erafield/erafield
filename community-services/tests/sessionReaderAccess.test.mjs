import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createPostgresSupabaseBindingReader} from '../api/postgresSupabaseBindingReader.mjs';
import {createSupabaseSessionAuthority} from '../api/supabaseSessionAuthority.mjs';
const role='erafield_session_reader',owner='erafield_migration_owner';
const issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',subject=randomUUID(),other=randomUUID(),sessionId=randomUUID(),factor=randomUUID();
const key=Object.freeze({issuer,subject,sessionId});
let db,read,accountId,sql;
const q=(s,p=[])=>db.query(s,p);
const one=async(s,p=[])=> (await q(s,p)).rows[0];
const as=async(r,fn)=>{await db.exec('SET ROLE '+r);try{return await fn();}finally{await db.exec('RESET ROLE');}};
const withFixture=async(fn)=>{
 await db.exec('BEGIN;');
 try{return await fn();}finally{await db.exec('ROLLBACK;');}
};
before(async()=>{
 db=new PGlite();
 await db.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE erafield_migration_owner NOLOGIN NOINHERIT NOBYPASSRLS; GRANT erafield_migration_owner TO postgres WITH INHERIT FALSE,SET TRUE; GRANT CREATE ON DATABASE postgres TO erafield_migration_owner; SET ROLE erafield_migration_owner; ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;");
 for(const f of (await readdir(new URL('../database/',import.meta.url))).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL('../database/'+f,import.meta.url),'utf8'));
 accountId=(await one("INSERT INTO erafield_private.accounts(username) VALUES('Session_QA') RETURNING account_id")).account_id;
 await q('INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES($1,$2,$3)',[issuer,subject,accountId]);
 await db.exec('RESET ROLE; REVOKE CREATE ON DATABASE postgres FROM erafield_migration_owner;');
 // Simulated managed Auth shape, using the observed relevant column names and
 // types. The refresh_tokens columns follow upstream source; live probe pending.
 // No real users, passwords, refresh tokens, MFA secrets or network.
 await db.exec("CREATE SCHEMA auth; REVOKE ALL ON SCHEMA auth FROM PUBLIC; CREATE TYPE auth.aal_level AS ENUM('aal1','aal2','aal3'); CREATE TYPE auth.factor_status AS ENUM('unverified','verified'); CREATE TYPE auth.factor_type AS ENUM('totp','phone','webauthn'); CREATE TABLE auth.users(id uuid PRIMARY KEY,aud varchar(255),role varchar(255),email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean,is_sso_user boolean,encrypted_password text,recovery_token text); CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES auth.users(id),aal auth.aal_level,factor_id uuid,not_after timestamptz,created_at timestamptz,oauth_client_id uuid,refresh_token_counter bigint,refresh_token_hmac_key text); CREATE TABLE auth.mfa_factors(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),status auth.factor_status,factor_type auth.factor_type,secret text); CREATE TABLE auth.mfa_amr_claims(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),session_id uuid REFERENCES auth.sessions(id) ON DELETE CASCADE,authentication_method text); CREATE TABLE auth.refresh_tokens(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,user_id varchar(255),session_id uuid REFERENCES auth.sessions(id) ON DELETE CASCADE,revoked boolean,token text); ALTER TABLE auth.users ENABLE ROW LEVEL SECURITY; ALTER TABLE auth.sessions ENABLE ROW LEVEL SECURITY; ALTER TABLE auth.mfa_factors ENABLE ROW LEVEL SECURITY; ALTER TABLE auth.mfa_amr_claims ENABLE ROW LEVEL SECURITY; ALTER TABLE auth.refresh_tokens ENABLE ROW LEVEL SECURITY;");
 await q("INSERT INTO auth.users(id,aud,role,email_confirmed_at,is_anonymous,is_sso_user) VALUES($1,'authenticated','authenticated',statement_timestamp()-interval '1 minute',false,false),($2,'authenticated','authenticated',statement_timestamp()-interval '1 minute',false,false)",[subject,other]);
 await q("INSERT INTO auth.sessions(id,user_id,aal,created_at,refresh_token_counter) VALUES($1,$2,'aal1',statement_timestamp()-interval '1 minute',0)",[sessionId,subject]);
 await q("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'password')",[sessionId]);
 await db.exec(await readFile(new URL('../database/access/catalogue_reader_candidate.sql',import.meta.url),'utf8'));
 sql=await readFile(new URL('../database/access/session_reader_candidate.sql',import.meta.url),'utf8');
 // Deliberate excessive effective grant in this disposable database only.
 // Verify the exact candidate aborts before committing any new role/schema.
 await db.exec('GRANT USAGE ON SCHEMA auth TO PUBLIC;');
 await assert.rejects(db.exec(sql),/Unexpected reader privilege/);
 await db.exec('ROLLBACK;');
 assert.equal((await one("SELECT count(*)::int AS n FROM pg_roles WHERE rolname='erafield_session_reader'")).n,0);
 assert.equal((await one("SELECT to_regnamespace('erafield_session_bridge') IS NULL AS absent")).absent,true);
 await db.exec('REVOKE USAGE ON SCHEMA auth FROM PUBLIC;');
 await db.exec(sql);
 read=createPostgresSupabaseBindingReader({query:(s,p)=>as(role,()=>q(s,p))});
});
after(async()=>{if(db)await db.close();});
test('exact canonical binding via restricted role; minimal result shape',async()=>{
 assert.deepEqual(await read(key),{issuer,subject,sessionId,accountId,governanceRevision:'0',sessionCurrent:true,emailVerified:true,profileComplete:true,mfaCurrent:false});
 for(const k of [{...key,issuer:issuer+'/'},{...key,subject:other},{...key,sessionId:randomUUID()},{...key,subject:'bad'}])assert.equal(await read(k),null);
});
test('direct SQL rejects wrong issuer and mismatched user/session',async()=>{
 await as(role,async()=>{
  for(const p of [['https://other.invalid/auth/v1',subject,sessionId],[issuer,other,sessionId],[issuer,subject,randomUUID()]])
   assert.deepEqual((await q('SELECT * FROM erafield_session_bridge.read_current_binding($1,$2,$3)',p)).rows,[]);
 });
});
test('role is NOLOGIN, no inherited or admin rights; provider and catalogue roles cannot invoke bridge',async()=>{
 assert.deepEqual(await one("SELECT rolcanlogin,rolsuper,rolcreaterole,rolcreatedb,rolinherit,rolbypassrls FROM pg_roles WHERE rolname=$1",[role]),{rolcanlogin:false,rolsuper:false,rolcreaterole:false,rolcreatedb:false,rolinherit:false,rolbypassrls:false});
 for(const r of ['anon','authenticated','service_role','erafield_catalogue_reader',owner]){
  const acl=await one("SELECT has_schema_privilege($1,'erafield_session_bridge','USAGE') AS usage,has_function_privilege($1,'erafield_session_bridge.read_current_binding(text,uuid,uuid)','EXECUTE') AS execute,pg_has_role($1,'erafield_session_reader','MEMBER') AS member",[r]);
  assert.deepEqual(acl,{usage:false,execute:false,member:false});
 }
 await as(role,async()=>{
  for(const s of ['SELECT * FROM auth.users','SELECT * FROM auth.sessions','SELECT * FROM auth.refresh_tokens','SELECT * FROM auth.mfa_factors','SELECT * FROM auth.mfa_amr_claims','SELECT * FROM erafield_private.accounts','SELECT * FROM erafield_private.identity_bindings','SELECT * FROM erafield_private.cloud_revisions','SELECT * FROM erafield_private.flag_catalogue','CREATE TABLE erafield_session_bridge.forbidden(id int)','CREATE SCHEMA forbidden'])await assert.rejects(q(s),{code:'42501'},s);
 });
});
test('revoked or deleted provider session is denied immediately, no token reuse',async()=>{
 await withFixture(async()=>{
  await q('DELETE FROM auth.sessions WHERE id=$1',[sessionId]);
  assert.equal(await read(key),null);
 });
 assert.ok(await read(key));
});
test('expired, future or invalid session/provider state fails closed',async()=>{
 for(const s of ["UPDATE auth.sessions SET not_after=statement_timestamp()-interval '1 second'","UPDATE auth.sessions SET not_after='infinity'","UPDATE auth.sessions SET created_at=statement_timestamp()+interval '1 hour'","UPDATE auth.sessions SET aal='aal3'","UPDATE auth.sessions SET oauth_client_id=gen_random_uuid()","UPDATE auth.sessions SET refresh_token_counter=-1","UPDATE auth.users SET banned_until=statement_timestamp()+interval '1 hour'","UPDATE auth.users SET deleted_at=statement_timestamp()","UPDATE auth.users SET is_anonymous=true","UPDATE auth.users SET is_sso_user=true","UPDATE auth.users SET role='service_role'","UPDATE auth.users SET aud='anon'"]){
  await withFixture(async()=>{await db.exec(s);assert.equal(await read(key),null,s);});
 }
});
test('verified email derived only from provider confirmation timestamp',async()=>{
 for(const s of ["UPDATE auth.users SET email_confirmed_at=NULL","UPDATE auth.users SET email_confirmed_at='infinity'","UPDATE auth.users SET email_confirmed_at=statement_timestamp()+interval '1 hour'"]){
  await withFixture(async()=>{await db.exec(s);assert.equal((await read(key)).emailVerified,false);});
 }
});
test('ordinary password sessions only; recovery, invite, unknown methods and absent password denied',async()=>{
 for(const method of ['recovery','invite','otp','magiclink','oauth','future-method',null]){
  await withFixture(async()=>{await q('INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,$2)',[sessionId,method]);assert.equal(await read(key),null);});
 }
 await withFixture(async()=>{await db.exec('DELETE FROM auth.mfa_amr_claims');assert.equal(await read(key),null);});
 await withFixture(async()=>{await q("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'token_refresh')",[sessionId]);assert.ok(await read(key));});
});
test('legacy refresh-token family must have active row for exact provider subject and session',async()=>{
 await withFixture(async()=>{
  await db.exec('UPDATE auth.sessions SET refresh_token_counter=NULL');assert.equal(await read(key),null);
  await q('INSERT INTO auth.refresh_tokens(user_id,session_id,revoked) VALUES($1,$2,false)',[other,sessionId]);assert.equal(await read(key),null);
  await q('INSERT INTO auth.refresh_tokens(user_id,session_id,revoked) VALUES($1,$2,false)',[subject,sessionId]);assert.ok(await read(key));
  await db.exec('UPDATE auth.refresh_tokens SET revoked=true');assert.equal(await read(key),null);
 });
});
test('MFA requires exact verified TOTP factor and matching session method; stale AAL1 cannot bypass',async()=>{
 await withFixture(async()=>{
  await q("INSERT INTO auth.mfa_factors(id,user_id,status,factor_type) VALUES($1,$2,'verified','totp')",[factor,subject]);assert.equal(await read(key),null);
  await q("UPDATE auth.sessions SET aal='aal2',factor_id=$1 WHERE id=$2",[factor,sessionId]);assert.equal(await read(key),null);
  await q("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'mfa/totp')",[sessionId]);assert.equal((await read(key)).mfaCurrent,true);
  await q("UPDATE auth.mfa_factors SET user_id=$1 WHERE id=$2",[other,factor]);assert.equal(await read(key),null);
  await q("UPDATE auth.mfa_factors SET user_id=$1,status='unverified' WHERE id=$2",[subject,factor]);assert.equal(await read(key),null);
 });
});
test('application binding and governance revision remain authoritative',async()=>{
 await withFixture(async()=>{
  await as(owner,()=>q("UPDATE erafield_private.accounts SET status='banned' WHERE account_id=$1",[accountId]));
  assert.equal((await read(key)).governanceRevision,'1');
  await as(owner,()=>q('DELETE FROM erafield_private.identity_bindings WHERE issuer=$1 AND provider_subject=$2',[issuer,subject]));
  assert.equal(await read(key),null);
 });
});
test('real SQL reader feeds session authority and detects DB revocation during request',async()=>{
 const token='signed.fixture.token',n=Math.floor(Date.now()/1000);
 const authority=createSupabaseSessionAuthority({issuer,allowedSubjects:[subject],auth:{async getClaims(){return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:subject,session_id:sessionId,aal:'aal1',iat:n-10,exp:n+120}}};}},readCurrentBinding:read});
 const snap=await authority.resolve(token);assert.equal(snap.accountId,accountId);assert.equal(await authority.isCurrent(token,snap),true);
 await withFixture(async()=>{await db.exec("UPDATE auth.sessions SET not_after=statement_timestamp()-interval '1 second'");assert.equal(await authority.isCurrent(token,snap),false);});
});
test('binding adapter validates exact parameters and rows; no broad query path',async()=>{
 const seen=[];const a=createPostgresSupabaseBindingReader({async query(s,p){seen.push([s,p]);return {rows:[]};}});
 assert.equal(await a({...key,issuer:'wrong'}),null);assert.equal(seen.length,0);
 assert.equal(await a(key),null);assert.deepEqual(seen[0],['SELECT * FROM erafield_session_bridge.read_current_binding($1::text,$2::uuid,$3::uuid)',[issuer,subject,sessionId]]);
 for(const rows of [[{},{}],[{issuer,subject,sessionId}],undefined])await assert.rejects(createPostgresSupabaseBindingReader({async query(){return {rows};}})(key),/INVALID_BINDING_RESULT/);
});
test('duplicate install rejected, original role and function intact',async()=>{
 await assert.rejects(db.exec(sql),/Session bridge already exists/);await db.exec('ROLLBACK;');assert.ok(await read(key));
});
