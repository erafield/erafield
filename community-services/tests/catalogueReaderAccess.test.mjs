import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {createPostgresPublicCatalogueReadRepository} from '../api/postgresPublicCatalogueReadRepository.mjs';
import {createCommunityReadService} from '../api/communityReadService.mjs';
const role='erafield_catalogue_reader',owner='erafield_migration_owner',h='a'.repeat(64),asset='b'.repeat(64);
let db,repo,handle,actor,scenario,version;
const q=(sql,args=[])=>db.query(sql,args);
const one=async(sql,args=[])=> (await q(sql,args)).rows[0];
const as=async(r,fn)=>{await db.exec('SET ROLE '+r);try{return await fn();}finally{await db.exec('RESET ROLE');}};
const sha=s=>createHash('sha256').update(s).digest('hex');
const get=async path=>{const r=await handle(new Request('https://alpha.invalid'+path));assert.equal(r.status,200);return (await r.json()).items;};
before(async()=>{
 db=new PGlite();
 await db.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE erafield_migration_owner NOLOGIN NOINHERIT NOBYPASSRLS; GRANT erafield_migration_owner TO postgres WITH INHERIT FALSE, SET TRUE; GRANT CREATE ON DATABASE postgres TO erafield_migration_owner; SET ROLE erafield_migration_owner; ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;");
 const dir=new URL('../database/',import.meta.url);
 for(const f of (await readdir(dir)).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL(f,dir),'utf8'));
 await db.exec('RESET ROLE; REVOKE CREATE ON DATABASE postgres FROM erafield_migration_owner;');
 await as(owner,async()=>{
  actor=(await one("INSERT INTO erafield_private.accounts(username) VALUES('Catalogue_QA') RETURNING account_id")).account_id;
  scenario=(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[actor])).scenario_id;
  version=(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,1,'Catalogue QA scenario',$2,1000) RETURNING version_id",[scenario,h])).version_id;
  const r=(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,NULL) AS id',[actor,randomUUID(),scenario,version])).id;
  await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES($1,$2,$3,$3,$3)',[scenario,version,h]);
  await q('SELECT erafield_private.finalize_publication($1,$2)',[actor,r]);
  const subject=(await one("INSERT INTO erafield_private.flag_subjects(subject_key,display_name,subject_kind) VALUES('qa-polity','QA polity','polity') RETURNING subject_id")).subject_id;
  await q("INSERT INTO erafield_private.flag_assets(asset_sha256,image_bytes,media_type,width_px,height_px,validation_sha256,storage_sha256) VALUES($1,2048,'image/png',300,200,$1,$1)",[h]);
  await q("SELECT erafield_private.publish_community_flag($1,$2,$3,$4,'QA flag','historical','national','republic',1900,1950,ARRAY['history','national','fixture'],'QA credit','QA source','QA rights',$4)",[actor,randomUUID(),subject,h]);
 });
 await db.exec(await readFile(new URL('../database/access/catalogue_reader_candidate.sql',import.meta.url),'utf8'));
 repo=createPostgresPublicCatalogueReadRepository({query:(sql,args)=>as(role,()=>q(sql,args))});
 handle=createCommunityReadService(repo);
});
after(async()=>{if(db)await db.close();});
test('guest seam exposes only four metadata reads and hides unbound scenarios',async()=>{
 assert.deepEqual(Object.keys(repo).sort(),['getCreator','listFeatured','searchFlags','searchWorkshop']);
 assert.deepEqual(await get('/v1/workshop'),[]);
 assert.equal((await handle(new Request('https://alpha.invalid/v1/workshop/creator?scenarioId='+scenario+'&versionId='+version))).status,404);
 assert.deepEqual(await get('/v1/workshop/featured'),[]);
 const flags=await get('/v1/flags');assert.equal(flags.length,1);assert.equal(flags[0].title,'QA flag');assert.equal(flags[0].creatorId,actor);assert.equal(Object.hasOwn(flags[0],'storageSha256'),false);
});
test('catalogue role cannot read underlying private relations, legacy catalogue, sequences, functions or mutate',async()=>{
 await as(role,async()=>{
  for(const sql of ['SELECT * FROM erafield_private.accounts','SELECT * FROM erafield_private.identity_bindings','SELECT * FROM erafield_private.cloud_revisions','SELECT * FROM erafield_private.workshop_catalogue','SELECT * FROM erafield_private.workshop_bookmarks','SELECT * FROM erafield_private.scenario_dependency_bindings','SELECT * FROM erafield_private.staff_discord_observations_sequence_no_seq',"SELECT erafield_private.list_distributable_workshop_bookmarks('"+actor+"',24)","UPDATE erafield_private.accounts SET username='QA_OTHER'","CREATE TABLE erafield_private.qa_escape(id int)"]){
   await assert.rejects(q(sql),{code:'42501'},sql);
  }
  await assert.rejects(q("SELECT * FROM erafield_private.search_distributable_workshop('new','',NULL,NULL,51)"),{code:'23514'});
 });
});
test('positive dependency-bound projection, then immediate suppression after revocation',async()=>{
 await as(owner,async()=>{
  // Deliberately synthetic projection fixture. No claim of file admission or rights.
  const profile=JSON.stringify({schema:'erafield-runtime-default-profile/1',target:'desktop-nondefault-import'}),plan='{}';
  await q('INSERT INTO erafield_private.runtime_default_profiles(profile_sha256,profile_json) VALUES($1,$2)',[sha(profile),profile]);
  await q("INSERT INTO erafield_private.scenario_dependency_assets(asset_sha256,asset_kind,asset_bytes,technical_sha256,policy_sha256,storage_sha256) VALUES($1,'tiled-map',1000,$2,$2,$2)",[asset,h]);
  await q('INSERT INTO erafield_private.scenario_dependency_bindings(scenario_id,version_id,owner_id,profile_sha256,package_sha256,package_bytes,plan_sha256,plan_json,asset_digests) VALUES($1,$2,$3,$4,$5,1000,$6,$7,ARRAY[$8]::text[])',[scenario,version,actor,sha(profile),h,sha(plan),plan,asset]);
 });
 const rows=await get('/v1/workshop');assert.equal(rows.length,1);assert.equal(rows[0].scenarioId,scenario);assert.equal(rows[0].versionId,version);assert.equal(Object.hasOwn(rows[0],'planJson'),false);
 const creatorUrl='https://alpha.invalid/v1/workshop/creator?scenarioId='+scenario+'&versionId='+version;
 const response=await handle(new Request(creatorUrl));assert.equal(response.status,200);assert.deepEqual(await response.json(),{schemaVersion:1,scenarioId:scenario,versionId:version,creatorUsername:'Catalogue_QA',scenarioCount:1,ratingCount:0,scenarioDownloadSignals:0,items:rows});
 assert.equal((await handle(new Request(creatorUrl+'&creatorId='+actor))).status,400);
 assert.equal((await handle(new Request('https://alpha.invalid/v1/workshop/creator?scenarioId='+scenario+'&versionId='+randomUUID()))).status,404);
 await as(owner,async()=>{
  const other=(await one("INSERT INTO erafield_private.accounts(username) VALUES('Other_Creator') RETURNING account_id")).account_id;
  async function publish(who,title,bound){
   const s=(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[who])).scenario_id;
   const v=(await one('INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,1,$2,$3,1000) RETURNING version_id',[s,title,h])).version_id;
   const r=(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,NULL) AS id',[who,randomUUID(),s,v])).id;
   await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES($1,$2,$3,$3,$3)',[s,v,h]);
   await q('SELECT erafield_private.finalize_publication($1,$2)',[who,r]);
   if(bound)await q('INSERT INTO erafield_private.scenario_dependency_bindings(scenario_id,version_id,owner_id,profile_sha256,package_sha256,package_bytes,plan_sha256,plan_json,asset_digests) SELECT $1,$2,$3,profile_sha256,package_sha256,package_bytes,plan_sha256,plan_json,asset_digests FROM erafield_private.scenario_dependency_bindings WHERE version_id=$4',[s,v,who,version]);
   return {s,v};
  }
  const visible=await publish(actor,'Second visible fixture',true);
  const hidden=await publish(actor,'Unbound fixture',false);
  await publish(other,'Different creator fixture',true);
  for(const [s,v] of [[scenario,version],[visible.s,visible.v],[hidden.s,hidden.v]]){
   await q('SELECT erafield_private.set_workshop_rating($1,$2,4)',[other,s]);
   await q('SELECT erafield_private.record_workshop_download($1,$2,$3,$4)',[other,s,v,randomUUID()]);
  }
 });
 const multiple=await (await handle(new Request(creatorUrl))).json();
 assert.equal(multiple.scenarioCount,2);assert.equal(multiple.ratingCount,2);assert.equal(multiple.scenarioDownloadSignals,2);
 assert.equal(multiple.items.length,2);assert.ok(multiple.items.every(x=>x.creatorId===actor));
 assert.ok(multiple.items.some(x=>x.title==='Second visible fixture'));
 assert.ok(!JSON.stringify(multiple).includes('Unbound fixture'));
 await as(owner,()=>q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA hold',$2)",[asset,h]));
 assert.deepEqual(await get('/v1/workshop'),[]);
 assert.equal((await handle(new Request(creatorUrl))).status,404);
});
test('client roles retain no private schema access and no membership',async()=>{
 for(const r of ['anon','authenticated','service_role']){
  assert.deepEqual(await one("SELECT has_schema_privilege($1,'erafield_private','USAGE') AS usage,pg_has_role($1,'erafield_catalogue_reader','MEMBER') AS member",[r]),{usage:false,member:false});
 }
});
test('candidate rejects duplicate install without changing role grants',async()=>{
 await assert.rejects(db.exec(await readFile(new URL('../database/access/catalogue_reader_candidate.sql',import.meta.url),'utf8')),/Catalogue role already exists/);
 await db.exec('ROLLBACK;');
 assert.equal((await get('/v1/flags')).length,1);
});
