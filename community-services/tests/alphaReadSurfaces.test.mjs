import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createAlphaReadSurfaces} from '../api/alphaReadSurfaces.mjs';
import {createAlphaAccountReadService} from '../api/alphaAccountReadService.mjs';
import {startLocalAuthenticatedCommunityServer} from '../api/localCommunityReadServer.mjs';
const subject=randomUUID(),sessionId=randomUUID(),issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1';
const cat='erafield_catalogue_login',sess='erafield_session_login',token='signed.fixture.token';
let db,accountId,sql;const closing=[];
const q=(s,p=[])=>db.query(s,p);
const one=async(s,p=[])=> (await q(s,p)).rows[0];
function pool(role,events=[]){
 // Each checkout receives a disposable clone, because the embedded engine
 // does not restore session authorization reliably. Admin fixture is untouched.
 // This is not a real network pool or password-authenticated connection.
 return {async connect(){
  const connection=new PGlite({loadDataDir:await db.dumpDataDir()});
  try{await connection.exec('SET SESSION AUTHORIZATION '+role+';');}catch(e){await connection.close();throw e;}
  events.push('connect');
  return {
   async query(s,p=[]){
    events.push(s);
    if(/^BEGIN|^SET LOCAL|^SET TRANSACTION|^ROLLBACK|^COMMIT/.test(s)){
     await connection.exec(s+';');
     return {rows:[],command:s.split(' ')[0]};
    }
    try{const result=await connection.query(s,p);if(s.startsWith('WITH r AS'))console.log('QA_GUARD',role,JSON.stringify(result.rows));return result;}catch(e){console.error('QA_QUERY_ERROR',role,e.code,e.message,s.slice(0,80));throw e;}
   },
   release(destroy){events.push(['release',destroy]);closing.push(connection.close());}
  };
 }};
}
const auth={async getClaims(){
 const n=Math.floor(Date.now()/1000);
 return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:subject,session_id:sessionId,aal:'aal1',iat:n-10,exp:n+120}}};
}};
const config=(c=pool(cat),s=pool(sess))=>({cataloguePool:c,sessionPool:s,auth,allowedSubjects:[subject]});
async function resetAfter(fn){try{return await fn();}finally{await Promise.all(closing.splice(0));assert.equal((await one('SELECT current_user AS role')).role,'postgres');}}
const read=(surface,path='/v1/workshop')=>surface.readService(new Request('https://alpha.invalid'+path));
before(async()=>{
 db=new PGlite();
 await db.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE erafield_migration_owner NOLOGIN NOINHERIT NOBYPASSRLS; GRANT erafield_migration_owner TO postgres WITH INHERIT FALSE,SET TRUE; GRANT CREATE ON DATABASE postgres TO erafield_migration_owner; SET ROLE erafield_migration_owner; ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;");
 for(const f of (await readdir(new URL('../database/',import.meta.url))).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL('../database/'+f,import.meta.url),'utf8'));
 accountId=(await one("INSERT INTO erafield_private.accounts(username) VALUES('Runtime_QA') RETURNING account_id")).account_id;
 await q('INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES($1,$2,$3)',[issuer,subject,accountId]);
 await db.exec('RESET ROLE; REVOKE CREATE ON DATABASE postgres FROM erafield_migration_owner;');
 // Reuse the earlier observed Auth fixture definition verbatim, not real provider data.
 const fixture=await readFile(new URL('./sessionReaderAccess.test.mjs',import.meta.url),'utf8');
 const shape=fixture.match(/await db\.exec\(("(?:[^"\\]|\\.)*CREATE SCHEMA auth;(?:[^"\\]|\\.)*")\);/);
 assert.ok(shape);await db.exec(JSON.parse(shape[1]));
 await q("INSERT INTO auth.users(id,aud,role,email_confirmed_at,is_anonymous,is_sso_user) VALUES($1,'authenticated','authenticated',statement_timestamp()-interval '1 minute',false,false)",[subject]);
 await q("INSERT INTO auth.sessions(id,user_id,aal,created_at,refresh_token_counter) VALUES($1,$2,'aal1',statement_timestamp()-interval '1 minute',0)",[sessionId,subject]);
 await q("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'password')",[sessionId]);
 for(const f of ['catalogue_reader_candidate.sql','session_reader_candidate.sql'])await db.exec(await readFile(new URL('../database/access/'+f,import.meta.url),'utf8'));
 sql=await readFile(new URL('../database/access/runtime_reader_roles_candidate.sql',import.meta.url),'utf8');
 await db.exec("GRANT USAGE ON SCHEMA auth TO PUBLIC;");
 await assert.rejects(db.exec(sql),/Unexpected runtime role boundary/);await db.exec('ROLLBACK;');
 assert.equal((await one("SELECT count(*)::int AS n FROM pg_roles WHERE rolname IN ('erafield_catalogue_login','erafield_session_login')")).n,0);
 await db.exec('REVOKE USAGE ON SCHEMA auth FROM PUBLIC;');
 await db.exec(sql);
});
after(async()=>{if(db)await db.close();});
test('candidate creates two disabled, bounded identities with exactly one non-admin inherited capability each',async()=>{
 const rows=(await q("SELECT r.rolname,r.rolcanlogin,r.rolconnlimit,m.inherit_option,m.set_option,m.admin_option,g.rolname AS capability FROM pg_roles r JOIN pg_auth_members m ON m.member=r.oid JOIN pg_roles g ON g.oid=m.roleid WHERE r.rolname IN ($1,$2) ORDER BY r.rolname",[cat,sess])).rows;
 assert.deepEqual(rows,[{rolname:cat,rolcanlogin:false,rolconnlimit:2,inherit_option:true,set_option:false,admin_option:false,capability:'erafield_catalogue_reader'},{rolname:sess,rolcanlogin:false,rolconnlimit:2,inherit_option:true,set_option:false,admin_option:false,capability:'erafield_session_reader'}]);
 const surface=createAlphaReadSurfaces(config());
 await resetAfter(async()=>{assert.equal((await read(surface)).status,503);});
 await resetAfter(async()=>{await assert.rejects(surface.sessionAuthority.resolve(token),/SESSION_AUTHORITY_UNAVAILABLE/);});
 // LOGIN flag only in disposable fixture; no password or network login.
 await db.exec('ALTER ROLE '+cat+' LOGIN; ALTER ROLE '+sess+' LOGIN;');
});
test('actual SQL accepts exact catalogue identity; three guest routes remain dependency-bound',async()=>{
 const events=[],surface=createAlphaReadSurfaces(config(pool(cat,events)));
 for(const path of ['/v1/workshop','/v1/workshop/featured','/v1/flags']){
  const r=await resetAfter(()=>read(surface,path));assert.equal(r.status,200);assert.deepEqual(await r.json(),{schemaVersion:1,items:[]});
 }
 assert.ok(events.some(s=>typeof s==='string'&&s.includes('search_distributable_workshop(')));
 const starts=events.filter(s=>typeof s==="string"&&s.startsWith('BEGIN'));
 assert.ok(starts.length>=3);
 assert.ok(starts.every(s=>s.startsWith('BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY;')&&s.endsWith('SET LOCAL search_path = pg_catalog, pg_temp')));
 assert.equal(events.filter(s=>typeof s==="string"&&s.startsWith('SET ')).length,0);
});
test('actual SQL resolves exact canonical session; later revocation cannot reuse snapshot',async()=>{
 const surface=createAlphaReadSurfaces(config());
 const snapshot=await resetAfter(()=>surface.sessionAuthority.resolve(token));assert.equal(snapshot.accountId,accountId);
 assert.equal(await resetAfter(()=>surface.sessionAuthority.isCurrent(token,snapshot)),true);
 await q("UPDATE auth.sessions SET not_after=statement_timestamp()-interval '1 second' WHERE id=$1",[sessionId]);
 assert.equal(await resetAfter(()=>surface.sessionAuthority.isCurrent(token,snapshot)),false);
 await q('UPDATE auth.sessions SET not_after=NULL WHERE id=$1',[sessionId]);
});
test('admin, capability-group, and swapped login connections denied before repository SQL',async()=>{
 for(const r of ['postgres','erafield_catalogue_reader',sess]){
  const events=[],surface=createAlphaReadSurfaces(config(pool(r,events)));
  const response=await resetAfter(()=>read(surface));assert.equal(response.status,503);
  assert.equal(events.some(s=>typeof s==='string'&&s.startsWith('SELECT scenario_id')),false);
  assert.ok(events.includes('ROLLBACK'));
 }
 const surface=createAlphaReadSurfaces(config(pool(cat),pool(cat)));
 await resetAfter(async()=>{await assert.rejects(surface.sessionAuthority.resolve(token),/SESSION_AUTHORITY_UNAVAILABLE/);});
});
test('same pool object rejected; no generic query or write surface',()=>{
 const p=pool(cat);
 assert.throws(()=>createAlphaReadSurfaces(config(p,p)),/SEPARATE_READ_POOLS_REQUIRED/);
 assert.deepEqual(Object.keys(createAlphaReadSurfaces(config())).sort(),['readService','sessionAuthority']);
});
test('new broad or column-specific private grant causes fail-closed read on next transaction',async()=>{
 const surface=createAlphaReadSurfaces(config());
 await db.exec('SET ROLE erafield_migration_owner; GRANT SELECT(username) ON erafield_private.accounts TO '+cat+'; RESET ROLE;');
 assert.equal((await resetAfter(()=>read(surface))).status,503);
 await db.exec('SET ROLE erafield_migration_owner; REVOKE SELECT(username) ON erafield_private.accounts FROM '+cat+'; RESET ROLE;');
 assert.equal((await resetAfter(()=>read(surface))).status,200);
 await db.exec('GRANT USAGE ON SCHEMA auth TO PUBLIC;');
 await resetAfter(async()=>{await assert.rejects(surface.sessionAuthority.resolve(token),/SESSION_AUTHORITY_UNAVAILABLE/);});
 await db.exec('REVOKE USAGE ON SCHEMA auth FROM PUBLIC;');
});
test('role membership drift and grant loss denied immediately',async()=>{
 const surface=createAlphaReadSurfaces(config());
 await db.exec('GRANT erafield_session_reader TO '+cat+' WITH INHERIT TRUE,SET FALSE,ADMIN FALSE;');
 assert.equal((await resetAfter(()=>read(surface))).status,503);
 await db.exec('REVOKE erafield_session_reader FROM '+cat+';');
 await db.exec('SET ROLE erafield_migration_owner; REVOKE EXECUTE ON FUNCTION erafield_private.search_flags(text,uuid,text,integer) FROM erafield_catalogue_reader; RESET ROLE;');
 assert.equal((await resetAfter(()=>read(surface))).status,503);
 await db.exec('SET ROLE erafield_migration_owner; GRANT EXECUTE ON FUNCTION erafield_private.search_flags(text,uuid,text,integer) TO erafield_catalogue_reader; RESET ROLE;');
 assert.equal((await resetAfter(()=>read(surface))).status,200);
});
test('duplicate role installation rejected without replacing the identities',async()=>{
 await assert.rejects(db.exec(sql),/Runtime identity already exists/);await db.exec('ROLLBACK;');
 assert.equal((await one("SELECT count(*)::int AS n FROM pg_roles WHERE rolname IN ($1,$2)",[cat,sess])).n,2);
});

test('account-session API composed with actual restricted SQL and loopback transport',async()=>{
 const handle=createAlphaAccountReadService(config());
 const server=await startLocalAuthenticatedCommunityServer(handle);
 try{
  const path=server.baseUrl+'/v1/me/session';
  const get=()=>resetAfter(()=>fetch(path,{headers:{Authorization:'Bearer '+token}}));
  const r=await get();assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
  assert.deepEqual(await r.json(),{schemaVersion:1,accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false});
  assert.equal((await fetch(path)).status,401);
  assert.equal((await resetAfter(()=>fetch(server.baseUrl+'/v1/workshop'))).status,200);
  await q("UPDATE auth.sessions SET not_after=statement_timestamp()-interval '1 second' WHERE id=$1",[sessionId]);
  try{const denied=await get();assert.equal(denied.status,401);assert.equal(denied.headers.get('www-authenticate'),'Bearer');}
  finally{await q('UPDATE auth.sessions SET not_after=NULL WHERE id=$1',[sessionId]);}
 }finally{await server.close();}
 await assert.rejects(fetch(server.baseUrl+'/v1/workshop'));
});
