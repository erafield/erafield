import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createProductionWorkshopLifecycleService} from '../api/productionWorkshopLifecycleService.mjs';
import {createProductionBridge} from '../api/productionBridge.mjs';
import {createAlphaNodeReadIngress} from '../api/alphaNodeReadIngress.mjs';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
const owner='erafield_migration_owner',role='erafield_social_writer',login='erafield_social_login',issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',origin='https://api.erafield.net';
const h='a'.repeat(64),asset='b'.repeat(64),id=()=>randomUUID(),sha=v=>createHash('sha256').update(v).digest('hex');
let db,dataDir,actor,creator,third,scenario,version,version2,review,review2,reportId,withdrawInput,profile,plan,service,reset=Promise.resolve(),current=true,ctxOverride=null,commitFailure=false,authCalls=0;
const q=(s,p=[])=>db.query(s,p),one=async(s,p=[])=>(await q(s,p)).rows[0];
const as=async(r,fn)=>{await db.exec('SET ROLE '+r);try{return await fn();}finally{await db.exec('RESET ROLE');}};
const readSql=f=>readFile(new URL('../database/access/'+f,import.meta.url),'utf8');
async function account(name){
 const subject=id(),session=id();
 const accountId=(await as(owner,()=>one('INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id',[name]))).account_id;
 await as(owner,()=>q('INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES($1,$2,$3)',[issuer,subject,accountId]));
 await q("INSERT INTO auth.users(id,aud,role,email_confirmed_at,is_anonymous,is_sso_user) VALUES($1,'authenticated','authenticated',statement_timestamp()-interval '1 minute',false,false)",[subject]);
 await q("INSERT INTO auth.sessions(id,user_id,aal,created_at,refresh_token_counter) VALUES($1,$2,'aal1',statement_timestamp()-interval '1 minute',0)",[session,subject]);
 await q("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'password')",[session]);
 return {accountId,subject,session};
}
const context=a=>({issuer,subject:a.subject,sessionId:a.session,accountId:a.accountId,governanceRevision:'0',aal2:false,expiresEpoch:Math.floor(Date.now()/1000)+300});
async function publish(ordinal,expected){
 return as(owner,async()=>{
  const v=(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,$2,$3,$4,1000) RETURNING version_id",[scenario,ordinal,'Fixture v'+ordinal,h])).version_id;
  const r=(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5) AS id',[creator.accountId,id(),scenario,v,expected])).id;
  await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES($1,$2,$3,$3,$3)',[scenario,v,h]);
  await q('INSERT INTO erafield_private.scenario_dependency_bindings(scenario_id,version_id,owner_id,profile_sha256,package_sha256,package_bytes,plan_sha256,plan_json,asset_digests) VALUES($1,$2,$3,$4,$5,1000,$6,$7,ARRAY[$8]::text[])',[scenario,v,creator.accountId,sha(profile),h,sha(plan),plan,asset]);
  await q('SELECT erafield_private.finalize_publication($1,$2)',[creator.accountId,r]);return v;
 });
}
const pool={async connect(){
 await reset;let rolledBack=false;
 return {async query(s,p=[]){
  if(/^BEGIN|^SET LOCAL|^SET TRANSACTION|^ROLLBACK|^COMMIT/.test(s)){
   await db.exec(s+';');if(s==='ROLLBACK')rolledBack=true;if(s.startsWith('BEGIN'))await db.exec('SET LOCAL SESSION AUTHORIZATION '+login);if(s==='COMMIT'&&commitFailure){commitFailure=false;throw Error('fixture lost commit acknowledgement');}return {rows:[],command:s.split(' ')[0]};
  }return db.query(s,p);
 },release(){reset=(async()=>{if(rolledBack){await db.close();db=new PGlite(dataDir);await db.waitReady;}else await db.exec('RESET SESSION AUTHORIZATION; RESET ROLE;');})().catch(e=>{throw e;});}};
}};
const tokenMap=new Map();
const authority={
 async resolve(t){authCalls++;const a=tokenMap.get(t);return a?{accountId:a.accountId,governanceRevision:'0',emailVerified:true,profileComplete:true}:null;},
 async currentWriteContext(t,s){return ctxOverride??context(tokenMap.get(t));},
 async isCurrent(){return current;}
};
const request=(a,path,method='GET',v=null,extra={})=>{
 const text=v===null?null:typeof v==='string'?v:JSON.stringify(v);
 return new Request(origin+path,{method,headers:{...(a?{Authorization:'Bearer '+a}:{}),...(text===null?{}:{'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(text))}),...extra},...(text===null?{}:{body:text})});
};
async function call(r){const response=await service.handle(r);await reset;return {status:response.status,body:await response.json()};}
const action=(who,operation,v)=>call(request(who,'/v1/workshop/actions','POST',{operation,...v}));
const expect=async(p,status,code)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));if(code)assert.equal(r.body.error?.code,code);return r.body.result??r.body;};
const publicPage=(v=version,extra='')=>call(request(null,'/v1/workshop/reviews?scenarioId='+scenario+'&versionId='+v+extra));
before(async()=>{
 dataDir=await mkdtemp(join(tmpdir(),'erafield-workshop-fixture-'));db=new PGlite(dataDir);
 await db.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE erafield_migration_owner NOLOGIN NOINHERIT NOBYPASSRLS; GRANT erafield_migration_owner TO postgres WITH INHERIT FALSE,SET TRUE; GRANT CREATE ON DATABASE postgres TO erafield_migration_owner; SET ROLE erafield_migration_owner; ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;");
 for(const f of (await readdir(new URL('../database/',import.meta.url))).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL('../database/'+f,import.meta.url),'utf8'));
 await db.exec('RESET ROLE; REVOKE CREATE ON DATABASE postgres FROM erafield_migration_owner;');
 const fixture=await readFile(new URL('./sessionReaderAccess.test.mjs',import.meta.url),'utf8'),shape=fixture.match(/await db\.exec\(("(?:[^"\\]|\\.)*CREATE SCHEMA auth;(?:[^"\\]|\\.)*")\);/);
 assert.ok(shape);await db.exec(JSON.parse(shape[1]));
 await db.exec('CREATE TABLE auth.identities(user_id uuid REFERENCES auth.users(id),provider text); ALTER TABLE auth.identities ENABLE ROW LEVEL SECURITY;');
 actor=await account('Reviewer_QA');creator=await account('Creator_QA');third=await account('Reporter_QA');
 tokenMap.set('actor.fixture.token',actor);tokenMap.set('creator.fixture.token',creator);tokenMap.set('third.fixture.token',third);
 for(const f of ['catalogue_reader_candidate.sql','session_reader_candidate.sql','runtime_reader_roles_candidate.sql','social_writer_candidate.sql','production_identity_candidate.sql','account_management_candidate.sql'])await db.exec(await readSql(f));
 const sql=await readSql('workshop_lifecycle_candidate.sql');
 await assert.rejects(db.exec(sql),/Unexpected versioned social baseline/);await db.exec('ROLLBACK;');
 await db.exec(await readSql('social_writer_versioned_upgrade_candidate.sql'));
 await db.exec(sql);
 const savedSql=await readSql('saved_scenarios_candidate.sql');
 await as(owner,()=>db.exec('GRANT SELECT(username) ON erafield_private.accounts TO erafield_social_login;'));
 await assert.rejects(db.exec(savedSql),/Unexpected saved collection baseline/);await db.exec('ROLLBACK;');
 await as(owner,()=>db.exec('REVOKE SELECT(username) ON erafield_private.accounts FROM erafield_social_login;'));
 await db.exec(savedSql);
 assert.equal((await one("SELECT rolcanlogin FROM pg_roles WHERE rolname='erafield_social_login'")).rolcanlogin,false);
 await as(role,async()=>{for(const sql of ['SELECT * FROM erafield_private.scenario_withdrawals','SELECT * FROM auth.users','SELECT erafield_private.workshop_withdraw(NULL,NULL,NULL,NULL,NULL)','SELECT erafield_social_bridge.require_player_session(NULL,NULL,NULL,NULL,NULL,NULL,NULL)','SELECT erafield_social_bridge.set_rating(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)'])await assert.rejects(q(sql),{code:'42501'});});
 await as('authenticated',()=>assert.rejects(q('SELECT erafield_social_bridge.review_page(NULL,NULL,NULL,1)'),{code:'42501'}));
 scenario=(await as(owner,()=>one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[creator.accountId]))).scenario_id;
 profile=JSON.stringify({schema:'erafield-runtime-default-profile/1',target:'desktop-nondefault-import'});plan='{}';
 await as(owner,async()=>{
  await q('INSERT INTO erafield_private.runtime_default_profiles(profile_sha256,profile_json) VALUES($1,$2)',[sha(profile),profile]);
  await q("INSERT INTO erafield_private.scenario_dependency_assets(asset_sha256,asset_kind,asset_bytes,technical_sha256,policy_sha256,storage_sha256) VALUES($1,'tiled-map',1000,$2,$2,$2)",[asset,h]);
 });
 version=await publish(1,null);
 await db.exec('ALTER ROLE erafield_social_login LOGIN;'); // local fixture flag only, no password
 service=createProductionWorkshopLifecycleService({origin,fallback:()=>Response.json({error:{code:'NOT_FOUND'}},{status:404}),sessionAuthority:authority,pool,savedScenarios:true});
 assert.equal(await service.probe(),true);await reset;
});
after(async()=>{if(db){await reset;await db.close();await rm(dataDir,{recursive:true,force:true});}});
test('versioned rating/bookmark state and existing bookmark read use canonical actor, deny self rating and old unversioned mutations',async()=>{
 const target={scenarioId:scenario,versionId:version};
 assert.equal((await expect(action('actor.fixture.token','state',target),200)).ownRating,null);
 assert.equal((await expect(action('actor.fixture.token','rate',{...target,stars:5}),200)).ownRating,5);
 assert.equal((await expect(action('actor.fixture.token','bookmark',{...target,enabled:true}),200)).bookmarked,true);
 assert.equal((await expect(call(request('actor.fixture.token','/v1/me/bookmarks?limit=1')),200)).items[0].scenarioId,scenario);
 await expect(action('creator.fixture.token','rate',{...target,stars:5}),403,'SELF_RATING_DENIED');
 await expect(call(request('actor.fixture.token','/v1/workshop/rating','PUT',{scenarioId:scenario,stars:1})),409,'VERSION_REQUIRED');
});
test('saved collection lists exact current version and only canonical account membership',async()=>{
 const page=await expect(action('actor.fixture.token','savedScenarios',{afterId:null,limit:25}),200);
 assert.deepEqual(page,{items:[{scenarioId:scenario,availability:'available',versionId:version,ordinal:1,title:'Fixture v1',creatorUsername:'Creator_QA',packageBytes:1000}],next:null});
 assert.deepEqual(await expect(action('third.fixture.token','savedScenarios',{afterId:null,limit:25}),200),{items:[],next:null});
 await expect(action(null,'savedScenarios',{afterId:null,limit:1}),401,'SESSION_INVALID');
 await expect(action('actor.fixture.token','savedScenarios',{afterId:null,limit:26}),400,'INVALID_BODY');
 await expect(action('actor.fixture.token','savedScenarios',{afterId:null,limit:1,accountId:third.accountId}),400,'INVALID_BODY');
 await reset;await db.close();db=new PGlite(dataDir);await db.waitReady;
 await as('authenticated',()=>assert.rejects(q('SELECT erafield_social_bridge.saved_scenarios(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,1)'),{code:'42501'}));
 await as(role,()=>assert.rejects(q('SELECT erafield_private.saved_scenario_page(NULL,NULL,1)'),{code:'42501'}));
 const off=createProductionWorkshopLifecycleService({origin,fallback:()=>Response.json({error:{code:'NOT_FOUND'}},{status:404}),sessionAuthority:authority,pool});
 const disabled=await off.handle(request('actor.fixture.token','/v1/workshop/actions','POST',{operation:'savedScenarios',afterId:null,limit:1}));
 assert.equal(disabled.status,404);assert.equal((await disabled.json()).error.code,'SAVED_COLLECTION_NOT_ADMITTED');
 await assert.rejects(off.probe(),/UNSAFE_RUNTIME_DATABASE_ROLE/);await reset;
});
 test('saved collection keyset survives removal and never exposes other accounts',async()=>{
 const firstScenario=scenario,other=(await as(owner,()=>one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[creator.accountId]))).scenario_id;
 let otherVersion;try{scenario=other;otherVersion=await publish(1,null);}finally{scenario=firstScenario;}
 await expect(action('actor.fixture.token','bookmark',{scenarioId:other,versionId:otherVersion,enabled:true}),200);
 await expect(action('third.fixture.token','bookmark',{scenarioId:other,versionId:otherVersion,enabled:true}),200);
 const keys=[firstScenario,other].sort(),first=await expect(action('actor.fixture.token','savedScenarios',{afterId:null,limit:1}),200);
 assert.equal(first.items[0].scenarioId,keys[0]);assert.equal(first.next,keys[0]);
 await expect(action('actor.fixture.token','removeBookmark',{scenarioId:keys[0]}),200);
 const second=await expect(action('actor.fixture.token','savedScenarios',{afterId:first.next,limit:1}),200);
 assert.equal(second.items[0].scenarioId,keys[1]);assert.equal(second.next,null);
 await expect(action('actor.fixture.token','removeBookmark',{scenarioId:other}),200);
 await expect(action('actor.fixture.token','bookmark',{scenarioId:firstScenario,versionId:version,enabled:true}),200);
 assert.equal((await expect(action('third.fixture.token','savedScenarios',{afterId:null,limit:25}),200)).items[0].scenarioId,other);
 await expect(action('third.fixture.token','removeBookmark',{scenarioId:other}),200);
});
 test('review creation, replay, optimistic edit, exact current public page, author-only head and report',async()=>{
 const target={scenarioId:scenario,versionId:version},input={...target,requestId:id(),expectedRevisionId:null,body:'A thoughtful scenario.\nWell balanced.'};
 review=input.requestId;assert.equal((await expect(action('actor.fixture.token','writeReview',input),200)).revisionId,review);
 await expect(action('actor.fixture.token','writeReview',input),200);
 await expect(action('actor.fixture.token','writeReview',{...input,body:'changed'}),409,'IDEMPOTENCY_CONFLICT');
 await expect(action('creator.fixture.token','writeReview',{...input,requestId:id()}),403,'SELF_REVIEW_DENIED');
 await expect(action('actor.fixture.token','writeReview',{...input,requestId:id()}),409,'STALE_REVIEW_HEAD');
 const page=await expect(publicPage(),200);assert.equal(page.items.length,1);assert.deepEqual(Object.keys(page.items[0]).sort(),['authorUsername','body','createdAt','revisionId','reviewedVersionId','reviewedVersionOrdinal'].sort());assert.equal(page.items[0].authorUsername,'Reviewer_QA');
 assert.equal((await expect(action('third.fixture.token','ownReview',{scenarioId:scenario}),200)).review,null);
 assert.equal((await expect(action('actor.fixture.token','ownReview',{scenarioId:scenario}),200)).review.revisionId,review);
 const edit={...target,requestId:id(),expectedRevisionId:review,body:'Updated review'};review2=edit.requestId;
 await expect(action('actor.fixture.token','writeReview',edit),200);assert.equal((await expect(publicPage(),200)).items[0].revisionId,review2);
 await expect(action('actor.fixture.token','writeReview',input),200);assert.equal((await expect(publicPage(),200)).items[0].revisionId,review2);
 const report={...target,requestId:id(),revisionId:review2,category:'spam',explanation:'Fixture report'};
 await expect(action('actor.fixture.token','reportReview',report),403,'SELF_REPORT_DENIED');
 reportId=(await expect(action('third.fixture.token','reportReview',report),200)).reportId;
 assert.equal((await expect(action('third.fixture.token','reportReview',report),200)).reportId,reportId);
 await expect(action('third.fixture.token','reportReview',{...report,requestId:id()}),409,'REVIEW_ALREADY_REPORTED');
});
test('public review pagination uses stable historical cursor, validates query and excludes hidden revisions',async()=>{
 const input={scenarioId:scenario,versionId:version,requestId:id(),expectedRevisionId:null,body:'Second review'};
 await expect(action('third.fixture.token','writeReview',input),200);
 const page=await expect(publicPage(version,'&limit=1'),200);assert.equal(page.items.length,1);assert.ok(page.next);
 const next=await expect(publicPage(version,'&limit=1&afterId='+page.next),200);assert.equal(next.items.length,1);assert.notEqual(next.items[0].revisionId,page.items[0].revisionId);
 await expect(publicPage(version,'&afterId='+id()),400,'INVALID_CATALOGUE_QUERY');
 await expect(publicPage(version,'&limit=1&limit=2'),400,'INVALID_QUERY');
 await expect(publicPage(version,'&limit=0'),400,'INVALID_QUERY');
 // Exercise existing staff moderation ledger with reviewed fixture membership.
 await as(owner,async()=>{
  const m=(await one("INSERT INTO erafield_private.accounts(username) VALUES('Moderator_QA') RETURNING account_id")).account_id;
  await q("UPDATE erafield_private.accounts SET role='moderator' WHERE account_id=$1",[m]);
  await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[m,'200000000000000001',id(),h]);
  await q("SELECT erafield_private.decide_workshop_review_report($1,$2,$3,'hide','Fixture moderation')",[m,id(),reportId]);
 });
 assert.equal((await expect(publicPage(),200)).items.length,1);
 assert.equal((await expect(action('actor.fixture.token','ownReview',{scenarioId:scenario}),200)).review.moderationHeld,true);
 await expect(action('actor.fixture.token','writeReview',{scenarioId:scenario,versionId:version,requestId:id(),expectedRevisionId:review2,body:'Repost'}),403,'REVIEW_MODERATION_HOLD');
});
test('publication version advance makes old social target unavailable, historical review version remains exact, owner version history excludes drafts',async()=>{
 version2=await publish(2,version);
 const saved=await expect(action('actor.fixture.token','savedScenarios',{afterId:null,limit:25}),200);assert.equal(saved.items[0].versionId,version2);assert.equal(saved.items[0].ordinal,2);
 await expect(action('actor.fixture.token','bookmark',{scenarioId:scenario,versionId:version,enabled:false}),404,'SCENARIO_VERSION_NOT_PUBLIC');
 await expect(action('actor.fixture.token','rate',{scenarioId:scenario,versionId:version,stars:1}),404,'SCENARIO_VERSION_NOT_PUBLIC');
 await expect(publicPage(version),404,'SCENARIO_VERSION_NOT_PUBLIC');
 const page=await expect(publicPage(version2),200);assert.equal(page.items[0].reviewedVersionId,version);
 assert.equal((await expect(action('actor.fixture.token','state',{scenarioId:scenario,versionId:version2}),200)).ownRating,5);
 assert.equal((await expect(action('actor.fixture.token','ownPublications',{afterId:null,limit:10}),200)).items.length,0);
 await expect(action('actor.fixture.token','ownVersions',{scenarioId:scenario,beforeOrdinal:null,limit:1}),404,'OWN_PUBLICATION_NOT_FOUND');
 const own=await expect(action('creator.fixture.token','ownPublications',{afterId:null,limit:25}),200),mine=own.items.find(x=>x.scenarioId===scenario);assert.equal(mine.versionId,version2);assert.equal(mine.distributable,true);
 const history=await expect(action('creator.fixture.token','ownVersions',{scenarioId:scenario,beforeOrdinal:null,limit:1}),200);assert.equal(history.items[0].versionId,version2);assert.equal(history.next,2);
 const older=await expect(action('creator.fixture.token','ownVersions',{scenarioId:scenario,beforeOrdinal:history.next,limit:1}),200);assert.equal(older.items[0].versionId,version);assert.equal(older.items[0].current,false);
});
test('negative authorization, wrong account/session/revision, missing JWT, injected actor, duplicate JSON and wrong role fail closed',async()=>{
 const target={scenarioId:scenario,versionId:version2},prior=authCalls;
 await expect(action(null,'state',target),401,'SESSION_INVALID');
 await expect(action('actor.fixture.token','rate',{...target,stars:2,accountId:creator.accountId}),400,'INVALID_BODY');
 await expect(call(request('actor.fixture.token','/v1/workshop/actions','POST','{"operation":"state","scenarioId":"'+scenario+'","scenarioId":"'+scenario+'","versionId":"'+version2+'"}')),400,'INVALID_BODY');
 assert.equal(authCalls,prior);
 for(const patch of [{accountId:creator.accountId},{sessionId:id()},{governanceRevision:'1'},{aal2:true},{expiresEpoch:1}]){
  ctxOverride={...context(actor),...patch};try{await expect(action('actor.fixture.token','rate',{...target,stars:2}),401,'SESSION_INVALID');}finally{ctxOverride=null;}
 }
 await q('UPDATE auth.sessions SET not_after=statement_timestamp()-interval \'1 second\' WHERE id=$1',[actor.session]);
 await expect(action('actor.fixture.token','rate',{...target,stars:2}),401,'SESSION_INVALID');
 await q('UPDATE auth.sessions SET not_after=NULL WHERE id=$1',[actor.session]);
 await as(owner,()=>db.exec('GRANT SELECT(username) ON erafield_private.accounts TO erafield_social_login;'));
 try{await assert.rejects(service.probe(),/UNSAFE_RUNTIME_DATABASE_ROLE/);await reset;}finally{await reset;await as(owner,()=>db.exec('REVOKE SELECT(username) ON erafield_private.accounts FROM erafield_social_login;'));}
 assert.equal((await expect(action('actor.fixture.token','state',target),200)).ownRating,5);
});
test('withdrawal is owner-only, exact version/revision, atomic with reservation cancellation, replay after lost commit, never deletes versions',async()=>{
 const own=await expect(action('creator.fixture.token','ownPublications',{afterId:null,limit:25}),200),revision=own.items.find(x=>x.scenarioId===scenario).visibilityRevision;
 withdrawInput={requestId:id(),scenarioId:scenario,versionId:version2,visibilityRevision:revision};
 await expect(action('actor.fixture.token','withdraw',withdrawInput),404,'OWN_PUBLICATION_NOT_FOUND');
 await expect(action('creator.fixture.token','withdraw',{...withdrawInput,versionId:version}),409,'STALE_PUBLICATION_POINTER');
 let pending;
 await as(owner,async()=>{
  const v=(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,3,'Pending',$2,1000) RETURNING version_id",[scenario,h])).version_id;
  pending=(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5) AS id',[creator.accountId,id(),scenario,v,version2])).id;
 });
 commitFailure=true;
 await expect(action('creator.fixture.token','withdraw',withdrawInput),503,'WRITE_RECONCILIATION_REQUIRED');
 const accepted=await expect(action('creator.fixture.token','withdraw',withdrawInput),200);assert.equal(accepted.visibility,'withdrawn');assert.equal(accepted.visibilityRevision,String(BigInt(revision)+1n));
 await expect(action('creator.fixture.token','withdraw',{...withdrawInput,versionId:version}),409,'IDEMPOTENCY_CONFLICT');
 assert.equal((await one('SELECT visibility FROM erafield_private.scenarios WHERE scenario_id=$1',[scenario])).visibility,'withdrawn');
 assert.equal((await one('SELECT cancelled_at IS NOT NULL AS cancelled FROM erafield_private.publication_reservations WHERE reservation_id=$1',[pending])).cancelled,true);
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.scenario_admissions WHERE scenario_id=$1',[scenario])).n,2);
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.scenario_withdrawals')).n,1);
 assert.equal((await expect(action('creator.fixture.token','ownPublications',{afterId:null,limit:25}),200)).items.find(x=>x.scenarioId===scenario).visibility,'withdrawn');
 await expect(publicPage(version2),404,'SCENARIO_VERSION_NOT_PUBLIC');
 const saved=await expect(action('actor.fixture.token','savedScenarios',{afterId:null,limit:25}),200);
 assert.deepEqual(saved.items,[{scenarioId:scenario,availability:'unavailable',versionId:null,ordinal:null,title:null,creatorUsername:null,packageBytes:null}]);
 commitFailure=true;await expect(action('actor.fixture.token','removeBookmark',{scenarioId:scenario}),503,'WRITE_RECONCILIATION_REQUIRED');
 assert.deepEqual(await expect(action('actor.fixture.token','savedScenarios',{afterId:null,limit:25}),200),{items:[],next:null});
 await expect(action('actor.fixture.token','removeBookmark',{scenarioId:scenario}),200);
 // Own review withdrawal remains available when the scenario is withdrawn.
 const ownReview=(await expect(action('third.fixture.token','ownReview',{scenarioId:scenario}),200)).review;
 await expect(action('third.fixture.token','writeReview',{requestId:id(),scenarioId:scenario,versionId:ownReview.reviewedVersionId,expectedRevisionId:ownReview.revisionId,body:null}),200);
});
test('review actions and guest read are exact ingress routes, disabled in accounts mode; auth, body and rate limits preserved',async()=>{
 function exchange(url,method,headers,body=[]){
  const req=Object.assign(Readable.from(body,{objectMode:false}),{url,method,rawHeaders:headers,socket:{encrypted:true,remoteAddress:'203.0.113.1'},httpVersion:'1.1',complete:true});
  const res=Object.assign(new EventEmitter(),{destroyed:false,writableEnded:false,headersSent:false,writableFinished:false,writeHead(status,headers){this.status=status;this.headers=headers;this.headersSent=true;},end(body){this.body=body;this.writableEnded=true;this.writableFinished=true;this.emit('finish');}});
  return {req,res};
 }
 const handler=createAlphaNodeReadIngress({origin,handle:service.handle,production:true,contentRead:true}),off=createAlphaNodeReadIngress({origin,handle:()=>assert.fail(),production:true});
 const base=['Host','api.erafield.net'],text=Buffer.from(JSON.stringify({operation:'ownPublications',afterId:null,limit:25})),head=[...base,'Authorization','Bearer creator.fixture.token','Content-Type','application/json','Content-Length',String(text.length)];
 async function run(p,h){await h(p.req,p.res);await reset;return p.res.status;}
 assert.equal(await run(exchange('/v1/workshop/actions','POST',head,[text]),handler),200);
 assert.equal(await run(exchange('/v1/workshop/actions','POST',head,[text]),off),404);
 assert.equal(await run(exchange('/v1/workshop/actions?x=1','POST',head,[text]),handler),400);
 assert.equal(await run(exchange('/v1/workshop/actions','POST',base,[text]),handler),401);
 assert.equal(await run(exchange('/v1/workshop/reviews?scenarioId='+scenario+'&versionId='+version2,'GET',base),off),404);
 assert.equal(await run(exchange('/v1/workshop/reviews?scenarioId='+scenario+'&versionId='+version2,'GET',base),handler),404);
});

test('saved collection trusted client through real SQL handler: dependency revocation, redaction, removal and read uncertainty',async()=>{
 const {createWorkshopLifecycleClient}=await import('../client/workshopLifecycleClient.mjs');
 await reset;await db.close();db=new PGlite(dataDir);await db.waitReady;
 const other=await one("SELECT scenario_id,current_version_id FROM erafield_private.scenarios WHERE scenario_id<>$1 AND visibility='published'",[scenario]);
 assert.ok(other?.current_version_id);
 const key=other.scenario_id,v=other.current_version_id;
 const token='third.fixture.token',account=Object.freeze({accountId:third.accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false}),state=Object.freeze({phase:'verified',account});
 const wire=[];
 const client=createWorkshopLifecycleClient({savedScenarios:true,getAccountState:()=>state,getSession:async()=>({data:{session:{access_token:token}}}),request:async r=>{
  wire.push(r.url);
  // Only the account-session read response is a fixture. All collection
  // and mutation requests run the actual service and restricted SQL bridge.
  if(r.url.endsWith('/v1/me/session'))return Response.json({schemaVersion:1,...account},{headers:{'Cache-Control':'no-store'}});
  const response=await service.handle(r);await reset;return response;
 }});
 const input={operation:'savedScenarios',afterId:null,limit:25};
 assert.equal((await client.action({operation:'bookmark',scenarioId:key,versionId:v,enabled:true})).phase,'accepted');
 let page=await client.action(input);assert.equal(page.phase,'accepted');assert.equal(page.value.items[0].versionId,v);
 ctxOverride={...context(third),accountId:actor.accountId};
 try{assert.deepEqual(await client.action(input),{phase:'session_invalid',code:'SESSION_INVALID'});}finally{ctxOverride=null;}
 current=false;
 try{assert.deepEqual(await client.action(input),{phase:'session_invalid',code:'SESSION_INVALID'});}finally{current=true;}
 commitFailure=true;
 assert.deepEqual(await client.action(input),{phase:'unavailable'});
 await reset;await db.close();db=new PGlite(dataDir);await db.waitReady;
 await as(owner,()=>q('INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,$2,$3)',[asset,'Fixture dependency revoked',h]));
 page=await client.action(input);
 assert.deepEqual(page,{phase:'accepted',value:{items:[{scenarioId:key,availability:'unavailable',versionId:null,ordinal:null,title:null,creatorUsername:null,packageBytes:null}],next:null}});
 assert.deepEqual(await client.action({operation:'bookmark',scenarioId:key,versionId:v,enabled:true}),{phase:'rejected',code:'SCENARIO_VERSION_NOT_PUBLIC'});
 assert.equal((await client.action({operation:'removeBookmark',scenarioId:key})).phase,'accepted');
 assert.deepEqual(await client.action(input),{phase:'accepted',value:{items:[],next:null}});
 assert.ok(wire.every(u=>[origin+'/v1/me/session',origin+'/v1/workshop/actions'].includes(u)));
});
