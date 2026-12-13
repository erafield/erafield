import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
let db,seq=0;
const hash='a'.repeat(64),validation='b'.repeat(64),storage='c'.repeat(64);
const q=(sql,params=[])=>db.query(sql,params);
const one=async(sql,params=[])=>(await q(sql,params)).rows[0];
const deny=(promise,message)=>assert.rejects(promise,e=>e.code==='23514'&&e.message===message);
const fk=promise=>assert.rejects(promise,e=>e.code==='23503');
const account=async()=>(await one('INSERT INTO erafield_private.accounts(username) VALUES ($1) RETURNING account_id',['Cloud_'+(++seq)])).account_id;
const reserve=async(a,c,opts={})=>(await one('SELECT erafield_private.reserve_cloud_revision($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS id',[a,c,opts.key??randomUUID(),opts.base??null,opts.hash??hash,opts.bytes??1000,opts.schema??1,opts.build??'qa-build',opts.dependency??'embedded',opts.scenario??null,opts.version??null])).id;
const finish=async(a,r,opts={})=>(await one('SELECT erafield_private.finalize_cloud_revision($1,$2,$3,$4,$5,$6) AS outcome',[a,r,opts.hash??hash,opts.bytes??1000,opts.validation??validation,opts.storage??storage])).outcome;
const head=async(a,c)=>(await one('SELECT head_revision_id FROM erafield_private.cloud_campaigns WHERE owner_id=$1 AND campaign_id=$2',[a,c])).head_revision_id;
const usage=async a=>(await one('SELECT coalesce(sum(save_bytes),0)::int AS bytes FROM erafield_private.cloud_revisions WHERE owner_id=$1',[a])).bytes;
const receipts=async a=>(await q('SELECT revision_id,outcome FROM erafield_private.cloud_revision_receipts WHERE owner_id=$1 ORDER BY finalized_at,revision_id',[a])).rows;
before(async()=>{
  db=new PGlite();
  await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
  for(const name of ['001_identity.sql','002_scenario_versions.sql','003_publication_reservations.sql','004_cloud_revisions.sql'])await db.exec(await readFile(new URL('../database/'+name,import.meta.url),'utf8'));
  console.log('SQL_ENGINE',(await one('SELECT version() AS version')).version);
});
after(async()=>{if(db)await db.close();});
test('new campaign is empty until a matching verified receipt is finalized',async()=>{
  const a=await account(),c=randomUUID(),r=await reserve(a,c);
  assert.equal(await head(a,c),null);
  assert.equal(await usage(a),1000);
  assert.equal(await finish(a,r),'advanced');
  assert.equal(await head(a,c),r);
  assert.equal(await usage(a),1000);
});
test('account-wide decimal 50 MB limit includes all campaigns and pending revisions',async()=>{
  const a=await account(),c=randomUUID(),d=randomUUID();
  await reserve(a,c,{bytes:30_000_000});await reserve(a,d,{bytes:20_000_000});
  await deny(reserve(a,c,{bytes:1}),'CLOUD_QUOTA_EXCEEDED');
  assert.equal(await usage(a),50_000_000);
  const b=await account();await reserve(b,c,{bytes:50_000_000});assert.equal(await usage(b),50_000_000);
});
test('invalid sizes rejected without creating a campaign',async()=>{
  const a=await account(),c=randomUUID();
  for(const bytes of [0,-1,50_000_001])await deny(reserve(a,c,{bytes}),'CLOUD_SIZE_LIMIT');
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.cloud_campaigns WHERE owner_id=$1',[a])).n,0);
});
test('exact reservation replay does not consume quota again; changed payload denied',async()=>{
  const a=await account(),c=randomUUID(),key=randomUUID(),r=await reserve(a,c,{key,bytes:50_000_000});
  assert.equal(await reserve(a,c,{key,bytes:50_000_000}),r);
  await deny(reserve(a,c,{key,bytes:49_000_000}),'IDEMPOTENCY_CONFLICT');
  await deny(reserve(a,randomUUID(),{key,bytes:50_000_000}),'IDEMPOTENCY_CONFLICT');
  assert.equal(await usage(a),50_000_000);
});
test('cross-account revision finalization and cross-campaign base denied',async()=>{
  const a=await account(),b=await account(),c=randomUUID(),r=await reserve(a,c);
  await deny(finish(b,r),'CLOUD_REVISION_NOT_FOUND');
  await finish(a,r);
  await fk(reserve(b,c,{base:r}));
  await fk(reserve(a,randomUUID(),{base:r}));
  assert.equal(await usage(b),0);
});
test('uncommitted base cannot anchor another revision',async()=>{
  const a=await account(),c=randomUUID(),r=await reserve(a,c);
  await fk(reserve(a,c,{base:r}));
  await finish(a,r);await reserve(a,c,{base:r});
});
test('linear updates advance only from current base and preserve history',async()=>{
  const a=await account(),c=randomUUID(),r=await reserve(a,c);await finish(a,r);
  const next=await reserve(a,c,{base:r});assert.equal(await finish(a,next),'advanced');
  assert.equal(await head(a,c),next);assert.equal((await receipts(a)).length,2);assert.equal(await usage(a),2000);
});
test('two devices with same base preserve divergent committed revision',async()=>{
  const a=await account(),c=randomUUID(),r=await reserve(a,c);await finish(a,r);
  const left=await reserve(a,c,{base:r,hash:'d'.repeat(64)}),right=await reserve(a,c,{base:r,hash:'e'.repeat(64)});
  assert.equal(await finish(a,left,{hash:'d'.repeat(64)}),'advanced');
  assert.equal(await finish(a,right,{hash:'e'.repeat(64)}),'conflict');
  assert.equal(await head(a,c),left);
  const rows=await receipts(a);assert.ok(rows.some(x=>x.revision_id===right&&x.outcome==='conflict'));
  assert.equal(rows.length,3);assert.equal(await usage(a),3000);
});
test('two initial roots also produce conflict instead of overwrite',async()=>{
  const a=await account(),c=randomUUID(),x=await reserve(a,c),y=await reserve(a,c);
  assert.equal(await finish(a,x),'advanced');assert.equal(await finish(a,y),'conflict');assert.equal(await head(a,c),x);
});
test('quota-exhausted divergent save leaves existing head and data intact',async()=>{
  const a=await account(),c=randomUUID(),r=await reserve(a,c,{bytes:50_000_000});await finish(a,r,{bytes:50_000_000});
  await deny(reserve(a,c,{bytes:1}),'CLOUD_QUOTA_EXCEEDED');
  assert.equal(await head(a,c),r);assert.equal((await receipts(a)).length,1);
});
test('actual byte count and checksum must match reservation',async()=>{
  const a=await account(),c=randomUUID(),r=await reserve(a,c);
  await deny(finish(a,r,{bytes:999}),'CLOUD_INTEGRITY_MISMATCH');
  await deny(finish(a,r,{hash:'f'.repeat(64)}),'CLOUD_INTEGRITY_MISMATCH');
  assert.equal(await head(a,c),null);assert.equal((await receipts(a)).length,0);
  await finish(a,r);assert.equal(await head(a,c),r);
});
test('finalization replay retains original outcome and rejects altered evidence',async()=>{
  const a=await account(),c=randomUUID(),r=await reserve(a,c);await finish(a,r);
  const next=await reserve(a,c,{base:r});await finish(a,next);
  assert.equal(await finish(a,r),'advanced');assert.equal(await head(a,c),next);
  await deny(finish(a,r,{storage:'d'.repeat(64)}),'IDEMPOTENCY_CONFLICT');
  assert.equal((await receipts(a)).length,2);
});
test('publishing restrictions do not block cloud saves; banned accounts denied',async()=>{
  const a=await account(),c=randomUUID();
  await q("UPDATE erafield_private.accounts SET publishing_restricted_until=clock_timestamp()+interval '1 hour' WHERE account_id=$1",[a]);
  const r=await reserve(a,c);await finish(a,r);
  await q("UPDATE erafield_private.accounts SET status='banned' WHERE account_id=$1",[a]);
  await deny(reserve(a,c,{base:r}),'ACCOUNT_INACTIVE');
  await deny(finish(a,r),'ACCOUNT_INACTIVE');
});
test('expired pending reservation remains charged but cannot finalize',async()=>{
  const a=await account(),c=randomUUID(),r=await reserve(a,c,{bytes:50_000_000});
  // Disposable migration-owner fixture only; not a runtime bypass.
  await db.exec('ALTER TABLE erafield_private.cloud_revisions DISABLE TRIGGER cloud_revision_immutable');
  try{await q("UPDATE erafield_private.cloud_revisions SET reserved_at=reserved_at-interval '1 hour',expires_at=expires_at-interval '1 hour' WHERE revision_id=$1",[r]);}
  finally{await db.exec('ALTER TABLE erafield_private.cloud_revisions ENABLE TRIGGER cloud_revision_immutable');}
  await deny(finish(a,r,{bytes:50_000_000}),'CLOUD_RESERVATION_EXPIRED');
  await deny(reserve(a,c,{bytes:1}),'CLOUD_QUOTA_EXCEEDED');assert.equal(await usage(a),50_000_000);
});
test('workshop dependency pins exact admitted scenario/version, no unresolved reference',async()=>{
  const a=await account(),c=randomUUID();
  const s=(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES ($1) RETURNING scenario_id',[a])).scenario_id;
  const v=(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES ($1,1,'Fixture',$2,1000) RETURNING version_id",[s,hash])).version_id;
  await fk(reserve(a,c,{dependency:'workshop',scenario:s,version:v}));
  await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES ($1,$2,$3,$3,$3)',[s,v,hash]);
  const r=await reserve(a,c,{dependency:'workshop',scenario:s,version:v});await finish(a,r);
  const row=await one('SELECT dependency_kind,scenario_id,scenario_version_id FROM erafield_private.cloud_revisions WHERE revision_id=$1',[r]);
  assert.deepEqual(row,{dependency_kind:'workshop',scenario_id:s,scenario_version_id:v});
  await assert.rejects(reserve(a,c,{dependency:'embedded',scenario:s,version:v}),{code:'23514'});
});
test('head cannot point to pending or foreign revision, metadata immutable',async()=>{
  const a=await account(),b=await account(),c=randomUUID(),r=await reserve(a,c),other=await reserve(b,c);await finish(b,other);
  for(const target of [r,other])await fk(q('UPDATE erafield_private.cloud_campaigns SET head_revision_id=$1 WHERE owner_id=$2 AND campaign_id=$3',[target,a,c]));
  await finish(a,r);
  await deny(q('UPDATE erafield_private.cloud_revisions SET save_bytes=1 WHERE revision_id=$1',[r]),'IMMUTABLE_CLOUD_REVISION');
  await deny(q('DELETE FROM erafield_private.cloud_revision_receipts WHERE revision_id=$1',[r]),'IMMUTABLE_CLOUD_REVISION');
  await deny(q('DELETE FROM erafield_private.cloud_campaigns WHERE owner_id=$1 AND campaign_id=$2',[a,c]),'CLOUD_DELETION_UNIMPLEMENTED');
});
test('finalization rollback preserves original pending state',async()=>{
  const a=await account(),c=randomUUID(),r=await reserve(a,c);
  await assert.rejects(db.transaction(async tx=>{await tx.query('SELECT erafield_private.finalize_cloud_revision($1,$2,$3,$4,$5,$6)',[a,r,hash,1000,validation,storage]);throw new Error('rollback fixture');}),/rollback fixture/);
  assert.equal(await head(a,c),null);assert.equal((await receipts(a)).length,0);assert.equal(await usage(a),1000);
});
test('client and service roles have no private cloud privileges',async()=>{
  for(const role of ['anon','authenticated','service_role']){
    const v=await one("SELECT has_schema_privilege($1,'erafield_private','USAGE') AS usage,has_table_privilege($1,'erafield_private.cloud_revisions','SELECT') AS read,has_function_privilege($1,'erafield_private.finalize_cloud_revision(uuid,uuid,text,integer,text,text)','EXECUTE') AS execute",[role]);
    assert.deepEqual(v,{usage:false,read:false,execute:false});
    await db.exec('SET ROLE '+role);
    try{await assert.rejects(q('SELECT * FROM erafield_private.cloud_revisions'),{code:'42501'});}
    finally{await db.exec('RESET ROLE');}
  }
});
test('non-read-committed isolation rejected',async()=>{
  const a=await account();
  await assert.rejects(db.transaction(async tx=>{await tx.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');await tx.query('SELECT erafield_private.reserve_cloud_revision($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[a,randomUUID(),randomUUID(),null,hash,1000,1,'qa','embedded',null,null]);}),e=>e.code==='23514'&&e.message==='CLOUD_REQUIRES_READ_COMMITTED');
});

test('descendant of conflicting branch remains conflict without explicit resolution',async()=>{
  const a=await account(),c=randomUUID(),r=await reserve(a,c);await finish(a,r);
  const left=await reserve(a,c,{base:r}),right=await reserve(a,c,{base:r});
  await finish(a,left);await finish(a,right);
  const child=await reserve(a,c,{base:right});assert.equal(await finish(a,child),'conflict');
  assert.equal(await head(a,c),left);assert.equal((await receipts(a)).length,4);
});
test('scenario publication quota and cloud quota are independent',async()=>{
  const a=await account(),c=randomUUID();await reserve(a,c,{bytes:50_000_000});
  const s=(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES ($1) RETURNING scenario_id',[a])).scenario_id;
  const v=(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES ($1,1,'Fixture',$2,50000000) RETURNING version_id",[s,hash])).version_id;
  await q('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5)',[a,randomUUID(),s,v,null]);
  assert.equal(await usage(a),50_000_000);
});
test('ordinary role with accidental table grants remains denied by RLS',async()=>{
  const a=await account(),c=randomUUID(),r=await reserve(a,c);await finish(a,r);
  await db.exec('GRANT USAGE ON SCHEMA erafield_private TO authenticated; GRANT SELECT ON erafield_private.cloud_revisions,erafield_private.cloud_campaigns,erafield_private.cloud_revision_receipts TO authenticated; SET ROLE authenticated;');
  try{for(const t of ['cloud_revisions','cloud_campaigns','cloud_revision_receipts'])assert.deepEqual((await q('SELECT * FROM erafield_private.'+t)).rows,[]);}
  finally{await db.exec('RESET ROLE; REVOKE SELECT ON erafield_private.cloud_revisions,erafield_private.cloud_campaigns,erafield_private.cloud_revision_receipts FROM authenticated; REVOKE USAGE ON SCHEMA erafield_private FROM authenticated;');}
});
test('actual integrity failure rolls back without consuming additional quota',async()=>{
  const a=await account(),c=randomUUID(),r=await reserve(a,c,{bytes:15_000_000});
  await deny(finish(a,r,{bytes:15_000_001}),'CLOUD_INTEGRITY_MISMATCH');
  assert.equal(await usage(a),15_000_000);assert.equal(await head(a,c),null);
  await finish(a,r,{bytes:15_000_000});assert.equal(await usage(a),15_000_000);
});
