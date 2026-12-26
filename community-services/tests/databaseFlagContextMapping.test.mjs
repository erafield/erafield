import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createInspectionDatabase} from '../admin/inspectionDatabase.mjs';
let db,subject,scenario,mapping,revoked,creator,reader,moderator;
const h='a'.repeat(64),q=(sql,p=[])=>db.query(sql,p),one=async(sql,p=[])=>(await q(sql,p)).rows[0];
async function insert({s=scenario.scenario_id,v=scenario.version_id,p='Native-Canonical-Key',g='parliamentary-republic',r=1,enabled=true,gov='republic',sub=subject}={}){
 return (await one('INSERT INTO erafield_private.flag_context_mappings(scenario_id,version_id,native_polity_key,government_context_key,revision,subject_id,government_key,enabled,review_sha256) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING mapping_id',[s,v,p,g,r,sub,gov,enabled,h])).mapping_id;
}
const candidates=async({s=scenario.scenario_id,v=scenario.version_id,m=mapping,p='Native-Canonical-Key',g='parliamentary-republic',type='national',year=1912,limit=12}={})=>(await q('SELECT * FROM erafield_private.mapped_flag_candidates($1,$2,$3,$4,$5,$6,$7,$8)',[s,v,m,p,g,type,year,limit])).rows;
before(async()=>{
 ({db}=await createInspectionDatabase());
 scenario=await one("SELECT scenario_id,version_id FROM erafield_private.workshop_publications WHERE title LIKE '1912%'");
 subject=(await one("SELECT subject_id FROM erafield_private.flag_subjects WHERE subject_key='demo-polity'")).subject_id;
 const a=async n=>(await one('SELECT account_id FROM erafield_private.accounts WHERE username=$1',[n])).account_id;
 creator=await a('Atlas_Creator');reader=await a('Demo_Reader');moderator=await a('Demo_Moderator');
});
after(async()=>{if(db)await db.close();});
test('exact mapped context, no alias fallback and no contributor prose in candidate result',async()=>{
 mapping=await insert();
 const rows=await candidates();assert.equal(rows.length,2);
 assert.deepEqual(Object.keys(rows[0]),['flag_id','asset_sha256','image_bytes','media_type','width_px','height_px','valid_from_year','valid_to_year']);
 for(const params of [{m:randomUUID()},{p:'native-canonical-key'},{p:'Native Canonical Key'},{g:'republic'},{type:'military'},{year:1899},{year:1951},{s:randomUUID()},{v:randomUUID()}])assert.deepEqual(await candidates(params),[],JSON.stringify(params));
 assert.equal((await candidates({year:1900})).length,2);assert.equal((await candidates({year:1950})).length,2);
 assert.equal((await candidates({limit:1})).length,1);
 for(const params of [{year:0},{limit:25},{type:'bad'}])await assert.rejects(candidates(params),{code:'23514',message:'INVALID_MAPPED_FLAG_QUERY'});
});
test('alternate-history, hidden flags and unknown intervals excluded; deterministic ID tie-break',async()=>{
 const rows=await candidates(),ids=rows.map(x=>x.flag_id);
 assert.deepEqual(ids,[...ids].sort());
 const actual=(await q('SELECT title,classification FROM erafield_private.community_flags WHERE flag_id=ANY($1::uuid[])',[ids])).rows;
 assert.ok(actual.every(x=>x.classification==='historical'&&x.title!=='Flag under appeal'));
 const unknown=(await one("SELECT erafield_private.publish_community_flag($1,$2,$3,$4,'Unknown interval','historical','national','republic',NULL,1950,ARRAY['history','national','fixture'],'QA','QA source','QA rights',$4) AS id",[creator,randomUUID(),subject,h])).id;
 assert.ok(!(await candidates()).some(x=>x.flag_id===unknown));
});
test('append-only contiguous mapping revisions and revocation fence',async()=>{
 await assert.rejects(insert({r:3}),{code:'23514',message:'FLAG_CONTEXT_REVISION_MISMATCH'});
 await assert.rejects(q('UPDATE erafield_private.flag_context_mappings SET enabled=false WHERE mapping_id=$1',[mapping]),{code:'23514'});
 revoked=await insert({r:2,enabled:false});
 assert.deepEqual(await candidates(),[]);assert.deepEqual(await candidates({m:revoked}),[]);
 const replacement=await insert({r:3});
 assert.deepEqual(await candidates(),[]);assert.equal((await candidates({m:replacement})).length,2);
 mapping=replacement;
});
test('unlisting candidate blocks subsequent retrieval without removing mapping',async()=>{
 const target=(await candidates())[0].flag_id;
 const rep=(await one("SELECT erafield_private.submit_content_report($1,$2,NULL,NULL,$3,'metadata','QA context candidate') AS id",[reader,randomUUID(),target])).id;
 await q("SELECT erafield_private.decide_content_report($1,$2,$3,'unlist','QA context candidate')",[moderator,randomUUID(),rep]);
 assert.ok(!(await candidates()).some(x=>x.flag_id===target));
});
test('current scenario version and visibility required; older admitted version cannot establish mapping',async()=>{
 const old=(await one('SELECT version_id FROM erafield_private.scenario_versions WHERE scenario_id=$1 AND ordinal=1',[scenario.scenario_id])).version_id;
 await assert.rejects(insert({v:old}),{code:'23514',message:'FLAG_CONTEXT_NOT_CURRENT'});
 const rep=(await one("SELECT erafield_private.submit_content_report($1,$2,$3,$4,NULL,'metadata','QA context scenario') AS id",[reader,randomUUID(),scenario.scenario_id,scenario.version_id])).id;
 await q("SELECT erafield_private.decide_content_report($1,$2,$3,'unlist','QA context scenario')",[moderator,randomUUID(),rep]);
 assert.deepEqual(await candidates(),[]);
 await assert.rejects(insert({r:4}),{code:'23514',message:'FLAG_CONTEXT_NOT_CURRENT'});
});
test('private mapping registry and retrieval have no client role grants',async()=>{
 for(const r of ['anon','authenticated','service_role']){
  assert.equal((await one("SELECT has_table_privilege($1,'erafield_private.flag_context_mappings','SELECT') AS ok",[r])).ok,false);
  assert.equal((await one("SELECT has_function_privilege($1,'erafield_private.mapped_flag_candidates(uuid,uuid,uuid,text,text,text,integer,integer)','EXECUTE') AS ok",[r])).ok,false);
 }
});
