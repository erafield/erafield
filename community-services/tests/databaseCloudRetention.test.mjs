import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {planAutosaveRetention} from '../contracts/autosaveRetention.mjs';
let db,seq=0;
const hash='a'.repeat(64),validation='b'.repeat(64),storage='c'.repeat(64);
const q=(sql,params=[])=>db.query(sql,params);
const one=async(sql,params=[])=>(await q(sql,params)).rows[0];
const account=async()=>(await one('INSERT INTO erafield_private.accounts(username) VALUES ($1) RETURNING account_id',['Retention_'+(++seq)])).account_id;
const reserve=async(a,c,base=null,bytes=10_000_000)=>(await one('SELECT erafield_private.reserve_cloud_revision($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS id',[a,c,randomUUID(),base,hash,bytes,1,'qa-build','embedded',null,null])).id;
const finish=(a,r,bytes=10_000_000)=>q('SELECT erafield_private.finalize_cloud_revision($1,$2,$3,$4,$5,$6)',[a,r,hash,bytes,validation,storage]);
const snapshot=async a=>(await one('SELECT erafield_private.cloud_retention_snapshot($1) AS snapshot',[a])).snapshot;
async function linear(a,c,n=4){let base=null;const ids=[];for(let i=0;i<n;i++){base=await reserve(a,c,base);await finish(a,base);ids.push(base);}return ids;}
const advice=(s,c,h,bytes=15_000_000)=>planAutosaveRetention({...s,campaignId:c,expectedHead:h,incomingBytes:bytes,retentionOptIn:true,recoveryCopies:s.revisions.map(r=>({...r,durableVerified:true,restoreVerified:true}))});
before(async()=>{
  db=new PGlite();
  await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
  for(const name of ['001_identity.sql','002_scenario_versions.sql','003_publication_reservations.sql','004_cloud_revisions.sql','005_cloud_resolution_reclamation.sql','006_cloud_retention_snapshot.sql'])await db.exec(await readFile(new URL('../database/'+name,import.meta.url),'utf8'));
});
after(async()=>{if(db)await db.close();});
test('retention SQL: empty account snapshot and isolation from other account',async()=>{
  const a=await account(),b=await account(),c=randomUUID();await linear(b,c,1);
  assert.deepEqual(await snapshot(a),{ownerId:a,chargedBytes:0,campaigns:[],revisions:[]});
  assert.equal((await snapshot(b)).chargedBytes,10_000_000);
});
test('retention SQL: actual ledger-derived ancestry produces deterministic advisory candidate',async()=>{
  const a=await account(),c=randomUUID(),ids=await linear(a,c);
  const s=await snapshot(a),p=advice(s,c,ids[3]);
  assert.equal(s.chargedBytes,40_000_000);assert.equal(p.status,'reclamation_candidate');
  assert.deepEqual(p.candidateRevisionIds,[ids[0]]);
  assert.equal((await snapshot(a)).chargedBytes,40_000_000);
});
test('retention SQL: queued deletion remains charged until completion; historical ancestry retained',async()=>{
  const a=await account(),c=randomUUID(),ids=await linear(a,c);
  await q('SELECT erafield_private.request_cloud_revision_deletion($1,$2,$3,true)',[a,ids[0],randomUUID()]);
  let s=await snapshot(a);assert.equal(s.chargedBytes,40_000_000);
  assert.equal(s.revisions.find(r=>r.revisionId===ids[0]).state,'queued');
  assert.equal(advice(s,c,ids[3]).status,'branch_or_transfer_protected');
  await q('SELECT erafield_private.complete_cloud_reclamation($1,$2,$3)',[a,ids[0],'d'.repeat(64)]);
  s=await snapshot(a);assert.equal(s.chargedBytes,30_000_000);
  assert.equal(s.revisions.find(r=>r.revisionId===ids[0]).state,'reclaimed');
  assert.equal(advice(s,c,ids[3],25_000_000).candidateRevisionIds[0],ids[1]);
});
test('retention SQL: conflict and pending transfer classified correctly, no candidates',async()=>{
  const a=await account(),c=randomUUID(),ids=await linear(a,c,3);
  const r=await reserve(a,c,ids[1],5_000_000);
  let s=await snapshot(a);assert.equal(s.revisions.find(v=>v.revisionId===r).state,'pending');
  assert.equal(advice(s,c,ids[2],20_000_000).status,'branch_or_transfer_protected');
  await finish(a,r,5_000_000);s=await snapshot(a);
  assert.equal(s.revisions.find(v=>v.revisionId===r).state,'committed');
  assert.equal(advice(s,c,ids[2],20_000_000).status,'branch_or_transfer_protected');
});
test('retention SQL: campaign tombstone visible only in private historical snapshot',async()=>{
  const a=await account(),c=randomUUID(),ids=await linear(a,c,1);
  await q('SELECT erafield_private.request_cloud_campaign_deletion($1,$2,$3,$4,1,1,true)',[a,c,randomUUID(),ids[0]]);
  const s=await snapshot(a);assert.equal(s.campaigns[0].deleted,true);assert.equal(s.revisions[0].state,'queued');
  assert.throws(()=>advice(s,c,ids[0]),{code:'RETENTION_CAMPAIGN_UNAVAILABLE'});
});
test('retention SQL: inactive account and client roles denied',async()=>{
  const a=await account();
  for(const role of ['anon','authenticated','service_role']){
    assert.equal((await one("SELECT has_function_privilege($1,'erafield_private.cloud_retention_snapshot(uuid)','EXECUTE') AS allowed",[role])).allowed,false);
  }
  await q("UPDATE erafield_private.accounts SET status='banned' WHERE account_id=$1",[a]);
  await assert.rejects(snapshot(a),e=>e.code==='23514'&&e.message==='ACCOUNT_INACTIVE');
});
