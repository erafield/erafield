import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {crc32,deflateSync} from 'node:zlib';
import {createInspectionDatabase} from '../admin/inspectionDatabase.mjs';
import {createMemoryPublicObjectStore} from '../contracts/memoryPublicObjectStore.mjs';
import {createPostgresCommunityWriteRepository} from '../api/postgresCommunityWriteRepository.mjs';
import {createFlagIntakeService} from '../api/flagIntakeService.mjs';
import {createSyntheticSessions} from '../api/syntheticSessions.mjs';
import {inspectFlagPng} from '../validation/flagPng.mjs';
let db,actor,other,subject,sessions,repo,store,token;
const h='a'.repeat(64),policy='b'.repeat(64),hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const q=(s,p=[])=>db.query(s,p),one=async(s,p=[])=>(await q(s,p)).rows[0];
function png(color=42){
 const chunk=(tag,d=Buffer.alloc(0))=>{const b=Buffer.alloc(d.length+12);b.writeUInt32BE(d.length);b.write(tag,4,'ascii');d.copy(b,8);b.writeUInt32BE(crc32(b.subarray(4,b.length-4)),b.length-4);return b;};
 const h=Buffer.alloc(13);h.writeUInt32BE(1);h.writeUInt32BE(1,4);h[8]=8;h[9]=2;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),chunk('IDAT',deflateSync(Buffer.from([0,color,20,40]))),chunk('IEND')]);
}
const meta=()=>({requestId:randomUUID(),subjectId:subject,title:'QA lifecycle',classification:'historical',flagType:'national',governmentKey:'republic',validFromYear:1900,validToYear:1950,tags:['fixture','history','national'],attribution:'QA',sourceReference:'QA source',licenseReference:'QA only'});
async function newAccount(name){return (await one('INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id',[name])).account_id;}
const reserve=async(a,m,t,revision='0',p=policy)=>(await one('SELECT erafield_private.reserve_flag_upload($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10) AS id',[a,m.requestId,revision,JSON.stringify(m),t.sha256,t.bytes,t.widthPx,t.heightPx,hash(t),p])).id;
const complete=async(a,r,s=h)=>(await one('SELECT erafield_private.finalize_flag_upload($1,$2,$3) AS id',[a,r,s])).id;
const reservation=(a,m)=>one('SELECT * FROM erafield_private.flag_upload_reservations WHERE owner_id=$1 AND request_id=$2',[a,m.requestId]);
const completion=r=>one('SELECT * FROM erafield_private.flag_upload_completions WHERE reservation_id=$1',[r]);
const reconcile=async()=> (await q('SELECT * FROM erafield_private.flag_upload_reconciliation(NULL,50)')).rows;
const disposition=async t=>(await reconcile()).find(x=>x.asset_sha256===t.sha256);
const deny=(p,msg)=>assert.rejects(p,{code:'23514',message:msg});
const make=repository=>createFlagIntakeService({fallback:async()=>new Response(null,{status:404}),repository,sessions,store,policy:c=>({decision:'allow',binding:c.binding,policyEvidenceSha256:policy})});
const request=(handle,m,b)=>handle(new Request('http://127.0.0.1/v1/flags/publish',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({...m,imageBase64:b.toString('base64')})}));
before(async()=>{
 ({db}=await createInspectionDatabase());
 actor=await newAccount('QA_Upload_Actor');other=await newAccount('QA_Upload_Other');
 subject=(await one("SELECT subject_id FROM erafield_private.flag_subjects WHERE subject_key='demo-polity'")).subject_id;
 sessions=createSyntheticSessions();token=sessions.issue({accountId:actor,governanceRevision:'0'});repo=createPostgresCommunityWriteRepository(db);store=createMemoryPublicObjectStore();
});
after(async()=>{sessions?.clear();if(db)await db.close();});
test('committed reservation precedes storage; post-finalize failure rolls back flag/audit but preserves tracked object; exact retry completes once',async()=>{
 const m=meta(),b=png(),t=inspectFlagPng(b);let calls=0;
 const broken={withAccount:async(id,fn)=>{
  calls++;
  if(calls===2){
   const r=await reservation(actor,m);assert.ok(r);assert.equal(store.stats().objects,0);assert.equal(await completion(r.reservation_id),undefined);
   return repo.withAccount(id,(a,ops)=>fn(a,{...ops,finalizeFlagUpload:async(...args)=>{await ops.finalizeFlagUpload(...args);throw Error('QA rollback after publication');}}));
  }
  return repo.withAccount(id,fn);
 }};
 const bad=await request(make(broken),m,b);assert.equal(bad.status,503);assert.equal(calls,2);
 const r=await reservation(actor,m);assert.ok(r);assert.equal(await completion(r.reservation_id),undefined);
 assert.equal((await disposition(t)).disposition,'retain-pending');
 assert.equal(store.stats().objects,1);assert.deepEqual(store.readFlag(t).bytes,b);
 assert.equal(await one('SELECT * FROM erafield_private.community_flags WHERE owner_id=$1 AND request_id=$2',[actor,m.requestId]),undefined);
 assert.equal(await one('SELECT * FROM erafield_private.flag_assets WHERE asset_sha256=$1',[t.sha256]),undefined);
 const ok=await request(make(repo),m,b);assert.equal(ok.status,200);const result=await ok.json();
 assert.equal((await completion(r.reservation_id)).flag_id,result.flagId);
 assert.equal((await disposition(t)).disposition,'retain-registered');
 assert.deepEqual(await (await request(make(repo),m,b)).json(),result);
 assert.equal((await one("SELECT count(*)::int AS n FROM erafield_private.community_audit_projection WHERE event_kind='flag-publication' AND target_id=$1",[result.flagId])).n,1);
});
test('reservation failure before commit never stages object',async()=>{
 const m=meta(),b=png(43),before=store.stats();
 const broken={withAccount:(id,fn)=>repo.withAccount(id,async(a,ops)=>{await fn(a,ops);throw Error('QA reservation rollback');})};
 assert.equal((await request(make(broken),m,b)).status,503);
 assert.equal(await reservation(actor,m),undefined);assert.deepEqual(store.stats(),before);
});
test('revocation after reservation commit leaves intent, no storage write or publication',async()=>{
 const m=meta(),b=png(44),before=store.stats();let calls=0;
 const broken={withAccount:async(id,fn)=>{
  if(++calls===2)sessions.revoke(token);
  return repo.withAccount(id,fn);
 }};
 const r=await request(make(broken),m,b);assert.equal(r.status,401);assert.ok(await reservation(actor,m));assert.deepEqual(store.stats(),before);
 token=sessions.issue({accountId:actor,governanceRevision:'0'});
});
test('exact SQL reservation and completion replay, other owner denial and immutable ledger',async()=>{
 const m=meta(),t=inspectFlagPng(png(45)),r=await reserve(other,m,t);
 assert.equal(await reserve(other,m,t),r);
 await deny(reserve(other,{...m,title:'Different'},t),'IDEMPOTENCY_CONFLICT');
 await deny(complete(actor,r),'FLAG_UPLOAD_NOT_FOUND');
 const f=await complete(other,r);assert.equal(await complete(other,r),f);
 await deny(complete(other,r,'c'.repeat(64)),'ASSET_RECEIPT_CONFLICT');
 await assert.rejects(q('UPDATE erafield_private.flag_upload_reservations SET image_bytes=100 WHERE reservation_id=$1',[r]),{code:'23514'});
 await assert.rejects(q('DELETE FROM erafield_private.flag_upload_completions WHERE reservation_id=$1',[r]),{code:'23514'});
});
test('governance change fences pending upload even after restriction lifted',async()=>{
 const a=await newAccount('QA_Upload_Fence'),m=meta(),t=inspectFlagPng(png(46)),r=await reserve(a,m,t);
 await q("UPDATE erafield_private.accounts SET publishing_restricted_until=clock_timestamp()+interval '1 hour' WHERE account_id=$1",[a]);
 await deny(complete(a,r),'PUBLISHING_RESTRICTED');
 await q("UPDATE erafield_private.accounts SET publishing_restricted_until=NULL WHERE account_id=$1",[a]);
 await deny(complete(a,r),'FLAG_UPLOAD_STALE_ACCOUNT');
 await deny(reserve(a,m,t),'FLAG_UPLOAD_STALE_ACCOUNT');
});
test('expired unregistered digest advisory only; live or registered shared digest always retained',async()=>{
 const a=await newAccount('QA_Upload_Expired'),m=meta(),t=inspectFlagPng(png(47));
 const r=(await one("INSERT INTO erafield_private.flag_upload_reservations(owner_id,request_id,governance_revision,metadata,asset_sha256,image_bytes,width_px,height_px,validation_sha256,policy_sha256,reserved_at,expires_at) VALUES($1,$2,0,$3::jsonb,$4,$5,$6,$7,$8,$9,statement_timestamp()-interval '1 hour',statement_timestamp()-interval '1 hour'+interval '30 minutes') RETURNING reservation_id",[a,m.requestId,JSON.stringify(m),t.sha256,t.bytes,t.widthPx,t.heightPx,hash(t),policy])).reservation_id;
 // Historical timestamps are synthetic and share a single statement instant.
 await deny(complete(a,r),'FLAG_UPLOAD_EXPIRED');await deny(reserve(a,m,t),'FLAG_UPLOAD_EXPIRED');
 assert.equal((await disposition(t)).disposition,'review-unregistered');
 const r2=await reserve(other,meta(),t);assert.equal((await disposition(t)).disposition,'retain-pending');
 await complete(other,r2);assert.equal((await disposition(t)).disposition,'retain-registered');
 const row=await disposition(t);assert.equal(Number(row.reservations),2);assert.equal(Number(row.completed_reservations),1);
});
test('five live reservations per account, daily ceiling, stable exact retry does not consume quota',async()=>{
 const a=await newAccount('QA_Upload_Quota'),t=inspectFlagPng(png(48)),entries=[];
 for(let i=0;i<5;i++){const m=meta();entries.push([m,await reserve(a,m,t)]);}
 await deny(reserve(a,meta(),t),'FLAG_UPLOAD_CAPACITY');
 assert.equal(await reserve(a,entries[0][0],t),entries[0][1]);
 for(const [,r] of entries)await complete(a,r);
 for(let i=5;i<20;i++)await complete(a,await reserve(a,meta(),t));
 await deny(reserve(a,meta(),t),'FLAG_UPLOAD_CAPACITY');
 assert.equal(await reserve(a,entries[0][0],t),entries[0][1]);
});
test('bounded cursor and no client permissions; legacy publication untouched',async()=>{
 const rows=await reconcile(),first=(await q('SELECT * FROM erafield_private.flag_upload_reconciliation(NULL,1)')).rows;
 const rest=(await q('SELECT * FROM erafield_private.flag_upload_reconciliation($1,50)',[first[0].asset_sha256])).rows;
 assert.deepEqual([...first,...rest],rows);
 await deny(q('SELECT * FROM erafield_private.flag_upload_reconciliation(NULL,51)'),'INVALID_RECONCILIATION_CURSOR');
 await deny(q("SELECT * FROM erafield_private.flag_upload_reconciliation('bad',1)"),'INVALID_RECONCILIATION_CURSOR');
 for(const role of ['anon','authenticated','service_role']){
  for(const name of ['flag_upload_reservations','flag_upload_completions'])assert.equal((await one("SELECT has_table_privilege($1,$2,'SELECT') AS ok",[role,'erafield_private.'+name])).ok,false);
  for(const name of ['reserve_flag_upload(uuid,uuid,bigint,jsonb,text,integer,integer,integer,text,text)','finalize_flag_upload(uuid,uuid,text)','flag_upload_reconciliation(text,integer)'])assert.equal((await one("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok",[role,'erafield_private.'+name])).ok,false);
 }
 const legacy=await one("SELECT * FROM erafield_private.community_flags WHERE title='Demonstration republican flag'");
 assert.ok(legacy);assert.equal(await one('SELECT * FROM erafield_private.flag_upload_reservations WHERE owner_id=$1 AND request_id=$2',[legacy.owner_id,legacy.request_id]),undefined);
 await deny(reserve(legacy.owner_id,{...meta(),requestId:legacy.request_id},inspectFlagPng(png(49))),'FLAG_UPLOAD_LEGACY_REQUEST');
});

test('populated 021 to 022 migration preserves existing flag metadata, asset and audit queue',async()=>{
 const {PGlite}=await import('@electric-sql/pglite'),{readFile,readdir}=await import('node:fs/promises');
 const legacyDb=new PGlite(),dir=new URL('../database/',import.meta.url);
 try{
  await legacyDb.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
  for(const name of (await readdir(dir)).filter(n=>/^\d{3}_.*\.sql$/.test(n)&&Number(n.slice(0,3))<=21).sort())await legacyDb.exec(await readFile(new URL(name,dir),'utf8'));
  const one=async(s,p=[])=>(await legacyDb.query(s,p)).rows[0];
  const owner=(await one("INSERT INTO erafield_private.accounts(username) VALUES('QA_PreUpgrade') RETURNING account_id")).account_id;
  const sub=(await one("INSERT INTO erafield_private.flag_subjects(subject_key,display_name,subject_kind) VALUES('qa-preupgrade','Fixture','polity') RETURNING subject_id")).subject_id;
  await legacyDb.query("INSERT INTO erafield_private.flag_assets(asset_sha256,image_bytes,media_type,width_px,height_px,validation_sha256,storage_sha256) VALUES($1,123,'image/png',1,1,$1,$1)",[h]);
  const requestId=randomUUID(),id=(await one("SELECT erafield_private.publish_community_flag($1,$2,$3,$4,'Legacy flag','historical','national','republic',1900,1950,ARRAY['fixture','history','national'],'QA','QA source','QA rights',$4) AS id",[owner,requestId,sub,h])).id;
  const snapshot=async()=>({flag:await one('SELECT * FROM erafield_private.community_flags WHERE flag_id=$1',[id]),asset:await one('SELECT * FROM erafield_private.flag_assets WHERE asset_sha256=$1',[h]),audit:(await legacyDb.query('SELECT p.*,j.state,j.attempts FROM erafield_private.community_audit_projection p JOIN erafield_private.moderation_delivery_jobs j USING(event_id) WHERE p.target_id=$1',[id])).rows});
  const old=await snapshot();assert.equal(old.audit.length,1);
  await legacyDb.exec(await readFile(new URL('022_flag_upload_reservations.sql',dir),'utf8'));
  assert.deepEqual(await snapshot(),old);
  const inventory=(await legacyDb.query('SELECT * FROM erafield_private.flag_upload_reconciliation()')).rows;
  assert.equal(inventory.length,1);assert.equal(inventory[0].disposition,'retain-registered');assert.equal(Number(inventory[0].reservations),0);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.flag_upload_reservations')).n,0);
 }finally{await legacyDb.close();}
});

test('actual object inventory distinguishes matching, missing, mismatched and untracked bytes without deleting anything',async()=>{
 const {inspectFlagStoragePage}=await import('../contracts/flagStorageReconciliation.mjs');
 const mismatch=store.stageFlag(png(45)),untracked=store.stageFlag(png(99));
 const pending=inspectFlagPng(png(44)),matched=inspectFlagPng(png(42));
 const expired=store.stageFlag(png(100)),a=await newAccount('QA_Upload_Review'),m=meta(),t=expired.technical;
 await q("INSERT INTO erafield_private.flag_upload_reservations(owner_id,request_id,governance_revision,metadata,asset_sha256,image_bytes,width_px,height_px,validation_sha256,policy_sha256,reserved_at,expires_at) VALUES($1,$2,0,$3::jsonb,$4,$5,$6,$7,$8,$9,statement_timestamp()-interval '1 hour',statement_timestamp()-interval '30 minutes')",[a,m.requestId,JSON.stringify(m),t.sha256,t.bytes,t.widthPx,t.heightPx,hash(t),policy]);
 const before=store.stats(),all=[],max=50;let cursor=null;
 do{
  const page=await inspectFlagStoragePage(db,store,{afterDigest:cursor,limit:2});
  assert.equal(page.advisoryOnly,true);assert.ok(page.items.length<=2);
  assert.ok(page.items.every(x=>x.destructiveActionAllowed===false));all.push(...page.items);cursor=page.nextCursor;
  assert.ok(all.length<max);
 }while(cursor);
 assert.deepEqual(all.map(x=>x.assetSha256),[...new Set(all.map(x=>x.assetSha256))].sort());
 const get=d=>all.find(x=>x.assetSha256===d);
 assert.equal(get(matched.sha256).observation,'registered-matched');
 assert.equal(get(h).observation,'registered-missing'); // fixture has metadata only
 assert.equal(get(mismatch.sha256).observation,'registered-receipt-mismatch');
 assert.equal(get(pending.sha256).observation,'pending-not-observed');
 assert.equal(get(untracked.sha256).observation,'untracked-present');
 assert.equal(get(t.sha256).observation,'unregistered-present');
 assert.equal(get(t.sha256).disposition,'review-unregistered');
 assert.deepEqual(store.stats(),before);
 assert.deepEqual(store.readFlag(t).bytes,png(100));
 await assert.rejects(inspectFlagStoragePage(db,store,{limit:51}),/INVALID_FLAG_RECONCILIATION/);
 await assert.rejects(inspectFlagStoragePage(db,{listFlagDigests:()=>['bad'],inspectFlagObject:()=>null}),/INVALID_RECONCILIATION_INVENTORY/);
});
