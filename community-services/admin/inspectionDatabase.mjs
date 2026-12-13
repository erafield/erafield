// Local disposable inspection fixture. Never connect to a real account or database.
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
export async function createInspectionDatabase(){
 const db=new PGlite(),dir=new URL('../database/',import.meta.url),h='a'.repeat(64);
 const q=(s,p=[])=>db.query(s,p),one=async(s,p=[])=>(await q(s,p)).rows[0];
 try{
 await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
 const migrations=(await readdir(dir)).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort();
 for(const n of migrations)await db.exec(await readFile(new URL(n,dir),'utf8'));
 const account=async(name,role='player')=>{
  const a=(await one('INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id',[name])).account_id;
  if(role!=='player'){
   await q('UPDATE erafield_private.accounts SET role=$1 WHERE account_id=$2',[role,a]);
   await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[a,role==='administrator'?'500000000000000001':'500000000000000002',randomUUID(),h]);
  }return a;
 };
 const admin=await account('Demo_Admin','administrator'),mod=await account('Demo_Moderator','moderator'),alice=await account('Atlas_Creator'),bob=await account('History_Creator'),reader=await account('Demo_Player'),reader2=await account('Demo_Reader');
 const draft=async(a)=>(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[a])).scenario_id;
 const publish=async(a,s,title,ordinal,prev,cats,tags)=>{
  const v=(await one('INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,$2,$3,$4,$5) RETURNING version_id',[s,ordinal,title,h,2_500_000+ordinal*100000])).version_id;
  await q('SELECT erafield_private.stage_workshop_classification($1,$2,$3,$4::text[],$5::text[])',[a,s,v,cats,tags]);
  const r=(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5) AS id',[a,randomUUID(),s,v,prev])).id;
  await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES($1,$2,$3,$3,$3)',[s,v,h]);
  await q('SELECT erafield_private.finalize_publication($1,$2)',[a,r]);return v;
 };
 const s=await draft(alice),v=await publish(alice,s,'1912 — A world at the crossroads',1,null,['historical'],['diplomacy','europe']);
 await q("SELECT erafield_private.schedule_featured($1,$2,$3,$4,1,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '7 days','Synthetic editorial selection')",[mod,randomUUID(),s,v]);
 const v2=await publish(alice,s,'1912 — A world at the crossroads',2,v,['historical'],['diplomacy','europe']);
 const t=await draft(bob),tv=await publish(bob,t,'2026 — Alternative Europe',1,null,['alternate-history','modern-day'],['economics','europe']);
 const u=await draft(bob),uv=await publish(bob,u,'The fictional continent',1,null,['fictional'],['strategy']);
 await draft(alice);
 for(const [a,id,ver,stars] of [[reader,s,v2,5],[reader2,s,v2,4],[reader,t,tv,4],[alice,u,uv,5]]){
  await q('SELECT erafield_private.set_workshop_rating($1,$2,$3)',[a,id,stars]);
  await q('SELECT erafield_private.record_workshop_download($1,$2,$3,$4)',[a,id,ver,randomUUID()]);
 }
 await q('SELECT erafield_private.set_workshop_bookmark($1,$2,true)',[reader,s]);
 const c=randomUUID();
 const reserve=async(base,bytes)=>(await one('SELECT erafield_private.reserve_cloud_revision($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS id',[reader,c,randomUUID(),base,h,bytes,1,'demo-build','workshop',s,v2])).id;
 const finish=(r,bytes)=>q('SELECT erafield_private.finalize_cloud_revision($1,$2,$3,$4,$5,$6)',[reader,r,h,bytes,h,h]);
 const root=await reserve(null,8_000_000);await finish(root,8_000_000);
 const left=await reserve(root,9_000_000),right=await reserve(root,10_000_000);
 await finish(left,9_000_000);await finish(right,10_000_000);
 await q('SELECT erafield_private.reserve_cloud_revision($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[reader,c,randomUUID(),left,h,2_000_000,1,'demo-build','workshop',s,v2]);
 // Synthetic metadata only; no actual flag image or external receipt.
 const subject=(await one("INSERT INTO erafield_private.flag_subjects(subject_key,display_name,subject_kind) VALUES('demo-polity','Demonstration polity','polity') RETURNING subject_id")).subject_id;
 await q("INSERT INTO erafield_private.flag_assets(asset_sha256,image_bytes,media_type,width_px,height_px,validation_sha256,storage_sha256) VALUES($1,2048,'image/png',300,200,$1,$1)",[h]);
 const makeFlag=async(title,kind)=>(await one("SELECT erafield_private.publish_community_flag($1,$2,$3,$4,$5,$6,'national','republic',1900,1950,ARRAY['history','national','fixture'],'Synthetic contributor','Fixture source','Fixture rights',$4) AS id",[alice,randomUUID(),subject,h,title,kind])).id;
 await makeFlag('Demonstration republican flag','historical');
 await makeFlag('Alternative timeline flag','alternate-history');
 const flagged=await makeFlag('Flag under appeal','historical');
 const rep=(await one("SELECT erafield_private.submit_content_report($1,$2,NULL,NULL,$3,'metadata','Synthetic report') AS id",[reader,randomUUID(),flagged])).id;
 const decision=(await one("SELECT erafield_private.decide_content_report($1,$2,$3,'unlist','Synthetic decision') AS id",[mod,randomUUID(),rep])).id;
 await q("SELECT erafield_private.submit_content_appeal($1,$2,$3,'Synthetic appeal')",[alice,randomUUID(),decision]);
 await q("SELECT erafield_private.submit_content_report($1,$2,$3,$4,NULL,'rights','Synthetic open report')",[reader,randomUUID(),t,tv]);
 // Governance demonstrations are disposable; no actual Discord accounts or actions.
 const candidate=await account('Demo_Staff_Candidate');
 await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[candidate,'500000000000000003',randomUUID(),h]);
 await q("SELECT erafield_private.apply_account_governance($1,$2,$3,'appoint_moderator','player','active',NULL,0,NULL,'Synthetic appointment')",[admin,randomUUID(),candidate]);
 await q("SELECT erafield_private.apply_account_governance($1,$2,$3,'revoke_moderator','moderator','active',NULL,1,NULL,'Synthetic revocation')",[admin,randomUUID(),candidate]);
 const restricted=await account('Demo_Restricted');
 await q("SELECT erafield_private.apply_account_governance($1,$2,$3,'restrict_publishing','player','active',NULL,0,7,'Synthetic publishing restriction')",[mod,randomUUID(),restricted]);
 const banned=await account('Demo_Banned');
 await q("SELECT erafield_private.apply_account_governance($1,$2,$3,'ban','player','active',NULL,0,NULL,'Synthetic account ban')",[admin,randomUUID(),banned]);
 // Separate synthetic successful appeal and reinstatement; keep the original open appeal.
 const restoredFlag=await makeFlag('Reinstated demonstration flag','historical');
 const restoredReport=(await one("SELECT erafield_private.submit_content_report($1,$2,NULL,NULL,$3,'metadata','Synthetic restoration report') AS id",[reader2,randomUUID(),restoredFlag])).id;
 const restoredDecision=(await one("SELECT erafield_private.decide_content_report($1,$2,$3,'unlist','Synthetic decision') AS id",[mod,randomUUID(),restoredReport])).id;
 const restoredAppeal=(await one("SELECT erafield_private.submit_content_appeal($1,$2,$3,'Synthetic restoration appeal') AS id",[alice,randomUUID(),restoredDecision])).id;
 await q("SELECT erafield_private.review_content_appeal($1,$2,$3,'recommend_reinstatement','Synthetic independent review')",[admin,randomUUID(),restoredAppeal]);
 await q("SELECT erafield_private.reinstate_content($1,$2,$3,$4,$4,$4,$4,'Synthetic exact-content restoration')",[admin,randomUUID(),restoredAppeal,h]);
 // Synthetic sanction appeals: banned account pending, restriction reversed.
 const banEvent=(await one("SELECT event_id FROM erafield_private.account_governance_events WHERE target_id=$1 AND action='ban'",[banned])).event_id;
 await q("SELECT erafield_private.submit_account_sanction_appeal($1,$2,$3,1,'Synthetic ban appeal')",[banned,randomUUID(),banEvent]);
 const restrictionEvent=(await one("SELECT event_id FROM erafield_private.account_governance_events WHERE target_id=$1 AND action='restrict_publishing'",[restricted])).event_id;
 const restrictionAppeal=(await one("SELECT erafield_private.submit_account_sanction_appeal($1,$2,$3,1,'Synthetic restriction appeal') AS id",[restricted,randomUUID(),restrictionEvent])).id;
 await q("SELECT erafield_private.review_account_sanction_appeal($1,$2,$3,'reverse','Synthetic independent review',NULL)",[admin,randomUUID(),restrictionAppeal]);
 return {db,migrations};
 }catch(e){await db.close();throw e;}
}
