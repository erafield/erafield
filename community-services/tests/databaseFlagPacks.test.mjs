import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createInspectionDatabase} from '../admin/inspectionDatabase.mjs';
let db,owner,other,reader,mod,scenario,v1,v2,flags,hidden,pack,first,second,request1,request2;
const h='a'.repeat(64),q=(s,p=[])=>db.query(s,p),one=async(s,p=[])=>(await q(s,p)).rows[0];
const deny=(p,msg)=>assert.rejects(p,{code:'23514',message:msg});
const publish=async({a=owner,p=pack,r=randomUUID(),s=scenario,v=v1,base=null,title='QA scenario pack',members=flags,policy=h}={})=>(await one('SELECT erafield_private.publish_flag_pack($1,$2,$3,$4,$5,$6,$7,$8,$9) AS id',[a,p,r,s,v,base,title,members,policy])).id;
const listing=async(s=scenario,v=v1,limit=24)=>(await q('SELECT * FROM erafield_private.list_flag_packs($1,$2,$3)',[s,v,limit])).rows;
const members=async(p=pack,pv=first,s=scenario,v=v1)=>(await q('SELECT * FROM erafield_private.flag_pack_members($1,$2,$3,$4)',[p,pv,s,v])).rows;
async function stage(n,base){
 const v=(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,$2,'QA pack scenario',$3,1000) RETURNING version_id",[scenario,n,h])).version_id;
 const r=(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5) AS id',[owner,randomUUID(),scenario,v,base])).id;
 await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES($1,$2,$3,$3,$3)',[scenario,v,h]);
 await q('SELECT erafield_private.finalize_publication($1,$2)',[owner,r]);return v;
}
async function unlistFlag(id){
 const r=(await one("SELECT erafield_private.submit_content_report($1,$2,NULL,NULL,$3,'metadata','QA pack visibility') AS id",[reader,randomUUID(),id])).id;
 return (await one("SELECT erafield_private.decide_content_report($1,$2,$3,'unlist','QA decision') AS id",[mod,randomUUID(),r])).id;
}
before(async()=>{
 ({db}=await createInspectionDatabase());
 const account=async n=>(await one('SELECT account_id FROM erafield_private.accounts WHERE username=$1',[n])).account_id;
 owner=await account('Atlas_Creator');other=await account('History_Creator');reader=await account('Demo_Reader');mod=await account('Demo_Moderator');
 scenario=(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[owner])).scenario_id;
 v1=await stage(1,null);pack=randomUUID();
 const byTitle=async title=>(await one('SELECT flag_id FROM erafield_private.community_flags WHERE title=$1',[title])).flag_id;
 flags=[await byTitle('Alternative timeline flag'),await byTitle('Demonstration republican flag')];hidden=await byTitle('Flag under appeal');
});
after(async()=>{if(db)await db.close();});
test('exact ordered member identities, scenario scope and public projection',async()=>{
 request1=randomUUID();first=await publish({r:request1});
 assert.deepEqual((await listing()).map(x=>x.pack_version_id),[first]);
 const items=await members();assert.deepEqual(items.map(x=>x.flag_id),flags);assert.deepEqual(items.map(x=>Number(x.member_ordinal)),[1,2]);
 assert.deepEqual(Object.keys(items[0]),['member_ordinal','flag_id','asset_sha256','image_bytes','media_type','width_px','height_px']);
 // Different legitimate metadata entries sharing a digest are not merged.
 assert.equal(items[0].asset_sha256,items[1].asset_sha256);
 for(const args of [[pack,randomUUID(),scenario,v1],[pack,first,randomUUID(),v1],[pack,first,scenario,randomUUID()]])assert.deepEqual(await members(...args),[]);
});
test('exact replay, changed request binding, invalid membership and other owner denied',async()=>{
 assert.equal(await publish({r:request1}),first);
 await deny(publish({r:request1,members:[...flags].reverse()}),'IDEMPOTENCY_CONFLICT');
 await deny(publish({r:request1,policy:'b'.repeat(64)}),'IDEMPOTENCY_CONFLICT');
 await deny(publish({a:other,p:randomUUID()}),'FLAG_PACK_SCENARIO_NOT_OWNED');
 for(const m of [[],[flags[0],flags[0]],[null],Array.from({length:129},()=>randomUUID())])await deny(publish({p:randomUUID(),members:m}),'INVALID_FLAG_PACK_MEMBERS');
 for(const m of [[hidden],[randomUUID()]])await deny(publish({p:randomUUID(),members:m}),'FLAG_PACK_MEMBER_NOT_PUBLIC');
 assert.equal((await listing()).length,1);
});
test('immutable version history, compare-and-set update and no old-version delivery',async()=>{
 await deny(publish({base:randomUUID()}),'FLAG_PACK_VERSION_CONFLICT');
 request2=randomUUID();second=await publish({r:request2,base:first,title:'QA updated pack',members:[flags[1]]});
 assert.equal(await publish({r:request2,base:first,title:'QA updated pack',members:[flags[1]]}),second);
 await deny(publish({r:request2,base:second,title:'QA updated pack',members:[flags[1]]}),'IDEMPOTENCY_CONFLICT');
 assert.deepEqual(await members(),[]);assert.deepEqual((await members(pack,second)).map(x=>x.flag_id),[flags[1]]);
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.flag_pack_versions WHERE pack_id=$1',[pack])).n,2);
 for(const stmt of ['UPDATE erafield_private.flag_pack_versions SET title=\'changed\' WHERE pack_version_id=$1','DELETE FROM erafield_private.flag_pack_versions WHERE pack_version_id=$1'])await assert.rejects(q(stmt,[first]),{code:'23514'});
});
test('scenario version update hides previous pack until explicit compatible new version',async()=>{
 v2=await stage(2,v1);
 assert.deepEqual(await listing(),[]);assert.deepEqual(await members(pack,second),[]);
 await deny(publish({base:second,v:v1}),'FLAG_PACK_SCENARIO_NOT_CURRENT');
 const next=await publish({base:second,v:v2,members:flags});
 assert.deepEqual((await listing(scenario,v2)).map(x=>x.pack_version_id),[next]);
 assert.deepEqual((await members(pack,next,scenario,v2)).map(x=>x.flag_id),flags);
 second=next;
});
test('unlisting one exact member with shared digest hides whole current pack, no fallback',async()=>{
 await unlistFlag(flags[0]);
 assert.deepEqual(await listing(scenario,v2),[]);
 assert.deepEqual(await members(pack,second,scenario,v2),[]);
 assert.ok(await one('SELECT flag_id FROM erafield_private.flag_catalogue WHERE flag_id=$1',[flags[1]]));
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.flag_pack_versions WHERE pack_id=$1',[pack])).n,3);
 const next=await publish({base:second,v:v2,members:[flags[1]]});
 assert.deepEqual((await members(pack,next,scenario,v2)).map(x=>x.flag_id),[flags[1]]);second=next;
});
test('withdrawal exact replay, no stale withdrawal or resurrection',async()=>{
 const r=randomUUID(),withdraw=(a=owner,request=r,base=second)=>q('SELECT erafield_private.withdraw_flag_pack($1,$2,$3,$4)',[a,pack,request,base]);
 await deny(withdraw(other),'FLAG_PACK_NOT_OWNED');await deny(withdraw(owner,r,first),'FLAG_PACK_VERSION_CONFLICT');
 await withdraw();await withdraw();await deny(withdraw(owner,r,first),'IDEMPOTENCY_CONFLICT');
 await deny(withdraw(owner,randomUUID()),'FLAG_PACK_WITHDRAWN');
 assert.deepEqual(await listing(scenario,v2),[]);assert.deepEqual(await members(pack,second,scenario,v2),[]);
 await deny(publish({base:second,v:v2,members:[flags[1]]}),'FLAG_PACK_WITHDRAWN');
});
test('bounded discovery and publication quota, restriction prevents new packs',async()=>{
 await deny(listing(scenario,v2,51),'INVALID_FLAG_PACK_QUERY');
 // Four versions already published, six more allowed in rolling day.
 for(let i=0;i<6;i++)await publish({p:randomUUID(),v:v2,members:[flags[1]]});
 await deny(publish({p:randomUUID(),v:v2,members:[flags[1]]}),'FLAG_PACK_RATE_LIMIT');
 assert.equal((await listing(scenario,v2,2)).length,2);
 await q("UPDATE erafield_private.accounts SET publishing_restricted_until=clock_timestamp()+interval '1 hour' WHERE account_id=$1",[owner]);
 await deny(publish({p:randomUUID(),v:v2,members:[flags[1]]}),'PUBLISHING_RESTRICTED');
 await q("UPDATE erafield_private.accounts SET publishing_restricted_until=NULL WHERE account_id=$1",[owner]);
});
test('scenario moderation removes all packs, private roles lack permissions',async()=>{
 const r=(await one("SELECT erafield_private.submit_content_report($1,$2,$3,$4,NULL,'metadata','QA scenario hiding') AS id",[reader,randomUUID(),scenario,v2])).id;
 await q("SELECT erafield_private.decide_content_report($1,$2,$3,'unlist','QA decision')",[mod,randomUUID(),r]);
 assert.deepEqual(await listing(scenario,v2),[]);
 for(const role of ['anon','authenticated','service_role']){
  for(const name of ['flag_packs','flag_pack_versions','flag_pack_withdrawals','flag_pack_catalogue'])assert.equal((await one("SELECT has_table_privilege($1,$2,'SELECT') AS ok",[role,'erafield_private.'+name])).ok,false);
  for(const name of ['publish_flag_pack(uuid,uuid,uuid,uuid,uuid,uuid,text,uuid[],text)','withdraw_flag_pack(uuid,uuid,uuid,uuid)','list_flag_packs(uuid,uuid,integer)','flag_pack_members(uuid,uuid,uuid,uuid)'])assert.equal((await one("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok",[role,'erafield_private.'+name])).ok,false);
 }
});

test('third-party flag reference does not transfer ownership or change the original metadata',async()=>{
 const s=(await one("SELECT scenario_id,version_id FROM erafield_private.workshop_publications WHERE owner_id=$1 AND title LIKE '2026%'",[other])).scenario_id;
 const v=(await one('SELECT version_id FROM erafield_private.workshop_publications WHERE scenario_id=$1',[s])).version_id;
 const original=await one('SELECT * FROM erafield_private.community_flags WHERE flag_id=$1',[flags[1]]);
 const p=randomUUID(),pv=await publish({a:other,p,s,v,members:[flags[1]]});
 assert.equal((await listing(s,v))[0].owner_id,other);
 assert.deepEqual((await members(p,pv,s,v)).map(x=>x.flag_id),[flags[1]]);
 assert.deepEqual(await one('SELECT * FROM erafield_private.community_flags WHERE flag_id=$1',[flags[1]]),original);
 assert.equal(original.owner_id,owner);
 await deny(publish({a:other,p,s,v,base:pv,members:[hidden]}),'FLAG_PACK_MEMBER_NOT_PUBLIC');
});
test('retained-pack ceiling includes withdrawn packs; exact replay does not add another pack',async()=>{
 // Isolated fixture creates historical pack rows directly to exercise lifetime
 // limit without pretending that 20 publications occurred today.
 const s=await one("SELECT scenario_id,version_id FROM erafield_private.workshop_publications WHERE owner_id=$1 AND title LIKE '2026%'",[other]);
 const existing=(await one('SELECT count(*)::int AS n FROM erafield_private.flag_packs WHERE owner_id=$1',[other])).n;
 for(let i=existing;i<20;i++){
  const p=(await one('INSERT INTO erafield_private.flag_packs(owner_id,scenario_id) VALUES($1,$2) RETURNING pack_id',[other,s.scenario_id])).pack_id;
  const pv=(await one("INSERT INTO erafield_private.flag_pack_versions(pack_id,scenario_id,scenario_version_id,request_id,ordinal,title,flag_ids,policy_sha256,published_at) VALUES($1,$2,$3,$4,1,'Historical QA pack',$5,$6,statement_timestamp()-interval '2 days') RETURNING pack_version_id",[p,s.scenario_id,s.version_id,randomUUID(),[flags[1]],h])).pack_version_id;
  await q('SELECT erafield_private.withdraw_flag_pack($1,$2,$3,$4)',[other,p,randomUUID(),pv]);
 }
 await deny(publish({a:other,p:randomUUID(),s:s.scenario_id,v:s.version_id,members:[flags[1]]}),'FLAG_PACK_LIMIT');
 const old=await one('SELECT v.* FROM erafield_private.flag_pack_versions v JOIN erafield_private.flag_packs p USING(pack_id) WHERE p.owner_id=$1 ORDER BY v.published_at DESC LIMIT 1',[other]);
 assert.equal(await publish({a:other,p:old.pack_id,r:old.request_id,s:old.scenario_id,v:old.scenario_version_id,title:old.title,members:old.flag_ids}),old.pack_version_id);
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.flag_packs WHERE owner_id=$1',[other])).n,20);
});
