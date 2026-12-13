import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
let db,seq=0,subject;
const h='a'.repeat(64),h2='b'.repeat(64);
const q=(s,p=[])=>db.query(s,p),one=async(s,p=[])=>(await q(s,p)).rows[0];
const deny=(p,message)=>assert.rejects(p,e=>e.code==='23514'&&e.message===message);
const account=async(role='player')=>{
 const a=(await one('INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id',['Lifecycle_'+(++seq)])).account_id;
 if(role!=='player'){
  await q('UPDATE erafield_private.accounts SET role=$1 WHERE account_id=$2',[role,a]);
  await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[a,String(200000000000000000n+BigInt(seq)),randomUUID(),h]);
 }return a;
};
async function fixture(outcome='unlist'){
 const a=await account(),b=await account(),m=await account('moderator');
 const f=(await one("SELECT erafield_private.publish_community_flag($1,$2,$3,$4,'Fixture flag','historical','national','republic',1900,1950,ARRAY['history','national','fixture'],'Fixture','Fixture source','Fixture rights',$5) AS id",[a,randomUUID(),subject,h,h2])).id;
 const r=(await one("SELECT erafield_private.submit_content_report($1,$2,NULL,NULL,$3,'metadata','Fixture report') AS id",[b,randomUUID(),f])).id;
 const d=(await one("SELECT erafield_private.decide_content_report($1,$2,$3,$4,'Fixture reason') AS id",[m,randomUUID(),r,outcome])).id;
 const event=(await one('SELECT event_id FROM erafield_private.moderation_audit WHERE decision_id=$1',[d])).event_id;
 return {a,b,m,f,r,d,event};
}
const claim=()=>one('SELECT * FROM erafield_private.claim_moderation_delivery()');
const finish=(e,l,o,id=null)=>one('SELECT erafield_private.finish_moderation_delivery($1,$2,$3,$4) AS outcome',[e,l,o,id]);
const job=e=>one('SELECT * FROM erafield_private.moderation_delivery_jobs WHERE event_id=$1',[e]);
const appeal=async(a,d,k=randomUUID(),ex='Fixture appeal')=>(await one('SELECT erafield_private.submit_content_appeal($1,$2,$3,$4) AS id',[a,k,d,ex])).id;
const review=async(a,p,o='uphold',k=randomUUID(),reason='Independent review')=>(await one('SELECT erafield_private.review_content_appeal($1,$2,$3,$4,$5) AS id',[a,k,p,o,reason])).id;
const appeals=async a=>(await q('SELECT * FROM erafield_private.list_content_appeals($1,50)',[a])).rows;
before(async()=>{
 db=new PGlite();await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
 const dir=new URL('../database/',import.meta.url);
 // Historical content-only delivery fixtures, before publication events in 018.
 for(const n of (await readdir(dir)).filter(n=>/^\d{3}_.*\.sql$/.test(n)&&Number(n.slice(0,3))<=17).sort())await db.exec(await readFile(new URL(n,dir),'utf8'));
 console.log('SQL_ENGINE',(await one('SELECT version() AS version')).version);
 subject=(await one("INSERT INTO erafield_private.flag_subjects(subject_key,display_name,subject_kind) VALUES('fixture-lifecycle','Fixture subject','polity') RETURNING subject_id")).subject_id;
 await q("INSERT INTO erafield_private.flag_assets(asset_sha256,image_bytes,media_type,width_px,height_px,validation_sha256,storage_sha256) VALUES($1,1234,'image/png',300,200,$2,$2)",[h,h2]);
});
after(async()=>{if(db)await db.close();});
test('delivery intent automatically creates pending job; lease and exact success replay',async()=>{
 const p=await fixture();assert.equal((await job(p.event)).state,'pending');
 const l=await claim();assert.equal(l.event_id,p.event);assert.equal(l.attempt_number,1);assert.equal(await claim(),undefined);
 await deny(finish(p.event,randomUUID(),'delivered','123456789012345678'),'DELIVERY_LEASE_INVALID');
 await assert.rejects(finish(p.event,l.lease_id,'delivered','invalid'),{code:'23514'});
 assert.equal((await finish(p.event,l.lease_id,'delivered','123456789012345678')).outcome,'delivered');
 assert.equal((await finish(p.event,l.lease_id,'delivered','123456789012345678')).outcome,'delivered');
 await deny(finish(p.event,l.lease_id,'delivered','123456789012345679'),'DELIVERY_RESULT_CONFLICT');
 assert.equal((await job(p.event)).state,'delivered');assert.equal(await claim(),undefined);
});
test('retryable failures back off, five attempts maximum; historical leases cannot alter current job',async()=>{
 const p=await fixture();let first;
 for(let i=1;i<=5;i++){
  const l=await claim();if(i===1)first=l;
  assert.equal(l.event_id,p.event);assert.equal(l.attempt_number,i);
  if(i>1){await finish(p.event,first.lease_id,'retryable');assert.equal((await job(p.event)).lease_id,l.lease_id);}
  await finish(p.event,l.lease_id,'retryable');
  assert.equal((await job(p.event)).state,i===5?'dead_letter':'pending');assert.equal(await claim(),undefined);
  if(i<5)await q("UPDATE erafield_private.moderation_delivery_jobs SET available_at=clock_timestamp()-interval '1 second' WHERE event_id=$1",[p.event]); // disposable fixture clock simulation
 }
 assert.equal((await job(p.event)).attempts,5);
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.moderation_delivery_attempts WHERE event_id=$1',[p.event])).n,5);
});
test('permanent failure and ambiguous result are not automatically retried',async()=>{
 for(const outcome of ['permanent_failure','uncertain']){
  const p=await fixture(),l=await claim();assert.equal(l.event_id,p.event);
  await finish(p.event,l.lease_id,outcome);
  assert.equal((await job(p.event)).state,outcome==='uncertain'?'uncertain':'dead_letter');
  assert.equal(await claim(),undefined);
 }
});
test('expired lease quarantines ambiguity and blocks stale success acknowledgement',async()=>{
 const p=await fixture(),l=await claim();assert.equal(l.event_id,p.event);
 assert.equal((await one('SELECT erafield_private.expire_moderation_delivery_lease($1) AS expired',[p.event])).expired,false);
 await q("UPDATE erafield_private.moderation_delivery_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE event_id=$1",[p.event]); // fixture clock only
 await deny(finish(p.event,l.lease_id,'delivered','123456789012345678'),'DELIVERY_LEASE_INVALID');
 assert.equal((await one('SELECT erafield_private.expire_moderation_delivery_lease($1) AS expired',[p.event])).expired,true);
 assert.equal((await job(p.event)).state,'uncertain');assert.equal(await claim(),undefined);
 await deny(finish(p.event,l.lease_id,'delivered','123456789012345678'),'DELIVERY_RESULT_CONFLICT');
});
test('appeal only affected owner, one per sanction, exact idempotency, private list',async()=>{
 const p=await fixture(),key=randomUUID();
 await deny(appeal(p.b,p.d),'APPEAL_NOT_ELIGIBLE');const id=await appeal(p.a,p.d,key);
 assert.equal(await appeal(p.a,p.d,key),id);await deny(appeal(p.a,p.d,key,'Changed'),'IDEMPOTENCY_CONFLICT');
 await deny(appeal(p.a,p.d),'APPEAL_ALREADY_EXISTS');assert.equal((await appeals(p.a))[0].appeal_id,id);
 assert.deepEqual(await appeals(p.b),[]);
 const dismissed=await fixture('dismiss');await deny(appeal(dismissed.a,dismissed.d),'APPEAL_NOT_ELIGIBLE');
});
test('appeal review independence and recommendation does not silently restore content',async()=>{
 const p=await fixture(),id=await appeal(p.a,p.d),staff=await account('administrator'),key=randomUUID();
 await deny(review(p.a,id),'STAFF_REQUIRED');await deny(review(p.m,id),'APPEAL_CONFLICT_OF_INTEREST');
 await q("UPDATE erafield_private.accounts SET role='moderator' WHERE account_id=$1",[p.b]);
 await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[p.b,String(300000000000000000n+BigInt(seq)),randomUUID(),h]);
 await deny(review(p.b,id),'APPEAL_CONFLICT_OF_INTEREST');
 assert.equal(await review(staff,id,'recommend_reinstatement',key),id);
 assert.equal(await review(staff,id,'recommend_reinstatement',key),id);await deny(review(staff,id,'uphold',key),'IDEMPOTENCY_CONFLICT');
 assert.equal((await appeals(p.a))[0].review_outcome,'recommend_reinstatement');
 assert.equal(await one('SELECT * FROM erafield_private.flag_catalogue WHERE flag_id=$1',[p.f]),undefined);
 await deny(review(staff,id),'APPEAL_ALREADY_REVIEWED');
});
test('delivery and appeal history immutable; no client or service grants',async()=>{
 const p=await fixture(),id=await appeal(p.a,p.d);
 await assert.rejects(q("UPDATE erafield_private.content_appeals SET explanation='rewrite' WHERE appeal_id=$1",[id]),{code:'23514'});
 for(const role of ['anon','authenticated','service_role']){
  for(const name of ['moderation_delivery_jobs','moderation_delivery_attempts','content_appeals','content_appeal_reviews'])assert.equal((await one("SELECT has_table_privilege($1,$2,'SELECT') AS allowed",[role,'erafield_private.'+name])).allowed,false);
  assert.equal((await one("SELECT has_function_privilege($1,'erafield_private.claim_moderation_delivery()','EXECUTE') AS allowed",[role])).allowed,false);
 }
});
