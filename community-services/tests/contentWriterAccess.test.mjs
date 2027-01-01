import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID,createHash,generateKeyPairSync,sign} from 'node:crypto';
import {parseAdmissionAuthorityPolicy} from '../api/admissionAuthorityPolicy.mjs';
import {createVerifiedAdmission} from '../api/verifiedAdmission.mjs';
import {createAdmissionEvidenceStore} from '../contracts/admissionEvidenceStore.mjs';
const issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',owner='erafield_migration_owner',role='erafield_content_writer';
const hash=v=>createHash('sha256').update(v).digest('hex'),h='a'.repeat(64),asset='b'.repeat(64);
let db,actor,other,subject=randomUUID(),session=randomUUID(),otherSubject=randomUUID(),otherSession=randomUUID(),meta,first,plan,cloud,rootRevision;
const q=(sql,p=[])=>db.query(sql,p),one=async(sql,p=[])=>(await q(sql,p)).rows[0];
const as=async(r,fn)=>{await db.exec('SET ROLE '+r);try{return await fn();}finally{await db.exec('RESET ROLE');}};
const ctx=(id=actor,sub=subject,sid=session)=>[issuer,sub,sid,id,'0',false,Math.floor(Date.now()/1000)+300];
const call=(name,args=[],context=ctx())=>as(role,async()=>(await one('SELECT erafield_content_bridge.'+name+'('+Array.from({length:context.length+args.length},(_,i)=>'$'+(i+1)).join(',')+') AS result',[...context,...args])).result);
const deny=(fn,message)=>assert.rejects(fn,{code:'23514',message});
const count=async t=>(await one('SELECT count(*)::int AS n FROM erafield_private.'+t)).n;
const sqlFile=f=>readFile(new URL('../database/access/'+f,import.meta.url),'utf8');

before(async()=>{
 db=new PGlite();
 await db.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE erafield_migration_owner NOLOGIN NOINHERIT NOBYPASSRLS; GRANT erafield_migration_owner TO postgres WITH INHERIT FALSE,SET TRUE; GRANT CREATE ON DATABASE postgres TO erafield_migration_owner; SET ROLE erafield_migration_owner; ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;");
 for(const f of (await readdir(new URL('../database/',import.meta.url))).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL('../database/'+f,import.meta.url),'utf8'));
 actor=(await one("INSERT INTO erafield_private.accounts(username) VALUES('Content_QA') RETURNING account_id")).account_id;
 other=(await one("INSERT INTO erafield_private.accounts(username) VALUES('Other_Content_QA') RETURNING account_id")).account_id;
 for(const [sub,id] of [[subject,actor],[otherSubject,other]])await q('INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES($1,$2,$3)',[issuer,sub,id]);
 await db.exec('RESET ROLE; REVOKE CREATE ON DATABASE postgres FROM erafield_migration_owner;');
 const fixture=await readFile(new URL('./sessionReaderAccess.test.mjs',import.meta.url),'utf8');
 const shape=fixture.match(/await db\.exec\(("(?:[^"\\]|\\.)*CREATE SCHEMA auth;(?:[^"\\]|\\.)*")\);/);
 assert.ok(shape);await db.exec(JSON.parse(shape[1]));
 for(const [sub,sid] of [[subject,session],[otherSubject,otherSession]]){
  await q("INSERT INTO auth.users(id,aud,role,email_confirmed_at,is_anonymous,is_sso_user) VALUES($1,'authenticated','authenticated',statement_timestamp()-interval '1 minute',false,false)",[sub]);
  await q("INSERT INTO auth.sessions(id,user_id,aal,created_at,refresh_token_counter) VALUES($1,$2,'aal1',statement_timestamp()-interval '1 minute',0)",[sid,sub]);
  await q("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'password')",[sid]);
 }
 for(const f of ['catalogue_reader_candidate.sql','session_reader_candidate.sql','runtime_reader_roles_candidate.sql','social_writer_candidate.sql'])await db.exec(await sqlFile(f));
 const sql=await sqlFile('content_writer_candidate.sql');
 // Rehearse ambient privilege drift and ensure entire candidate rolls back.
 await db.exec("CREATE FUNCTION public.qa_extra() RETURNS integer LANGUAGE sql AS 'SELECT 1';");
 await assert.rejects(db.exec(sql),/Unexpected ambient content writer access/);await db.exec('ROLLBACK;');
 assert.equal((await one("SELECT count(*)::int AS n FROM pg_roles WHERE rolname IN('erafield_content_writer','erafield_content_login')")).n,0);
 await db.exec('DROP FUNCTION public.qa_extra();');
 await db.exec(sql);
 meta={requestId:randomUUID(),scenarioId:null,expectedVersionId:null,title:'Content fixture',sha256:hash(fixtureScenarioZip()),bytes:fixtureScenarioZip().length,categories:['historical'],tags:['fixture'],profileId:randomUUID(),localScenarioId:'fixture-world',nativeSourceId:randomUUID(),reviewId:randomUUID(),localProjectionSha256:h,licenseDeclarationSha256:h,licenseNoticeSha256:h,submissionEvidenceSha256:h};
});
after(async()=>{if(db)await db.close();});

test('disabled content role has seven exact operations and cannot access raw rows, other bridges or admin routines',async()=>{
 assert.deepEqual(await one("SELECT rolcanlogin,rolconnlimit FROM pg_roles WHERE rolname='erafield_content_login'"),{rolcanlogin:false,rolconnlimit:2});
 assert.equal((await one("SELECT count(*)::int AS n FROM pg_proc p WHERE p.pronamespace='erafield_content_bridge'::regnamespace AND has_function_privilege('erafield_content_login',p.oid,'EXECUTE')")).n,7);
 await as(role,async()=>{
  for(const sql of ['SELECT * FROM erafield_private.accounts','SELECT * FROM auth.users','SELECT erafield_private.finalize_publication(NULL,NULL)','SELECT erafield_social_bridge.require_player_session(NULL,NULL,NULL,NULL,NULL,NULL,NULL)'])
   await assert.rejects(q(sql),{code:'42501'});
 });
 await as('authenticated',()=>assert.rejects(q('SELECT erafield_content_bridge.workshop_attempt(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)'),{code:'42501'}));
});
test('Workshop reservation exact replay, stable source mapping, no early public admission, actor and session fences',async()=>{
 const p=ctx();p[3]=other;
 await deny(()=>call('reserve_workshop',[meta],p),'SESSION_INVALID');
 const expired=ctx();expired[6]=1;await deny(()=>call('reserve_workshop',[meta],expired),'SESSION_INVALID');
 first=await call('reserve_workshop',[meta]);assert.equal(first.ownerId,actor);assert.equal(first.nativeSourceId,meta.nativeSourceId);assert.equal(first.finalized,false);
 assert.deepEqual(await call('reserve_workshop',[meta]),first);
 assert.equal(await call('workshop_attempt',[meta.requestId,true],ctx(other,otherSubject,otherSession)),null);
 await deny(()=>call('reserve_workshop',[{...meta,title:'Changed'}]),'IDEMPOTENCY_CONFLICT');
 await deny(()=>call('reserve_workshop',[{...meta,requestId:randomUUID(),localScenarioId:'different-name'}]),'CREATOR_SOURCE_CONFLICT');
 await deny(()=>call('reserve_workshop',[{...meta,requestId:randomUUID()}]),'SCENARIO_RESERVATION_ACTIVE');
 assert.equal(await count('scenario_versions'),1);assert.equal(await count('scenario_admissions'),0);
 assert.equal(await count('creator_sources'),1);assert.equal(await count('creator_source_attempts'),1);
});
test('Workshop finalization uses canonical dependency binding and immutable receipts; failed binding rolls back',async()=>{
 // Synthetic exact dependency plan only; validates SQL transaction, not rights.
 const profile=JSON.stringify({schema:'erafield-runtime-default-profile/1',target:'desktop-nondefault-import'}),profileHash=hash(profile);
 await as(owner,async()=>{
  await q('INSERT INTO erafield_private.runtime_default_profiles(profile_sha256,profile_json) VALUES($1,$2)',[profileHash,profile]);
  await q("INSERT INTO erafield_private.scenario_dependency_assets(asset_sha256,asset_kind,asset_bytes,technical_sha256,policy_sha256,storage_sha256) VALUES($1,'tiled-map',1000,$2,$2,$2)",[asset,h]);
 });
 const p={schema:'erafield-runtime-dependency-plan/1',packageSha256:meta.sha256,packageBytes:meta.bytes,profileSha256:profileHash,defaults:[],tiled:[{requirement:{slot:'background',kind:'hash',sha256:asset},status:'byte-match',registry:{sha256:asset,bytes:1000,technicalSha256:h,policySha256:h,storageSha256:h},asset:{status:'byte-match',kind:'tiled-map',sha256:asset,bytes:1000,formatCheck:'pmtiles-v3-header-only'}}],unsupported:[],declaredReferencesByteChecked:true,dependenciesVerified:false,admissionAllowed:false};
 const body=JSON.stringify(p);plan=[profileHash,hash(body),body,h,h,h];
 await deny(()=>call('finalize_workshop',[first.reservationId,profileHash,h,body,h,h,h]),'DEPENDENCY_PLAN_DIGEST_MISMATCH');
 assert.equal(await count('scenario_admissions'),0);assert.equal(await count('scenario_dependency_bindings'),0);
 const result=await call('finalize_workshop',[first.reservationId,...plan]);assert.equal(result.finalized,true);assert.equal(result.currentVersionId,first.versionId);
 assert.deepEqual(await call('finalize_workshop',[first.reservationId,...plan]),result);
 await deny(()=>call('finalize_workshop',[first.reservationId,...plan.slice(0,-1),'f'.repeat(64)]),'ADMISSION_RECEIPT_CONFLICT');
 assert.equal(await count('scenario_admissions'),1);assert.equal(await count('scenario_dependency_bindings'),1);
 assert.equal(await count('workshop_distributable_publications'),1);
});
test('Cloud reservation and exact finalization use existing quota, receipt, presentation and conflict ledger',async()=>{
 cloud={requestId:randomUUID(),campaignId:randomUUID(),baseRevisionId:null,saveSha256:h,saveBytes:1000,saveSchemaVersion:1,gameVersion:'fixture-build',dependencyKind:'workshop',scenarioId:first.scenarioId,scenarioVersionId:first.versionId};
 rootRevision=await call('reserve_cloud',[cloud]);
 assert.equal(rootRevision.outcome,null);assert.equal(rootRevision.available,true);assert.deepEqual(await call('reserve_cloud',[cloud]),rootRevision);
 await deny(()=>call('reserve_cloud',[{...cloud,saveBytes:1001}]),'IDEMPOTENCY_CONFLICT');
 assert.equal(await call('cloud_attempt',[rootRevision.revisionId,false],ctx(other,otherSubject,otherSession)),null);
 const dep=await call('cloud_dependency',[cloud.campaignId,null,first.scenarioId,first.versionId]);assert.equal(dep.sha256,meta.sha256);assert.equal(dep.base,null);
 const presentation={name:'Fixture campaign',scenarioName:'Fixture world',gameDate:'2026-01-01',round:1};
 const finalize=r=>call('finalize_cloud',[r.revisionId,r.saveSha256,r.saveBytes,h,h,presentation]);
 assert.equal((await finalize(rootRevision)).outcome,'advanced');assert.equal((await finalize(rootRevision)).outcome,'advanced');
 await deny(()=>call('finalize_cloud',[rootRevision.revisionId,h,1000,h,h,{...presentation,name:'Changed'}]),'IDEMPOTENCY_CONFLICT');
 const left=await call('reserve_cloud',[{...cloud,requestId:randomUUID(),baseRevisionId:rootRevision.revisionId}]),right=await call('reserve_cloud',[{...cloud,requestId:randomUUID(),baseRevisionId:rootRevision.revisionId}]);
 assert.equal((await finalize(left)).outcome,'advanced');assert.equal((await finalize(right)).outcome,'conflict');
 assert.equal((await one('SELECT head_revision_id FROM erafield_private.cloud_campaigns WHERE owner_id=$1 AND campaign_id=$2',[actor,cloud.campaignId])).head_revision_id,left.revisionId);
 assert.equal(await count('cloud_revision_receipts'),3);assert.equal(await count('cloud_revision_presentations'),3);
 await deny(()=>call('reserve_cloud',[{...cloud,requestId:randomUUID(),campaignId:randomUUID(),baseRevisionId:left.revisionId}]),'CLOUD_BASE_DEPENDENCY_MISMATCH');
});

import {createPostgresContentWriterRepository} from '../api/postgresContentWriterRepository.mjs';
function runtimePool(database=db,{dropCommit=false}={}){
 let dropped=false;
 return {connect:async()=>{
  let mutation=false;
  return {async query(sql,args=[]){
   if(sql.includes('erafield_content_bridge.finalize_cloud('))mutation=true;
   if(!args.length&&(sql.startsWith('SET LOCAL statement_timeout')||sql.startsWith('BEGIN ISOLATION LEVEL ')&&sql.includes('; SET LOCAL statement_timeout'))){await database.exec(sql);return {rows:[]};}
   const r=await database.query(sql,args);
   if(sql==='COMMIT'){
    if(dropCommit&&mutation&&!dropped){dropped=true;throw Error('fixture lost commit acknowledgement');}
    return {...r,command:'COMMIT'};
   }
   return r;
  },release(){}};
 }};
}
const writeContext=()=>{const c=ctx();return Object.fromEntries(['issuer','subject','sessionId','accountId','governanceRevision','aal2','expiresEpoch'].map((k,i)=>[k,c[i]]));};
async function withRuntimeLogin(run,{enabled=true,drift=false}={}){
 const clone=new PGlite({loadDataDir:await db.dumpDataDir()});
 try{
  await clone.waitReady;
  if(drift)await clone.exec("CREATE FUNCTION public.qa_extra_runtime() RETURNS integer LANGUAGE sql AS 'SELECT 1';");
  if(enabled)await clone.exec('ALTER ROLE erafield_content_login LOGIN;');
  await clone.exec('SET SESSION AUTHORIZATION erafield_content_login;');
  return await run(clone);
 }finally{await clone.close();}
}
test('actual runtime repository rejects admin, disabled role and ambient drift; exact disposable restricted login passes',async()=>{
 const context=writeContext();
 await assert.rejects(createPostgresContentWriterRepository(runtimePool()).withSession(context,ops=>ops.workshopAttempt(first.reservationId)),{code:'UNSAFE_RUNTIME_DATABASE_ROLE'});
 await withRuntimeLogin(clone=>assert.rejects(createPostgresContentWriterRepository(runtimePool(clone)).withSession(context,ops=>ops.workshopAttempt(first.reservationId)),{code:'UNSAFE_RUNTIME_DATABASE_ROLE'}),{enabled:false});
 await withRuntimeLogin(async clone=>{
  const repository=createPostgresContentWriterRepository(runtimePool(clone));let escaped;
  assert.deepEqual((await clone.query('SELECT session_user::text AS s,current_user::text AS c')).rows[0],{s:'erafield_content_login',c:'erafield_content_login'});
  const r=await repository.withSession(context,async ops=>{escaped=ops;return ops.workshopAttempt(first.reservationId);});
  assert.equal(r.reservationId,first.reservationId);assert.equal(r.finalized,true);
  await assert.rejects(escaped.workshopAttempt(first.reservationId),{code:'CONTENT_TRANSACTION_CLOSED'});
 });
 await withRuntimeLogin(clone=>assert.rejects(createPostgresContentWriterRepository(runtimePool(clone)).withSession(context,ops=>ops.workshopAttempt(first.reservationId)),{code:'UNSAFE_RUNTIME_DATABASE_ROLE'}),{drift:true});
 assert.equal((await one("SELECT rolcanlogin FROM pg_roles WHERE rolname='erafield_content_login'")).rolcanlogin,false);
});
import {fixtureScenarioZip} from './publicContentFixture.mjs';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {crc32} from 'node:zlib';
import {createFilesystemObjectStore} from '../contracts/filesystemObjectStore.mjs';
import {createWorkshopAdmissionInspector} from '../api/workshopAdmissionInspector.mjs';
import {normalizePublicationPolicyProfile} from '../contracts/scenarioPublicationPolicyReadiness.mjs';
import {createContentWriterCoordinator} from '../api/contentWriterService.mjs';
import {createContentWriterRequestHandler} from '../api/contentWriterRequestHandler.mjs';
function archive(entries){
 const l=[],c=[];let offset=0,centralSize=0;
 for(const [name,value] of entries){
  const n=Buffer.from(name),d=Buffer.from(JSON.stringify(value)),a=Buffer.alloc(30),b=Buffer.alloc(46),crc=crc32(d);
  a.writeUInt32LE(0x04034b50);a.writeUInt16LE(20,4);a.writeUInt32LE(crc,14);a.writeUInt32LE(d.length,18);a.writeUInt32LE(d.length,22);a.writeUInt16LE(n.length,26);
  b.writeUInt32LE(0x02014b50);b.writeUInt16LE(0x0314,4);b.writeUInt16LE(20,6);b.writeUInt32LE(crc,16);b.writeUInt32LE(d.length,20);b.writeUInt32LE(d.length,24);b.writeUInt16LE(n.length,28);b.writeUInt32LE(offset,42);
  l.push(a,n,d);c.push(b,n);offset+=a.length+n.length+d.length;centralSize+=b.length+n.length;
 }
 const e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50);e.writeUInt16LE(entries.length,8);e.writeUInt16LE(entries.length,10);e.writeUInt32LE(centralSize,12);e.writeUInt32LE(offset,16);return Buffer.concat([...l,...c,e]);
}
function save(ownerId,scenarioId,scenarioVersionId,campaignId=randomUUID(),baseRevisionId=null,revisionId=randomUUID(),extra={}){
 const m={schema:'erafield-cloud-save/1',version:1,campaignId,baseRevisionId,gameVersion:'qa-build',dependency:{kind:'workshop',scenarioId,scenarioVersionId}};
 const g={schema:'open-historia-game-bundle/1',exportedAt:'2026-12-12T00:00:00Z',game:{accentColor:'',createdAt:'',features:{},description:'',eyebrow:'',heroSubtitle:'',heroTitle:'',name:'Synthetic fixture',subtitle:'',updatedAt:''},data:{actions:[],advisor:[],chat:[],events:[],game:{},prompts:{},world:{...extra}},scenarioRef:{scenarioId,scenarioName:'Synthetic fixture'}};
 const b=archive([['cloud.json',m],['game.json',g]]);
 return {b,r:{ownerId,campaignId,revisionId,baseRevisionId,saveSha256:hash(b),saveBytes:b.length,saveSchemaVersion:1,gameVersion:m.gameVersion,dependencyKind:'workshop',scenarioId,scenarioVersionId,expiresAt:Date.now()+60_000}};
}
test('candidate HTTP writer with real restricted SQL and persistent bytes: fail closed, exact replay, lost commit recovery and owner fence',async()=>{
 const root=await mkdtemp(join(tmpdir(),'erafield-content-writer-qa-'));
 const p=join(root,'public'),c=join(root,'private'),e=join(root,'evidence');await mkdir(p);await mkdir(c);await mkdir(e);
 let pub,priv,evidenceStore;
 try{
  pub=await createFilesystemObjectStore({root:p,kind:'public'});priv=await createFilesystemObjectStore({root:c,kind:'private'});
  await withRuntimeLogin(async clone=>{
   const repository=createPostgresContentWriterRepository(runtimePool(clone,{dropCommit:true}));
   const context=writeContext(),snapshot={accountId:actor,governanceRevision:'0'};
   const otherCtx={...context,subject:otherSubject,sessionId:otherSession,accountId:other};
   const otherSnap={accountId:other,governanceRevision:'0'};
   const authority={resolve:async token=>token==='qa.owner.token'?snapshot:token==='qa.other.token'?otherSnap:null,isCurrent:async(token,s)=>token==='qa.owner.token'&&s===snapshot||token==='qa.other.token'&&s===otherSnap,currentWriteContext:async(token,s)=>token==='qa.owner.token'&&s===snapshot?context:token==='qa.other.token'&&s===otherSnap?otherCtx:null};
   const profile=JSON.parse(await readFile(new URL('../qa-fixtures/cp33-runtime-profile.json',import.meta.url)));
   const hold=JSON.parse(await readFile(new URL('../qa-fixtures/cp46-publication-policy-blocked.json',import.meta.url)));
   const inspectWorkshop=createWorkshopAdmissionInspector({db:clone,runtimeProfile:profile,paths:new Map(),policyProfile:hold,expectedPolicyProfileSha256:normalizePublicationPolicyProfile(hold).policyProfileSha256,permanentHoldProfile:hold,assess:()=>assert.fail('blocked fixture')});
   const predicates={'workshop-technical':['fullTechnicalValidationVerified','nativeImportVerified'],'workshop-policy':['creatorAttestationVerified','rightsVerified'],'cloud-technical':['nativeProjectionVerified','nativeImportVerified'],'cloud-privacy':['credentialExclusionVerified']};
   const keys={},authorities={};for(const role of Object.keys(predicates)){const {publicKey,privateKey}=generateKeyPairSync('ed25519');keys[role]=privateKey;authorities[role]={spkiPem:publicKey.export({type:'spki',format:'pem'}),sha256:hash(publicKey.export({type:'spki',format:'der'})),validatorSha256:hash('fixture:'+role)};}
   const issued=Math.floor(Date.now()/1000),roles=Object.keys(predicates),policyBytes=Buffer.from(JSON.stringify({schema:'erafield-admission-authority-policy/1',authorities:roles.map(role=>({role,...authorities[role],notBefore:issued-60,notAfter:issued+3600,revokedAt:null})),active:Object.fromEntries(roles.map(role=>[role,authorities[role].sha256])),endpoints:Object.fromEntries(roles.map(role=>[role,'/run/erafield-issuers/'+role+'.sock']))})),authorityPolicy=parseAdmissionAuthorityPolicy(policyBytes,hash(policyBytes));
   evidenceStore=await createAdmissionEvidenceStore({root:e,authorityPolicy});let offset=0,guardChecks=0,expireAfterWrite=false;
   const admission=createVerifiedAdmission({authorityPolicy,clock:()=>Math.floor(Date.now()/1000)+offset,runtimeProfile:profile,paths:new Map(),policyProfile:hold,expectedPolicyProfileSha256:normalizePublicationPolicyProfile(hold).policyProfileSha256,permanentHoldProfile:hold,authorities,evidenceStore,readEvidence:async({role,subjectSha256})=>{const evidence=Buffer.from('synthetic fixture only: '+role),now=Math.floor(Date.now()/1000),statement=Buffer.from(JSON.stringify({schema:'erafield-independent-admission/1',role,subjectSha256,validatorSha256:authorities[role].validatorSha256,evidenceSha256:hash(evidence),issuedEpoch:now,expiresEpoch:now+60,predicates:Object.fromEntries(predicates[role].map(k=>[k,true]))}));return {statement,signature:sign(null,statement,keys[role]),evidence};}});
   let approved=false;
   const writer=createContentWriterCoordinator({repository,sessionAuthority:authority,publicStore:pub,privateStore:priv,inspectWorkshop,verifyAdmissionBinding:async(id,signal)=>{guardChecks++;if(expireAfterWrite&&guardChecks===2)offset=120;return admission.assertCurrentBinding(id,signal);},assessCloud:async input=>{
    const {binding,technical}=input;assert.equal(technical.structure.credentialExclusionVerified,false);
    if(approved)return admission.assessCloud(input);
    return {schema:'erafield-cloud-admission-assessment/1',...binding,validationEvidenceSha256:h,nativeProjectionVerified:false,credentialExclusionVerified:false,nativeImportVerified:false};
   }});
   const origin='https://alpha.invalid',prefix='/v1/me/cloud/revisions',handle=createContentWriterRequestHandler({origin,writer});
   const req=(path,method,bytes=null,token='qa.owner.token',media='application/json',headers={})=>handle(new Request(origin+path,{method,headers:{Authorization:'Bearer '+token,...(bytes?{'Content-Type':media,'Content-Length':String(bytes.length)}:{}),...headers},...(bytes?{body:bytes}:{})}));
   const f=save(actor,first.scenarioId,first.versionId),m={requestId:randomUUID(),...Object.fromEntries(['campaignId','baseRevisionId','saveSha256','saveBytes','saveSchemaVersion','gameVersion','dependencyKind','scenarioId','scenarioVersionId'].map(k=>[k,f.r[k]]))};
   const body=Buffer.from(JSON.stringify(m));
   assert.equal((await req(prefix+'/reserve','POST',body)).status,503);
   await pub.stageScenario({scenarioId:first.scenarioId,versionId:first.versionId,sha256:meta.sha256,bytes:meta.bytes},fixtureScenarioZip());
   assert.equal((await req(prefix+'/reserve','POST',Buffer.from(JSON.stringify({...m,ownerId:actor})))).status,400);
   const reserve=await req(prefix+'/reserve','POST',body);assert.equal(reserve.status,200);const r=await reserve.json();assert.equal(r.phase,'reserved');
   const path=prefix+'/'+r.revisionId+'/package',attempt=prefix+'/attempts/'+m.requestId;
   assert.equal((await req(path,'PUT',f.b,'qa.other.token','application/zip')).status,404);
   assert.equal((await req(path,'PUT',f.b,'qa.owner.token','application/zip',{'Content-Length':String(f.b.length+1)})).status,409);
   assert.equal((await req(path,'PUT',f.b,'qa.owner.token','application/zip')).status,403);assert.equal(priv.stats().objects,0);
   approved=true;
   const uncertain=await req(path,'PUT',f.b,'qa.owner.token','application/zip');assert.equal(uncertain.status,503);assert.deepEqual(await uncertain.json(),{error:{code:'WRITE_RECONCILIATION_REQUIRED'}});
   const recovered=await (await req(attempt,'GET')).json();assert.equal(recovered.phase,'committed');assert.equal(recovered.outcome,'advanced');assert.equal(priv.stats().objects,1);
   assert.deepEqual(await (await req(path,'PUT',f.b,'qa.owner.token','application/zip')).json(),recovered);
   assert.deepEqual(await (await req(prefix+'/reserve','POST',body)).json(),recovered);
   assert.equal((await req(attempt,'GET',null,'qa.other.token')).status,404);
   assert.equal((await req(attempt+'?x=1','GET')).status,400);
   assert.equal((await req(attempt,'GET',null,'qa.owner.token','application/json',{Cookie:'qa=x'})).status,403);
   assert.equal((await req(attempt,'GET',null,'not-a-token')).status,401);
   assert.equal(priv.stats().objects,1);assert.equal(guardChecks,2);
   // A second real SQL transaction mutates its revision then loses receipt
   // freshness before COMMIT. It must roll back, not claim a saved revision.
   const second=save(actor,first.scenarioId,first.versionId),secondMeta={requestId:randomUUID(),...Object.fromEntries(['campaignId','baseRevisionId','saveSha256','saveBytes','saveSchemaVersion','gameVersion','dependencyKind','scenarioId','scenarioVersionId'].map(k=>[k,second.r[k]]))};
   const secondReserve=await (await req(prefix+'/reserve','POST',Buffer.from(JSON.stringify(secondMeta)))).json();assert.equal(secondReserve.phase,'reserved');
   expireAfterWrite=true;guardChecks=0;
   const stale=await req(prefix+'/'+secondReserve.revisionId+'/package','PUT',second.b,'qa.owner.token','application/zip');
   assert.notEqual(stale.status,200);assert.equal(guardChecks,2);offset=0;expireAfterWrite=false;
   const stillReserved=await (await req(prefix+'/attempts/'+secondMeta.requestId,'GET')).json();assert.equal(stillReserved.phase,'reserved');
   assert.equal(priv.stats().objects,2); // staged orphan is not an admitted save
   // Read only from the disposable fixture after its restricted client is done.
   const auditDb=new PGlite({loadDataDir:await clone.dumpDataDir()});let row;
   try{await auditDb.waitReady;assert.equal((await auditDb.query('SELECT current_user AS name')).rows[0].name,'postgres');row=(await auditDb.query('SELECT validation_sha256,outcome FROM erafield_private.cloud_revision_receipts WHERE revision_id=$1',[r.revisionId])).rows[0];assert.equal((await auditDb.query('SELECT count(*)::int AS n FROM erafield_private.cloud_revision_receipts WHERE revision_id=$1',[secondReserve.revisionId])).rows[0].n,0);}finally{await auditDb.close();}
   assert.equal(row.outcome,'advanced');assert.equal(evidenceStore.stats().records,6);
   const index=await evidenceStore.read(row.validation_sha256);assert.equal(index.bindingSha256,row.validation_sha256);
   const material=JSON.parse(index.bindingJson);assert.equal(material.binding.revisionId,r.revisionId);assert.equal(material.binding.saveSha256,hash(f.b));assert.equal(material.binding.ownerId,actor);
   assert.equal(hash(index.bindingJson),row.validation_sha256);assert.equal(JSON.parse(Buffer.from((await evidenceStore.read(index.technicalReceiptSha256)).statement,'base64')).role,'cloud-technical');
   assert.equal(JSON.parse(Buffer.from((await evidenceStore.read(index.secondaryReceiptSha256)).statement,'base64')).role,'cloud-privacy');
  });
 }finally{if(evidenceStore)await evidenceStore.close();if(pub)await pub.close();if(priv)await priv.close();await rm(root,{recursive:true,force:true});}
});
test('Revocation, stale session and deleted or queued targets cannot create new public or private writes',async()=>{
 await as(owner,()=>q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA hold',$2)",[asset,h]));
 await deny(()=>call('reserve_cloud',[{...cloud,requestId:randomUUID(),campaignId:randomUUID()}]),'CLOUD_DEPENDENCY_UNAVAILABLE');
 const historical=await call('cloud_attempt',[rootRevision.revisionId,false]);assert.equal(historical.outcome,'advanced');
 assert.equal(await count('workshop_distributable_publications'),0);
 await q('DELETE FROM auth.sessions WHERE id=$1',[session]);
 await deny(()=>call('cloud_attempt',[rootRevision.revisionId,false]),'SESSION_INVALID');
 await deny(()=>call('reserve_workshop',[{...meta,requestId:randomUUID()}]),'SESSION_INVALID');
});
