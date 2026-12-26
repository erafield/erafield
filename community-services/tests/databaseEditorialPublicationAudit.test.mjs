import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
let db,seq=0,subject,legacy;
const h='a'.repeat(64),h2='b'.repeat(64);
const q=(sql,p=[])=>db.query(sql,p),one=async(sql,p=[])=>(await q(sql,p)).rows[0];
async function account(role='player'){
 const a=(await one('INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id',['Editorial_'+(++seq)])).account_id;
 if(role!=='player'){
  await q('UPDATE erafield_private.accounts SET role=$1 WHERE account_id=$2',[role,a]);
  await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[a,String(910000000000000000n+BigInt(seq)),randomUUID(),h]);
 }return a;
}
async function stage(a,s=null,n=1,base=null){
 s??=(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[a])).scenario_id;
 const v=(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,$2,'PRIVATE TITLE',$3,1000) RETURNING version_id",[s,n,h])).version_id;
 const r=(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5) AS id',[a,randomUUID(),s,v,base])).id;
 return {a,s,v,r};
}
async function finalize(p){
 await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES($1,$2,$3,$3,$3)',[p.s,p.v,h]);
 await q('SELECT erafield_private.finalize_publication($1,$2)',[p.a,p.r]);
}
const flag=async(a,k=randomUUID())=>(await one("SELECT erafield_private.publish_community_flag($1,$2,$3,$4,'PRIVATE FLAG','historical','national','republic',1900,1950,ARRAY['history','national','fixture'],'Private credit','Private source','Fixture rights',$5) AS id",[a,k,subject,h,h2])).id;
const schedule=async(m,p,key,start,end,slot=1)=>(await one("SELECT erafield_private.schedule_featured($1,$2,$3,$4,$5,$6::timestamptz,$7::timestamptz,'PRIVATE REASON') AS id",[m,key,p.s,p.v,slot,start,end])).id;
const cancel=(m,key,f)=>q("SELECT erafield_private.cancel_featured($1,$2,$3,'PRIVATE CANCELLATION')",[m,key,f]);
const rows=async id=>(await q('SELECT * FROM erafield_private.community_audit_projection WHERE target_id=$1 ORDER BY recorded_at,event_id',[id])).rows;
const job=e=>one('SELECT * FROM erafield_private.moderation_delivery_jobs WHERE event_id=$1',[e]);
const window=()=>[new Date(Date.now()-60000).toISOString(),new Date(Date.now()+3600000).toISOString()];
before(async()=>{
 db=new PGlite();await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
 const dir=new URL('../database/',import.meta.url),names=(await readdir(dir)).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort();
 for(const n of names.filter(n=>Number(n.slice(0,3))<=17))await db.exec(await readFile(new URL(n,dir),'utf8'));
 console.log('SQL_ENGINE',(await one('SELECT version() AS version')).version);
 subject=(await one("INSERT INTO erafield_private.flag_subjects(subject_key,display_name,subject_kind) VALUES('editorial-fixture','Fixture subject','polity') RETURNING subject_id")).subject_id;
 await q("INSERT INTO erafield_private.flag_assets(asset_sha256,image_bytes,media_type,width_px,height_px,validation_sha256,storage_sha256) VALUES($1,1234,'image/png',300,200,$2,$2)",[h,h2]);
 const a=await account(),m=await account('administrator'),b=await account();
 const p=await stage(a);await finalize(p);const [start,end]=window(),f=await schedule(m,p,randomUUID(),start,end);
 const p2=await stage(a,p.s,2,p.v);await finalize(p2);await cancel(m,randomUUID(),f);
 const pending=await stage(a),cancelled=await stage(b);await q('SELECT erafield_private.cancel_publication($1,$2)',[b,cancelled.r]);
 const fl=await flag(a);
 const e=(await one("SELECT erafield_private.apply_account_governance($1,$2,$3,'restrict_publishing','player','active',NULL,0,7,'PRIVATE GOVERNANCE') AS id",[m,randomUUID(),b])).id;
 const l=await one('SELECT * FROM erafield_private.claim_moderation_delivery()');assert.equal(l.event_id,e);
 await q("SELECT erafield_private.finish_moderation_delivery($1,$2,'delivered','123456789012345678')",[e,l.lease_id]);
 legacy={p,p2,pending,cancelled,fl,e,job:await job(e)};
 for(const n of names.filter(n=>Number(n.slice(0,3))>=18))await db.exec(await readFile(new URL(n,dir),'utf8'));
});
after(async()=>{if(db)await db.close();});
test('populated upgrade backfills exact publications and editorial history; preserves old delivered job',async()=>{
 const x=legacy,r=await rows(x.p.s);
 assert.equal(r.length,4);assert.deepEqual(new Set(r.map(y=>y.action)),new Set(['new','update','scheduled','cancelled']));
 assert.equal(r.find(y=>y.action==='scheduled').version_id,x.p.v);
 assert.equal(r.find(y=>y.action==='cancelled').version_id,x.p.v);
 assert.equal(r.find(y=>y.action==='update').version_id,x.p2.v);
 assert.deepEqual(await rows(x.pending.s),[]);assert.deepEqual(await rows(x.cancelled.s),[]);
 assert.equal((await rows(x.fl))[0].event_kind,'flag-publication');
 assert.deepEqual(await job(x.e),x.job);
});
test('new scenario finalization only, update and exact replay; Feature keeps reviewed version',async()=>{
 const a=await account(),m=await account('moderator'),p=await stage(a);
 assert.deepEqual(await rows(p.s),[]);await finalize(p);
 await q('SELECT erafield_private.finalize_publication($1,$2)',[a,p.r]);assert.equal((await rows(p.s)).length,1);
 const [start,end]=window(),key=randomUUID(),f=await schedule(m,p,key,start,end);
 assert.equal(await schedule(m,p,key,start,end),f);
 const p2=await stage(a,p.s,2,p.v);await finalize(p2);
 const current=await one('SELECT version_id FROM erafield_private.list_workshop_featured() WHERE scenario_id=$1',[p.s]);assert.equal(current.version_id,p2.v);
 const cancelKey=randomUUID();await cancel(m,cancelKey,f);await cancel(m,cancelKey,f);
 const r=await rows(p.s);assert.equal(r.length,4);
 assert.equal(r.find(x=>x.action==='cancelled').version_id,p.v);
 assert.equal(r.find(x=>x.action==='scheduled').channel_key,'editorial-logs');
 assert.equal(r.find(x=>x.action==='update').channel_key,'publication-logs');
 for(const x of r){assert.ok(!JSON.stringify(x).includes('PRIVATE'));assert.equal((await job(x.event_id)).state,'pending');}
});
test('flag publication records immutable identity once, no private text',async()=>{
 const a=await account(),key=randomUUID(),f=await flag(a,key);assert.equal(await flag(a,key),f);
 const r=await rows(f);assert.equal(r.length,1);assert.equal(r[0].action,'new');assert.equal(r[0].channel_key,'publication-logs');assert.equal(r[0].version_id,null);
 assert.ok(!JSON.stringify(r[0]).includes('PRIVATE'));
});
test('publication and editorial capture atomic on rollback',async()=>{
 const a=await account(),m=await account('moderator'),p=await stage(a);
 await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES($1,$2,$3,$3,$3)',[p.s,p.v,h]);
 await assert.rejects(db.transaction(async tx=>{await tx.query('SELECT erafield_private.finalize_publication($1,$2)',[a,p.r]);throw new Error('rollback fixture');}),/rollback fixture/);
 assert.deepEqual(await rows(p.s),[]);await q('SELECT erafield_private.finalize_publication($1,$2)',[a,p.r]);
 const [start,end]=window();
 await assert.rejects(db.transaction(async tx=>{await tx.query("SELECT erafield_private.schedule_featured($1,$2,$3,$4,2,$5::timestamptz,$6::timestamptz,'Fixture')",[m,randomUUID(),p.s,p.v,start,end]);throw new Error('rollback fixture');}),/rollback fixture/);
 assert.equal((await rows(p.s)).length,1);
});
test('full chain queue projections remain one-to-one; leased payloads redacted across all sources',async()=>{
 const n=await one('SELECT (SELECT count(*) FROM erafield_private.community_audit_intents)::int AS intents,(SELECT count(*) FROM erafield_private.community_audit_projection)::int AS projections,(SELECT count(*) FROM erafield_private.moderation_delivery_jobs)::int AS jobs');
 assert.equal(n.intents,n.projections);assert.equal(n.intents,n.jobs);
 let seen=new Set(),l;
 while((l=await one('SELECT * FROM erafield_private.claim_moderation_delivery()'))){
  const r=await one('SELECT * FROM erafield_private.read_claimed_community_audit($1,$2)',[l.event_id,l.lease_id]);
  seen.add(r.event_kind);assert.deepEqual(Object.keys(r).sort(),['event_id','channel_key','event_kind','target_kind','target_id','version_id','action','recorded_at'].sort());
  await q("SELECT erafield_private.finish_moderation_delivery($1,$2,'delivered','123456789012345679')",[l.event_id,l.lease_id]);
 }
 for(const kind of ['featured-editorial','scenario-publication','flag-publication'])assert.ok(seen.has(kind));
});
test('new sources do not grant clients audit access',async()=>{
 for(const r of ['anon','authenticated','service_role']){
  assert.equal((await one("SELECT has_table_privilege($1,'erafield_private.community_audit_projection','SELECT') AS allowed",[r])).allowed,false);
  assert.equal((await one("SELECT has_function_privilege($1,'erafield_private.capture_editorial_publication_audit()','EXECUTE') AS allowed",[r])).allowed,false);
 }
});
