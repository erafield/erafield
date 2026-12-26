import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createInspectionDatabase} from '../admin/inspectionDatabase.mjs';
import {buildAuditMessage} from '../contracts/auditDispatcher.mjs';
let db,owner,other,mod,admin,s,v,subject,proposal,approved,stale,disable,disabled;
const h='a'.repeat(64),e='b'.repeat(64),q=(sql,p=[])=>db.query(sql,p),one=async(sql,p=[])=>(await q(sql,p)).rows[0];
const deny=(p,msg)=>assert.rejects(p,{code:'23514',message:msg});
const native='QA-Canonical-Polity',gov='parliamentary-republic';
const propose=async({actor=owner,request=randomUUID(),scenario=s,version=v,key=native,context=gov,expected=null,sub=subject,government='republic',enabled=true,evidence=h,reason='Private proposal reason'}={})=>(await one('SELECT erafield_private.propose_flag_context($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) AS id',[actor,request,scenario,version,key,context,expected,sub,government,enabled,evidence,reason])).id;
const digest=async p=>(await one('SELECT erafield_private.flag_context_proposal_digest($1) AS hash',[p])).hash;
const review=async(p,{actor=mod,request=randomUUID(),decision='approve',hash=null,evidence=e,reason='Private review reason'}={})=>(await one('SELECT erafield_private.review_flag_context($1,$2,$3,$4,$5,$6,$7) AS id',[actor,request,p,decision,hash??await digest(p),evidence,reason])).id;
const candidates=async(id,key=native,version=v)=>(await q("SELECT * FROM erafield_private.reviewed_flag_candidates($1,$2,$3,$4,$5,'national',1912,12)",[s,version,id,key,gov])).rows;
const audits=async()=> (await q("SELECT * FROM erafield_private.community_audit_projection WHERE event_kind='flag-context-review' AND target_id=$1 ORDER BY recorded_at,event_id",[s])).rows;
before(async()=>{
 ({db}=await createInspectionDatabase());
 const account=async n=>(await one('SELECT account_id FROM erafield_private.accounts WHERE username=$1',[n])).account_id;
 owner=await account('Atlas_Creator');other=await account('Demo_Reader');mod=await account('Demo_Moderator');admin=await account('Demo_Admin');
 const scenario=await one("SELECT scenario_id,version_id FROM erafield_private.workshop_publications WHERE title LIKE '1912%'");s=scenario.scenario_id;v=scenario.version_id;
 subject=(await one("SELECT subject_id FROM erafield_private.flag_subjects WHERE subject_key='demo-polity'")).subject_id;
});
after(async()=>{if(db)await db.close();});
test('owner proposal exact replay and digest, no mapping or audit until reviewed',async()=>{
 const request=randomUUID();proposal=await propose({request});
 assert.equal(await propose({request}),proposal);
 await deny(propose({request,reason:'changed'}),'IDEMPOTENCY_CONFLICT');
 await deny(propose({actor:other}),'STAFF_REQUIRED');
 assert.match(await digest(proposal),/^[a-f0-9]{64}$/);
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.flag_context_mappings')).n,0);
 assert.deepEqual(await audits(),[]);
 stale=await propose();
});
test('independent current staff approval binds exact proposal and creates one mapping and audit',async()=>{
 await deny(review(proposal,{actor:owner}),'STAFF_REQUIRED');
 await deny(review(proposal,{hash:h}),'FLAG_CONTEXT_PROPOSAL_DIGEST_MISMATCH');
 const request=randomUUID();approved=await review(proposal,{request});
 assert.equal(await review(proposal,{request}),approved);
 await deny(review(proposal,{request,evidence:h}),'IDEMPOTENCY_CONFLICT');
 await deny(review(proposal,{actor:admin}),'FLAG_CONTEXT_ALREADY_REVIEWED');
 assert.equal((await candidates(approved)).length,2);
 assert.deepEqual(await candidates(approved,'qa-canonical-polity'),[]);
 const events=await audits();assert.equal(events.length,1);assert.equal(events[0].action,'approved');assert.equal(events[0].version_id,v);
 const message=buildAuditMessage(events[0]);assert.ok(!message.content.includes('Private'));assert.ok(!message.content.includes(owner));assert.ok(!message.content.includes(h));assert.deepEqual(message.allowed_mentions.parse,[]);
});
test('stale proposals cannot overwrite an accepted revision; explicit rejection still possible',async()=>{
 await deny(review(stale,{actor:admin}),'FLAG_CONTEXT_STALE_PROPOSAL');
 const request=randomUUID();assert.equal(await review(stale,{actor:admin,request,decision:'reject'}),null);
 assert.equal(await review(stale,{actor:admin,request,decision:'reject'}),null);
 assert.equal((await candidates(approved)).length,2);
 assert.equal((await audits()).filter(x=>x.action==='rejected').length,1);
});
test('staff proposal requires a different reviewer; exact scope and disable binding',async()=>{
 await deny(propose({expected:null}),'FLAG_CONTEXT_STALE_PROPOSAL');
 await deny(propose({expected:approved,enabled:false,government:'monarchy'}),'FLAG_CONTEXT_INVALID_DISABLE');
 disable=await propose({actor:mod,expected:approved,enabled:false});
 await deny(review(disable,{actor:mod}),'FLAG_CONTEXT_REVIEW_CONFLICT');
 disabled=await review(disable,{actor:admin});
 assert.deepEqual(await candidates(approved),[]);assert.deepEqual(await candidates(disabled),[]);
 await deny(propose({expected:disabled,enabled:false}),'FLAG_CONTEXT_INVALID_DISABLE');
 const d=await one('SELECT revision,enabled FROM erafield_private.flag_context_mappings WHERE mapping_id=$1',[disabled]);assert.deepEqual(d,{revision:2,enabled:false});
 assert.equal((await audits()).filter(x=>x.action==='disabled').length,1);
});
test('re-enable requires explicit new review; old replay cannot reactivate stale mapping',async()=>{
 const p=await propose({expected:disabled}),request=randomUUID();const latest=await review(p,{request});
 assert.equal((await candidates(latest)).length,2);assert.deepEqual(await candidates(approved),[]);
 const next=await propose({expected:latest,enabled:false});await review(next,{actor:admin});
 assert.equal(await review(p,{request}),latest);assert.deepEqual(await candidates(latest),[]);
});
test('legacy raw mapping does not qualify as reviewed; forged evidence not automatically promoted',async()=>{
 const key='Legacy-Only';
 const m=(await one('INSERT INTO erafield_private.flag_context_mappings(scenario_id,version_id,native_polity_key,government_context_key,revision,subject_id,government_key,enabled,review_sha256) VALUES($1,$2,$3,$4,1,$5,\'republic\',true,$6) RETURNING mapping_id',[s,v,key,gov,subject,h])).mapping_id;
 const legacy=(await q("SELECT * FROM erafield_private.mapped_flag_candidates($1,$2,$3,$4,$5,'national',1912,12)",[s,v,m,key,gov])).rows;
 assert.equal(legacy.length,2);assert.deepEqual(await candidates(m,key),[]);
 const p=await propose({key,expected:m}),reviewed=await review(p);
 assert.equal((await candidates(reviewed,key)).length,2);assert.deepEqual(await candidates(m,key),[]);
});
test('review transaction rollback leaves proposal pending and mapping/audit absent',async()=>{
 const p=await propose({key:'Rollback-Only'}),hash=await digest(p),events=await audits();
 await assert.rejects(db.transaction(async tx=>{await tx.query("SELECT erafield_private.review_flag_context($1,$2,$3,'approve',$4,$5,'QA rollback')",[mod,randomUUID(),p,hash,e]);throw Error('QA rollback');}),/QA rollback/);
 assert.equal(await one('SELECT * FROM erafield_private.flag_context_reviews WHERE proposal_id=$1',[p]),undefined);
 assert.equal(await one("SELECT * FROM erafield_private.flag_context_mappings WHERE native_polity_key='Rollback-Only'"),undefined);assert.deepEqual(await audits(),events);
});
test('inactive staff membership and stale scenario rejected; ledger immutable and private',async()=>{
 const p=await propose({key:'Visibility-Only'}),hash=await digest(p);
 await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,false,$4)',[mod,'500000000000000002',randomUUID(),h]);
 await deny(review(p,{hash}),'STAFF_DISCORD_REQUIRED');
 const old=(await one('SELECT version_id FROM erafield_private.scenario_versions WHERE scenario_id=$1 AND ordinal=1',[s])).version_id;
 await deny(propose({version:old}),'FLAG_CONTEXT_NOT_CURRENT');
 const report=(await one("SELECT erafield_private.submit_content_report($1,$2,$3,$4,NULL,'metadata','QA visibility') AS id",[other,randomUUID(),s,v])).id;
 await q("SELECT erafield_private.decide_content_report($1,$2,$3,'unlist','QA visibility')",[admin,randomUUID(),report]);
 await deny(review(p,{actor:admin}),'FLAG_CONTEXT_NOT_CURRENT');
 await assert.rejects(q("UPDATE erafield_private.flag_context_proposals SET reason='changed' WHERE proposal_id=$1",[p]),{code:'23514'});
 await assert.rejects(q('DELETE FROM erafield_private.flag_context_reviews WHERE proposal_id=$1',[proposal]),{code:'23514'});
 for(const role of ['anon','authenticated','service_role']){
  for(const name of ['flag_context_proposals','flag_context_reviews'])assert.equal((await one("SELECT has_table_privilege($1,$2,'SELECT') AS ok",[role,'erafield_private.'+name])).ok,false);
  for(const name of ['propose_flag_context(uuid,uuid,uuid,uuid,text,text,uuid,uuid,text,boolean,text,text)','review_flag_context(uuid,uuid,uuid,text,text,text,text)','reviewed_flag_candidates(uuid,uuid,uuid,text,text,text,integer,integer)'])assert.equal((await one("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok",[role,'erafield_private.'+name])).ok,false);
 }
});
