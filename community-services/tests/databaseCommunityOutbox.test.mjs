import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
let db,seq=0,subject,legacy;
const h='a'.repeat(64),h2='b'.repeat(64),h3='c'.repeat(64);
const q=(sql,p=[])=>db.query(sql,p),one=async(sql,p=[])=>(await q(sql,p)).rows[0];
const deny=(promise,message)=>assert.rejects(promise,e=>e.code==='23514'&&e.message===message);
const account=async(role='player')=>{
 const a=(await one('INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id',['Outbox_'+(++seq)])).account_id;
 if(role!=='player'){
  await q('UPDATE erafield_private.accounts SET role=$1 WHERE account_id=$2',[role,a]);
  await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[a,String(800000000000000000n+BigInt(seq)),randomUUID(),h]);
 }return a;
};
const claim=()=>one('SELECT * FROM erafield_private.claim_moderation_delivery()');
const finish=(e,l,o,id=null)=>one('SELECT erafield_private.finish_moderation_delivery($1,$2,$3,$4) AS outcome',[e,l,o,id]);
const job=e=>one('SELECT * FROM erafield_private.moderation_delivery_jobs WHERE event_id=$1',[e]);
const read=(e,l)=>one('SELECT * FROM erafield_private.read_claimed_community_audit($1,$2)',[e,l]);
const notices=async a=>(await q('SELECT * FROM erafield_private.list_appeal_outcome_notices($1,50)',[a])).rows;
async function fixture(){
 const a=await account(),b=await account(),m=await account('moderator'),n=await account('moderator');
 const f=(await one("SELECT erafield_private.publish_community_flag($1,$2,$3,$4,'SECRET TITLE','historical','national','republic',1900,1950,ARRAY['history','national','fixture'],'Secret credit','Secret source','Fixture rights',$5) AS id",[a,randomUUID(),subject,h,h2])).id;
 const r=(await one("SELECT erafield_private.submit_content_report($1,$2,NULL,NULL,$3,'metadata','PRIVATE REPORT') AS id",[b,randomUUID(),f])).id;
 const d=(await one("SELECT erafield_private.decide_content_report($1,$2,$3,'unlist','PRIVATE DECISION') AS id",[m,randomUUID(),r])).id;
 const event=(await one('SELECT event_id FROM erafield_private.moderation_audit WHERE decision_id=$1',[d])).event_id;
 return {a,b,m,n,f,r,d,event};
}
const appeal=async p=>(await one("SELECT erafield_private.submit_content_appeal($1,$2,$3,'PRIVATE APPEAL') AS id",[p.a,randomUUID(),p.d])).id;
const review=(p,id,key=randomUUID(),outcome='recommend_reinstatement')=>q("SELECT erafield_private.review_content_appeal($1,$2,$3,$4,'PRIVATE REVIEW')",[p.n,key,id,outcome]);
const restore=async(p,id,key=randomUUID())=>(await one("SELECT erafield_private.reinstate_content($1,$2,$3,$4,$5,$5,$6,'PRIVATE RESTORATION') AS id",[p.n,key,id,h,h2,h3])).id;
async function governance(action='restrict_publishing'){
 const a=await account('administrator'),b=await account();
 if(action==='appoint_moderator')await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[b,String(810000000000000000n+BigInt(seq)),randomUUID(),h]);
 const e=(await one("SELECT erafield_private.apply_account_governance($1,$2,$3,$4,'player','active',NULL,0,$5,'PRIVATE GOVERNANCE') AS id",[a,randomUUID(),b,action,action==='restrict_publishing'?7:null])).id;
 return {a,b,e};
}
const projection=()=>q('SELECT * FROM erafield_private.community_audit_projection ORDER BY recorded_at,event_id');
const count=async(table)=>(await one('SELECT count(*)::int AS n FROM erafield_private.'+table)).n; // fixed local test constants only
before(async()=>{
 db=new PGlite();await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
 const dir=new URL('../database/',import.meta.url);
 const migrations=(await readdir(dir)).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort();
 for(const n of migrations.filter(n=>Number(n.slice(0,3))<=15))await db.exec(await readFile(new URL(n,dir),'utf8'));
 console.log('SQL_ENGINE',(await one('SELECT version() AS version')).version);
 subject=(await one("INSERT INTO erafield_private.flag_subjects(subject_key,display_name,subject_kind) VALUES('outbox-fixture','Fixture subject','polity') RETURNING subject_id")).subject_id;
 await q("INSERT INTO erafield_private.flag_assets(asset_sha256,image_bytes,media_type,width_px,height_px,validation_sha256,storage_sha256) VALUES($1,1234,'image/png',300,200,$2,$2)",[h,h2]);
 // Real populated migration path: previously delivered job, active lease,
 // governance intent, appeal review and reinstatement all exist before 016.
 const p=await fixture(),l=await claim();assert.equal(l.event_id,p.event);
 await finish(l.event_id,l.lease_id,'delivered','123456789012345678');
 const t=await fixture(),active=await claim();assert.equal(active.event_id,t.event);
 const g=await governance('appoint_moderator'),id=await appeal(p);
 await review(p,id);const restored=await restore(p,id);
 const oldJob=await job(p.event),oldLease=await job(t.event),oldAttempts=await count('moderation_delivery_attempts'),oldResults=await count('moderation_delivery_results');
 legacy={p,t,g,id,restored,l,active,oldJob,oldLease,oldAttempts,oldResults};
 // Historical 016/017 queue regression; 018 adds separate publication events.
 for(const n of migrations.filter(n=>Number(n.slice(0,3))>=16&&Number(n.slice(0,3))<=17))await db.exec(await readFile(new URL(n,dir),'utf8'));
});
after(async()=>{if(db)await db.close();});
test('populated upgrade preserves delivered state, live lease and historical attempt/result rows; backfills all intents',async()=>{
 const x=legacy;
 assert.deepEqual(await job(x.p.event),x.oldJob);assert.deepEqual(await job(x.t.event),x.oldLease);
 assert.equal(await count('moderation_delivery_attempts'),x.oldAttempts);assert.equal(await count('moderation_delivery_results'),x.oldResults);
 assert.equal(await count('community_audit_intents'),5);assert.equal(await count('moderation_delivery_jobs'),5);
 const rows=(await projection()).rows;
 assert.equal(rows.length,5);assert.equal(rows.find(r=>r.event_id===x.g.e).channel_key,'staff-logs');
 assert.equal(rows.find(r=>r.event_id===x.restored).action,'reinstated');
 const notice=await notices(x.p.a);assert.deepEqual(new Set(notice.map(n=>n.notice_kind)),new Set(['appeal-reviewed','content-reinstated']));
 assert.deepEqual(await notices(x.p.b),[]);
 assert.equal((await read(x.t.event,x.active.lease_id)).event_kind,'content-decision');
 await finish(x.t.event,x.active.lease_id,'delivered','123456789012345679');
 const seen=[];
 for(let i=0;i<3;i++){const l=await claim();const payload=await read(l.event_id,l.lease_id);seen.push(payload.event_kind);await finish(l.event_id,l.lease_id,'delivered',String(123456789012345680n+BigInt(i)));}
 assert.deepEqual(new Set(seen),new Set(['account-governance','appeal-review','content-reinstatement']));assert.equal(await claim(),undefined);
});
test('new actions enqueue one event each with exact source routing and redacted projection',async()=>{
 const p=await fixture(),g=await governance(),id=await appeal(p),key=randomUUID();
 await review(p,id,key);await review(p,id,key);
 const restoreKey=randomUUID(),restored=await restore(p,id,restoreKey);assert.equal(await restore(p,id,restoreKey),restored);
 const rows=(await projection()).rows.filter(r=>[p.f,g.b].includes(r.target_id));
 assert.equal(rows.length,4);assert.equal(new Set(rows.map(r=>r.event_id)).size,4);
 assert.deepEqual(new Set(rows.map(r=>r.event_kind)),new Set(['content-decision','account-governance','appeal-review','content-reinstatement']));
 for(const row of rows){
  assert.deepEqual(Object.keys(row).sort(),['event_id','channel_key','event_kind','target_kind','target_id','version_id','action','recorded_at'].sort());
  assert.equal(row.channel_key,'moderation-logs');assert.ok(!JSON.stringify(row).includes('PRIVATE'));assert.ok(!JSON.stringify(row).includes('SECRET'));
  assert.equal((await job(row.event_id)).state,'pending');
 }
 assert.equal((await notices(p.a)).length,2);assert.deepEqual(await notices(p.b),[]);
 assert.equal(await count('community_audit_intents'),await count('moderation_delivery_jobs'));
 assert.equal((await projection()).rows.length,await count('community_audit_intents'));
 for(let i=0;i<4;i++){const l=await claim();assert.ok(rows.some(r=>r.event_id===l.event_id));await finish(l.event_id,l.lease_id,'delivered',String(223456789012345680n+BigInt(i)));}
 assert.equal(await claim(),undefined);
});
test('claim payload requires exact unexpired lease; terminal or wrong tokens cannot retrieve it',async()=>{
 const g=await governance('appoint_moderator');
 await deny(read(g.e,randomUUID()),'DELIVERY_LEASE_INVALID');
 const l=await claim();assert.equal(l.event_id,g.e);
 await deny(read(g.e,randomUUID()),'DELIVERY_LEASE_INVALID');
 const payload=await read(g.e,l.lease_id);assert.equal(payload.channel_key,'staff-logs');assert.equal(payload.target_id,g.b);
 await finish(g.e,l.lease_id,'uncertain');await deny(read(g.e,l.lease_id),'DELIVERY_LEASE_INVALID');assert.equal(await claim(),undefined);
});
test('appeal review notice and outbox roll back atomically with review; upholding notifies owner only',async()=>{
 const p=await fixture(),id=await appeal(p),before=await count('community_audit_intents');
 await assert.rejects(db.transaction(async tx=>{await tx.query("SELECT erafield_private.review_content_appeal($1,$2,$3,'uphold','Rollback fixture')",[p.n,randomUUID(),id]);throw new Error('rollback fixture');}),/rollback fixture/);
 assert.equal(await count('community_audit_intents'),before);assert.deepEqual(await notices(p.a),[]);
 await review(p,id,randomUUID(),'uphold');
 const rows=await notices(p.a);assert.equal(rows.length,1);assert.equal(rows[0].outcome,'uphold');assert.equal(rows[0].reason,'PRIVATE REVIEW');assert.deepEqual(await notices(p.b),[]);
 assert.equal((await job(rows[0].event_id)).state,'pending');
});
test('restoration rollback removes its unified intent, job and notice as well as visibility change',async()=>{
 const p=await fixture(),id=await appeal(p);await review(p,id);const before=await count('community_audit_intents');
 await assert.rejects(db.transaction(async tx=>{await tx.query("SELECT erafield_private.reinstate_content($1,$2,$3,$4,$5,$5,$6,'Rollback fixture')",[p.n,randomUUID(),id,h,h2,h3]);throw new Error('rollback fixture');}),/rollback fixture/);
 assert.equal(await count('community_audit_intents'),before);assert.equal((await notices(p.a)).length,1);
 assert.equal(await one('SELECT * FROM erafield_private.flag_catalogue WHERE flag_id=$1',[p.f]),undefined);
 await restore(p,id);assert.ok(await one('SELECT * FROM erafield_private.flag_catalogue WHERE flag_id=$1',[p.f]));assert.equal((await notices(p.a)).length,2);
});
test('unified event histories are immutable and ungranted, no direct client dispatch',async()=>{
 const e=legacy.p.event;
 await assert.rejects(q('DELETE FROM erafield_private.community_audit_intents WHERE event_id=$1',[e]),{code:'23514'});
 for(const r of ['anon','authenticated','service_role']){
  for(const name of ['community_audit_intents','community_audit_projection','appeal_outcome_notices'])assert.equal((await one("SELECT has_table_privilege($1,$2,'SELECT') AS allowed",[r,'erafield_private.'+name])).allowed,false);
  assert.equal((await one("SELECT has_function_privilege($1,'erafield_private.read_claimed_community_audit(uuid,uuid)','EXECUTE') AS allowed",[r])).allowed,false);
 }
});
