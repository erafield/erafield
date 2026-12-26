import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
let db,seq=0;
const h='a'.repeat(64), h2='b'.repeat(64);
const q=(sql,p=[])=>db.query(sql,p),one=async(sql,p=[])=>(await q(sql,p)).rows[0];
const deny=(promise,message)=>assert.rejects(promise,e=>e.code==='23514'&&e.message===message);
const subject=()=>String(600000000000000000n+BigInt(++seq));
const observe=async(a,s,k=randomUUID(),present=true,digest=h)=>(await one('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,$4,$5) AS id',[a,s,k,present,digest])).id;
async function account(role='player',linked=false){
 const a=(await one('INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id',['Governance_'+(++seq)])).account_id;
 const s=subject();
 // Bootstrap role fixture only; real administrator appointment not provided.
 if(role!=='player')await q('UPDATE erafield_private.accounts SET role=$1 WHERE account_id=$2',[role,a]);
 if(linked)await observe(a,s);
 return {a,s};
}
const current=async a=>(await one('SELECT erafield_private.staff_discord_current($1) AS current',[a])).current;
const state=a=>one('SELECT role,status,publishing_restricted_until::text AS restriction,governance_revision::text AS revision FROM erafield_private.accounts WHERE account_id=$1',[a]);
const desired=async a=>(await one('SELECT desired_role FROM erafield_private.discord_staff_desired_roles WHERE account_id=$1',[a]))?.desired_role;
const lock=a=>q('SELECT erafield_private.lock_moderation_staff($1)',[a]);
const featuredLock=a=>q('SELECT erafield_private.lock_featured_staff($1)',[a]);
async function action(actor,target,kind,opts={}){
 const expected=opts.expected??await state(target);
 return (await one('SELECT erafield_private.apply_account_governance($1,$2,$3,$4,$5,$6,$7::timestamptz,$8::bigint,$9,$10) AS id',[actor,opts.key??randomUUID(),target,kind,expected.role,expected.status,expected.restriction,expected.revision,opts.days??null,opts.reason??'Synthetic governance decision'])).id;
}
const notices=async a=>(await q('SELECT * FROM erafield_private.list_account_governance_notices($1,50)',[a])).rows;
before(async()=>{
 db=new PGlite();await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
 const dir=new URL('../database/',import.meta.url);
 for(const n of (await readdir(dir)).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL(n,dir),'utf8'));
 console.log('SQL_ENGINE',(await one('SELECT version() AS version')).version);
});
after(async()=>{if(db)await db.close();});
test('Discord link is not staff authority; unlinked staff fail both existing gates',async()=>{
 const p=await account('player',true),m=await account('moderator');
 assert.equal(await current(p.a),true);assert.equal(await desired(p.a),'none');
 await deny(lock(p.a),'STAFF_REQUIRED');await deny(featuredLock(p.a),'STAFF_REQUIRED');
 await deny(lock(m.a),'STAFF_DISCORD_REQUIRED');await deny(featuredLock(m.a),'STAFF_DISCORD_REQUIRED');
 await observe(m.a,m.s);await lock(m.a);await featuredLock(m.a);
});
test('immutable Discord binding unique across accounts; initial absence cannot link',async()=>{
 const p=await account(),b=await account();
 await deny(observe(p.a,p.s,randomUUID(),false),'DISCORD_INITIAL_LINK_REQUIRED');
 await observe(p.a,p.s);await deny(observe(p.a,b.s),'DISCORD_BINDING_CONFLICT');
 await assert.rejects(observe(b.a,p.s),{code:'23505'});
 await assert.rejects(q('UPDATE erafield_private.staff_discord_links SET discord_subject=$1 WHERE account_id=$2',[b.s,p.a]),{code:'23514'});
});
test('membership loss denies both staff gates immediately, old observation replay cannot restore',async()=>{
 const m=await account('moderator'),key=randomUUID();await observe(m.a,m.s,key);
 assert.equal(await desired(m.a),'moderator');await observe(m.a,m.s,randomUUID(),false,h2);
 assert.equal(await current(m.a),false);assert.equal(await desired(m.a),'none');
 await deny(lock(m.a),'STAFF_DISCORD_REQUIRED');await deny(featuredLock(m.a),'STAFF_DISCORD_REQUIRED');
 await observe(m.a,m.s,key);assert.equal(await current(m.a),false);
 await deny(observe(m.a,m.s,key,false),'IDEMPOTENCY_CONFLICT');
 assert.equal((await state(m.a)).role,'moderator'); // assignment remains, authority blocked
});
test('expired membership evidence fails closed; fresh verified observation can refresh',async()=>{
 const m=await account('moderator',true);
 // Disposable clock fixture only. No production trigger bypass.
 await db.exec('ALTER TABLE erafield_private.staff_discord_observations DISABLE TRIGGER discord_observation_immutable');
 try{await q("UPDATE erafield_private.staff_discord_observations SET observed_at=clock_timestamp()-interval '25 hours' WHERE account_id=$1",[m.a]);}
 finally{await db.exec('ALTER TABLE erafield_private.staff_discord_observations ENABLE TRIGGER discord_observation_immutable');}
 assert.equal(await current(m.a),false);await deny(lock(m.a),'STAFF_DISCORD_REQUIRED');
 await observe(m.a,m.s);assert.equal(await current(m.a),true);await lock(m.a);
});
test('administrator appointment requires target evidence, active unrestricted player, no self appointment',async()=>{
 const admin=await account('administrator',true),mod=await account('moderator',true),p=await account(),other=await account('player',true);
 await deny(action(mod.a,other.a,'appoint_moderator'),'ADMIN_REQUIRED');
 await deny(action(admin.a,admin.a,'appoint_moderator'),'GOVERNANCE_SELF_OR_INVALID_TARGET');
 await deny(action(admin.a,p.a,'appoint_moderator'),'TARGET_DISCORD_REQUIRED');
 await action(mod.a,other.a,'restrict_publishing',{days:7});
 await deny(action(admin.a,other.a,'appoint_moderator'),'STAFF_TARGET_INELIGIBLE');
 await observe(p.a,p.s);const old=await state(p.a),key=randomUUID();
 const id=await action(admin.a,p.a,'appoint_moderator',{expected:old,key});
 assert.equal((await state(p.a)).role,'moderator');assert.equal(await desired(p.a),'moderator');await lock(p.a);
 assert.equal(await action(admin.a,p.a,'appoint_moderator',{expected:old,key}),id);
 await deny(action(admin.a,p.a,'appoint_moderator',{expected:old,key,reason:'Changed'}),'IDEMPOTENCY_CONFLICT');
 assert.equal((await one('SELECT account_id FROM erafield_private.discord_role_sync_intents WHERE event_id=$1',[id])).account_id,p.a);
 assert.equal((await notices(p.a))[0].action,'appoint_moderator');
});
test('revocation survives target Discord loss; old appointment replay never restores authority',async()=>{
 const a=await account('administrator',true),p=await account('player',true),old=await state(p.a),key=randomUUID();
 const appointment=await action(a.a,p.a,'appoint_moderator',{expected:old,key});
 await observe(p.a,p.s,randomUUID(),false);
 const revocation=await action(a.a,p.a,'revoke_moderator');
 assert.equal((await state(p.a)).role,'player');assert.equal(await desired(p.a),'none');
 await deny(lock(p.a),'STAFF_REQUIRED');await deny(featuredLock(p.a),'STAFF_REQUIRED');
 assert.equal(await action(a.a,p.a,'appoint_moderator',{expected:old,key}),appointment);
 assert.equal((await state(p.a)).role,'player');
 assert.equal((await one('SELECT account_id FROM erafield_private.discord_role_sync_intents WHERE event_id=$1',[revocation])).account_id,p.a);
 await observe(p.a,p.s);assert.equal(await desired(p.a),'none');
});
test('stale preview rejects governance write and invalid reason rolls back state and ledger',async()=>{
 const a=await account('administrator',true),p=await account('player',true),old=await state(p.a);
 await action(a.a,p.a,'appoint_moderator');
 await deny(action(a.a,p.a,'ban',{expected:old}),'STALE_GOVERNANCE_TARGET');
 const another=await account('player',true);
 await assert.rejects(action(a.a,another.a,'appoint_moderator',{reason:' '}),{code:'23514'});
 assert.equal((await state(another.a)).role,'player');
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.account_governance_events WHERE target_id=$1',[another.a])).n,0);
});
test('temporary publishing restriction preserves private cloud eligibility; explicit lift',async()=>{
 const m=await account('moderator',true),p=await account();
 for(const days of [0,31,null])await deny(action(m.a,p.a,'restrict_publishing',{days}),'INVALID_RESTRICTION_DURATION');
 const id=await action(m.a,p.a,'restrict_publishing',{days:7});
 const after=await state(p.a);assert.ok(after.restriction);assert.equal(after.status,'active');
 await deny(q('SELECT erafield_private.lock_publishing_account($1,true)',[p.a]),'PUBLISHING_RESTRICTED');
 await q('SELECT erafield_private.lock_publishing_account($1,false)',[p.a]);
 await q('SELECT erafield_private.lock_cloud_account($1)',[p.a]);
 await deny(action(m.a,p.a,'restrict_publishing',{days:1}),'RESTRICTION_NOT_EXTENDED');
 assert.equal((await notices(p.a))[0].event_id,id);
 await action(m.a,p.a,'lift_publishing');assert.equal((await state(p.a)).restriction,null);
 await q('SELECT erafield_private.lock_publishing_account($1,true)',[p.a]);
 await deny(action(m.a,p.a,'lift_publishing'),'NO_ACTIVE_RESTRICTION');
});
test('permanent ban admin only, player target only; cloud history not deleted',async()=>{
 const a=await account('administrator',true),m=await account('moderator',true),p=await account();
 const c=randomUUID();
 const r=(await one("SELECT erafield_private.reserve_cloud_revision($1,$2,$3,NULL,$4,1000,1,'qa','embedded',NULL,NULL) AS id",[p.a,c,randomUUID(),h])).id;
 await q('SELECT erafield_private.finalize_cloud_revision($1,$2,$3,1000,$3,$3)',[p.a,r,h]);
 await deny(action(m.a,p.a,'ban'),'ADMIN_REQUIRED');
 await deny(action(a.a,m.a,'ban'),'SANCTION_TARGET_INELIGIBLE');
 await deny(action(m.a,a.a,'restrict_publishing',{days:1}),'SANCTION_TARGET_INELIGIBLE');
 await deny(action(a.a,a.a,'ban'),'GOVERNANCE_SELF_OR_INVALID_TARGET');
 const id=await action(a.a,p.a,'ban');assert.equal((await state(p.a)).status,'banned');
 await deny(q('SELECT erafield_private.lock_cloud_account($1)',[p.a]),'ACCOUNT_INACTIVE');
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.cloud_revisions WHERE revision_id=$1',[r])).n,1);
 assert.equal((await one('SELECT recipient_id FROM erafield_private.account_governance_notices WHERE event_id=$1',[id])).recipient_id,p.a);
 // Separate restricted recovery/appeal route not implemented.
 await deny(notices(p.a),'ACCOUNT_INACTIVE');
});
test('governance history and redacted projection atomic, private recipient scope',async()=>{
 const a=await account('administrator',true),p=await account('player',true),b=await account();
 const id=await action(a.a,p.a,'appoint_moderator');
 assert.equal((await notices(p.a)).length,1);assert.deepEqual(await notices(b.a),[]);
 const row=await one('SELECT * FROM erafield_private.discord_account_governance_projection WHERE event_id=$1',[id]);
 assert.equal(row.channel_key,'staff-logs');assert.equal(row.new_role,'moderator');
 assert.deepEqual(Object.keys(row).sort(),['event_id','channel_key','action','target_id','new_role','new_status','new_restriction','recorded_at'].sort());
 await assert.rejects(q("UPDATE erafield_private.account_governance_events SET reason='rewritten' WHERE event_id=$1",[id]),{code:'23514'});
 const t=await account('player',true);
 await assert.rejects(db.transaction(async tx=>{await tx.query("SELECT erafield_private.apply_account_governance($1,$2,$3,'appoint_moderator','player','active',NULL,0,NULL,'Rollback')",[a.a,randomUUID(),t.a]);throw new Error('rollback fixture');}),/rollback fixture/);
 assert.equal((await state(t.a)).role,'player');assert.deepEqual(await notices(t.a),[]);
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.discord_role_sync_intents WHERE account_id=$1',[t.a])).n,0);
});
test('known runtime/client roles have no governance or Discord identity privileges',async()=>{
 for(const r of ['anon','authenticated','service_role']){
  for(const name of ['staff_discord_links','staff_discord_observations','account_governance_events','discord_staff_desired_roles','discord_account_governance_projection','discord_role_sync_intents']){
   assert.equal((await one("SELECT has_table_privilege($1,$2,'SELECT') AS allowed",[r,'erafield_private.'+name])).allowed,false);
  }
  for(const f of ['record_staff_discord_observation(uuid,text,uuid,boolean,text)','apply_account_governance(uuid,uuid,uuid,text,text,text,timestamptz,bigint,integer,text)']){
   assert.equal((await one("SELECT has_function_privilege($1,$2,'EXECUTE') AS allowed",[r,'erafield_private.'+f])).allowed,false);
  }
 }
});

test('monotonic governance revision rejects ABA stale preview and caller revision edits',async()=>{
 const a=await account('administrator',true),p=await account('player',true),old=await state(p.a);
 await action(a.a,p.a,'appoint_moderator');await action(a.a,p.a,'revoke_moderator');
 const now=await state(p.a);assert.equal(now.role,old.role);assert.equal(now.status,old.status);assert.equal(now.restriction,old.restriction);assert.equal(Number(now.revision),Number(old.revision)+2);
 await deny(action(a.a,p.a,'appoint_moderator',{expected:old}),'STALE_GOVERNANCE_TARGET');
 await deny(q('UPDATE erafield_private.accounts SET governance_revision=0 WHERE account_id=$1',[p.a]),'GOVERNANCE_REVISION_SERVER_OWNED');
 await action(a.a,p.a,'appoint_moderator');assert.equal((await state(p.a)).role,'moderator');
});
