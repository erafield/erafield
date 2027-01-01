// Offline only. A second fixture superuser renames PGlite's bootstrap role,
// so the actual installer sees a managed-style, nonsuperuser postgres role.
// No SQL substitutions, real accounts, credentials or provider requests.
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID as uuid} from 'node:crypto';

const read=file=>readFile(new URL('../'+file,import.meta.url),'utf8');
export const issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1';

export async function predecessor(db,subject,session,factor){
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
 for (const file of (await readdir(new URL('../../database/',import.meta.url))).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort()){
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
