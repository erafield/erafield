import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {authorize,authorizeSanctionRecovery} from '../contracts/authorization.mjs';
let db,seq=0;
const h='a'.repeat(64),h2='b'.repeat(64);
const q=(sql,p=[])=>db.query(sql,p),one=async(sql,p=[])=>(await q(sql,p)).rows[0];
const deny=(promise,message)=>assert.rejects(promise,e=>e.code==='23514'&&e.message===message);
const account=async(role='player')=>{
 const a=(await one('INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id',['Sanction_'+(++seq)])).account_id;
 if(role!=='player'){
  await q('UPDATE erafield_private.accounts SET role=$1 WHERE account_id=$2',[role,a]);
  await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[a,String(900000000000000000n+BigInt(seq)),randomUUID(),h]);
 }return a;
};
const state=a=>one('SELECT role,status,publishing_restricted_until::text AS restriction,governance_revision::text AS revision FROM erafield_private.accounts WHERE account_id=$1',[a]);
async function sanction(actor,target,kind,days=null){
 const t=await state(target);
 return (await one('SELECT erafield_private.apply_account_governance($1,$2,$3,$4,$5,$6,$7::timestamptz,$8::bigint,$9,$10) AS id',[actor,randomUUID(),target,kind,t.role,t.status,t.restriction,t.revision,days,'Private sanction reason'])).id;
}
const submit=async(a,e,key=randomUUID(),ex='Private explanation',revision=null)=>(await one('SELECT erafield_private.submit_account_sanction_appeal($1,$2,$3,$4::bigint,$5) AS id',[a,key,e,revision??(await state(a)).revision,ex])).id;
const review=async(a,p,outcome='reverse',digest=null,key=randomUUID(),reason='Private review')=>(await one('SELECT erafield_private.review_account_sanction_appeal($1,$2,$3,$4,$5,$6) AS id',[a,key,p,outcome,reason,digest])).id;
const cases=async a=>(await q('SELECT * FROM erafield_private.list_account_sanction_cases($1,50)',[a])).rows;
const projection=e=>one('SELECT * FROM erafield_private.community_audit_projection WHERE event_id=$1',[e]);
async function fixture(kind='ban'){
 const a=await account(),m=await account(kind==='ban'?'administrator':'moderator'),n=await account(kind==='ban'?'administrator':'moderator');
 const e=await sanction(m,a,kind,kind==='ban'?null:7),p=await submit(a,e);
 return {a,m,n,e,p};
}
before(async()=>{
 db=new PGlite();await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
 const dir=new URL('../database/',import.meta.url);
 for(const n of (await readdir(dir)).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL(n,dir),'utf8'));
 console.log('SQL_ENGINE',(await one('SELECT version() AS version')).version);
});
after(async()=>{if(db)await db.close();});
test('restricted recovery policy is owner-only, fresh reauth, verified current session; ordinary ban remains',()=>{
 const a='10000000-0000-4000-8000-000000000001',b='10000000-0000-4000-8000-000000000002';
 const p={accountId:a,role:'player',emailVerified:true,sessionCurrent:true,profileComplete:true,mfaSatisfied:false,discordMembershipCurrent:false,publishingRestricted:false,status:'banned'};
 const own={kind:'account',ownerId:a,accountId:a};
 for(const action of ['recovery.sanctions.list','recovery.sanctions.appeal']){
  assert.equal(authorizeSanctionRecovery(p,action,own,true).allowed,true);
  assert.equal(authorizeSanctionRecovery(p,action,own,false).code,'RECOVERY_REAUTH_REQUIRED');
  assert.equal(authorizeSanctionRecovery({...p,sessionCurrent:false},action,own,true).code,'SESSION_INVALID');
  assert.equal(authorizeSanctionRecovery({...p,emailVerified:false},action,own,true).code,'EMAIL_VERIFICATION_REQUIRED');
  assert.equal(authorizeSanctionRecovery({...p,status:'disabled'},action,own,true).code,'RECOVERY_NOT_ELIGIBLE');
  assert.equal(authorizeSanctionRecovery({...p,role:'moderator'},action,own,true).code,'RECOVERY_NOT_ELIGIBLE');
  assert.equal(authorizeSanctionRecovery(p,action,{...own,ownerId:b},true).code,'NOT_OWNER');
  assert.equal(authorizeSanctionRecovery(p,action,{...own,accountId:b},true).code,'NOT_OWNER');
  assert.equal(authorizeSanctionRecovery(null,action,own,true).code,'AUTH_REQUIRED');
  assert.equal(authorize(p,action,own).code,'UNKNOWN_ACTION');
 }
 for(const action of ['cloud.read','cloud.upload','scenario.create','account.profile.rename','admin.staff.assign']){
  assert.equal(authorizeSanctionRecovery(p,action,own,true).code,'UNKNOWN_ACTION');
  assert.equal(authorize(p,action,own).code,'ACCOUNT_INACTIVE');
 }
});
test('banned owner can list exact sanction and appeal; normal account gates still deny',async()=>{
 const p=await fixture(),other=await account();
 assert.equal((await state(p.a)).status,'banned');
 await deny(q('SELECT erafield_private.lock_cloud_account($1)',[p.a]),'ACCOUNT_INACTIVE');
 await deny(q('SELECT erafield_private.lock_publishing_account($1,true)',[p.a]),'ACCOUNT_INACTIVE');
 await deny(q('SELECT * FROM erafield_private.list_account_governance_notices($1,50)',[p.a]),'ACCOUNT_INACTIVE');
 const row=(await cases(p.a))[0];assert.equal(row.sanction_event_id,p.e);assert.equal(row.appeal_id,p.p);assert.equal(row.is_current,true);
 assert.equal(row.reason,'Private sanction reason');assert.ok(!Object.hasOwn(row,'actor_id'));assert.deepEqual(await cases(other),[]);
 await deny(submit(other,p.e),'SANCTION_NOT_APPEALABLE');await deny(submit(p.a,p.e),'SANCTION_APPEAL_ALREADY_EXISTS');
});
test('one appeal per exact sanction, replay idempotent and changed replay denied',async()=>{
 const a=await account(),m=await account('moderator'),e=await sanction(m,a,'restrict_publishing',7),key=randomUUID();
 const id=await submit(a,e,key);assert.equal(await submit(a,e,key),id);
 await deny(submit(a,e,key,'Changed'),'IDEMPOTENCY_CONFLICT');await deny(submit(a,e),'SANCTION_APPEAL_ALREADY_EXISTS');
});
test('independent admin required for ban review and explicit revocation receipt before reversal',async()=>{
 const p=await fixture(),mod=await account('moderator'),player=await account();
 await deny(review(p.m,p.p,'reverse',h),'SANCTION_APPEAL_CONFLICT_OF_INTEREST');
 await deny(review(mod,p.p,'reverse',h),'ADMIN_REQUIRED');
 await deny(review(player,p.p,'reverse',h),'STAFF_REQUIRED');
 await deny(review(p.n,p.p),'SESSION_REVOCATION_EVIDENCE_REQUIRED');
 await deny(review(p.n,p.p,'reverse','invalid'),'SESSION_REVOCATION_EVIDENCE_REQUIRED');
 assert.equal((await state(p.a)).status,'banned');
 const key=randomUUID(),before=await state(p.a),e=await review(p.n,p.p,'reverse',h,key);
 const after=await state(p.a);assert.equal(after.status,'active');assert.equal(Number(after.revision),Number(before.revision)+1);
 assert.equal(await review(p.n,p.p,'reverse',h,key),e);
 await deny(review(p.n,p.p,'reverse',h2,key),'IDEMPOTENCY_CONFLICT');
 await deny(review(p.n,p.p,'reverse',h),'SANCTION_APPEAL_ALREADY_REVIEWED');
 assert.equal((await cases(p.a))[0].review_outcome,'reverse');
 const row=await projection(e);assert.equal(row.event_kind,'sanction-appeal-review');assert.equal(row.action,'ban:reverse');
 assert.deepEqual(Object.keys(row).sort(),['event_id','channel_key','event_kind','target_kind','target_id','version_id','action','recorded_at'].sort());
 assert.equal((await one('SELECT state FROM erafield_private.moderation_delivery_jobs WHERE event_id=$1',[e])).state,'pending');
});
test('upholding ban preserves status and revision; no revocation receipt allowed',async()=>{
 const p=await fixture(),before=await state(p.a);
 await deny(review(p.n,p.p,'uphold',h),'UNEXPECTED_REVOCATION_EVIDENCE');
 const e=await review(p.n,p.p,'uphold');assert.deepEqual(await state(p.a),before);
 assert.equal((await cases(p.a))[0].review_outcome,'uphold');assert.equal((await projection(e)).action,'ban:uphold');
});
test('ban reversal preserves preexisting restriction and cloud revision metadata',async()=>{
 const a=await account(),m=await account('moderator'),admin=await account('administrator'),n=await account('administrator');
 const c=randomUUID(),r=(await one("SELECT erafield_private.reserve_cloud_revision($1,$2,$3,NULL,$4,1000,1,'qa','embedded',NULL,NULL) AS id",[a,c,randomUUID(),h])).id;
 await q('SELECT erafield_private.finalize_cloud_revision($1,$2,$3,1000,$3,$3)',[a,r,h]);
 await sanction(m,a,'restrict_publishing',7);const old=await state(a);
 const e=await sanction(admin,a,'ban'),p=await submit(a,e);
 await review(n,p,'reverse',h);assert.equal((await state(a)).restriction,old.restriction);
 await deny(q('SELECT erafield_private.lock_publishing_account($1,true)',[a]),'PUBLISHING_RESTRICTED');
 await q('SELECT erafield_private.lock_cloud_account($1)',[a]);
 assert.ok(await one('SELECT * FROM erafield_private.cloud_revisions WHERE revision_id=$1',[r]));
});
test('restriction extension reversal restores previous restriction rather than clearing it',async()=>{
 const a=await account(),m=await account('moderator'),n=await account('moderator');
 const first=await sanction(m,a,'restrict_publishing',2),old=await state(a);
 const second=await sanction(m,a,'restrict_publishing',7),p=await submit(a,second);
 await deny(submit(a,first),'SANCTION_NOT_APPEALABLE');
 await review(n,p);assert.equal((await state(a)).restriction,old.restriction);
 await deny(q('SELECT erafield_private.lock_publishing_account($1,true)',[a]),'PUBLISHING_RESTRICTED');
 const current=(await cases(a)).find(x=>x.is_current);assert.equal(current.sanction_event_id,first);assert.equal(current.appeal_id,null);
 const resumed=await submit(a,first);await review(n,resumed);assert.equal((await state(a)).restriction,null);
});
test('successful first restriction appeal clears restriction; publishing restored',async()=>{
 const p=await fixture('restrict_publishing');
 await review(p.n,p.p);assert.equal((await state(p.a)).restriction,null);
 await q('SELECT erafield_private.lock_publishing_account($1,true)',[p.a]);
});
test('stale appeal cannot reverse a later sanction or replay a prior reversal into new ban',async()=>{
 const p=await fixture('restrict_publishing');
 await sanction(p.m,p.a,'restrict_publishing',14);
 await deny(review(p.n,p.p),'STALE_SANCTION_APPEAL');
 const t=await fixture(),key=randomUUID(),id=await review(t.n,t.p,'reverse',h,key);
 const next=await sanction(t.m,t.a,'ban');assert.equal((await state(t.a)).status,'banned');
 assert.equal(await review(t.n,t.p,'reverse',h,key),id);assert.equal((await state(t.a)).status,'banned');
 assert.equal((await cases(t.a)).find(x=>x.sanction_event_id===next).is_current,true);
});
test('invalid reason and transaction failure preserve sanction and do not enqueue review',async()=>{
 const p=await fixture(),before=await state(p.a);
 await assert.rejects(review(p.n,p.p,'reverse',h,randomUUID(),' '),{code:'23514'});assert.deepEqual(await state(p.a),before);
 await assert.rejects(db.transaction(async tx=>{await tx.query("SELECT erafield_private.review_account_sanction_appeal($1,$2,$3,'reverse','Rollback fixture',$4)",[p.n,randomUUID(),p.p,h]);throw new Error('rollback fixture');}),/rollback fixture/);
 assert.deepEqual(await state(p.a),before);assert.equal(await one('SELECT * FROM erafield_private.account_sanction_reviews WHERE appeal_id=$1',[p.p]),undefined);
 await review(p.n,p.p,'reverse',h);assert.equal((await state(p.a)).status,'active');
});
test('expired restrictions and disabled accounts not eligible for new appeal',async()=>{
 const p=await fixture('restrict_publishing');
 // Disposable direct owner fixture simulates expiry without altering the immutable event.
 await q("UPDATE erafield_private.accounts SET publishing_restricted_until=clock_timestamp()-interval '1 second' WHERE account_id=$1",[p.a]);
 await deny(review(p.n,p.p),'STALE_SANCTION_APPEAL');
 await q("UPDATE erafield_private.accounts SET status='disabled' WHERE account_id=$1",[p.a]);
 await deny(cases(p.a),'RECOVERY_NOT_ELIGIBLE');
});
test('review immutable; client and service roles have no recovery or audit access',async()=>{
 const p=await fixture(),e=await review(p.n,p.p,'uphold');
 await assert.rejects(q("UPDATE erafield_private.account_sanction_reviews SET reason='rewritten' WHERE event_id=$1",[e]),{code:'23514'});
 for(const r of ['anon','authenticated','service_role']){
  for(const name of ['account_sanction_reviews','account_sanction_appeals','community_audit_projection'])assert.equal((await one("SELECT has_table_privilege($1,$2,'SELECT') AS allowed",[r,'erafield_private.'+name])).allowed,false);
  for(const f of ['list_account_sanction_cases(uuid,integer)','submit_account_sanction_appeal(uuid,uuid,uuid,bigint,text)','review_account_sanction_appeal(uuid,uuid,uuid,text,text,text)'])assert.equal((await one("SELECT has_function_privilege($1,$2,'EXECUTE') AS allowed",[r,'erafield_private.'+f])).allowed,false);
 }
});

test('resumed prior restriction gets a new appeal episode; old pending appeal cannot act',async()=>{
 const a=await account(),m=await account('moderator'),n=await account('moderator'),admin=await account('administrator'),otherAdmin=await account('administrator');
 const first=await sanction(m,a,'restrict_publishing',7),originalRev=(await state(a)).revision,originalKey=randomUUID(),oldAppeal=await submit(a,first,originalKey);
 const ban=await sanction(admin,a,'ban'),banAppeal=await submit(a,ban);await review(otherAdmin,banAppeal,'reverse',h);
 const current=(await cases(a)).find(x=>x.is_current);assert.equal(current.sanction_event_id,first);assert.equal(current.appeal_id,null);assert.notEqual(String(current.sanction_revision),originalRev);
 await deny(review(n,oldAppeal),'STALE_SANCTION_APPEAL');await deny(submit(a,first,randomUUID(),'Old preview',originalRev),'STALE_SANCTION_APPEAL');
 assert.equal(await submit(a,first,originalKey,'Private explanation',originalRev),oldAppeal);
 const fresh=await submit(a,first);assert.notEqual(fresh,oldAppeal);await review(n,fresh);assert.equal((await state(a)).restriction,null);
 assert.equal((await cases(a)).filter(x=>x.sanction_event_id===first&&x.appeal_id!==null).length,2);
});

test('populated 016 upgrade preserves existing sanction and delivered audit event',async()=>{
 const saved=db,legacyDb=new PGlite();
 try{
  db=legacyDb;await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
  const dir=new URL('../database/',import.meta.url),names=(await readdir(dir)).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort();
  for(const n of names.filter(n=>Number(n.slice(0,3))<=16))await db.exec(await readFile(new URL(n,dir),'utf8'));
  const a=await account(),m=await account('administrator'),n=await account('administrator'),e=await sanction(m,a,'ban');
  const lease=await one('SELECT * FROM erafield_private.claim_moderation_delivery()');assert.equal(lease.event_id,e);
  await q("SELECT erafield_private.finish_moderation_delivery($1,$2,'delivered','123456789012345678')",[e,lease.lease_id]);
  const old=await one('SELECT * FROM erafield_private.moderation_delivery_jobs WHERE event_id=$1',[e]);
  for(const name of names.filter(n=>Number(n.slice(0,3))>=17))await db.exec(await readFile(new URL(name,dir),'utf8'));
  assert.deepEqual(await one('SELECT * FROM erafield_private.moderation_delivery_jobs WHERE event_id=$1',[e]),old);
  assert.equal((await cases(a))[0].is_current,true);const p=await submit(a,e);const event=await review(n,p,'reverse',h);
  assert.equal((await projection(event)).action,'ban:reverse');assert.equal((await state(a)).status,'active');
  assert.deepEqual(await one('SELECT * FROM erafield_private.moderation_delivery_jobs WHERE event_id=$1',[e]),old);
 }finally{db=saved;await legacyDb.close();}
});
