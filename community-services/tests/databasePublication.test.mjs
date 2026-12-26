import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
let db,seq=0;
const hash='a'.repeat(64), schema='erafield_private';
const q=(sql,params=[])=>db.query(sql,params);
const one=async(sql,params=[])=>(await q(sql,params)).rows[0];
const denied=(promise,message)=>assert.rejects(promise,e=>e.code==='23514'&&e.message===message);
const account=async()=> (await one('INSERT INTO erafield_private.accounts(username) VALUES ($1) RETURNING account_id',['Publish_'+(++seq)])).account_id;
const scenario=async owner=>(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES ($1) RETURNING scenario_id',[owner])).scenario_id;
const version=async(s,ordinal=1,bytes=1000)=>(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES ($1,$2,'Fixture',$3,$4) RETURNING version_id",[s,ordinal,hash,bytes])).version_id;
const reserve=async(a,s,v,expected=null,key=randomUUID())=>(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5) AS id',[a,key,s,v,expected])).id;
const finalize=async(a,r)=>(await one('SELECT erafield_private.finalize_publication($1,$2) AS id',[a,r])).id;
const cancel=(a,r)=>q('SELECT erafield_private.cancel_publication($1,$2)',[a,r]);
const admit=(s,v)=>q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES ($1,$2,$3,$3,$3)',[s,v,hash]);
const ledger=r=>one('SELECT * FROM erafield_private.publication_reservations WHERE reservation_id=$1',[r]);
const state=s=>one('SELECT visibility,current_version_id FROM erafield_private.scenarios WHERE scenario_id=$1',[s]);
const count=async(a,kind)=>(await one('SELECT count(*)::int AS n FROM erafield_private.publication_reservations WHERE owner_id=$1 AND kind=$2 AND finalized_at IS NOT NULL',[a,kind])).n;
async function draft(a,bytes=1000){const s=await scenario(a),v=await version(s,1,bytes);return {s,v};}
async function publishNew(a){const {s,v}=await draft(a),r=await reserve(a,s,v);await admit(s,v);await finalize(a,r);return {s,v,r};}
// Disposable owner-only clock fixture. NEVER disable this trigger in production.
async function age(r,hours){
  await db.exec('ALTER TABLE erafield_private.publication_reservations DISABLE TRIGGER publication_reservation_guard');
  try{await q("UPDATE erafield_private.publication_reservations SET reserved_at=reserved_at-$2*interval '1 hour',expires_at=expires_at-$2*interval '1 hour',finalized_at=finalized_at-$2*interval '1 hour' WHERE reservation_id=$1",[r,hours]);}
  finally{await db.exec('ALTER TABLE erafield_private.publication_reservations ENABLE TRIGGER publication_reservation_guard');}
}
before(async()=>{
  db=new PGlite();
  await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
  for(const name of ['001_identity.sql','002_scenario_versions.sql','003_publication_reservations.sql'])await db.exec(await readFile(new URL('../database/'+name,import.meta.url),'utf8'));
  console.log('SQL_ENGINE',(await one('SELECT version() AS version')).version);
});
after(async()=>{if(db)await db.close();});
test('policy defaults match owner limits and cannot exceed hard ceilings',async()=>{
  assert.deepEqual(await one('SELECT max_published,max_new_24h,max_updates_24h,max_package_bytes FROM erafield_private.publication_policy'),{max_published:50,max_new_24h:5,max_updates_24h:10,max_package_bytes:50_000_000});
  for(const expr of ['max_published=51','max_new_24h=6','max_updates_24h=11','max_package_bytes=50000001','max_new_24h=0'])await assert.rejects(q('UPDATE erafield_private.publication_policy SET '+expr),{code:'23514'});
});
test('reservation retry is idempotent and changed payload conflicts',async()=>{
  const a=await account(),{s,v}=await draft(a),key=randomUUID(),r=await reserve(a,s,v,null,key);
  assert.equal(await reserve(a,s,v,null,key),r);
  const next=await version(s,2);
  await denied(reserve(a,s,next,null,key),'IDEMPOTENCY_CONFLICT');
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.publication_reservations WHERE owner_id=$1',[a])).n,1);
});
test('one live reservation per scenario; other owner cannot reserve/finalize/cancel',async()=>{
  const a=await account(),b=await account(),{s,v}=await draft(a),r=await reserve(a,s,v),next=await version(s,2);
  await denied(reserve(a,s,next),'SCENARIO_RESERVATION_ACTIVE');
  await denied(reserve(b,s,next),'NOT_OWNER');
  await denied(finalize(b,r),'RESERVATION_NOT_FOUND');await denied(cancel(b,r),'RESERVATION_NOT_FOUND');
});
test('five pending new reservations consume allowance, cancellation releases it',async()=>{
  const a=await account(),rs=[];
  for(let i=0;i<5;i++){const {s,v}=await draft(a);rs.push(await reserve(a,s,v));}
  const {s,v}=await draft(a);await denied(reserve(a,s,v),'PUBLICATION_RATE_LIMIT');
  await cancel(a,rs[0]);await cancel(a,rs[0]);await reserve(a,s,v);
  assert.equal(await count(a,'new'),0);
});
test('five completed publications per rolling 24 hours; older events expire',async()=>{
  const a=await account(),published=[];
  for(let i=0;i<5;i++)published.push(await publishNew(a));
  const {s,v}=await draft(a);await denied(reserve(a,s,v),'PUBLICATION_RATE_LIMIT');
  await age(published[0].r,25);await reserve(a,s,v);
  assert.equal(await count(a,'new'),5);
});
test('ten completed updates per rolling window independent of new publication counter',async()=>{
  const a=await account(),{s,v}=await publishNew(a);let previous=v,first;
  for(let i=2;i<=11;i++){const next=await version(s,i),r=await reserve(a,s,next,previous);await admit(s,next);await finalize(a,r);first??=r;previous=next;}
  const next=await version(s,12);await denied(reserve(a,s,next,previous),'PUBLICATION_RATE_LIMIT');
  await age(first,25);await reserve(a,s,next,previous);
  assert.equal(await count(a,'update'),10);assert.equal(await count(a,'new'),1);
});
test('lower configured scenario ceiling counts published plus pending; withdrawal frees slot not event',async()=>{
  await q('UPDATE erafield_private.publication_policy SET max_published=2');
  try{
    const a=await account(),p=await publishNew(a),d=await draft(a);await reserve(a,d.s,d.v);
    const next=await draft(a);await denied(reserve(a,next.s,next.v),'PUBLISHED_SCENARIO_LIMIT');
    await q("UPDATE erafield_private.scenarios SET visibility='withdrawn' WHERE scenario_id=$1",[p.s]);
    await reserve(a,next.s,next.v);assert.equal(await count(a,'new'),1);
  }finally{await q('UPDATE erafield_private.publication_policy SET max_published=50');}
});
test('expired reservation cannot finalize and releases capacity; version cannot be reused',async()=>{
  const a=await account(),{s,v}=await draft(a),r=await reserve(a,s,v);
  await age(r,1);await admit(s,v);
  await denied(finalize(a,r),'RESERVATION_INACTIVE');
  await assert.rejects(reserve(a,s,v),{code:'23505'});
  const next=await version(s,2);await reserve(a,s,next);
});
test('cancelled reservation cannot finalize',async()=>{
  const a=await account(),{s,v}=await draft(a),r=await reserve(a,s,v);await admit(s,v);await cancel(a,r);
  await denied(finalize(a,r),'RESERVATION_INACTIVE');assert.equal((await state(s)).visibility,'draft');
});
test('unadmitted update preserves published pointer and does not count event',async()=>{
  const a=await account(),{s,v}=await publishNew(a),next=await version(s,2),r=await reserve(a,s,next,v);
  await denied(finalize(a,r),'VERSION_NOT_ADMITTED');
  assert.equal((await state(s)).current_version_id,v);assert.equal((await ledger(r)).finalized_at,null);assert.equal(await count(a,'update'),0);
  await admit(s,next);assert.equal(await finalize(a,r),next);assert.equal(await finalize(a,r),next);
  assert.equal(await count(a,'update'),1);await denied(cancel(a,r),'ALREADY_FINALIZED');
});
test('finalization rechecks restriction and configured byte limit',async()=>{
  const a=await account(),{s,v}=await draft(a),r=await reserve(a,s,v);await admit(s,v);
  await q("UPDATE erafield_private.accounts SET publishing_restricted_until=clock_timestamp()+interval '1 hour' WHERE account_id=$1",[a]);
  await denied(finalize(a,r),'PUBLISHING_RESTRICTED');
  await q('UPDATE erafield_private.accounts SET publishing_restricted_until=NULL WHERE account_id=$1',[a]);
  await q('UPDATE erafield_private.publication_policy SET max_package_bytes=999');
  try{await denied(finalize(a,r),'PACKAGE_LIMIT');const d=await draft(a);await denied(reserve(a,d.s,d.v),'PACKAGE_LIMIT');}
  finally{await q('UPDATE erafield_private.publication_policy SET max_package_bytes=50000000');}
  assert.equal(await finalize(a,r),v);
});
test('finalization rechecks rate after policy reduction',async()=>{
  const a=await account(),p=await publishNew(a),{s,v}=await draft(a),r=await reserve(a,s,v);await admit(s,v);
  await q('UPDATE erafield_private.publication_policy SET max_new_24h=1');
  try{await denied(finalize(a,r),'PUBLICATION_RATE_LIMIT');assert.equal((await state(s)).visibility,'draft');}
  finally{await q('UPDATE erafield_private.publication_policy SET max_new_24h=5');}
  await finalize(a,r);assert.equal(await count(a,'new'),2);
});
test('rollback of finalization rolls back pointer and ledger event together',async()=>{
  const a=await account(),{s,v}=await draft(a),r=await reserve(a,s,v);await admit(s,v);
  await assert.rejects(db.transaction(async tx=>{await tx.query('SELECT erafield_private.finalize_publication($1,$2)',[a,r]);throw new Error('fixture rollback');}),/fixture rollback/);
  assert.equal((await state(s)).visibility,'draft');assert.equal((await ledger(r)).finalized_at,null);
  await finalize(a,r);
});
test('terminal ledger identity cannot be altered or removed',async()=>{
  const a=await account(),{r}=await publishNew(a);
  await denied(q('UPDATE erafield_private.publication_reservations SET finalized_at=NULL WHERE reservation_id=$1',[r]),'IMMUTABLE_PUBLICATION_LEDGER');
  await denied(q('DELETE FROM erafield_private.publication_reservations WHERE reservation_id=$1',[r]),'PUBLICATION_LEDGER_RETENTION');
});
test('non-read-committed isolation rejected rather than reading stale counters',async()=>{
  const a=await account(),{s,v}=await draft(a);
  await assert.rejects(db.transaction(async tx=>{await tx.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');await tx.query('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5)',[a,randomUUID(),s,v,null]);}),e=>e.code==='23514'&&e.message==='PUBLICATION_REQUIRES_READ_COMMITTED');
});
test('client roles have no ledger or internal pointer privileges',async()=>{
  for(const role of ['anon','authenticated','service_role']){
    const r=await one("SELECT has_table_privilege($1,$2,'INSERT') AS write,has_function_privilege($1,$3,'EXECUTE') AS finalize,has_function_privilege($1,$4,'EXECUTE') AS internal",[role,schema+'.publication_reservations',schema+'.finalize_publication(uuid,uuid)',schema+'.advance_scenario_pointer_internal(uuid,uuid,uuid,uuid)']);
    assert.deepEqual(r,{write:false,finalize:false,internal:false});
  }
});

test('exact fifty published scenarios ceiling, fifty-first denied',async()=>{
  const a=await account();
  for(let i=0;i<50;i++){const p=await publishNew(a);await age(p.r,25);}
  const next=await draft(a);await denied(reserve(a,next.s,next.v),'PUBLISHED_SCENARIO_LIMIT');
  assert.equal((await one("SELECT count(*)::int AS n FROM erafield_private.scenarios WHERE owner_id=$1 AND visibility='published'",[a])).n,50);
});
test('withdrawal after reservation prevents finalization, preserves old version',async()=>{
  const a=await account(),{s,v}=await publishNew(a),next=await version(s,2),r=await reserve(a,s,next,v);await admit(s,next);
  await q("UPDATE erafield_private.scenarios SET visibility='withdrawn' WHERE scenario_id=$1",[s]);
  await denied(finalize(a,r),'SCENARIO_NOT_PUBLISHABLE');
  assert.deepEqual(await state(s),{visibility:'withdrawn',current_version_id:v});
  assert.equal((await ledger(r)).finalized_at,null);
});
test('finalization rechecks total scenario cap after policy reduction',async()=>{
  const a=await account();await publishNew(a);const {s,v}=await draft(a),r=await reserve(a,s,v);await admit(s,v);
  await q('UPDATE erafield_private.publication_policy SET max_published=1');
  try{await denied(finalize(a,r),'PUBLISHED_SCENARIO_LIMIT');assert.equal((await state(s)).visibility,'draft');}
  finally{await q('UPDATE erafield_private.publication_policy SET max_published=50');}
  await finalize(a,r);
});
