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

test('successor settlement is terminal, account bound and serialized with the original revocation; legacy function inaccessible',async()=>{
 await db.exec(await readSql('session_recovery_candidate.sql'));
 const a=await account(),b=await account(),other=await session(a,{minutes:2});
 const vsql='SELECT erafield_session_control.control_recovery($1,$2,$3,$4,$5,$6,$7,$8) AS result';
 const recover=(x,c,s=x.session)=>as('erafield_session_controller',async()=>(await one(vsql,[...ctx(x,s),JSON.stringify(c)])).result);
 const r=revoke(other),settle={operation:'settle',requestId:r.requestId},attempt={operation:'attempt',requestId:r.requestId};
 assert.equal((await recover(a,attempt)).outcome,'not_recorded');
 const fenced=await recover(a,settle);assert.deepEqual(fenced,{schemaVersion:1,accountId:a.accountId,operation:'attempt',requestId:r.requestId,outcome:'abandoned'});
 assert.deepEqual(await recover(a,settle),fenced);assert.deepEqual(await recover(a,attempt),fenced);
 assert.equal((await recover(b,attempt)).outcome,'not_recorded');
 await assert.rejects(recover(a,r),{code:'23514',message:'SESSION_REQUEST_ABANDONED'});
 await assert.rejects(call(a,r),{code:'42501'});
 assert.equal((await current(a,other)).length,1);
 const committed=revoke(other),result=await recover(a,committed);
 assert.equal(result.outcome,'application_revoked');
 assert.deepEqual(await recover(a,{operation:'settle',requestId:committed.requestId}),result);
 assert.deepEqual(await recover(a,{operation:'attempt',requestId:committed.requestId}),result);
 assert.equal((await current(a,other)).length,0);
 assert.equal((await current(b)).length,1);
 await assert.rejects(recover(a,{...settle,targetSessionId:other}),{code:'23514',message:'INVALID_SESSION_CONTROL'});
 await assert.rejects(recover(a,{...settle,requestId:id()},other),{code:'23514',message:'SESSION_INVALID'});
 await assert.rejects(as('erafield_session_controller',()=>q('SELECT * FROM erafield_private.application_session_abandonments')),{code:'42501'});
 const pool=d=>({connect:async()=>({query:async(s,args=[])=>s.startsWith('SET LOCAL statement_timeout')?(await d.exec(s),{rows:[]}):d.query(s,args),release(){}})});
 const clone=new PGlite({loadDataDir:await db.dumpDataDir()});
 try{await clone.waitReady;await clone.exec('ALTER ROLE erafield_session_control_login LOGIN; SET SESSION AUTHORIZATION erafield_session_control_login');assert.equal(await createProductionBridge(pool(clone),'sessionRecovery').probe(),true);await assert.rejects(createProductionBridge(pool(clone),'sessionControl').probe(),/UNSAFE_RUNTIME_DATABASE_ROLE/);}
 finally{await clone.close();}
});
test('settlement HTTP operation requires opt-in and reconciles actual committed settlement after a lost response',async()=>{
 const a=await account(),other=await session(a,{minutes:2}),r=revoke(other),settle={operation:'settle',requestId:r.requestId};
 const auth={async getClaims(t){assert.equal(t,token);return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:a.subject,session_id:a.session,aal:'aal1',iat:now()-1,exp:now()+300}}};}};
 const authority=createSupabaseSessionAuthority({auth,issuer,admission:'public-verified',readCurrentBinding:async c=>(await current({subject:c.subject,session:c.sessionId}))[0]??null});
 let lose=false,calls=0;
 const bridge={async transaction(fn){calls++;await db.exec('BEGIN');let v;try{await db.exec('SET LOCAL ROLE erafield_session_controller');v=await fn({query:q});await db.exec('COMMIT');}catch(e){await db.exec('ROLLBACK');throw e;}if(lose)throw Error('response lost');return v;}};
 const req=v=>{const b=JSON.stringify(v);return new Request(origin+'/v1/me/sessions',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(b))},body:b});};
 const old=createProductionSessionControlService({origin,sessionAuthority:authority,bridge});
 assert.equal((await old(req(settle))).status,400);assert.equal(calls,0);
 const handle=createProductionSessionControlService({origin,sessionAuthority:authority,bridge,recovery:true});
 lose=true;const ambiguous=await handle(req(settle));assert.equal(ambiguous.status,409);assert.deepEqual(await ambiguous.json(),{error:{code:'SESSION_CONTROL_RECONCILIATION_REQUIRED'}});
 lose=false;const recovered=await handle(req({operation:'attempt',requestId:r.requestId}));assert.equal(recovered.status,200);assert.equal((await recovered.json()).outcome,'abandoned');
 const late=await handle(req(r));assert.equal(late.status,409);assert.deepEqual(await late.json(),{error:{code:'SESSION_REQUEST_ABANDONED'}});
 assert.equal((await current(a,other)).length,1);
});

import {privacySections,privacyProjection} from '../api/accountPrivacyContract.mjs';
import {createProductionAccountPrivacyService} from '../api/productionAccountPrivacyService.mjs';
test('privacy export migration scopes each collection to canonical self, preserves personal content and denies raw access',async()=>{
 await db.exec(await readSql('account_privacy_candidate.sql'));
 const a=await account(),b=await account(),sql='SELECT erafield_account_privacy.export_page($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS result';
 const read=(x,section,afterId=null,limit=25,s=x.session)=>as('erafield_privacy_reader',async()=>(await one(sql,[...ctx(x,s),section,afterId,limit])).result);
 const draft=x=>as('erafield_migration_owner',async()=>{
  const s=(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[x.accountId])).scenario_id;
  const v=(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,1,$2,$3,123) RETURNING version_id",[s,x===a?'Own private draft':'Foreign private draft','a'.repeat(64)])).version_id;
  await q('INSERT INTO erafield_private.workshop_bookmarks(account_id,scenario_id) VALUES($1,$2)',[x.accountId,s]);
  return {s,v};
 });
 const x=await draft(a),y=await draft(a),z=await draft(b),expected=[x.v,y.v].sort();
 const profile=await read(a,'profile');assert.equal(profile.items[0].id,a.accountId);privacyProjection(profile,a.accountId,{section:'profile',afterId:null,limit:25});
 const first=await read(a,'publications',null,1);assert.equal(first.items[0].id,expected[0]);assert.equal(first.nextAfterId,expected[0]);assert.equal(first.items[0].title,'Own private draft');
 const second=await read(a,'publications',first.nextAfterId,1);assert.equal(second.items[0].id,expected[1]);assert.equal(second.nextAfterId,null);
 for(const [v,c] of [[first,{section:'publications',afterId:null,limit:1}],[second,{section:'publications',afterId:first.nextAfterId,limit:1}]])privacyProjection(v,a.accountId,c);
 for(const section of privacySections){
  const v=await read(a,section);privacyProjection(v,a.accountId,{section,afterId:null,limit:25});
  assert.ok(!JSON.stringify(v).includes('fixture-password')&&!JSON.stringify(v).includes('fixture-secret')&&!JSON.stringify(v).includes(b.subject)&&!JSON.stringify(v).includes(z.v)&&!JSON.stringify(v).includes('Foreign private draft'));
 }
 assert.equal((await read(b,'publications')).items[0].id,z.v);
 await assert.rejects(read(a,'publications',z.v),{code:'23514',message:'PRIVACY_CURSOR_STALE'});
 await assert.rejects(read(a,'profile',null,26),{code:'23514',message:'INVALID_PRIVACY_EXPORT'});
 await assert.rejects(read(a,'auth.users'),{code:'23514',message:'INVALID_PRIVACY_EXPORT'});
 await assert.rejects(read(a,'profile',null,25,b.session),{code:'23514',message:'SESSION_INVALID'});
 await assert.rejects(as('erafield_privacy_reader',()=>q(sql,[...ctx(a).slice(0,3),b.accountId,...ctx(a).slice(4),'profile',null,1])),{code:'23514',message:'SESSION_INVALID'});
 for(const statement of ['SELECT * FROM auth.users','SELECT * FROM erafield_private.accounts','SELECT * FROM erafield_private.cloud_revisions','DELETE FROM erafield_private.accounts'])await assert.rejects(as('erafield_privacy_reader',()=>q(statement)),{code:'42501'});
 await assert.rejects(as('authenticated',()=>q(sql,[...ctx(a),'profile',null,1])),{code:'42501'});
 const pool=d=>({connect:async()=>({query:async(s,args=[])=>s.startsWith('SET LOCAL statement_timeout')?(await d.exec(s),{rows:[]}):d.query(s,args),release(){}})});
 const clone=new PGlite({loadDataDir:await db.dumpDataDir()});
 try{await clone.waitReady;await clone.exec('ALTER ROLE erafield_privacy_login LOGIN; SET SESSION AUTHORIZATION erafield_privacy_login');const bridge=createProductionBridge(pool(clone),'privacy');assert.equal(await bridge.probe(),true);const v=await bridge.transaction(async tx=>(await tx.query(sql,[...ctx(a),'profile',null,1])).rows[0].result);assert.equal(v.accountId,a.accountId);}
 finally{await clone.close();}
});
test('privacy HTTP strictly validates own metadata export and rechecks session before response',async()=>{
 const a=await account(),b=await account();
 const auth={async getClaims(t){assert.equal(t,token);return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:a.subject,session_id:a.session,aal:'aal1',iat:now()-1,exp:now()+300}}};}};
 const authority=createSupabaseSessionAuthority({auth,issuer,admission:'public-verified',readCurrentBinding:async c=>(await current({subject:c.subject,session:c.sessionId}))[0]??null});
 let revokeAfter=false,calls=0;
 const bridge={async transaction(fn){calls++;await db.exec('BEGIN');let v;try{await db.exec('SET LOCAL ROLE erafield_privacy_reader');v=await fn({query:q});await db.exec('COMMIT');}catch(e){await db.exec('ROLLBACK');throw e;}if(revokeAfter)await q('DELETE FROM auth.sessions WHERE id=$1',[a.session]);return v;}};
 const handle=createProductionAccountPrivacyService({origin,sessionAuthority:authority,bridge});
 const req=(v,headers={},url='/v1/me/privacy')=>{const s=typeof v==='string'?v:JSON.stringify(v);return new Request(origin+url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(s)),...headers},body:s});};
 const c={section:'profile',afterId:null,limit:1};
 for(const r of [req({...c,accountId:b.accountId}),req('{"section":"profile","afterId":null,"limit":1,"limit":2}'),req(c,{Cookie:'x=y'}),req(c,{},'/v1/me/privacy?x=1')])assert.equal((await handle(r)).status,400);
 assert.equal(calls,0);
 const good=await handle(req(c));assert.equal(good.status,200);assert.equal(good.headers.get('cache-control'),'no-store');const body=await good.json();assert.equal(body.accountId,a.accountId);
 assert.throws(()=>privacyProjection({...body,items:[{...body.items[0],accessToken:'fixture'}]},a.accountId,c));
 assert.throws(()=>privacyProjection({...body,accountId:b.accountId},a.accountId,c));
 revokeAfter=true;const denied=await handle(req(c));assert.equal(denied.status,401);assert.deepEqual(await denied.json(),{error:{code:'SESSION_INVALID'}});
});

test('Beta social successor preserves installed application revocation, exact session and canonical binding',async()=>{
 await db.exec(await readSql('beta_social_identity_candidate.sql'));
 const a=await account(),b=await account();await q("INSERT INTO auth.identities(user_id,provider) VALUES($1,'email'),($1,'discord'),($1,'google')",[a.subject]);
 const s=await session(a,{minutes:2,method:'oauth'});
 assert.equal((await current(a,s))[0].accountId,a.accountId);
 assert.equal((await current(b,s)).length,0);
 const result=await as('erafield_session_controller',async()=>(await one('SELECT erafield_session_control.control_recovery($1,$2,$3,$4,$5,$6,$7,$8) AS result',[...ctx(a),JSON.stringify(revoke(s))])).result);assert.equal(result.outcome,'application_revoked');assert.equal((await current(a,s)).length,0);assert.equal((await current(a,a.session))[0].accountId,a.accountId);
});
