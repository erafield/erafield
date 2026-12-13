import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
let db,seq=0;
const hash='a'.repeat(64),schema='erafield_private';
const q=(sql,params=[])=>db.query(sql,params);
const one=async(sql,params=[])=>(await q(sql,params)).rows[0];
const deny=(promise,message)=>assert.rejects(promise,e=>e.code==='23514'&&e.message===message);
const account=async()=>(await one('INSERT INTO erafield_private.accounts(username) VALUES ($1) RETURNING account_id',['Classify_'+(++seq)])).account_id;
const draft=async a=>(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES ($1) RETURNING scenario_id',[a])).scenario_id;
const version=async(s,title='Fixture',ordinal=1)=>(await one('INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES ($1,$2,$3,$4,1000) RETURNING version_id',[s,ordinal,title,hash])).version_id;
const stage=(a,s,v,c,t)=>q('SELECT erafield_private.stage_workshop_classification($1,$2,$3,$4::text[],$5::text[])',[a,s,v,c,t]);
async function publish(a,s,v,previous=null){
  const r=(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5) AS id',[a,randomUUID(),s,v,previous])).id;
  await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES ($1,$2,$3,$3,$3)',[s,v,hash]);
  await q('SELECT erafield_private.finalize_publication($1,$2)',[a,r]);
}
async function fixture(title='ClassificationFixture',categories=['historical'],tags=['diplomacy'],published=true){
  const a=await account(),s=await draft(a),v=await version(s,title);
  if(categories!==null)await stage(a,s,v,categories,tags);
  if(published)await publish(a,s,v);
  return {a,s,v};
}
const entry=s=>one('SELECT * FROM erafield_private.workshop_classified_catalogue WHERE scenario_id=$1',[s]);
const search=async(sort='new',term='',category=null,tag=null,limit=50)=>(await q('SELECT * FROM erafield_private.search_workshop($1,$2,$3,$4,$5)',[sort,term,category,tag,limit])).rows;
const bookmark=(a,s,enabled=true)=>q('SELECT erafield_private.set_workshop_bookmark($1,$2,$3)',[a,s,enabled]);
const favorites=async(a,limit=50)=>(await q('SELECT * FROM erafield_private.list_workshop_bookmarks($1,$2)',[a,limit])).rows;
before(async()=>{
  db=new PGlite();
  await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
  const dir=new URL('../database/',import.meta.url);
  for(const name of (await readdir(dir)).filter(n=>/^00[1-8]_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL(name,dir),'utf8'));
  console.log('SQL_ENGINE',(await one('SELECT version() AS version')).version);
});
after(async()=>{if(db)await db.close();});
test('classification staged by owner, sorted canonical arrays, reordered replay is idempotent',async()=>{
  const {a,s,v}=await fixture('CanonicalFixture',['modern-day','alternate-history'],['ww1','cold-war'],false);
  const old=await one('SELECT * FROM erafield_private.workshop_classifications WHERE version_id=$1',[v]);
  assert.deepEqual(old.categories,['alternate-history','modern-day']);assert.deepEqual(old.tags,['cold-war','ww1']);
  await stage(a,s,v,['alternate-history','modern-day'],['cold-war','ww1']);
  assert.deepEqual(await one('SELECT * FROM erafield_private.workshop_classifications WHERE version_id=$1',[v]),old);
  await deny(stage(a,s,v,['historical'],['ww1']),'IMMUTABLE_CLASSIFICATION');
});
test('classification denies foreign creator and cross-scenario version',async()=>{
  const a=await account(),s=await draft(a),v=await version(s),other=await account();
  await deny(stage(other,s,v,['historical'],[]),'CLASSIFICATION_NOT_OWNER_OR_UNAVAILABLE');
  const t=await draft(a);
  await deny(stage(a,t,v,['historical'],[]),'VERSION_NOT_FOUND');
});
test('classification rejects invalid categories, duplicate keys and invalid tag syntax',async()=>{
  const a=await account(),s=await draft(a),v=await version(s);
  for(const c of [['invalid'],[null]])await deny(stage(a,s,v,c,[]),'INVALID_CATEGORY');
  await deny(stage(a,s,v,['historical','historical'],[]),'DUPLICATE_CLASSIFICATION');
  await deny(stage(a,s,v,['historical'],['ww1','ww1']),'DUPLICATE_CLASSIFICATION');
  for(const t of ['A-tag','bad tag','a','a'.repeat(33),'-bad','bad-','bad--tag','a\n','éé',null])await deny(stage(a,s,v,['historical'],[t]),'INVALID_TAG');
  await assert.rejects(stage(a,s,v,[],[]),{code:'23514'});
  await assert.rejects(stage(a,s,v,['historical'],Array.from({length:11},(_,i)=>'tag-'+i)),{code:'23514'});
  await deny(stage(a,s,v,null,[]),'INVALID_CLASSIFICATION_ARRAY');
  await stage(a,s,v,['historical'],[]);
});
test('classification rejects multidimensional and noncanonical array bounds',async()=>{
  const a=await account(),s=await draft(a),v=await version(s);
  for(const arr of ["ARRAY[['historical','modern-day']]::text[]","'[0:0]={historical}'::text[]"]){
    await deny(q('SELECT erafield_private.stage_workshop_classification($1,$2,$3,'+arr+',ARRAY[]::text[])',[a,s,v]),'INVALID_CLASSIFICATION_ARRAY');
  }
});
test('classification cannot be newly added after admission, cannot update or delete existing metadata',async()=>{
  const p=await fixture('UnclassifiedFixture',null,[]);
  await deny(stage(p.a,p.s,p.v,['historical'],[]),'CLASSIFICATION_ALREADY_ADMITTED');
  const t=await fixture();
  await deny(q("UPDATE erafield_private.workshop_classifications SET tags=ARRAY['changed'] WHERE version_id=$1",[t.v]),'IMMUTABLE_CLASSIFICATION');
  await deny(q('DELETE FROM erafield_private.workshop_classifications WHERE version_id=$1',[t.v]),'IMMUTABLE_CLASSIFICATION');
});
test('classification of pending update not visible; new finalized version replaces projection',async()=>{
  const p=await fixture('VersionFixture',['historical'],['ww1']);
  const next=await version(p.s,'VersionFixture Updated',2);
  await stage(p.a,p.s,next,['alternate-history'],['ww2']);
  assert.deepEqual((await entry(p.s)).tags,['ww1']);
  await publish(p.a,p.s,next,p.v);
  const r=await entry(p.s);
  assert.deepEqual(r.categories,['alternate-history']);assert.deepEqual(r.tags,['ww2']);assert.equal(r.version_id,next);
});
test('legacy unclassified publication stays visible; draft and unlisted classification hidden',async()=>{
  const p=await fixture('LegacyFixture',null,[]);
  assert.deepEqual((await entry(p.s)).categories,[]);assert.deepEqual((await entry(p.s)).tags,[]);
  const t=await fixture('HiddenFixture',['historical'],['hidden-tag'],false);
  assert.equal(await entry(t.s),undefined);
  await publish(t.a,t.s,t.v);
  assert.equal((await search('new','','historical','hidden-tag')).length,1);
  await q("UPDATE erafield_private.scenarios SET visibility='unlisted' WHERE scenario_id=$1",[t.s]);
  assert.equal((await search('new','','historical','hidden-tag')).length,0);
});
test('search combines category and exact tag filters and literal tag substring',async()=>{
  const p=await fixture('SearchClass Alpha',['historical','modern-day'],['cold-war','europe']);
  const t=await fixture('SearchClass Beta',['alternate-history'],['cold-war']);
  assert.deepEqual((await search('new','SearchClass','historical','cold-war')).map(r=>r.scenario_id),[p.s]);
  assert.deepEqual((await search('new','COLD-WAR','alternate-history')).map(r=>r.scenario_id),[t.s]);
  assert.equal((await search('new','SearchClass',null,'cold')).length,0);
  assert.equal((await search('new','SearchClass',null,'cold-war',1)).length,1);
  await deny(search('new','','bogus'),'INVALID_CATALOGUE_QUERY');
  await deny(search('new','',null,'bad tag'),'INVALID_CATALOGUE_QUERY');
});
test('classification filters compose with weighted ranking and no-signal exclusion',async()=>{
  const p=await fixture('RankingClass',['fictional'],['space-war']);
  const t=await fixture('RankingClass Other',['historical'],['space-war']);
  const a=await account();
  await q('SELECT erafield_private.set_workshop_rating($1,$2,5)',[a,t.s]);
  assert.equal((await search('top_rated','RankingClass','fictional')).length,0);
  await q('SELECT erafield_private.set_workshop_rating($1,$2,4)',[a,p.s]);
  assert.deepEqual((await search('top_rated','RankingClass','fictional','space-war')).map(r=>r.scenario_id),[p.s]);
});
test('bookmarks private by account, exact replay no timestamp change, removable',async()=>{
  const p=await fixture(),a=await account(),b=await account();
  await bookmark(a,p.s);
  const old=await one('SELECT * FROM erafield_private.workshop_bookmarks WHERE account_id=$1 AND scenario_id=$2',[a,p.s]);
  await bookmark(a,p.s);
  assert.deepEqual(await one('SELECT * FROM erafield_private.workshop_bookmarks WHERE account_id=$1 AND scenario_id=$2',[a,p.s]),old);
  assert.deepEqual((await favorites(a)).map(r=>r.scenario_id),[p.s]);assert.deepEqual(await favorites(b),[]);
  await bookmark(b,p.s,false);assert.equal((await favorites(a)).length,1);
  await bookmark(a,p.s,false);await bookmark(a,p.s,false);assert.deepEqual(await favorites(a),[]);
});
test('bookmark follows stable scenario across updates, unlisting hides and permits owner removal',async()=>{
  const p=await fixture(),a=await account();await bookmark(a,p.s);
  const next=await version(p.s,'New bookmarked version',2);await stage(p.a,p.s,next,['fictional'],[]);
  await publish(p.a,p.s,next,p.v);assert.equal((await favorites(a))[0].version_id,next);
  await q("UPDATE erafield_private.scenarios SET visibility='unlisted' WHERE scenario_id=$1",[p.s]);
  assert.deepEqual(await favorites(a),[]);
  await deny(bookmark(a,p.s),'SCENARIO_NOT_PUBLIC');
  await bookmark(a,p.s,false);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.workshop_bookmarks WHERE account_id=$1',[a])).n,0);
});
test('draft bookmark and inactive account operations denied; query limits',async()=>{
  const p=await fixture('DraftBookmark',['historical'],[],false),a=await account();
  await deny(bookmark(a,p.s),'SCENARIO_NOT_PUBLIC');
  await deny(bookmark(a,p.s,null),'INVALID_BOOKMARK_STATE');
  await deny(favorites(a,51),'INVALID_CATALOGUE_QUERY');
  await q("UPDATE erafield_private.accounts SET status='banned' WHERE account_id=$1",[a]);
  await deny(favorites(a),'ACCOUNT_INACTIVE');await deny(bookmark(a,p.s,false),'ACCOUNT_INACTIVE');
});
test('publishing restrictions deny staging but preserve personal bookmarks',async()=>{
  const p=await fixture(),a=await account(),s=await draft(a),v=await version(s);
  await q("UPDATE erafield_private.accounts SET publishing_restricted_until=clock_timestamp()+interval '1 hour' WHERE account_id=$1",[a]);
  await deny(stage(a,s,v,['historical'],[]),'PUBLISHING_RESTRICTED');
  await bookmark(a,p.s);assert.equal((await favorites(a)).length,1);
});
test('private classification and bookmark tables enforce RLS and no client grants',async()=>{
  const p=await fixture(),a=await account();await bookmark(a,p.s);
  for(const role of ['anon','authenticated','service_role']){
    const r=await one("SELECT has_table_privilege($1,$2,'SELECT') AS read,has_function_privilege($1,$3,'EXECUTE') AS execute",[role,schema+'.workshop_bookmarks',schema+'.list_workshop_bookmarks(uuid,integer)']);
    assert.deepEqual(r,{read:false,execute:false});
  }
  await db.exec('GRANT USAGE ON SCHEMA erafield_private TO authenticated; GRANT SELECT ON erafield_private.workshop_bookmarks TO authenticated; SET ROLE authenticated;');
  try{assert.deepEqual((await q('SELECT * FROM erafield_private.workshop_bookmarks')).rows,[]);}
  finally{await db.exec('RESET ROLE; REVOKE SELECT ON erafield_private.workshop_bookmarks FROM authenticated; REVOKE USAGE ON SCHEMA erafield_private FROM authenticated;');}
});
