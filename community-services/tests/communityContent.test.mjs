import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { randomUUID as id, createHash } from 'node:crypto';
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises';

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixturePng } from './publicContentFixture.mjs';
import { createFilesystemObjectStore } from '../contracts/filesystemObjectStore.mjs';
import { validateCommunityRestore } from '../api/communityRestore.mjs';

let db, seq = 0, subject;
const digest = text => createHash('sha256').update(text).digest('hex');
const hash = digest('synthetic package');
const profile = JSON.stringify({schema:'erafield-runtime-default-profile/1',target:'desktop-nondefault-import'});
const sql = path => readFile(new URL('../'+path,import.meta.url),'utf8');
const q = (query,params=[]) => db.query(query,params);
const value = async (query,params=[]) => Object.values((await q(query,params)).rows[0])[0];
const call = (actor,operation,input={}) => value('SELECT erafield_private.community_content($1,$2)',[actor,{operation,requestId:id(),...input}]);
const deny = (promise,message) => assert.rejects(promise,{code:'23514',message});
const report = (a,target) => call(a,'report',{target,category:'content',explanation:'Reported by a player'});
const ruling = {rule:'Content 4',reason:'The description violates the content rule.'};
const decide = (a,reportId,extra={}) => call(a,'decide',{reportId,outcome:'remove',...ruling,...extra});
const direct = (a,target) => call(a,'direct',{target,...ruling});
const appeal = (a,decisionId) => call(a,'appeal',{decisionId,explanation:'Please check the private record.'});
const review = (a,appealId,outcome='restore') => call(a,'reviewAppeal',{appealId,outcome,reason:'Independent review completed.'});
const check = (actor,appealId,content=hash,age=0) => q(
 'INSERT INTO erafield_private.community_restore_checks VALUES($1,$2,$3,$4,$5,clock_timestamp()-$6*interval \'1 minute\',$7,$8)',
 [appealId,content,digest('validation'),digest('rights'),digest('storage'),age,actor,digest('Independent review completed.')]);
const account = async (role='player') => {
 const actor = await value('INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id',['Fixture_'+(++seq)]);
 if (role!=='player') {
  await q('UPDATE erafield_private.accounts SET role=$1 WHERE account_id=$2',[role,actor]);
  await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[actor,String(700000000000000000n+BigInt(seq)),id(),hash]);
 }
 return actor;
};
const staff = () => account('moderator');
const flag = async owner => ({kind:'flag',flagId:await value(
 "SELECT erafield_private.publish_community_flag($1,$2,$3,$4,'Flag preview','historical','national','republic',1900,1950,ARRAY['history','national','fixture'],'Fixture','Fixture source','Fixture rights',$5)",
 [owner,id(),subject,hash,digest('rights')])});
async function publish(owner,base) {
 const scenarioId = base?.scenarioId ?? await value('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[owner]);
 const versionId = await value("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,$2,'A new world',$3,1000) RETURNING version_id",[scenarioId,base?2:1,hash]);
 const reservation = await value('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5)',[owner,id(),scenarioId,versionId,base?.versionId??null]);
 await q("SELECT erafield_private.stage_workshop_classification($1,$2,$3,ARRAY['historical'],ARRAY['history'])",[owner,scenarioId,versionId]);
 await q("INSERT INTO erafield_private.scenario_dependency_bindings(scenario_id,version_id,owner_id,profile_sha256,package_sha256,package_bytes,plan_sha256,plan_json,asset_digests) VALUES($1,$2,$3,$4,$5,1000,$6,'{}','{}')",[scenarioId,versionId,owner,digest(profile),hash,digest('{}')]);
 await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES($1,$2,$3,$3,$3)',[scenarioId,versionId,hash]);
 await q('SELECT erafield_private.finalize_publication($1,$2)',[owner,reservation]);
 return {kind:'scenario',scenarioId,versionId};
}

before(async()=>{
 db = new PGlite();
 await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
  CREATE ROLE erafield_migration_owner; GRANT CREATE ON DATABASE postgres TO erafield_migration_owner;
  SET ROLE erafield_migration_owner;`);
 for (const file of (await readdir(new URL('../database/',import.meta.url))).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort()) {
  await db.exec(await sql('database/'+file));
 }
 const ordinary=await sql('database/access/ordinary_workshop_candidate.sql');
 const segment=(from,to)=>ordinary.slice(ordinary.indexOf(from),ordinary.indexOf(to,ordinary.indexOf(from)));
 await db.exec(segment('ALTER TABLE erafield_private.scenario_versions ADD COLUMN media_type','-- Optional category'));
 await db.exec(segment('CREATE OR REPLACE VIEW erafield_private.workshop_distributable_publications','CREATE OR REPLACE VIEW erafield_private.workshop_classified_catalogue'));
 const lock=ordinary.slice(ordinary.indexOf('CREATE OR REPLACE FUNCTION erafield_private.lock_workshop_review_target'));
 await db.exec(lock.slice(0,lock.indexOf('$$;')+3));
 // Load the real private functions and collection schema without session bridge dependencies.
 for (const [file,name,end] of [['saved_scenarios','saved_scenario_page','$f$;'],['ordinary_workshop_download','social_download_current','$body$;']]) {
  const script=await sql('database/access/'+file+'_candidate.sql');
  const start=script.indexOf('CREATE FUNCTION erafield_private.'+name+'(');
  assert.ok(start>=0);
  await db.exec(script.slice(start,script.indexOf(end,start)+end.length));
 }
 await db.exec('RESET ROLE;');
 for (const name of ['flagDiscovery','flagCollections']) {
  const source=await sql('deploy/'+name+'.sql');
  await db.exec(source.split('ALTER FUNCTION erafield_private.flag_submission')[0]+'RESET ROLE;COMMIT;');
 }
 await db.exec(await sql('database/access/community_content.sql'));
 subject=await value("INSERT INTO erafield_private.flag_subjects(subject_key,display_name,subject_kind) VALUES('sample-polity','A polity','polity') RETURNING subject_id");
 await q("INSERT INTO erafield_private.flag_assets(asset_sha256,image_bytes,media_type,width_px,height_px,validation_sha256,storage_sha256) VALUES($1,1234,'image/png',300,200,$2,$2)",[hash,digest('valid')]);
 await q('INSERT INTO erafield_private.runtime_default_profiles(profile_sha256,profile_json) VALUES($1,$2)',[digest(profile),profile]);
});
after(async()=>{if(db) await db.close();});

test('private ACL, player denial and current staff membership',async()=>{
 for(const role of ['anon','authenticated','service_role']) {
  assert.equal(await value("SELECT has_function_privilege($1,'erafield_private.community_content(uuid,jsonb)','EXECUTE')",[role]),false);
  assert.equal(await value("SELECT has_table_privilege($1,'erafield_private.community_restore_checks','INSERT')",[role]),false);
 }
 await deny(call(await account(),'queue'),'STAFF_REQUIRED');
 const moderator=await staff();
 assert.deepEqual(await call(moderator,'queue'),{items:[],nextId:null});
 await q('UPDATE erafield_private.accounts SET role=\'player\' WHERE account_id=$1',[moderator]);
 await deny(call(moderator,'queue'),'STAFF_REQUIRED');
});

test('exact version removal gates discovery, featured, saved and fresh download until independent verified restore',async()=>{
 const owner=await staff(), reporter=await staff(), mod=await staff(), other=await staff(), player=await account();
 const target=await publish(owner);
 const {scenarioId:s,versionId:v}=target;
 await q("SELECT erafield_private.schedule_featured($1,$2,$3,$4,1,now()-interval '1 minute',now()+interval '1 hour','Featured for test')",[other,id(),s,v]);
 await q('SELECT erafield_private.set_workshop_bookmark($1,$2,true)',[player,s]);
 const visible=async expected=>{
  for (const view of ['workshop_distributable_catalogue','workshop_distributable_featured']) {
   assert.equal(await value('SELECT EXISTS(SELECT 1 FROM erafield_private.'+view+' WHERE scenario_id=$1 AND version_id=$2)',[s,v]),expected,view);
  }
  const [saved]=await value('SELECT erafield_private.saved_scenario_page($1,null,25)',[player]);
  assert.equal(saved.availability,expected?'available':'unavailable');
  assert.equal(saved.versionId,expected?v:null);
  assert.equal(saved.title,expected?'A new world':null);
  const download=value('SELECT erafield_private.social_download_current($1,$2,$3,$4)',[player,s,v,id()]);
  if(expected) assert.equal(await download,true);
  else await deny(download,'REVIEW_VERSION_UNAVAILABLE');
 };
 await visible(true);
 const {reportId}=await report(reporter,target);
 assert.equal((await call(owner,'queue')).items.length,0);
 assert.equal((await call(reporter,'queue')).items.length,0);
 const [entry]=(await call(mod,'queue')).items;
 assert.equal(entry.reportId,reportId);
 assert.equal(entry.target.versionId,v);
 assert.equal(entry.target.title,'A new world');
 assert.equal(entry.target.version,1);
 assert.match(entry.target.preview,/history/);
 assert.equal(entry.explanation,'Reported by a player');
 assert.ok(!JSON.stringify(entry).includes(reporter));
 for(const conflict of [owner,reporter]){
  await deny(decide(conflict,reportId),'MODERATION_CONFLICT_OF_INTEREST');
  await deny(direct(conflict,target),'MODERATION_CONFLICT_OF_INTEREST');
 }
 await deny(decide(mod,reportId,{rule:' '}),'INVALID_MODERATION_RULE');
 await deny(decide(mod,reportId,{reason:''}),'INVALID_MODERATION_REASON');
 const {decisionId}=await decide(mod,reportId);
 await deny(decide(mod,reportId),'REPORT_ALREADY_DECIDED');
 assert.equal(await value('SELECT count(*)::int FROM erafield_private.moderation_audit WHERE decision_id=$1',[decisionId]),1);
 await visible(false);
 const [notice]=(await call(owner,'notices')).items;
 assert.equal(notice.reason,ruling.reason);
 assert.equal(notice.rule,ruling.rule);
 assert.equal(notice.decisionId,decisionId);
 assert.equal((await call(player,'notices')).items.length,0);
 await deny(appeal(player,decisionId),'APPEAL_NOT_ELIGIBLE');
 const {appealId}=await appeal(owner,decisionId);
 assert.equal((await call(other,'appeals')).items[0].appealId,appealId);
 for(const conflict of [owner,reporter,mod]){
  assert.equal((await call(conflict,'appeals')).items.length,0);
  await deny(review(conflict,appealId),'APPEAL_CONFLICT_OF_INTEREST');
 }
 await deny(review(other,appealId),'RESTORE_VALIDATION_REQUIRED');
 await check(other,appealId,hash,8);
 await deny(review(other,appealId),'RESTORE_VALIDATION_REQUIRED');
 await check(other,appealId,digest('wrong'));
 await deny(review(other,appealId),'REINSTATEMENT_DIGEST_MISMATCH');
 await visible(false);
 await check(other,appealId);
 await review(other,appealId);
 await deny(review(other,appealId),'APPEAL_ALREADY_REVIEWED');
 assert.equal((await call(owner,'notices')).items[0].outcome,'restore');
 await visible(true);
});

test('a replaced version cannot be removed, a stale report can be dismissed',async()=>{
 const owner=await account(), player=await account(), mod=await staff();
 const first=await publish(owner);
 const {reportId}=await report(player,first);
 const latest=await publish(owner,first);
 await deny(decide(mod,reportId),'REVIEW_VERSION_UNAVAILABLE');
 await deny(direct(mod,first),'REVIEW_VERSION_UNAVAILABLE');
 await decide(mod,reportId,{outcome:'dismiss'});
 assert.equal(await value('SELECT version_id FROM erafield_private.workshop_distributable_publications WHERE scenario_id=$1',[first.scenarioId]),latest.versionId);
 const {decisionId}=await direct(mod,latest);
 assert.equal(await value('SELECT reporter_id IS NULL AND direct_staff=$1 FROM erafield_private.content_reports JOIN erafield_private.content_decisions USING(report_id) WHERE decision_id=$2',[mod,decisionId]),true);
 const {appealId}=await appeal(owner,decisionId);
 await review(await staff(),appealId,'uphold');
 assert.equal((await call(owner,'notices')).items[0].outcome,'uphold');
});

test('real public packs lose membership only, hidden flags vanish through every pack and return after validation',async()=>{
 const owner=await account(), player=await account(), mod=await staff(), other=await staff();
 const a=await flag(owner), b=await flag(owner), c=await flag(owner);
 const pack={kind:'pack',packId:id()};
 const members=[a.flagId,b.flagId];
 await q("INSERT INTO erafield_private.public_flag_packs(pack_id,owner_id,title,members) VALUES ($1,$2,'Collection',$3),($4,$2,'Second collection',$3)",[pack.packId,owner,members,id()]);
 const membership=f=>value('SELECT coalesce((SELECT jsonb_array_length(pack_memberships) FROM erafield_private.flag_catalogue WHERE flag_id=$1),-1)',[f.flagId]);
 assert.equal(await membership(a),2);
 const {reportId}=await report(player,pack);
 assert.equal((await call(mod,'queue')).items.find(x=>x.reportId===reportId).target.title,'Collection');
 const {decisionId}=await decide(mod,reportId);
 assert.equal(await membership(a),1);
 assert.equal(await membership(b),1);
 const {appealId}=await appeal(owner,decisionId);
 await deny(review(mod,appealId),'APPEAL_CONFLICT_OF_INTEREST');
 const flagDecision=await direct(mod,a);
 assert.equal(await membership(a),-1);
 assert.equal(await membership(b),1);
 await deny(review(other,appealId),'STALE_REINSTATEMENT_TARGET');
 const flagAppeal=await appeal(owner,flagDecision.decisionId);
 await check(other,flagAppeal.appealId);
 await review(other,flagAppeal.appealId);
 assert.equal(await membership(a),1);
 await review(other,appealId);
 assert.equal(await membership(a),2);
 const stale=await report(player,pack);
 await q('UPDATE erafield_private.public_flag_packs SET members=$2 WHERE pack_id=$1',[pack.packId,[b.flagId,c.flagId]]);
 await deny(decide(mod,stale.reportId),'STALE_MODERATION_TARGET');
 await direct(mod,pack);
 assert.equal(await membership(b),1);
 assert.equal(await membership(c),0);
 const incident=await report(player,b);
 await decide(mod,incident.reportId);
 assert.equal(await membership(b),-1);
 assert.equal(await membership(a),1);
});

test('review reports preserve exact author revision and do not unlist the scenario',async()=>{
 const owner=await staff(), author=await staff(), reporter=await staff(), mod=await staff(), other=await staff();
 const scenario=await publish(owner);
 const write=(previous,body)=>value('SELECT erafield_private.write_workshop_review($1,$2,$3,$4,$5,$6)',[author,id(),scenario.scenarioId,scenario.versionId,previous,body]);
 const revisionId=await write(null,'Review text');
 const target={...scenario,kind:'review',revisionId};
 const {reportId}=await report(reporter,target);
 assert.equal((await call(mod,'queue')).items.find(x=>x.reportId===reportId).target.preview,'Review text');
 for(const conflict of [author,owner,reporter]){
  await deny(decide(conflict,reportId),'MODERATION_CONFLICT_OF_INTEREST');
 }
 const {decisionId}=await decide(mod,reportId);
 const visible=()=>value('SELECT EXISTS(SELECT 1 FROM erafield_private.workshop_visible_reviews WHERE revision_id=$1)',[revisionId]);
 const ownHold=async()=> (await value('SELECT erafield_private.workshop_own_review($1,$2)',[author,scenario.scenarioId])).moderationHeld;
 assert.equal(await visible(),false);
 assert.equal(await ownHold(),true);
 await deny(write(revisionId,'Bypass'),'REVIEW_MODERATION_HOLD');
 assert.equal(await value('SELECT EXISTS(SELECT 1 FROM erafield_private.workshop_distributable_publications WHERE scenario_id=$1)',[scenario.scenarioId]),true);
 const {appealId}=await appeal(author,decisionId);
 await deny(review(owner,appealId),'APPEAL_CONFLICT_OF_INTEREST');
 await review(other,appealId);
 assert.equal(await visible(),true);
 assert.equal(await ownHold(),false);
 const edited=await write(revisionId,'Edited');
 await deny(direct(mod,target),'STALE_MODERATION_TARGET');
 const directDecision=await direct(mod,{...target,revisionId:edited});
 const second=await appeal(author,directDecision.decisionId);
 await write(edited,null);
 await deny(review(other,second.appealId),'STALE_REINSTATEMENT_TARGET');
});

test('pagination is bounded and keyset pages do not overlap',async()=>{
 const owner=await account(), reader=await staff(), target=await flag(owner);
 const ids=[];
 for(let index=0;index<22;index++) ids.push((await report(await account(),target)).reportId);
 const first=await call(reader,'queue');
 assert.equal(first.items.length,20);
 assert.equal(first.nextId,first.items.at(-1).reportId);
 const second=await call(reader,'queue',{afterId:first.nextId});
 assert.equal(second.nextId,null);
 const results=[...first.items,...second.items].map(x=>x.reportId);
 assert.equal(new Set(results).size,results.length);
 assert.deepEqual(results.filter(x=>ids.includes(x)).sort(),ids.sort());
});

test('server restores ordinary files and original flags from verified filesystem bytes, with reviewer and reason binding',async t=>{
 const root=await mkdtemp(join(tmpdir(),'erafield-restore-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const store=await createFilesystemObjectStore({root,kind:'public',ordinaryWorkshop:true});
 t.after(()=>store.close());
 const owner=await account(), mod=await staff(), other=await staff(), actor=await staff();
 const data=Buffer.from(JSON.stringify({schema:'erafield-scenario-bundle/2',scenario:{id:'fixture'},data:{}}));
 const s=await value('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[owner]);
 const v=await value("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes,media_type,ordinary_file) VALUES($1,1,'Ordinary',$2,$3,'application/json',true) RETURNING version_id",[s,digest(data),data.length]);
 const reservation=await value('SELECT erafield_private.reserve_publication($1,$2,$3,$4,null)',[owner,id(),s,v]);
 const scenario={kind:'scenario',scenarioId:s,versionId:v};
 await store.stageScenario({...scenario,bytes:data.length,mediaType:'application/json',sha256:digest(data)},data);
 await q("INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,storage_receipt_sha256,admission_kind) VALUES($1,$2,$3,'ordinary-file')",[s,v,hash]);
 await q('SELECT erafield_private.finalize_publication($1,$2)',[owner,reservation]);

 const image=fixturePng();
 await store.stageFlag({sha256:digest(image),bytes:image.length,mediaType:'image/png',widthPx:2,heightPx:1},image);
 const metadata={requestId:id(),subjectId:subject,title:'Fixture',classification:'historical',flagType:'national',governmentKey:'republic',
  validFromYear:1900,validToYear:1950,tags:['history','national','fixture'],attribution:'Fixture',sourceReference:'Original work',licenseReference:'CC0 1.0'};
 const upload=await value('SELECT erafield_private.reserve_flag_upload($1,$2,0,$3,$4,$5,2,1,$6,$7)',[owner,metadata.requestId,metadata,digest(image),image.length,hash,digest('fixture policy')]);
 const flagId=await value('SELECT erafield_private.finalize_flag_upload($1,$2,$3)',[owner,upload,digest('receipt')]);
 const lookup=(who,key)=>value('SELECT erafield_private.community_restore_target($1,$2)',[who,key]);
 const record=(key,proof)=>q('SELECT erafield_private.community_record_check($1,$2,$3)',[actor,key,proof]);
 const reason='Independent review completed.';
 for(const selected of [scenario,{kind:'flag',flagId}]){
  const {decisionId}=await direct(mod,selected);
  const {appealId}=await appeal(owner,decisionId);
  await deny(lookup(mod,appealId),'APPEAL_CONFLICT_OF_INTEREST');
  const target=await lookup(actor,appealId);
  const verify=patch=>validateCommunityRestore({store,target:{...target,...patch},reason});
  await assert.rejects(verify({bytes:target.bytes+1}),{code:'RESTORE_VALIDATION_REQUIRED'});
  await assert.rejects(verify(target.kind==='flag'?{license:'unknown'}:{admission:'legacy-reviewed'}),{code:'RESTORE_VALIDATION_REQUIRED'});
  const evidence=await verify({});
  await deny(record(appealId,{...evidence,content:digest('wrong')}),'RESTORE_VALIDATION_REQUIRED');
  await record(appealId,evidence);
  await deny(review(other,appealId),'RESTORE_VALIDATION_REQUIRED');
  await deny(call(actor,'reviewAppeal',{appealId,outcome:'restore',reason:'Changed reason'}),'RESTORE_VALIDATION_REQUIRED');
  await review(actor,appealId);
  assert.equal(await lookup(actor,appealId),null);
 }
 const revision=await value("SELECT erafield_private.write_workshop_review($1,$2,$3,$4,null,'Ordinary review')",[other,id(),s,v]);
 assert.equal(await value('SELECT EXISTS(SELECT 1 FROM erafield_private.workshop_visible_reviews WHERE revision_id=$1)',[revision]),true);
 const ordinaryDecision=await direct(mod,{...scenario,kind:'review',revisionId:revision});
 const ordinaryAppeal=await appeal(other,ordinaryDecision.decisionId);
 assert.equal(await lookup(actor,ordinaryAppeal.appealId),null);
 await review(actor,ordinaryAppeal.appealId);
 assert.equal(await value('SELECT EXISTS(SELECT 1 FROM erafield_private.workshop_visible_reviews WHERE revision_id=$1)',[revision]),true);
 const legacy=await publish(owner);
 const decision=await direct(mod,legacy);
 const pending=await appeal(owner,decision.decisionId);
 await deny(lookup(actor,pending.appealId),'RESTORE_VALIDATION_REQUIRED');
});

test('a second report does not defeat reporter or independent reviewer conflicts',async()=>{
 const owner=await account(), one=await staff(), two=await staff(), third=await staff();
 const target=await flag(owner);
 const a=await report(one,target), b=await report(two,target);
 await deny(decide(one,b.reportId),'MODERATION_CONFLICT_OF_INTEREST');
 await deny(decide(two,a.reportId),'MODERATION_CONFLICT_OF_INTEREST');
 const {decisionId}=await decide(third,b.reportId);
 const {appealId}=await appeal(owner,decisionId);
 await deny(review(one,appealId),'APPEAL_CONFLICT_OF_INTEREST');
});
