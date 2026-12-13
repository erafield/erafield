import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
let db,seq=0;
const hash='a'.repeat(64),hour=3600000;
const q=(sql,params=[])=>db.query(sql,params);
const one=async(sql,params=[])=>(await q(sql,params)).rows[0];
const deny=(promise,message)=>assert.rejects(promise,e=>e.code==='23514'&&e.message===message);
const account=async()=>(await one('INSERT INTO erafield_private.accounts(username) VALUES ($1) RETURNING account_id',['Featured_'+(++seq)])).account_id;
async function staff(role='moderator'){
  const a=await account();
  // Migration-owner synthetic role assignment only; no production staff workflow.
  await q('UPDATE erafield_private.accounts SET role=$1 WHERE account_id=$2',[role,a]);return a;
}
const draft=async a=>(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES ($1) RETURNING scenario_id',[a])).scenario_id;
async function version(s,ordinal=1){return (await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES ($1,$2,'Synthetic fixture',$3,1000) RETURNING version_id",[s,ordinal,hash])).version_id;}
async function publish(a,s,v,previous=null){
  const r=(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5) AS id',[a,randomUUID(),s,v,previous])).id;
  await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES ($1,$2,$3,$3,$3)',[s,v,hash]);
  await q('SELECT erafield_private.finalize_publication($1,$2)',[a,r]);
}
async function fixture(a){a??=await account();const s=await draft(a),v=await version(s);await publish(a,s,v);return {a,s,v};}
const window=(start=-1,end=1)=>({start:new Date(Date.now()+start*hour).toISOString(),end:new Date(Date.now()+end*hour).toISOString()});
const schedule=async(a,p,slot,w,key=randomUUID(),reason='Editorial discovery fixture')=>(await one('SELECT erafield_private.schedule_featured($1,$2,$3,$4,$5,$6,$7,$8) AS id',[a,key,p.s,p.v,slot,w.start,w.end,reason])).id;
const cancel=async(a,id,key=randomUUID(),reason='Rotation adjustment fixture')=>(await one('SELECT erafield_private.cancel_featured($1,$2,$3,$4) AS id',[a,key,id,reason])).id;
const listed=async()=>(await q('SELECT * FROM erafield_private.list_workshop_featured()')).rows;
const history=id=>one('SELECT * FROM erafield_private.featured_assignments WHERE assignment_id=$1',[id]);
before(async()=>{
  db=new PGlite();
  await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
  const dir=new URL('../database/',import.meta.url);
  for(const name of (await readdir(dir)).filter(n=>/^00[1-9]_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL(name,dir),'utf8'));
  console.log('SQL_ENGINE',(await one('SELECT version() AS version')).version);
});
after(async()=>{if(db)await db.close();});
test('featured: staff can schedule a public exact version and record reason',async()=>{
  const a=await staff(),p=await fixture(),w=window(),key=randomUUID(),id=await schedule(a,p,1,w,key);
  const old=await history(id);assert.equal(old.actor_id,a);assert.equal(old.version_id,p.v);assert.equal(old.reason,'Editorial discovery fixture');
  assert.equal(await schedule(a,p,1,w,key),id);assert.deepEqual(await history(id),old);
  await deny(schedule(a,p,2,w,key),'IDEMPOTENCY_CONFLICT');
  const rows=await listed();assert.equal(rows.length,1);assert.equal(rows[0].scenario_id,p.s);assert.equal(rows[0].featured_slot,1);
  for(const k of ['reason','actor_id','request_id','object_key','storage_receipt_sha256'])assert.ok(!Object.hasOwn(rows[0],k));
  await cancel(a,id);
});
test('featured: ordinary, inactive and self-featuring staff denied',async()=>{
  const a=await account(),p=await fixture(),m=await staff(),own=await fixture(m),w=window();
  await deny(schedule(a,p,1,w),'STAFF_REQUIRED');
  await deny(schedule(m,own,1,w),'SELF_FEATURE_DENIED');
  await q("UPDATE erafield_private.accounts SET status='disabled' WHERE account_id=$1",[m]);
  await deny(schedule(m,p,1,w),'ACCOUNT_INACTIVE');
});
test('featured: administrator can schedule but cannot self-feature',async()=>{
  const a=await staff('administrator'),p=await fixture(),own=await fixture(a),w=window();
  await deny(schedule(a,own,1,w),'SELF_FEATURE_DENIED');const id=await schedule(a,p,1,w);await cancel(a,id);
});
test('featured: invalid slots, expired, reversed, excessive and distant windows denied',async()=>{
  const a=await staff(),p=await fixture();
  for(const slot of [0,6,null])await deny(schedule(a,p,slot,window()),'INVALID_FEATURED_WINDOW');
  for(const w of [window(-2,-1),window(2,1),window(-25,1),window(1,722),window(2161,2162),{start:null,end:window().end},{start:'infinity',end:'infinity'}])await deny(schedule(a,p,1,w),'INVALID_FEATURED_WINDOW');
});
test('featured: blank or invalid reasons rejected and no schedule created',async()=>{
  const a=await staff(),p=await fixture();
  for(const reason of ['','   ','x'.repeat(1001),'bad\nreason'])await assert.rejects(schedule(a,p,1,window(),randomUUID(),reason),{code:'23514'});
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.featured_assignments WHERE scenario_id=$1',[p.s])).n,0);
});
test('featured: draft, staged update and foreign version cannot be scheduled',async()=>{
  const a=await staff(),p=await fixture(),s=await draft(p.a),v=await version(s),next=await version(p.s,2),w=window();
  await deny(schedule(a,{s,v},1,w),'SCENARIO_VERSION_NOT_PUBLIC');
  await deny(schedule(a,{s:p.s,v:next},1,w),'SCENARIO_VERSION_NOT_PUBLIC');
  await deny(schedule(a,{s:p.s,v},1,w),'SCENARIO_VERSION_NOT_PUBLIC');
});
test('featured: slot and scenario overlap rejected across separate staff accounts',async()=>{
  const a=await staff(),b=await staff(),p=await fixture(),t=await fixture(),w=window(24,48);
  const id=await schedule(a,p,1,w);
  await deny(schedule(b,t,1,w),'FEATURED_WINDOW_OVERLAP');
  await deny(schedule(b,p,2,w),'FEATURED_WINDOW_OVERLAP');
  const tId=await schedule(b,t,2,w);
  assert.deepEqual(await listed(),[]);await cancel(a,id);await cancel(b,tId);
});
test('featured: adjacent half-open windows permitted and future schedules hidden',async()=>{
  const a=await staff(),p=await fixture(),t=await fixture(),w=window(24,48),later={start:w.end,end:window(72,73).start};
  const x=await schedule(a,p,1,w),y=await schedule(a,t,1,later);
  assert.deepEqual(await listed(),[]);await cancel(a,x);await cancel(a,y);
});
test('featured: exactly five active slots and deterministic order',async()=>{
  const a=await staff(),w=window(),ids=[],scenarios=[];
  for(const slot of [5,3,1,4,2]){
    const p=await fixture();ids.push(await schedule(a,p,slot,w));scenarios.push(p.s);
  }
  const rows=await listed();assert.deepEqual(rows.map(r=>r.featured_slot),[1,2,3,4,5]);
  assert.equal(new Set(rows.map(r=>r.scenario_id)).size,5);
  for(const id of ids)await cancel(a,id);
});
test('featured: cancelled window frees capacity, preserves audit, exact cancellation replay',async()=>{
  const a=await staff(),b=await staff(),p=await fixture(),t=await fixture(),w=window(),id=await schedule(a,p,1,w),key=randomUUID();
  await cancel(b,id,key);await cancel(b,id,key);assert.ok(await history(id));
  assert.equal((await one('SELECT actor_id FROM erafield_private.featured_cancellations WHERE assignment_id=$1',[id])).actor_id,b);
  await deny(cancel(b,id,key,'changed'),'IDEMPOTENCY_CONFLICT');
  await deny(cancel(a,id),'FEATURED_ALREADY_CANCELLED');
  assert.deepEqual(await listed(),[]);const next=await schedule(a,t,1,w);await cancel(a,next);
});
test('featured: superseded version hidden, no automatic substitution',async()=>{
  const a=await staff(),p=await fixture(),id=await schedule(a,p,1,window());
  const next=await version(p.s,2);await publish(p.a,p.s,next,p.v);
  assert.deepEqual(await listed(),[]);assert.ok(await history(id));
  await deny(schedule(a,p,2,window()),'SCENARIO_VERSION_NOT_PUBLIC');
  await cancel(a,id);
  const newId=await schedule(a,{s:p.s,v:next},1,window());assert.equal((await listed())[0].version_id,next);await cancel(a,newId);
});
test('featured: unlisted and withdrawn scenario disappear immediately',async()=>{
  const a=await staff();
  for(const visibility of ['unlisted','withdrawn']){
    const p=await fixture(),id=await schedule(a,p,1,window());
    await q('UPDATE erafield_private.scenarios SET visibility=$1 WHERE scenario_id=$2',[visibility,p.s]);
    assert.deepEqual(await listed(),[]);await deny(schedule(a,p,2,window()),'SCENARIO_VERSION_NOT_PUBLIC');await cancel(a,id);
  }
});
test('featured: elapsed schedule hidden and expired cancellation denied',async()=>{
  const a=await staff(),p=await fixture();
  // Synthetic historic fixture inserted as migration owner only; never exposed.
  const id=(await one("INSERT INTO erafield_private.featured_assignments(actor_id,request_id,scenario_id,version_id,slot,starts_at,ends_at,reason) VALUES ($1,$2,$3,$4,1,clock_timestamp()-interval '2 hours',clock_timestamp()-interval '1 hour','Historic fixture') RETURNING assignment_id",[a,randomUUID(),p.s,p.v])).assignment_id;
  assert.deepEqual(await listed(),[]);await deny(cancel(a,id),'FEATURED_ASSIGNMENT_NOT_ACTIVE_OR_FUTURE');
});
test('featured: immutable audit history; failed transaction leaves no assignment',async()=>{
  const a=await staff(),p=await fixture(),w=window(),key=randomUUID();
  await assert.rejects(db.transaction(async tx=>{
    await tx.query('SELECT erafield_private.schedule_featured($1,$2,$3,$4,1,$5,$6,$7)',[a,key,p.s,p.v,w.start,w.end,'Rollback fixture']);throw new Error('rollback fixture');
  }),/rollback fixture/);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.featured_assignments WHERE actor_id=$1 AND request_id=$2',[a,key])).n,0);
  const id=await schedule(a,p,1,w);await cancel(a,id);
  await deny(q("UPDATE erafield_private.featured_assignments SET reason='rewritten' WHERE assignment_id=$1",[id]),'IMMUTABLE_FEATURED_HISTORY');
  await deny(q('DELETE FROM erafield_private.featured_cancellations WHERE assignment_id=$1',[id]),'IMMUTABLE_FEATURED_HISTORY');
});
test('featured: client roles denied and ordinary accidental read grant remains RLS denied',async()=>{
  for(const role of ['anon','authenticated','service_role']){
    const r=await one("SELECT has_table_privilege($1,'erafield_private.featured_assignments','SELECT') AS read,has_function_privilege($1,'erafield_private.schedule_featured(uuid,uuid,uuid,uuid,integer,timestamptz,timestamptz,text)','EXECUTE') AS schedule,has_table_privilege($1,'erafield_private.workshop_featured','SELECT') AS view",[role]);
    assert.deepEqual(r,{read:false,schedule:false,view:false});
  }
  await db.exec('GRANT USAGE ON SCHEMA erafield_private TO authenticated; GRANT SELECT ON erafield_private.featured_assignments TO authenticated; SET ROLE authenticated;');
  try{assert.deepEqual((await q('SELECT * FROM erafield_private.featured_assignments')).rows,[]);}
  finally{await db.exec('RESET ROLE; REVOKE SELECT ON erafield_private.featured_assignments FROM authenticated; REVOKE USAGE ON SCHEMA erafield_private FROM authenticated;');}
});
