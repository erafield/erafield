import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
let db,seq=0,subject;
const h='a'.repeat(64),h2='b'.repeat(64),h3='c'.repeat(64);
const q=(sql,p=[])=>db.query(sql,p),one=async(sql,p=[])=>(await q(sql,p)).rows[0];
const deny=(promise,message)=>assert.rejects(promise,e=>e.code==='23514'&&e.message===message);
const account=async(role='player')=>{
 const a=(await one('INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id',['Restore_'+(++seq)])).account_id;
 if(role!=='player'){
  await q('UPDATE erafield_private.accounts SET role=$1 WHERE account_id=$2',[role,a]);
  await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[a,String(700000000000000000n+BigInt(seq)),randomUUID(),h]);
 }return a;
};
const flag=async(a)=>(await one("SELECT erafield_private.publish_community_flag($1,$2,$3,$4,'Restore fixture','historical','national','republic',1900,1950,ARRAY['history','national','fixture'],'Fixture','Fixture source','Fixture rights',$5) AS id",[a,randomUUID(),subject,h,h2])).id;
async function stage(a,s=null,n=1,base=null){
 s??=(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[a])).scenario_id;
 const v=(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,$2,'Restore fixture',$3,1000) RETURNING version_id",[s,n,h])).version_id;
 const reservation=(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5) AS id',[a,randomUUID(),s,v,base])).id;
 return {s,v,reservation};
}
async function publish(a,s=null,n=1,base=null){
 const p=await stage(a,s,n,base);
 await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES($1,$2,$3,$3,$3)',[p.s,p.v,h]);
 await q('SELECT erafield_private.finalize_publication($1,$2)',[a,p.reservation]);return p;
}
const report=async(a,p)=>(await one("SELECT erafield_private.submit_content_report($1,$2,$3,$4,$5,'metadata','Fixture report') AS id",[a,randomUUID(),p.s??null,p.v??null,p.f??null])).id;
const unlist=async(a,r)=>(await one("SELECT erafield_private.decide_content_report($1,$2,$3,'unlist','Fixture reason') AS id",[a,randomUUID(),r])).id;
const appeal=async(a,d)=>(await one("SELECT erafield_private.submit_content_appeal($1,$2,$3,'Fixture appeal') AS id",[a,randomUUID(),d])).id;
const review=(a,p,o='recommend_reinstatement')=>q("SELECT erafield_private.review_content_appeal($1,$2,$3,$4,'Independent review')",[a,randomUUID(),p,o]);
const restore=async(a,p,key=randomUUID(),digest=h,reason='Revalidated exact fixture',validation=h2)=>(await one('SELECT erafield_private.reinstate_content($1,$2,$3,$4,$5,$6,$7,$8) AS id',[a,key,p,digest,validation,h2,h3,reason])).id;
const publicFlag=f=>one('SELECT * FROM erafield_private.flag_catalogue WHERE flag_id=$1',[f]);
const publicScenario=s=>one('SELECT * FROM erafield_private.workshop_publications WHERE scenario_id=$1',[s]);
const scenarioState=s=>one('SELECT visibility,current_version_id,visibility_revision::text AS revision FROM erafield_private.scenarios WHERE scenario_id=$1',[s]);
async function fixture(kind='flag',recommended=true){
 const a=await account(),b=await account(),m=await account('moderator'),n=await account('moderator');
 const p=kind==='flag'?{f:await flag(a)}:await publish(a);
 const r=await report(b,p),d=await unlist(m,r),appealId=await appeal(a,d);
 if(recommended)await review(n,appealId);
 return {a,b,m,n,r,d,appealId,...p};
}
before(async()=>{
 db=new PGlite();await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
 const dir=new URL('../database/',import.meta.url);
 for(const n of (await readdir(dir)).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL(n,dir),'utf8'));
 console.log('SQL_ENGINE',(await one('SELECT version() AS version')).version);
 subject=(await one("INSERT INTO erafield_private.flag_subjects(subject_key,display_name,subject_kind) VALUES('restore-fixture','Fixture subject','polity') RETURNING subject_id")).subject_id;
 await q("INSERT INTO erafield_private.flag_assets(asset_sha256,image_bytes,media_type,width_px,height_px,validation_sha256,storage_sha256) VALUES($1,1234,'image/png',300,200,$2,$2)",[h,h2]);
});
after(async()=>{if(db)await db.close();});
test('recommendation alone does not restore; exact content digest and valid evidence required',async()=>{
 const p=await fixture('flag',false);
 await deny(restore(p.n,p.appealId),'REINSTATEMENT_NOT_RECOMMENDED');
 await review(p.n,p.appealId);assert.equal(await publicFlag(p.f),undefined);
 await deny(restore(p.n,p.appealId,randomUUID(),h3),'REINSTATEMENT_DIGEST_MISMATCH');
 await assert.rejects(restore(p.n,p.appealId,randomUUID(),h,'Reason','invalid'),{code:'23514'});
 assert.equal(await publicFlag(p.f),undefined);
 await restore(p.n,p.appealId);assert.ok(await publicFlag(p.f));
});
test('upheld unlisting cannot be reinstated; original staff, reporter and owner excluded',async()=>{
 const p=await fixture('flag',false);await review(p.n,p.appealId,'uphold');
 await deny(restore(p.n,p.appealId),'REINSTATEMENT_NOT_RECOMMENDED');
 const t=await fixture();await deny(restore(t.m,t.appealId),'APPEAL_CONFLICT_OF_INTEREST');
 await deny(restore(t.a,t.appealId),'STAFF_REQUIRED');
 await q("UPDATE erafield_private.accounts SET role='moderator' WHERE account_id=$1",[t.b]);
 await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[t.b,String(710000000000000000n+BigInt(seq)),randomUUID(),h]);
 await deny(restore(t.b,t.appealId),'APPEAL_CONFLICT_OF_INTEREST');
});
test('flag repeated unlist/reinstate retains separate episodes; historical replay cannot restore again',async()=>{
 const p=await fixture(),key=randomUUID();
 const id=await restore(p.n,p.appealId,key);assert.ok(await publicFlag(p.f));
 assert.equal(await restore(p.n,p.appealId,key),id);
 await deny(restore(p.n,p.appealId,key,h,'Changed'),'IDEMPOTENCY_CONFLICT');
 const r2=await report(p.b,p),d2=await unlist(p.m,r2);assert.equal(await publicFlag(p.f),undefined);
 assert.equal(await restore(p.n,p.appealId,key),id);assert.equal(await publicFlag(p.f),undefined);
 await deny(restore(p.n,p.appealId),'APPEAL_ALREADY_REINSTATED');
 const a2=await appeal(p.a,d2);await review(p.n,a2);await restore(p.n,a2);assert.ok(await publicFlag(p.f));
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.flag_unlistings WHERE flag_id=$1',[p.f])).n,2);
});
test('report from before restoration cannot re-unlist without fresh evidence',async()=>{
 const a=await account(),b=await account(),m=await account('moderator'),n=await account('moderator'),f=await flag(a);
 const r=await report(b,{f}),stale=await report(b,{f}),d=await unlist(m,r),p=await appeal(a,d);
 await review(n,p);await restore(n,p);
 await deny(unlist(m,stale),'STALE_REPORT_EPISODE');assert.ok(await publicFlag(f));
 const fresh=await report(b,{f});await unlist(m,fresh);assert.equal(await publicFlag(f),undefined);
});
test('scenario same-version restoration retains original publication ledger; old receipt cannot reopen later epoch',async()=>{
 const p=await fixture('scenario'),key=randomUUID(),before=await scenarioState(p.s);
 assert.equal(before.visibility,'unlisted');await deny(q("UPDATE erafield_private.scenarios SET visibility='published' WHERE scenario_id=$1",[p.s]),'SCENARIO_REPUBLICATION_UNIMPLEMENTED');
 const id=await restore(p.n,p.appealId,key);
 const after=await scenarioState(p.s);assert.equal(after.visibility,'published');assert.equal(after.current_version_id,p.v);assert.equal(Number(after.revision),Number(before.revision)+1);
 assert.equal((await publicScenario(p.s)).version_id,p.v);
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.publication_reservations WHERE scenario_id=$1 AND finalized_at IS NOT NULL',[p.s])).n,1);
 const r2=await report(p.b,p),d2=await unlist(p.m,r2);
 await deny(q("UPDATE erafield_private.scenarios SET visibility='published' WHERE scenario_id=$1",[p.s]),'SCENARIO_REPUBLICATION_UNIMPLEMENTED');
 assert.equal(await restore(p.n,p.appealId,key),id);assert.equal(await publicScenario(p.s),undefined);
 const a2=await appeal(p.a,d2);await review(p.n,a2);await restore(p.n,a2);assert.ok(await publicScenario(p.s));
});
test('scenario restoration checks published plus live pending capacity and current byte ceiling',async()=>{
 const p=await fixture('scenario'),pending=await stage(p.a);
 await q('UPDATE erafield_private.publication_policy SET max_published=1 WHERE singleton');
 try{await deny(restore(p.n,p.appealId),'PUBLISHED_SCENARIO_LIMIT');assert.equal(await publicScenario(p.s),undefined);
  await q('SELECT erafield_private.cancel_publication($1,$2)',[p.a,pending.reservation]);
  await q('UPDATE erafield_private.publication_policy SET max_package_bytes=999 WHERE singleton');
  await deny(restore(p.n,p.appealId),'PACKAGE_LIMIT');
  await q('UPDATE erafield_private.publication_policy SET max_package_bytes=50000000 WHERE singleton');
  await restore(p.n,p.appealId);assert.ok(await publicScenario(p.s));
 }finally{await q('UPDATE erafield_private.publication_policy SET max_published=50,max_package_bytes=50000000 WHERE singleton');}
});
test('restoration respects active account and publishing restrictions',async()=>{
 const p=await fixture(),admin=await account('administrator');
 await q("SELECT erafield_private.apply_account_governance($1,$2,$3,'restrict_publishing','player','active',NULL,0,1,'Fixture restriction')",[admin,randomUUID(),p.a]);
 await deny(restore(p.n,p.appealId),'PUBLISHING_RESTRICTED');assert.equal(await publicFlag(p.f),undefined);
 const st=await one('SELECT publishing_restricted_until::text AS until,governance_revision::text AS rev FROM erafield_private.accounts WHERE account_id=$1',[p.a]);
 await q("SELECT erafield_private.apply_account_governance($1,$2,$3,'lift_publishing','player','active',$4::timestamptz,$5::bigint,NULL,'Fixture lift')",[admin,randomUUID(),p.a,st.until,st.rev]);
 await restore(p.n,p.appealId);assert.ok(await publicFlag(p.f));
 const t=await fixture();await q("UPDATE erafield_private.accounts SET status='banned' WHERE account_id=$1",[t.a]);
 await deny(restore(t.n,t.appealId),'ACCOUNT_INACTIVE');
});
test('withdrawn or unmatched unlisted content cannot be restored by direct transition',async()=>{
 const a=await account(),p=await publish(a);
 await q("UPDATE erafield_private.scenarios SET visibility='withdrawn' WHERE scenario_id=$1",[p.s]);
 await deny(q("UPDATE erafield_private.scenarios SET visibility='published' WHERE scenario_id=$1",[p.s]),'SCENARIO_REPUBLICATION_UNIMPLEMENTED');
 const t=await publish(a);await q("UPDATE erafield_private.scenarios SET visibility='unlisted' WHERE scenario_id=$1",[t.s]);
 await deny(q("UPDATE erafield_private.scenarios SET visibility='published' WHERE scenario_id=$1",[t.s]),'SCENARIO_REPUBLICATION_UNIMPLEMENTED');
 await deny(q('UPDATE erafield_private.scenarios SET visibility_revision=0 WHERE scenario_id=$1',[t.s]),'VISIBILITY_REVISION_SERVER_OWNED');
});
test('restoration receipt atomic, immutable, owner-only status',async()=>{
 const p=await fixture('scenario');
 await assert.rejects(db.transaction(async tx=>{await tx.query("SELECT erafield_private.reinstate_content($1,$2,$3,$4,$5,$5,$6,'Rollback fixture')",[p.n,randomUUID(),p.appealId,h,h2,h3]);throw new Error('rollback fixture');}),/rollback fixture/);
 assert.equal(await publicScenario(p.s),undefined);
 assert.equal(await one('SELECT * FROM erafield_private.content_reinstatements WHERE appeal_id=$1',[p.appealId]),undefined);
 await restore(p.n,p.appealId);
 const rows=(await q('SELECT * FROM erafield_private.list_content_reinstatements($1,50)',[p.a])).rows;assert.equal(rows[0].appeal_id,p.appealId);
 assert.deepEqual((await q('SELECT * FROM erafield_private.list_content_reinstatements($1,50)',[p.b])).rows,[]);
 await assert.rejects(q("UPDATE erafield_private.content_reinstatements SET reason='rewritten' WHERE appeal_id=$1",[p.appealId]),{code:'23514'});
});
test('client/service roles cannot access restoration and epoch tables or execute restoration',async()=>{
 for(const r of ['anon','authenticated','service_role']){
  for(const name of ['content_unlisting_epochs','content_reinstatements'])assert.equal((await one("SELECT has_table_privilege($1,$2,'SELECT') AS allowed",[r,'erafield_private.'+name])).allowed,false);
  assert.equal((await one("SELECT has_function_privilege($1,'erafield_private.reinstate_content(uuid,uuid,uuid,text,text,text,text,text)','EXECUTE') AS allowed",[r])).allowed,false);
 }
});

test('populated 014 upgrade retains historical unlisting and enables only matched appeal restoration',async()=>{
 const saved=db,savedSubject=subject,oldDb=new PGlite();
 try{
  db=oldDb;await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
  const dir=new URL('../database/',import.meta.url),names=(await readdir(dir)).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort();
  for(const n of names.filter(n=>Number(n.slice(0,3))<=14))await db.exec(await readFile(new URL(n,dir),'utf8'));
  subject=(await one("INSERT INTO erafield_private.flag_subjects(subject_key,display_name,subject_kind) VALUES('legacy-restore','Legacy subject','polity') RETURNING subject_id")).subject_id;
  await q("INSERT INTO erafield_private.flag_assets(asset_sha256,image_bytes,media_type,width_px,height_px,validation_sha256,storage_sha256) VALUES($1,1234,'image/png',300,200,$2,$2)",[h,h2]);
  const f=await fixture('flag'),s=await fixture('scenario');
  const orphan=await publish(s.a);await q("UPDATE erafield_private.scenarios SET visibility='unlisted' WHERE scenario_id=$1",[orphan.s]);
  const orphanFlag=await flag(f.a);await q("INSERT INTO erafield_private.flag_unlistings(flag_id,actor_id,reason) VALUES($1,$2,'Unmatched legacy fixture')",[orphanFlag,f.m]);
  const old=await one('SELECT * FROM erafield_private.flag_unlistings WHERE flag_id=$1',[f.f]);
  for(const n of names.filter(n=>Number(n.slice(0,3))>=15))await db.exec(await readFile(new URL(n,dir),'utf8'));
  assert.equal(await publicFlag(f.f),undefined);assert.equal(await publicScenario(s.s),undefined);
  const updated=await one('SELECT * FROM erafield_private.flag_unlistings WHERE flag_id=$1',[f.f]);
  assert.equal(updated.flag_id,old.flag_id);assert.equal(updated.actor_id,old.actor_id);assert.equal(updated.reason,old.reason);assert.deepEqual(updated.unlisted_at,old.unlisted_at);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.content_unlisting_epochs')).n,2);
  await restore(f.n,f.appealId);await restore(s.n,s.appealId);
  assert.ok(await publicFlag(f.f));assert.ok(await publicScenario(s.s));
  assert.equal(await publicFlag(orphanFlag),undefined);assert.equal(await publicScenario(orphan.s),undefined);
  await deny(q("UPDATE erafield_private.scenarios SET visibility='published' WHERE scenario_id=$1",[orphan.s]),'SCENARIO_REPUBLICATION_UNIMPLEMENTED');
 }finally{db=saved;subject=savedSubject;await oldDb.close();}
});
