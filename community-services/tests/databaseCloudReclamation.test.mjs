import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
let db,seq=0;
const hash='a'.repeat(64),validation='b'.repeat(64),storage='c'.repeat(64),absence='d'.repeat(64);
const q=(sql,params=[])=>db.query(sql,params);
const one=async(sql,params=[])=>(await q(sql,params)).rows[0];
const deny=(promise,message)=>assert.rejects(promise,e=>e.code==='23514'&&e.message===message);
const account=async()=>(await one('INSERT INTO erafield_private.accounts(username) VALUES ($1) RETURNING account_id',['Reclaim_'+(++seq)])).account_id;
const reserve=async(a,c,opts={})=>(await one('SELECT erafield_private.reserve_cloud_revision($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS id',[a,c,opts.key??randomUUID(),opts.base??null,hash,opts.bytes??1000,1,'qa-build','embedded',null,null])).id;
const finish=async(a,r,bytes=1000)=>(await one('SELECT erafield_private.finalize_cloud_revision($1,$2,$3,$4,$5,$6) AS outcome',[a,r,hash,bytes,validation,storage])).outcome;
const head=async(a,c)=>(await one('SELECT head_revision_id FROM erafield_private.cloud_campaigns WHERE owner_id=$1 AND campaign_id=$2',[a,c])).head_revision_id;
const charged=async a=>Number((await one('SELECT erafield_private.cloud_charged_bytes($1) AS bytes',[a])).bytes);
const resolve=async(a,c,h,alt,selected,key=randomUUID())=>(await one('SELECT erafield_private.resolve_cloud_conflict($1,$2,$3,$4,$5,$6) AS id',[a,c,key,h,alt,selected])).id;
const remove=async(a,r,key=randomUUID(),confirmed=true)=>(await one('SELECT erafield_private.request_cloud_revision_deletion($1,$2,$3,$4) AS id',[a,r,key,confirmed])).id;
const removeCampaign=async(a,c,h,revisionCount,receiptCount,key=randomUUID(),confirmed=true)=>(await one('SELECT erafield_private.request_cloud_campaign_deletion($1,$2,$3,$4,$5,$6,$7) AS id',[a,c,key,h,revisionCount,receiptCount,confirmed])).id;
const queue=async(a,r)=>(await one('SELECT erafield_private.queue_expired_cloud_reservation($1,$2) AS id',[a,r])).id;
const complete=async(a,r,digest=absence)=>(await one('SELECT erafield_private.complete_cloud_reclamation($1,$2,$3) AS id',[a,r,digest])).id;
const job=r=>one('SELECT reason,completed_at FROM erafield_private.cloud_reclamations WHERE revision_id=$1',[r]);
async function expire(r){
  // Synthetic disposable owner fixture only. Never in runtime.
  await db.exec('ALTER TABLE erafield_private.cloud_revisions DISABLE TRIGGER cloud_revision_immutable');
  try{await q("UPDATE erafield_private.cloud_revisions SET reserved_at=reserved_at-interval '1 hour',expires_at=expires_at-interval '1 hour' WHERE revision_id=$1",[r]);}
  finally{await db.exec('ALTER TABLE erafield_private.cloud_revisions ENABLE TRIGGER cloud_revision_immutable');}
}
async function branches(a,bytes=1000){
  const c=randomUUID(),root=await reserve(a,c,{bytes});await finish(a,root,bytes);
  const x=await reserve(a,c,{base:root,bytes}),y=await reserve(a,c,{base:root,bytes});
  assert.equal(await finish(a,x,bytes),'advanced');assert.equal(await finish(a,y,bytes),'conflict');return {c,root,x,y};
}
before(async()=>{
  db=new PGlite();
  await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
  for(const name of ['001_identity.sql','002_scenario_versions.sql','003_publication_reservations.sql','004_cloud_revisions.sql','005_cloud_resolution_reclamation.sql'])await db.exec(await readFile(new URL('../database/'+name,import.meta.url),'utf8'));
  console.log('SQL_ENGINE',(await one('SELECT version() AS version')).version);
});
after(async()=>{if(db)await db.close();});
test('explicit conflict selection changes head without deleting either branch',async()=>{
  const a=await account(),{c,x,y}=await branches(a);
  assert.equal(await resolve(a,c,x,y,y),y);assert.equal(await head(a,c),y);assert.equal(await charged(a),3000);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.cloud_revision_receipts WHERE owner_id=$1',[a])).n,3);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.cloud_reclamations WHERE owner_id=$1',[a])).n,0);
});
test('keep current branch records explicit decision and does not erase alternate',async()=>{
  const a=await account(),{c,x,y}=await branches(a);
  assert.equal(await resolve(a,c,x,y,x),x);assert.equal(await head(a,c),x);assert.equal(await charged(a),3000);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.cloud_resolutions WHERE owner_id=$1',[a])).n,1);
});
test('resolution is exact-idempotent, stale selection and cross-owner selection denied',async()=>{
  const a=await account(),b=await account(),{c,x,y}=await branches(a),key=randomUUID();
  await deny(resolve(b,c,x,y,y),'CLOUD_CAMPAIGN_NOT_FOUND');
  await resolve(a,c,x,y,y,key);assert.equal(await resolve(a,c,x,y,y,key),y);
  await deny(resolve(a,c,x,y,x,key),'IDEMPOTENCY_CONFLICT');
  await deny(resolve(a,c,x,y,x),'STALE_CLOUD_HEAD');
});
test('pending or foreign alternate and invalid selection denied',async()=>{
  const a=await account(),b=await account(),{c,x,y}=await branches(a),p=await reserve(a,c,{base:x}),f=await branches(b);
  await deny(resolve(a,c,x,p,p),'CLOUD_REVISION_UNAVAILABLE');
  await deny(resolve(a,c,x,f.y,f.y),'CLOUD_REVISION_UNAVAILABLE');
  await deny(resolve(a,c,x,y,randomUUID()),'INVALID_CONFLICT_SELECTION');
});
test('expired pending cleanup cannot finalize, releases quota only after trusted completion',async()=>{
  const a=await account(),c=randomUUID(),key=randomUUID(),r=await reserve(a,c,{key,bytes:50_000_000});
  await deny(queue(a,r),'CLOUD_NOT_EXPIRED_PENDING');
  await expire(r);assert.equal(await queue(a,r),r);assert.equal(await queue(a,r),r);
  assert.equal(await charged(a),50_000_000);
  await deny(reserve(a,c,{bytes:1}),'CLOUD_QUOTA_EXCEEDED');
  await deny(finish(a,r,50_000_000),'CLOUD_REVISION_UNAVAILABLE');
  await deny(reserve(a,c,{key,bytes:50_000_000}),'CLOUD_REVISION_UNAVAILABLE');
  await complete(a,r);assert.equal(await charged(a),0);
  await reserve(a,c,{bytes:50_000_000});assert.equal(await charged(a),50_000_000);
});
test('no automatic reclamation of committed current or conflicting revisions',async()=>{
  const a=await account(),{x,y}=await branches(a);
  await deny(queue(a,x),'CLOUD_NOT_EXPIRED_PENDING');await deny(queue(a,y),'CLOUD_NOT_EXPIRED_PENDING');
  await deny(complete(a,y),'CLOUD_RECLAMATION_NOT_FOUND');assert.equal(await charged(a),3000);
});
test('individual deletion requires confirmation, prohibits head and preserves quota until completion',async()=>{
  const a=await account(),{c,root,x,y}=await branches(a,15_000_000);
  await deny(remove(a,root,randomUUID(),false),'CLOUD_CONFIRMATION_REQUIRED');
  await deny(remove(a,x),'CLOUD_HEAD_PROTECTED');
  const key=randomUUID();await remove(a,root,key);assert.equal(await remove(a,root,key),root);
  await deny(remove(a,y,key),'IDEMPOTENCY_CONFLICT');
  assert.equal(await charged(a),45_000_000);await deny(reserve(a,c,{bytes:15_000_000,base:x}),'CLOUD_QUOTA_EXCEEDED');
  await complete(a,root);assert.equal(await charged(a),30_000_000);
  const r=await reserve(a,c,{bytes:15_000_000,base:x});await finish(a,r,15_000_000);assert.equal(await head(a,c),r);
});
test('queued or completed deletion cannot become head by conflict resolution',async()=>{
  const a=await account(),{c,x,y}=await branches(a);
  await remove(a,y);await deny(resolve(a,c,x,y,y),'CLOUD_REVISION_UNAVAILABLE');
  await complete(a,y);await deny(resolve(a,c,x,y,y),'CLOUD_REVISION_UNAVAILABLE');
  await deny(q('UPDATE erafield_private.cloud_campaigns SET head_revision_id=$1 WHERE owner_id=$2 AND campaign_id=$3',[y,a,c]),'CLOUD_REVISION_UNAVAILABLE');
  assert.equal(await head(a,c),x);
});
test('cleanup completion owner-scoped and exact replay; invalid evidence does not release quota',async()=>{
  const a=await account(),b=await account(),{root}=await branches(a);
  await remove(a,root);await deny(complete(b,root),'CLOUD_RECLAMATION_NOT_FOUND');
  await assert.rejects(complete(a,root,'bad'),{code:'23514'});assert.equal(await charged(a),3000);
  await complete(a,root);await complete(a,root);assert.equal(await charged(a),2000);
  await deny(complete(a,root,'e'.repeat(64)),'IDEMPOTENCY_CONFLICT');
});
test('campaign deletion requires confirmation, current head and current revision/receipt counts',async()=>{
  const a=await account(),{c,x}=await branches(a);
  await deny(removeCampaign(a,c,x,3,3,randomUUID(),false),'CLOUD_CONFIRMATION_REQUIRED');
  await deny(removeCampaign(a,c,randomUUID(),3,3),'STALE_CLOUD_HEAD');
  const p=await reserve(a,c,{base:x});
  await deny(removeCampaign(a,c,x,3,3),'STALE_CLOUD_DELETION_PREVIEW');
  const conflict=await reserve(a,c,{base:x});
  await finish(a,p);
  await finish(a,conflict);
  await deny(removeCampaign(a,c,p,5,4),'STALE_CLOUD_DELETION_PREVIEW');
  assert.equal(await charged(a),5000);
});
test('whole-campaign tombstone queues all revisions, blocks resurrection and releases per-object quota',async()=>{
  const a=await account(),{c,root,x,y}=await branches(a),pending=await reserve(a,c,{base:x}),key=randomUUID();
  await removeCampaign(a,c,x,4,3,key);assert.equal(await removeCampaign(a,c,x,4,3,key),c);
  await deny(removeCampaign(a,c,x,3,3,key),'IDEMPOTENCY_CONFLICT');
  await deny(reserve(a,c,{base:x}),'CLOUD_CAMPAIGN_DELETED');await deny(finish(a,pending),'CLOUD_CAMPAIGN_DELETED');
  await deny(resolve(a,c,x,y,y),'CLOUD_CAMPAIGN_DELETED');
  assert.equal(await charged(a),4000);
  for(const r of [root,x,y,pending]){assert.equal((await job(r)).reason,'confirmed_campaign');await complete(a,r);}
  assert.equal(await charged(a),0);assert.equal(await head(a,c),x); // historical pointer, not a downloadable save
  await reserve(a,randomUUID(),{bytes:50_000_000});
});
test('pending finalization after deletion request is denied; prior queued job is retained',async()=>{
  const a=await account(),{c,root,x,y}=await branches(a);
  await remove(a,root);await removeCampaign(a,c,x,3,3);
  assert.equal((await job(root)).reason,'confirmed_revision');
  await deny(finish(a,y),'CLOUD_CAMPAIGN_DELETED');
  await complete(a,root);assert.equal(await charged(a),2000);
});
test('transaction rollback removes deletion decision and retains quota/head',async()=>{
  const a=await account(),{c,x}=await branches(a);
  await assert.rejects(db.transaction(async tx=>{
    await tx.query('SELECT erafield_private.request_cloud_campaign_deletion($1,$2,$3,$4,$5,$6,$7)',[a,c,randomUUID(),x,3,3,true]);throw new Error('rollback fixture');
  }),/rollback fixture/);
  assert.equal(await charged(a),3000);assert.equal(await head(a,c),x);await reserve(a,c,{base:x});
});
test('cleanup ledger and resolution history cannot be altered after completion',async()=>{
  const a=await account(),{c,root,x,y}=await branches(a);
  await resolve(a,c,x,y,x);await remove(a,root);await complete(a,root);
  await deny(q('UPDATE erafield_private.cloud_reclamations SET completed_at=NULL,absence_receipt_sha256=NULL WHERE revision_id=$1',[root]),'IMMUTABLE_CLOUD_RECLAMATION');
  await deny(q('DELETE FROM erafield_private.cloud_reclamations WHERE revision_id=$1',[root]),'CLOUD_RECLAMATION_RETENTION');
  await deny(q('DELETE FROM erafield_private.cloud_resolutions WHERE owner_id=$1',[a]),'IMMUTABLE_CLOUD_REVISION');
});
test('client/service roles cannot access new tables or cleanup/resolution functions',async()=>{
  for(const role of ['anon','authenticated','service_role']){
    for(const table of ['cloud_resolutions','cloud_campaign_deletions','cloud_reclamations']){
      const r=await one("SELECT has_table_privilege($1,$2,'SELECT') AS read,has_table_privilege($1,$2,'INSERT') AS write",[role,'erafield_private.'+table]);
      assert.deepEqual(r,{read:false,write:false});
    }
    const r=await one("SELECT has_function_privilege($1,'erafield_private.complete_cloud_reclamation(uuid,uuid,text)','EXECUTE') AS execute",[role]);
    assert.equal(r.execute,false);
  }
});
