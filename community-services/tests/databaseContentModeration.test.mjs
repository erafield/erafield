import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
let db,seq=0,subject,otherSubject;
const h='a'.repeat(64),h2='b'.repeat(64);
const q=(s,p=[])=>db.query(s,p),one=async(s,p=[])=>(await q(s,p)).rows[0];
const deny=(p,message)=>assert.rejects(p,e=>e.code==='23514'&&e.message===message);
const account=async(role='player')=>{
 const a=(await one('INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id',['Content_'+(++seq)])).account_id;
 if(role!=='player'){
  await q('UPDATE erafield_private.accounts SET role=$1 WHERE account_id=$2',[role,a]);
  await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[a,String(100000000000000000n+BigInt(seq)),randomUUID(),h]);
 }return a;
};
const flag=async(a,opts={})=>(await one('SELECT erafield_private.publish_community_flag($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::text[],$12,$13,$14,$15) AS id',[a,opts.key??randomUUID(),opts.subject??subject,opts.digest??h,opts.title??'Synthetic flag',opts.classification??'historical',opts.type??'national',opts.gov===undefined?'republic':opts.gov,opts.from===undefined?1900:opts.from,opts.to===undefined?1950:opts.to,opts.tags===undefined?['history','national','fixture']:opts.tags,opts.credit??'Synthetic creator',opts.source??'Synthetic fixture only',opts.license??'Fixture rights only',h2])).id;
const entry=id=>one('SELECT * FROM erafield_private.flag_catalogue WHERE flag_id=$1',[id]);
const candidates=async(s=subject,g='republic',t='national',y=1912)=>(await q('SELECT * FROM erafield_private.flag_selection_candidates($1,$2,$3,$4,24)',[s,g,t,y])).rows;
const report=async(a,opts={})=>(await one('SELECT erafield_private.submit_content_report($1,$2,$3,$4,$5,$6,$7) AS id',[a,opts.key??randomUUID(),opts.s??null,opts.v??null,opts.f??null,opts.category??'metadata',opts.explanation??'Synthetic report text'])).id;
const decide=async(a,r,outcome='unlist',key=randomUUID(),reason='Synthetic moderation reason')=>(await one('SELECT erafield_private.decide_content_report($1,$2,$3,$4,$5) AS id',[a,key,r,outcome,reason])).id;
const notices=async a=>(await q('SELECT * FROM erafield_private.list_moderation_notices($1,50)',[a])).rows;
async function scenario(a){
 const s=(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[a])).scenario_id;
 return {s,v:await publish(a,s,1,null)};
}
async function publish(a,s,n,base){
 const v=(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,$2,'Synthetic scenario',$3,1000) RETURNING version_id",[s,n,h])).version_id;
 const r=(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5) AS id',[a,randomUUID(),s,v,base])).id;
 await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES($1,$2,$3,$3,$3)',[s,v,h]);
 await q('SELECT erafield_private.finalize_publication($1,$2)',[a,r]);return v;
}
before(async()=>{
 db=new PGlite();await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
 const dir=new URL('../database/',import.meta.url);
 for(const n of (await readdir(dir)).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL(n,dir),'utf8'));
 console.log('SQL_ENGINE',(await one('SELECT version() AS version')).version);
 subject=(await one("INSERT INTO erafield_private.flag_subjects(subject_key,display_name,subject_kind) VALUES('fixture-polity','Synthetic polity','polity') RETURNING subject_id")).subject_id;
 otherSubject=(await one("INSERT INTO erafield_private.flag_subjects(subject_key,display_name,subject_kind) VALUES('fixture-other','Synthetic other','polity') RETURNING subject_id")).subject_id;
 await q("INSERT INTO erafield_private.flag_assets(asset_sha256,image_bytes,media_type,width_px,height_px,validation_sha256,storage_sha256) VALUES($1,1234,'image/png',300,200,$2,$2)",[h,h2]);
});
after(async()=>{if(db)await db.close();});
test('flag metadata exact idempotency, mandatory canonical tags and shared image asset',async()=>{
 const a=await account(),b=await account(),key=randomUUID(),f=await flag(a,{key});
 assert.equal(await flag(a,{key,tags:['fixture','history','national']}),f);
 await deny(flag(a,{key,title:'Different'}),'IDEMPOTENCY_CONFLICT');
 const g=await flag(b,{title:'Different legitimate metadata'});assert.notEqual(f,g);
 const row=await entry(f);assert.deepEqual(row.tags,['fixture','history','national']);assert.equal(row.asset_sha256,h);
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.flag_assets')).n,1);
 for(const k of ['object_key','policy_sha256','storage_sha256','request_id'])assert.ok(!Object.hasOwn(row,k));
});
test('flag rejects insufficient, duplicate, malformed and null tags',async()=>{
 const a=await account();
 await assert.rejects(flag(a,{tags:['one','two']}),{code:'23514'});
 await deny(flag(a,{tags:['one','one','two']}),'DUPLICATE_FLAG_TAGS');
 for(const t of ['BAD','bad tag','-bad','x',null])await deny(flag(a,{tags:['one','two',t]}),'INVALID_FLAG_TAGS');
 await deny(flag(a,{tags:null}),'INVALID_FLAG_TAGS');
});
test('flag rejects unknown subjects/assets, missing provenance, invalid interval',async()=>{
 const a=await account();await assert.rejects(flag(a,{subject:randomUUID()}),{code:'23503'});
 await assert.rejects(flag(a,{digest:'c'.repeat(64)}),{code:'23503'});
 for(const opts of [{credit:''},{source:' '},{license:''},{from:1951,to:1900},{classification:'other'},{type:'unknown'}])await assert.rejects(flag(a,opts),{code:'23514'});
});
test('flag immutable metadata and assets; publication restriction enforced',async()=>{
 const a=await account(),f=await flag(a);
 await deny(q("UPDATE erafield_private.community_flags SET title='changed' WHERE flag_id=$1",[f]),'IMMUTABLE_FLAG_METADATA');
 await assert.rejects(q("UPDATE erafield_private.flag_assets SET image_bytes=5 WHERE asset_sha256=$1",[h]),{code:'23514'});
 await q("UPDATE erafield_private.accounts SET publishing_restricted_until=clock_timestamp()+interval '1 hour' WHERE account_id=$1",[a]);
 await deny(flag(a),'PUBLISHING_RESTRICTED');
});
test('flag candidate retrieval exact subject, government, type and known dates; fictional/alternate excluded',async()=>{
 const a=await account(),f=await flag(a,{title:'CandidateExact',from:1912,to:1912});
 const excluded=[];
 for(const opts of [{subject:otherSubject},{gov:'monarchy'},{type:'naval'},{from:null},{to:null},{from:1913,to:1920},{classification:'alternate-history'},{classification:'fictional'}])excluded.push(await flag(a,opts));
 const rows=await candidates();assert.ok(rows.some(r=>r.flag_id===f));assert.ok(rows.every(r=>!excluded.includes(r.flag_id)));
 assert.equal((await candidates(subject,'unmatched-government')).length,0);
 await deny(candidates(subject,null),'INVALID_FLAG_SELECTION_QUERY');
});
test('flag search literal terms, subject filters and bounded limits',async()=>{
 const a=await account(),f=await flag(a,{title:'Unique%Marker',tags:['unique-tag','national','fixture']});
 const rows=(await q("SELECT * FROM erafield_private.search_flags('Unique%Marker',$1,'historical',50)",[subject])).rows;
 assert.deepEqual(rows.map(r=>r.flag_id),[f]);
 assert.equal((await q("SELECT * FROM erafield_private.search_flags('Unique%Marker',$1,NULL,50)",[otherSubject])).rows.length,0);
 assert.deepEqual((await q("SELECT flag_id FROM erafield_private.search_flags('unique-tag',NULL,NULL,50)")).rows.map(r=>r.flag_id),[f]);
 await deny(q("SELECT * FROM erafield_private.search_flags('',NULL,NULL,51)"),'INVALID_FLAG_QUERY');
});
test('typed report exact replay and invalid target combinations denied',async()=>{
 const a=await account(),b=await account(),f=await flag(a),s=await scenario(a),key=randomUUID();
 const r=await report(b,{f,key});assert.equal(await report(b,{f,key}),r);
 await deny(report(b,{f,key,explanation:'Changed'}),'IDEMPOTENCY_CONFLICT');
 await deny(report(b,{f,s:s.s,v:s.v}),'INVALID_REPORT_TARGET');await deny(report(b,{s:s.s}),'INVALID_REPORT_TARGET');
 await deny(report(b,{f:randomUUID()}),'REPORT_TARGET_NOT_PUBLIC');
 await deny(report(b,{s:s.s,v:randomUUID()}),'REPORT_TARGET_NOT_PUBLIC');
});
test('report rate bound and inactive account rejection',async()=>{
 const a=await account(),b=await account(),f=await flag(a);
 for(let i=0;i<10;i++)await report(b,{f});
 await deny(report(b,{f}),'REPORT_RATE_LIMIT');
 await q("UPDATE erafield_private.accounts SET status='disabled' WHERE account_id=$1",[b]);
 await deny(report(b,{f}),'ACCOUNT_INACTIVE');
});
test('staff flag unlisting removes search and AI candidate, atomically records notice/audit/intent',async()=>{
 const a=await account(),b=await account(),m=await account('moderator'),f=await flag(a,{title:'UnlistingMarker'}),r=await report(b,{f}),key=randomUUID();
 assert.ok(await entry(f));const d=await decide(m,r,'unlist',key);
 assert.equal(await decide(m,r,'unlist',key),d);await deny(decide(m,r,'dismiss',key),'IDEMPOTENCY_CONFLICT');
 assert.equal(await entry(f),undefined);assert.ok(!(await candidates()).some(x=>x.flag_id===f));
 const own=(await notices(a))[0],rep=(await notices(b))[0];assert.equal(own.notice_kind,'content-unlisted');assert.equal(own.reason,'Synthetic moderation reason');assert.equal(rep.reason,null);
 assert.deepEqual(await notices(m),[]);
 const row=await one('SELECT * FROM erafield_private.discord_moderation_projection WHERE decision_id=$1',[d]);
 assert.equal(row.target_id,f);assert.equal(row.target_kind,'flag');assert.equal(row.channel_key,'moderation-logs');
 assert.deepEqual(Object.keys(row).sort(),['event_id','channel_key','decision_id','outcome','target_kind','target_id','version_id','decided_at'].sort());
 await deny(report(b,{f}),'REPORT_TARGET_NOT_PUBLIC');
});
test('ordinary accounts and conflicted staff cannot decide; dismissal does not unlist',async()=>{
 const a=await account('moderator'),b=await account('moderator'),m=await account('administrator'),p=await account(),f=await flag(a),r=await report(b,{f});
 await deny(decide(p,r),'STAFF_REQUIRED');await deny(decide(a,r),'MODERATION_CONFLICT_OF_INTEREST');await deny(decide(b,r),'MODERATION_CONFLICT_OF_INTEREST');
 await decide(m,r,'dismiss');assert.ok(await entry(f));assert.deepEqual(await notices(a),[]);
 await deny(decide(m,r),'REPORT_ALREADY_DECIDED');
});
test('scenario report cannot unlist a newer published version without a fresh report',async()=>{
 const a=await account(),b=await account(),m=await account('moderator'),p=await scenario(a),r=await report(b,{s:p.s,v:p.v});
 const next=await publish(a,p.s,2,p.v);await deny(decide(m,r),'STALE_MODERATION_TARGET');
 assert.equal((await one('SELECT version_id FROM erafield_private.workshop_publications WHERE scenario_id=$1',[p.s])).version_id,next);
 await decide(m,r,'dismiss');const fresh=await report(b,{s:p.s,v:next});
 await decide(m,fresh);assert.equal(await one('SELECT * FROM erafield_private.workshop_publications WHERE scenario_id=$1',[p.s]),undefined);
});
test('moderation rollback preserves content and leaves no decision/audit/notice/intent',async()=>{
 const a=await account(),b=await account(),m=await account('moderator'),f=await flag(a),r=await report(b,{f});
 await assert.rejects(db.transaction(async tx=>{await tx.query("SELECT erafield_private.decide_content_report($1,$2,$3,'unlist','Rollback fixture')",[m,randomUUID(),r]);throw new Error('rollback fixture');}),/rollback fixture/);
 assert.ok(await entry(f));assert.equal(await one('SELECT * FROM erafield_private.content_decisions WHERE report_id=$1',[r]),undefined);assert.deepEqual(await notices(a),[]);
});
test('invalid reason rolls back unlisting; immutable decision history',async()=>{
 const a=await account(),b=await account(),m=await account('moderator'),f=await flag(a),r=await report(b,{f});
 await assert.rejects(decide(m,r,'unlist',randomUUID(),' '),{code:'23514'});assert.ok(await entry(f));
 const d=await decide(m,r);await assert.rejects(q("UPDATE erafield_private.content_decisions SET reason='rewritten' WHERE decision_id=$1",[d]),{code:'23514'});
 await assert.rejects(q('DELETE FROM erafield_private.moderation_audit WHERE decision_id=$1',[d]),{code:'23514'});
});
test('new private tables, projections and functions denied to client/service roles',async()=>{
 for(const role of ['anon','authenticated','service_role']){
  for(const name of ['flag_catalogue','community_flags','content_reports','moderation_notices','discord_moderation_projection']){
   assert.equal((await one("SELECT has_table_privilege($1,$2,'SELECT') AS allowed",[role,'erafield_private.'+name])).allowed,false);
  }
  assert.equal((await one("SELECT has_function_privilege($1,'erafield_private.decide_content_report(uuid,uuid,uuid,text,text)','EXECUTE') AS allowed",[role])).allowed,false);
 }
});
