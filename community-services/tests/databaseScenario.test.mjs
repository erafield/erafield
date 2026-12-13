import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
let db,owner,other;
const schema='erafield_private', hash='a'.repeat(64);
const q=(sql,params=[])=>db.query(sql,params);
const reject=(sql,params,code,message)=>assert.rejects(q(sql,params),e=>e.code===code&&(!message||e.message===message));
const fk=(sql,params,constraint)=>assert.rejects(q(sql,params),e=>['23001','23503'].includes(e.code)&&(!constraint||e.constraint===constraint));
async function account(name){return (await q('INSERT INTO erafield_private.accounts(username) VALUES ($1) RETURNING account_id',[name])).rows[0].account_id;}
async function scenario(id=owner){return (await q('INSERT INTO erafield_private.scenarios(owner_id) VALUES ($1) RETURNING scenario_id',[id])).rows[0].scenario_id;}
async function version(id,ordinal=1,bytes=1000){return (await q("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES ($1,$2,'Synthetic fixture',$3,$4) RETURNING *",[id,ordinal,hash,bytes])).rows[0];}
// Migration-owner fixture only; these strings are NOT real validation receipts.
async function admit(v){await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES ($1,$2,$3,$3,$3)',[v.scenario_id,v.version_id,hash]);}
const publish=(actor,s,v,expected=null)=>q('SELECT erafield_private.advance_scenario_publication($1,$2,$3,$4) AS id',[actor,s,v,expected]);
const denyPublish=(actor,s,v,expected,message)=>assert.rejects(publish(actor,s,v,expected),e=>e.code==='23514'&&e.message===message);
const state=async s=>(await q('SELECT visibility,current_version_id FROM erafield_private.scenarios WHERE scenario_id=$1',[s])).rows[0];
before(async()=>{
  db=new PGlite();
  await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
  for(const name of ['001_identity.sql','002_scenario_versions.sql'])await db.exec(await readFile(new URL('../database/'+name,import.meta.url),'utf8'));
  owner=await account('Scenario_Owner');other=await account('Other_Creator');
  console.log('SQL_ENGINE',(await q('SELECT version() AS version')).rows[0].version);
});
after(async()=>{if(db)await db.close();});
test('new scenario draft belongs to existing immutable account',async()=>{
  const s=await scenario();assert.deepEqual(await state(s),{visibility:'draft',current_version_id:null});
  await fk('INSERT INTO erafield_private.scenarios(owner_id) VALUES ($1)',['10000000-0000-4000-8000-000000000001']);
  await reject("INSERT INTO erafield_private.scenarios(owner_id,visibility) VALUES ($1,'published')",[owner],'23514','SCENARIO_MUST_START_DRAFT');
  await reject('UPDATE erafield_private.scenarios SET owner_id=$1 WHERE scenario_id=$2',[other,s],'23514','IMMUTABLE_SCENARIO_IDENTITY');
  await reject('DELETE FROM erafield_private.scenarios WHERE scenario_id=$1',[s],'23514','SCENARIO_RETENTION_REQUIRED');
});
test('version size bound is exact decimal 50 MB and package key is derived',async()=>{
  const s=await scenario(),v=await version(s,1,50_000_000);
  assert.equal(v.package_bytes,50_000_000);
  assert.equal(v.object_key,'scenario-packages/'+s+'/'+v.version_id+'/package.zip');
  await assert.rejects(version(s,2,50_000_001),{code:'23514'});
  await assert.rejects(version(s,2,0),{code:'23514'});
});
test('version ordinals unique per scenario and positive, checksum canonical',async()=>{
  const s=await scenario();await version(s);
  await assert.rejects(version(s),{code:'23505'});
  await assert.rejects(version(s,0),{code:'23514'});
  await reject("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES ($1,2,'Title',$2,1)",[s,'A'.repeat(64)],'23514');
  await reject("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES ($1,2,' ',$2,1)",[s,hash],'23514');
});
test('version metadata, storage key and existing version deletion are protected',async()=>{
  const s=await scenario(),v=await version(s);
  for(const change of ["title='Altered'","ordinal=2","package_bytes=20","package_sha256='"+'b'.repeat(64)+"'"]){
    await reject('UPDATE erafield_private.scenario_versions SET '+change+' WHERE version_id=$1',[v.version_id],'23514','IMMUTABLE_SCENARIO_VERSION');
  }
  await reject('DELETE FROM erafield_private.scenario_versions WHERE version_id=$1',[v.version_id],'23514','IMMUTABLE_SCENARIO_VERSION');
});
test('unadmitted version cannot become current by procedure or direct pointer',async()=>{
  const s=await scenario(),v=await version(s);
  await denyPublish(owner,s,v.version_id,null,'VERSION_NOT_ADMITTED');
  await fk("UPDATE erafield_private.scenarios SET visibility='published',current_version_id=$1 WHERE scenario_id=$2",[v.version_id,s],'scenario_current_admitted');
  assert.deepEqual(await state(s),{visibility:'draft',current_version_id:null});
});
test('admission must bind to actual same-scenario version and has immutable evidence',async()=>{
  const s=await scenario(),t=await scenario(),v=await version(s);
  await fk('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES ($1,$2,$3,$3,$3)',[t,v.version_id,hash]);
  await admit(v);
  await assert.rejects(admit(v),{code:'23505'});
  await reject('UPDATE erafield_private.scenario_admissions SET policy_receipt_sha256=$1 WHERE version_id=$2',['b'.repeat(64),v.version_id],'23514','IMMUTABLE_ADMISSION_RECEIPT');
  await reject('DELETE FROM erafield_private.scenario_admissions WHERE version_id=$1',[v.version_id],'23514','IMMUTABLE_ADMISSION_RECEIPT');
});
test('admitted synthetic fixture can advance draft pointer only under owner',async()=>{
  const s=await scenario(),v=await version(s);await admit(v);
  await denyPublish(other,s,v.version_id,null,'NOT_OWNER');
  assert.equal((await publish(owner,s,v.version_id)).rows[0].id,v.version_id);
  assert.deepEqual(await state(s),{visibility:'published',current_version_id:v.version_id});
});
test('cross-scenario admitted version cannot be published',async()=>{
  const s=await scenario(),t=await scenario(),v=await version(t);await admit(v);
  await denyPublish(owner,s,v.version_id,null,'VERSION_NOT_ADMITTED');
  await fk("UPDATE erafield_private.scenarios SET visibility='published',current_version_id=$1 WHERE scenario_id=$2",[v.version_id,s],'scenario_current_admitted');
});
test('failed or stale update preserves previously published version',async()=>{
  const s=await scenario(),v=await version(s),next=await version(s,2);await admit(v);await publish(owner,s,v.version_id);
  await denyPublish(owner,s,next.version_id,v.version_id,'VERSION_NOT_ADMITTED');await admit(next);
  await denyPublish(owner,s,next.version_id,null,'STALE_PUBLICATION_POINTER');
  assert.equal((await state(s)).current_version_id,v.version_id);
  await publish(owner,s,next.version_id,v.version_id);
  assert.equal((await state(s)).current_version_id,next.version_id);
  assert.equal((await q('SELECT count(*)::int AS n FROM erafield_private.scenario_versions WHERE scenario_id=$1',[s])).rows[0].n,2);
});
test('previous version cannot replace newer version or be silently deleted',async()=>{
  const s=await scenario(),v=await version(s),next=await version(s,2);await admit(v);await admit(next);
  await publish(owner,s,next.version_id);
  await denyPublish(owner,s,v.version_id,next.version_id,'NONFORWARD_VERSION_TRANSITION');
  await reject('UPDATE erafield_private.scenarios SET current_version_id=$1 WHERE scenario_id=$2',[v.version_id,s],'23514','NONFORWARD_VERSION_TRANSITION');
  assert.equal((await state(s)).current_version_id,next.version_id);
});
test('restricted or banned account cannot advance publication',async()=>{
  const a=await account('Restricted_Owner'),s=await scenario(a),v=await version(s);await admit(v);
  await q("UPDATE erafield_private.accounts SET publishing_restricted_until=clock_timestamp()+interval '1 hour' WHERE account_id=$1",[a]);
  await denyPublish(a,s,v.version_id,null,'PUBLISHING_RESTRICTED');
  await q("UPDATE erafield_private.accounts SET publishing_restricted_until=clock_timestamp()-interval '1 hour' WHERE account_id=$1",[a]);
  await q("UPDATE erafield_private.accounts SET status='banned' WHERE account_id=$1",[a]);
  await denyPublish(a,s,v.version_id,null,'ACCOUNT_INACTIVE');
  assert.deepEqual(await state(s),{visibility:'draft',current_version_id:null});
  await q("UPDATE erafield_private.accounts SET status='active' WHERE account_id=$1",[a]);
  await publish(a,s,v.version_id);
});
test('withdrawn and unlisted scenarios retain pointer and cannot silently republish',async()=>{
  for(const visibility of ['withdrawn','unlisted']){
    const s=await scenario(),v=await version(s),next=await version(s,2);await admit(v);await admit(next);await publish(owner,s,v.version_id);
    await q('UPDATE erafield_private.scenarios SET visibility=$1 WHERE scenario_id=$2',[visibility,s]);
    assert.deepEqual(await state(s),{visibility,current_version_id:v.version_id});
    await denyPublish(owner,s,next.version_id,v.version_id,'SCENARIO_NOT_PUBLISHABLE');
    await reject("UPDATE erafield_private.scenarios SET visibility='published' WHERE scenario_id=$1",[s],'23514','SCENARIO_REPUBLICATION_UNIMPLEMENTED');
  }
});
test('publication pointer and visibility are consistent',async()=>{
  const s=await scenario(),v=await version(s);await admit(v);
  await reject('UPDATE erafield_private.scenarios SET current_version_id=$1 WHERE scenario_id=$2',[v.version_id,s],'23514');
  await reject("UPDATE erafield_private.scenarios SET visibility='published' WHERE scenario_id=$1",[s],'23514');
  await publish(owner,s,v.version_id);
  await reject("UPDATE erafield_private.scenarios SET visibility='draft',current_version_id=NULL WHERE scenario_id=$1",[s],'23514','SCENARIO_CANNOT_RETURN_TO_DRAFT');
});
test('failed transaction rolls back staging and admission together',async()=>{
  const s=await scenario();
  await assert.rejects(db.transaction(async tx=>{
    const v=(await tx.query("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES ($1,1,'Fixture',$2,100) RETURNING version_id",[s,hash])).rows[0];
    await tx.query('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES ($1,$2,$3,$3,$3)',[s,v.version_id,hash]);
    throw new Error('fixture rollback');
  }),/fixture rollback/);
  assert.equal((await q('SELECT count(*)::int AS n FROM erafield_private.scenario_versions WHERE scenario_id=$1',[s])).rows[0].n,0);
});
test('all new tables RLS enabled, no direct client grants or publication execute',async()=>{
  const r=await q("SELECT relname,relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relname IN ('scenarios','scenario_versions','scenario_admissions') ORDER BY relname",[schema]);
  assert.equal(r.rows.length,3);assert.ok(r.rows.every(x=>x.relrowsecurity));
  for(const role of ['anon','authenticated','service_role']){
    const v=(await q("SELECT has_schema_privilege($1,$2,'USAGE') AS usage,has_table_privilege($1,$3,'SELECT') AS read,has_function_privilege($1,$4,'EXECUTE') AS execute",[role,schema,schema+'.scenario_versions',schema+'.advance_scenario_publication(uuid,uuid,uuid,uuid)'])).rows[0];
    assert.deepEqual(v,{usage:false,read:false,execute:false});
    await db.exec('SET ROLE '+role);
    try{await reject('SELECT * FROM erafield_private.scenario_admissions',[],'42501');await reject('SELECT erafield_private.advance_scenario_publication($1,$2,$3,$4)',[owner,owner,owner,null],'42501');}
    finally{await db.exec('RESET ROLE');}
  }
});

test('draft cannot skip directly to withdrawn or unlisted state',async()=>{
  const s=await scenario(),v=await version(s);await admit(v);
  for(const visibility of ['withdrawn','unlisted'])await reject('UPDATE erafield_private.scenarios SET visibility=$1,current_version_id=$2 WHERE scenario_id=$3',[visibility,v.version_id,s],'23514','DRAFT_MUST_BE_PUBLISHED_FIRST');
  assert.deepEqual(await state(s),{visibility:'draft',current_version_id:null});
});
test('client roles cannot forge admissions or mutate catalogue pointers',async()=>{
  const s=await scenario(),v=await version(s);
  for(const role of ['anon','authenticated','service_role']){
    await db.exec('SET ROLE '+role);
    try{
      await reject('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES ($1,$2,$3,$3,$3)',[s,v.version_id,hash],'42501');
      await reject("UPDATE erafield_private.scenarios SET visibility='published',current_version_id=$1 WHERE scenario_id=$2",[v.version_id,s],'42501');
    }finally{await db.exec('RESET ROLE');}
  }
  assert.deepEqual(await state(s),{visibility:'draft',current_version_id:null});
});
test('ordinary role with accidental table privileges still cannot create admission or see drafts',async()=>{
  const s=await scenario(),v=await version(s);
  await db.exec('GRANT USAGE ON SCHEMA erafield_private TO authenticated; GRANT SELECT ON erafield_private.scenarios TO authenticated; GRANT INSERT ON erafield_private.scenario_admissions TO authenticated; SET ROLE authenticated;');
  try{
    assert.deepEqual((await q('SELECT scenario_id FROM erafield_private.scenarios')).rows,[]);
    await reject('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES ($1,$2,$3,$3,$3)',[s,v.version_id,hash],'42501');
  }finally{await db.exec('RESET ROLE; REVOKE SELECT ON erafield_private.scenarios FROM authenticated; REVOKE INSERT ON erafield_private.scenario_admissions FROM authenticated; REVOKE USAGE ON SCHEMA erafield_private FROM authenticated;');}
  assert.deepEqual(await state(s),{visibility:'draft',current_version_id:null});
});
