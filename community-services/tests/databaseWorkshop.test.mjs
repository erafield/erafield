import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
let db,seq=0;
const hash='a'.repeat(64);
const q=(sql,params=[])=>db.query(sql,params);
const one=async(sql,params=[])=>(await q(sql,params)).rows[0];
const deny=(promise,message)=>assert.rejects(promise,e=>e.code==='23514'&&e.message===message);
const account=async()=>(await one('INSERT INTO erafield_private.accounts(username) VALUES ($1) RETURNING account_id',['Workshop_'+(++seq)])).account_id;
const draft=async a=>(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES ($1) RETURNING scenario_id',[a])).scenario_id;
async function publish(a,s,title,ordinal=1,previous=null){
  const v=(await one('INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES ($1,$2,$3,$4,1000) RETURNING version_id',[s,ordinal,title,hash])).version_id;
  const r=(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5) AS id',[a,randomUUID(),s,v,previous])).id;
  await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES ($1,$2,$3,$3,$3)',[s,v,hash]);
  await q('SELECT erafield_private.finalize_publication($1,$2)',[a,r]);return v;
}
async function published(title='Fixture'){
  const a=await account(),s=await draft(a),v=await publish(a,s,title);return {a,s,v};
}
const rate=(a,s,n)=>q('SELECT erafield_private.set_workshop_rating($1,$2,$3)',[a,s,n]);
const signal=(a,s,v,key=randomUUID())=>q('SELECT erafield_private.record_workshop_download($1,$2,$3,$4)',[a,s,v,key]);
const entry=s=>one('SELECT * FROM erafield_private.workshop_catalogue WHERE scenario_id=$1',[s]);
const list=async(sort,search='',limit=50)=>(await q('SELECT * FROM erafield_private.list_workshop($1,$2,$3)',[sort,search,limit])).rows;
before(async()=>{
  db=new PGlite();
  await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
  for(const name of ['001_identity.sql','002_scenario_versions.sql','003_publication_reservations.sql','004_cloud_revisions.sql','005_cloud_resolution_reclamation.sql','006_cloud_retention_snapshot.sql','007_workshop_discovery.sql'])await db.exec(await readFile(new URL('../database/'+name,import.meta.url),'utf8'));
  console.log('SQL_ENGINE',(await one('SELECT version() AS version')).version);
});
after(async()=>{if(db)await db.close();});
test('catalogue excludes drafts and unlisted/withdrawn publications',async()=>{
  const a=await account(),s=await draft(a);
  assert.equal(await entry(s),undefined);
  for(const visibility of ['withdrawn','unlisted']){
    const p=await published();assert.ok(await entry(p.s));
    await q('UPDATE erafield_private.scenarios SET visibility=$1 WHERE scenario_id=$2',[visibility,p.s]);
    assert.equal(await entry(p.s),undefined);
  }
});
test('catalogue requires actual finalized publication ledger, not merely pointer',async()=>{
  const a=await account(),s=await draft(a);
  const v=(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES ($1,1,'Unledgered',$2,1000) RETURNING version_id",[s,hash])).version_id;
  await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES ($1,$2,$3,$3,$3)',[s,v,hash]);
  await q("UPDATE erafield_private.scenarios SET visibility='published',current_version_id=$1 WHERE scenario_id=$2",[v,s]);
  assert.equal(await entry(s),undefined);
});
test('public projection contains only allowed columns and no receipt or object key',async()=>{
  const p=await published(),r=await entry(p.s);
  assert.deepEqual(Object.keys(r).sort(),['scenario_id','owner_id','creator_username','version_id','ordinal','title','package_bytes','first_published_at','updated_at','rating_count','average_rating','weighted_rating','verified_download_accounts','trending_download_accounts'].sort());
  assert.equal(r.average_rating,null);assert.equal(Number(r.rating_count),0);
});
test('one editable rating per account per scenario, identical replay no timestamp change',async()=>{
  const p=await published(),a=await account();await rate(a,p.s,5);
  const first=await one('SELECT * FROM erafield_private.workshop_ratings WHERE scenario_id=$1 AND account_id=$2',[p.s,a]);
  await rate(a,p.s,5);assert.deepEqual(await one('SELECT * FROM erafield_private.workshop_ratings WHERE scenario_id=$1 AND account_id=$2',[p.s,a]),first);
  await rate(a,p.s,2);const r=await entry(p.s);
  assert.equal(Number(r.rating_count),1);assert.equal(Number(r.average_rating),2);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.workshop_ratings WHERE scenario_id=$1',[p.s])).n,1);
});
test('rating range, self rating, draft and inactive account denied',async()=>{
  const p=await published(),a=await account(),s=await draft(p.a);
  for(const n of [0,6,null])await deny(rate(a,p.s,n),'INVALID_RATING');
  await deny(rate(p.a,p.s,5),'SELF_RATING_DENIED');
  await deny(rate(a,s,5),'SCENARIO_NOT_PUBLIC');
  await q("UPDATE erafield_private.accounts SET status='banned' WHERE account_id=$1",[a]);
  await deny(rate(a,p.s,5),'ACCOUNT_INACTIVE');
});
test('ratings belong to scenario, persist through version updates',async()=>{
  const p=await published('Original'),a=await account();await rate(a,p.s,4);
  const before=await entry(p.s),v=await publish(p.a,p.s,'Updated',2,p.v),after=await entry(p.s);
  assert.equal(after.version_id,v);assert.equal(after.title,'Updated');
  assert.equal(Number(after.rating_count),1);assert.equal(Number(after.average_rating),4);
  assert.deepEqual(after.first_published_at,before.first_published_at);
  assert.ok(new Date(after.updated_at)>=new Date(before.updated_at));
});
test('weighted ranking favors substantial high-rated sample over lone perfect rating',async()=>{
  const p=await published('RankFixture Single'),t=await published('RankFixture Established');
  await rate(await account(),p.s,5);
  for(let i=0;i<8;i++)await rate(await account(),t.s,4);
  const rows=await list('top_rated','RankFixture');
  assert.deepEqual(rows.map(r=>r.scenario_id),[t.s,p.s]);
  assert.ok(Math.abs(Number(rows[0].weighted_rating)-67/18)<1e-10);
  assert.ok(Math.abs(Number(rows[1].weighted_rating)-40/11)<1e-10);
});
test('unrated scenarios omitted from top-rated, active account status filters signals',async()=>{
  const p=await published('StatusFixture'),a=await account();
  assert.equal((await list('top_rated','StatusFixture')).length,0);
  await rate(a,p.s,4);await signal(a,p.s,p.v);
  assert.equal((await list('top_rated','StatusFixture')).length,1);
  await q("UPDATE erafield_private.accounts SET status='disabled' WHERE account_id=$1",[a]);
  const r=await entry(p.s);assert.equal(Number(r.rating_count),0);assert.equal(Number(r.verified_download_accounts),0);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.workshop_ratings WHERE scenario_id=$1',[p.s])).n,1);
});
test('exact receipt replay and repeated delivery from same account do not inflate unique signals',async()=>{
  const p=await published(),a=await account(),key=randomUUID();
  await signal(a,p.s,p.v,key);
  const first=await one('SELECT * FROM erafield_private.workshop_download_receipts WHERE receipt_id=$1',[key]);
  await signal(a,p.s,p.v,key);
  assert.deepEqual(await one('SELECT * FROM erafield_private.workshop_download_receipts WHERE receipt_id=$1',[key]),first);
  await signal(a,p.s,p.v);await signal(await account(),p.s,p.v);
  const r=await entry(p.s);
  assert.equal(Number(r.verified_download_accounts),2);assert.equal(Number(r.trending_download_accounts),2);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.workshop_download_receipts WHERE scenario_id=$1',[p.s])).n,3);
});
test('download signal denies altered replay, self, wrong version and inactive account',async()=>{
  const p=await published(),a=await account(),b=await account(),key=randomUUID();
  await signal(a,p.s,p.v,key);await deny(signal(b,p.s,p.v,key),'IDEMPOTENCY_CONFLICT');
  await deny(signal(p.a,p.s,p.v),'SELF_DOWNLOAD_SIGNAL_DENIED');
  await deny(signal(a,p.s,randomUUID()),'SCENARIO_VERSION_NOT_PUBLIC');
  await q("UPDATE erafield_private.accounts SET status='banned' WHERE account_id=$1",[a]);
  await deny(signal(a,p.s,p.v),'ACCOUNT_INACTIVE');
});
test('download signals deduplicate across scenario versions',async()=>{
  const p=await published(),a=await account();await signal(a,p.s,p.v);
  const v=await publish(p.a,p.s,'New version',2,p.v);
  await deny(signal(a,p.s,p.v),'SCENARIO_VERSION_NOT_PUBLIC');
  await signal(a,p.s,v);assert.equal(Number((await entry(p.s)).verified_download_accounts),1);
});
test('trending is rolling 30 days, old deliveries do not count as recent',async()=>{
  const p=await published('TrendFixture Old'),t=await published('TrendFixture Recent'),a=await account(),b=await account(),key=randomUUID();
  await signal(a,p.s,p.v,key);await signal(b,p.s,p.v);
  // Disposable fixture only, not a production bypass.
  await db.exec('ALTER TABLE erafield_private.workshop_download_receipts DISABLE TRIGGER workshop_download_immutable');
  try{await q("UPDATE erafield_private.workshop_download_receipts SET recorded_at=clock_timestamp()-interval '721 hours' WHERE scenario_id=$1",[p.s]);}
  finally{await db.exec('ALTER TABLE erafield_private.workshop_download_receipts ENABLE TRIGGER workshop_download_immutable');}
  await signal(a,p.s,p.v,key); // exact old retry cannot refresh the window
  await signal(a,t.s,t.v);
  assert.equal(Number((await entry(p.s)).trending_download_accounts),0);
  assert.deepEqual((await list('trending','TrendFixture')).map(r=>r.scenario_id),[t.s]);
  assert.deepEqual((await list('most_downloaded','TrendFixture')).map(r=>r.scenario_id),[p.s,t.s]);
});
test('new and updated chronology use publication events, not staged creation time',async()=>{
  const p=await published('ChronologyFixture One'),t=await published('ChronologyFixture Two');
  await publish(p.a,p.s,'ChronologyFixture Updated',2,p.v);
  assert.deepEqual((await list('new','ChronologyFixture')).map(r=>r.scenario_id),[t.s,p.s]);
  assert.deepEqual((await list('updated','ChronologyFixture')).map(r=>r.scenario_id),[p.s,t.s]);
});
test('search literal and case-insensitive, limits bounded',async()=>{
  const p=await published('SearchFixture 100%'),t=await published('SearchFixture ordinary');
  assert.deepEqual((await list('new','searchfixture 100%')).map(r=>r.scenario_id),[p.s]);
  assert.deepEqual((await list('new','SearchFixture _')).map(r=>r.scenario_id),[]);
  assert.equal((await list('new','SearchFixture',1)).length,1);
  await deny(list('invalid'),'INVALID_CATALOGUE_QUERY');
  await deny(list('new','x'.repeat(129)),'INVALID_CATALOGUE_QUERY');
  await deny(list('new','',51),'INVALID_CATALOGUE_QUERY');
});
test('unlisting hides ratings and downloads and denies new writes',async()=>{
  const p=await published(),a=await account();await rate(a,p.s,5);await signal(a,p.s,p.v);
  await q("UPDATE erafield_private.scenarios SET visibility='unlisted' WHERE scenario_id=$1",[p.s]);
  assert.equal(await entry(p.s),undefined);
  await deny(rate(a,p.s,1),'SCENARIO_NOT_PUBLIC');await deny(signal(a,p.s,p.v),'SCENARIO_VERSION_NOT_PUBLIC');
});
test('no client or service role can query private views or write signals',async()=>{
  for(const role of ['anon','authenticated','service_role']){
    const r=await one("SELECT has_table_privilege($1,'erafield_private.workshop_catalogue','SELECT') AS read,has_table_privilege($1,'erafield_private.workshop_ratings','INSERT') AS write,has_function_privilege($1,'erafield_private.list_workshop(text,text,integer)','EXECUTE') AS execute",[role]);
    assert.deepEqual(r,{read:false,write:false,execute:false});
  }
});
