import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createProductionSessionControlService} from '../api/productionSessionControlService.mjs';
import {createSupabaseSessionAuthority} from '../api/supabaseSessionAuthority.mjs';
import {createProductionBridge} from '../api/productionBridge.mjs';
import {sessionControlProjection} from '../api/sessionControlContract.mjs';
const origin='https://api.erafield.net',issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',id=randomUUID,now=()=>Math.floor(Date.now()/1000),token='fixture.signed.token';
let db;const q=(s,p=[])=>db.query(s,p),one=async(s,p=[])=>(await q(s,p)).rows[0];
const as=async(r,fn)=>{await db.exec('SET ROLE '+r);try{return await fn();}finally{await db.exec('RESET ROLE');}};
const readSql=f=>readFile(new URL('../database/access/'+f,import.meta.url),'utf8');
const sql='SELECT erafield_session_control.control($1,$2,$3,$4,$5,$6,$7,$8) AS result';
const ctx=(a,s=a.session,aal2=false)=>[issuer,a.subject,s,a.accountId,'0',aal2,now()+300];
const call=(a,c,s=a.session,aal2=false)=>as('erafield_session_controller',async()=>(await one(sql,[...ctx(a,s,aal2),JSON.stringify(c)])).result);
const list=(afterId=null,limit=50)=>({operation:'list',afterId,limit});
const revoke=(targetSessionId,requestId=id())=>({operation:'revokeSession',targetSessionId,requestId});
async function session(a,{minutes=1,method='password',factor=null,created=null}={}){
 const s=id();await q("INSERT INTO auth.sessions(id,user_id,aal,created_at,refresh_token_counter,factor_id,refresh_token_hmac_key) VALUES($1,$2,$3,coalesce($4::timestamptz,clock_timestamp()-$5::int*interval '1 minute'),0,$6,'fixture-secret')",[s,a.subject,factor?'aal2':'aal1',created,minutes,factor]);
 await q('INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,$2)',[s,method]);if(factor)await q("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'totp')",[s]);return s;
}
async function account(){
 const subject=id(),a={subject};await q("INSERT INTO auth.users(id,aud,role,email_confirmed_at,is_anonymous,is_sso_user,encrypted_password) VALUES($1,'authenticated','authenticated',clock_timestamp()-interval '1 minute',false,false,'fixture-password')",[subject]);
 a.session=await session(a);
 a.accountId=await as('erafield_migration_owner',async()=>{const r=await one("INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id",['qa_'+id().replaceAll('-','').slice(0,12)]);await q('INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES($1,$2,$3)',[issuer,subject,r.account_id]);return r.account_id;});
 return a;
}
const current=async(a,s=a.session)=>as('erafield_session_reader',async()=>(await q('SELECT * FROM erafield_session_bridge.read_current_binding($1,$2,$3)',[issuer,a.subject,s])).rows);
before(async()=>{
 db=new PGlite();await db.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE erafield_migration_owner NOLOGIN NOINHERIT NOBYPASSRLS; GRANT erafield_migration_owner TO postgres WITH INHERIT FALSE,SET TRUE; GRANT CREATE ON DATABASE postgres TO erafield_migration_owner; SET ROLE erafield_migration_owner; ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;");
 for(const f of (await readdir(new URL('../database/',import.meta.url))).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL('../database/'+f,import.meta.url),'utf8'));
 await db.exec('RESET ROLE; REVOKE CREATE ON DATABASE postgres FROM erafield_migration_owner;');
 const fixture=await readFile(new URL('./sessionReaderAccess.test.mjs',import.meta.url),'utf8'),shape=fixture.match(/await db\.exec\(("(?:[^"\\]|\\.)*CREATE SCHEMA auth;(?:[^"\\]|\\.)*")\);/);
 assert.ok(shape);await db.exec(JSON.parse(shape[1]));await db.exec('CREATE TABLE auth.identities(user_id uuid REFERENCES auth.users(id),provider text); ALTER TABLE auth.identities ENABLE ROW LEVEL SECURITY;');
 for(const f of ['catalogue_reader_candidate.sql','session_reader_candidate.sql','runtime_reader_roles_candidate.sql','social_writer_candidate.sql','production_identity_candidate.sql','account_management_candidate.sql'])await db.exec(await readSql(f));
 await db.exec(await readSql('session_control_candidate.sql'));
});
after(async()=>{await db?.close();});
test('session inventory is owner scoped, bounded, ordered and redacted; cursor cannot cross accounts',async()=>{
 const a=await account(),b=await account(),older=await session(a,{minutes:2}),blocked=await session(a,{minutes:3,method:'recovery'});
 const first=await call(a,list(null,1));assert.equal(first.sessions.length,1);assert.equal(first.nextAfterId,first.sessions[0].sessionId);assert.equal(first.sessions[0].current,true);assert.equal(first.canRevoke,true);
 const rest=await call(a,list(first.nextAfterId,50));assert.deepEqual(rest.sessions.map(s=>[s.sessionId,s.access]),[[older,'eligible'],[blocked,'blocked']]);assert.equal(rest.nextAfterId,null);
 for(const v of [first,rest]){assert.equal(v.accountId,a.accountId);assert.ok(!JSON.stringify(v).includes(b.subject)&&!JSON.stringify(v).includes(b.session)&&!JSON.stringify(v).includes('fixture-secret'));sessionControlProjection(v,a.accountId,v===first?list(null,1):list(first.nextAfterId,50),{currentSessionId:a.session,aal2:false});}
 await assert.rejects(call(a,list(b.session,1)),{code:'23514',message:'SESSION_CURSOR_STALE'});
 await assert.rejects(call(a,list(null,51)),{code:'23514',message:'INVALID_SESSION_CONTROL'});
 await assert.rejects(call(a,{...list(),accountId:b.accountId}),{code:'23514',message:'INVALID_SESSION_CONTROL'});
});
test('application-only revocation is exact, idempotent and denies original bearer across canonical identity and profile',async()=>{
 const a=await account(),b=await account(),other=await session(a,{minutes:2}),r=revoke(other);
 assert.equal((await current(a,other)).length,1);
 await assert.rejects(call(a,revoke(a.session)),{code:'23514',message:'SESSION_TARGET_UNAVAILABLE'});
 await assert.rejects(call(a,revoke(b.session)),{code:'23514',message:'SESSION_TARGET_UNAVAILABLE'});
 const result=await call(a,r);assert.equal(result.outcome,'application_revoked');assert.deepEqual(await call(a,r),result);
 assert.deepEqual(await call(a,{operation:'attempt',requestId:r.requestId}),result);
 assert.equal((await current(a,other)).length,0);assert.equal((await current(a)).length,1);assert.equal((await current(b)).length,1);
 assert.equal((await one('SELECT count(*)::int AS n FROM auth.sessions WHERE id=$1',[other])).n,1);
 await assert.rejects(call(a,list(),other),{code:'23514',message:'SESSION_INVALID'});
 await assert.rejects(as('erafield_onboard',()=>q('SELECT erafield_production_identity.profile($1,$2,$3,false,$4,NULL)',[issuer,a.subject,other,now()+300])),{code:'23514',message:'SESSION_INVALID'});
 await assert.rejects(call(a,{...r,targetSessionId:b.session}),{code:'23514',message:'SESSION_REQUEST_CONFLICT'});
 assert.equal((await call(b,{operation:'attempt',requestId:r.requestId})).outcome,'not_recorded');
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.application_session_revocations WHERE account_id=$1',[a.accountId])).n,1);
});
test('revoke others fences old sessions but permits later ordinary sign-in; replay cannot extend cutoff',async()=>{
 const a=await account(),other=await session(a,{minutes:2}),r={operation:'revokeOthers',requestId:id()};
 const v=await call(a,r);assert.equal((await current(a,other)).length,0);assert.equal((await current(a)).length,1);
 await new Promise(r=>setTimeout(r,20));const newSession=await session(a,{minutes:0});assert.equal((await current(a,newSession)).length,1);
 assert.deepEqual(await call(a,r),v);assert.equal((await current(a,newSession)).length,1);
 await assert.rejects(call(a,r,newSession),{code:'23514',message:'SESSION_REQUEST_CONFLICT'});
 assert.deepEqual(await call(a,{operation:'attempt',requestId:r.requestId},newSession),v);
});
test('fresh session and exact current TOTP evidence are mandatory; old or downgraded claims cannot revoke',async()=>{
 const a=await account(),old=await session(a,{minutes:11}),other=await session(a,{minutes:2});
 assert.equal((await call(a,list(),old)).canRevoke,false);
 await assert.rejects(call(a,revoke(other),old),{code:'23514',message:'FRESH_SESSION_REQUIRED'});
 const factor=id();await q("INSERT INTO auth.mfa_factors(id,user_id,status,factor_type,secret) VALUES($1,$2,'verified','totp','fixture-totp-secret')",[factor,a.subject]);
 await assert.rejects(call(a,list()),{code:'23514',message:'SESSION_INVALID'});
 const mfa=await session(a,{factor});const v=await call(a,list(),mfa,true);assert.equal(v.mfaSatisfied,true);assert.equal(v.verifiedTotpFactors,1);assert.equal(v.otherVerifiedFactors,0);assert.equal(v.canRevoke,true);assert.ok(!JSON.stringify(v).includes(factor));
 await assert.rejects(call(a,revoke(other),mfa,false),{code:'23514',message:'SESSION_INVALID'});
 await call(a,revoke(other),mfa,true);
 await q("UPDATE auth.mfa_factors SET status='unverified' WHERE id=$1",[factor]);
 await assert.rejects(call(a,list(),mfa,true),{code:'23514',message:'SESSION_INVALID'});
});
test('actual disabled role grants and restricted login probe reject raw tables and ambient privilege drift',async()=>{
 assert.deepEqual(await one("SELECT rolcanlogin,rolconnlimit FROM pg_roles WHERE rolname='erafield_session_control_login'"),{rolcanlogin:false,rolconnlimit:2});
 const a=await account();
 await as('erafield_session_controller',async()=>{for(const sql of ['SELECT * FROM auth.sessions','SELECT * FROM auth.mfa_factors','SELECT * FROM erafield_private.application_session_revocations','DELETE FROM auth.sessions','SELECT erafield_production_identity.current_identity(NULL,NULL,NULL)'])await assert.rejects(q(sql),{code:'42501'});});
 await as('authenticated',()=>assert.rejects(q(sql,[...ctx(a),JSON.stringify(list())]),{code:'42501'}));
 const pool=d=>({connect:async()=>({query:async(s,args=[])=>s.startsWith('SET LOCAL statement_timeout')?(await d.exec(s),{rows:[]}):d.query(s,args),release(){}})});
 await assert.rejects(createProductionBridge(pool(db),'sessionControl').probe(),/UNSAFE_RUNTIME_DATABASE_ROLE/);
 for(const drift of [false,true]){const clone=new PGlite({loadDataDir:await db.dumpDataDir()});try{await clone.waitReady;if(drift)await clone.exec("CREATE FUNCTION public.qa_extra_runtime() RETURNS int LANGUAGE sql AS 'SELECT 1'");await clone.exec('ALTER ROLE erafield_session_control_login LOGIN; SET SESSION AUTHORIZATION erafield_session_control_login');const bridge=createProductionBridge(pool(clone),'sessionControl');if(drift)await assert.rejects(bridge.probe(),/UNSAFE_RUNTIME_DATABASE_ROLE/);else {assert.equal(await bridge.probe(),true);const v=await bridge.transaction(async tx=>(await tx.query(sql,[...ctx(a),JSON.stringify(list())])).rows[0].result);assert.equal(v.accountId,a.accountId);}}finally{await clone.close();}}
});
test('HTTP session controls derive context, reject injection and reconcile an actual committed response loss',async()=>{
 const a=await account(),other=await session(a,{minutes:2});
 const auth={async getClaims(t){assert.equal(t,token);return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:a.subject,session_id:a.session,aal:'aal1',iat:now()-1,exp:now()+300}}};}};
 const authority=createSupabaseSessionAuthority({auth,issuer,admission:'public-verified',readCurrentBinding:async c=>(await current({subject:c.subject,session:c.sessionId}))[0]??null});
 let lose=false;
 const bridge={async transaction(fn){await db.exec('BEGIN');let v;try{v=await as('erafield_session_controller',()=>fn({query:q}));await db.exec('COMMIT');}catch(e){await db.exec('ROLLBACK');throw e;}if(lose)throw Error('response lost');return v;}};
 const handle=createProductionSessionControlService({origin,sessionAuthority:authority,bridge});
 const req=(v,extra={},url='/v1/me/sessions')=>{const b=typeof v==='string'?v:JSON.stringify(v);return new Request(origin+url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(b)),...extra},body:b});};
 assert.equal((await handle(req({...list(),subject:a.subject}))).status,400);
 assert.equal((await handle(req('{"operation":"list","afterId":null,"limit":1,"limit":2}'))).status,400);
 assert.equal((await handle(req(list(),{Cookie:'x=y'}))).status,400);
 assert.equal((await handle(req(list(),{},'/v1/me/sessions?x=1'))).status,400);
 assert.equal((await handle(req(list()))).status,200);
 const r=revoke(other);lose=true;const ambiguous=await handle(req(r));assert.equal(ambiguous.status,409);assert.deepEqual(await ambiguous.json(),{error:{code:'SESSION_CONTROL_RECONCILIATION_REQUIRED'}});
 lose=false;const recovered=await handle(req({operation:'attempt',requestId:r.requestId}));assert.equal(recovered.status,200);assert.equal((await recovered.json()).outcome,'application_revoked');
 assert.equal((await current(a,other)).length,0);
});
