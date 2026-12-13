// CP50 disposable private cloud-save lifecycle. Uses the same synthetic
// account/database as Workshop, but a separate bounded private object store.
// No provider, real save ingestion, production validation or deletion worker.
import {createHash} from 'node:crypto';
import {isQaScenarioPublicationHarness} from './qaScenarioPublication.mjs';
import {authorize} from '../contracts/authorization.mjs';
import {createMemoryRevisionStore} from '../contracts/memoryRevisionStore.mjs';
import {inspectCloudSavePackagePresentation} from '../validation/zipEnvelope.mjs';
import {assertCloudReservationMatches} from '../validation/cloudSaveManifest.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const one=async(tx,s,p=[])=>(await tx.query(s,p)).rows[0];
const metaKeys=['requestId','campaignId','baseRevisionId','saveSha256','saveBytes','saveSchemaVersion','gameVersion','dependencyKind','scenarioId','scenarioVersionId'];
const selectionKeys=['requestId','campaignId','expectedHead','alternateRevision','selectedRevision'];
const attached=new WeakSet(),cloudHarnesses=new WeakMap();
export const isQaCloudRevisionHarness=(cloud,publication)=>isQaScenarioPublicationHarness(publication)&&cloudHarnesses.get(cloud)===publication;
function metadata(v){
 check(exact(v,metaKeys)&&[v.requestId,v.campaignId,v.scenarioId,v.scenarioVersionId].every(uuid)&&(v.baseRevisionId===null||uuid(v.baseRevisionId))&&digest(v.saveSha256)&&Number.isSafeInteger(v.saveBytes)&&v.saveBytes>=1&&v.saveBytes<=50_000_000&&v.saveSchemaVersion===1&&v.dependencyKind==='workshop'&&typeof v.gameVersion==='string'&&v.gameVersion.trim()===v.gameVersion&&v.gameVersion.length>=1&&v.gameVersion.length<=128&&!/[\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(v.gameVersion),'INVALID_QA_CLOUD_METADATA');
 return Object.freeze(Object.fromEntries(metaKeys.map(k=>[k,v[k]])));
}
const revisionSql='SELECT r.owner_id AS "ownerId",r.campaign_id AS "campaignId",r.revision_id AS "revisionId",r.request_id AS "requestId",r.base_revision_id AS "baseRevisionId",r.save_sha256 AS "saveSha256",r.save_bytes AS "saveBytes",r.save_schema_version AS "saveSchemaVersion",r.game_version AS "gameVersion",r.dependency_kind AS "dependencyKind",r.scenario_id AS "scenarioId",r.scenario_version_id AS "scenarioVersionId",r.expires_at AS "expiresAt",(r.expires_at>clock_timestamp()) AS live,a.outcome,d.revision_id IS NOT NULL AS queued,c.campaign_id IS NOT NULL AS deleted FROM erafield_private.cloud_revisions r LEFT JOIN erafield_private.cloud_revision_receipts a USING(owner_id,campaign_id,revision_id) LEFT JOIN erafield_private.cloud_reclamations d USING(owner_id,campaign_id,revision_id) LEFT JOIN erafield_private.cloud_campaign_deletions c USING(owner_id,campaign_id)';
const revision=(tx,actor,id)=>one(tx,revisionSql+' WHERE r.owner_id=$1 AND r.revision_id=$2',[actor,id]);
function available(r,committed=false){
 check(r,'CLOUD_REVISION_NOT_FOUND');
 check(!r.deleted&&!r.queued,'CLOUD_REVISION_UNAVAILABLE');
 if(committed)check(r.outcome!==null,'CLOUD_REVISION_NOT_FOUND');
 else check(r.outcome!==null||r.live,'CLOUD_RESERVATION_EXPIRED');
 return r;
}
const publicRevision=r=>Object.freeze({simulation:true,revisionId:r.revisionId,campaignId:r.campaignId,baseRevisionId:r.baseRevisionId,saveSha256:r.saveSha256,saveBytes:r.saveBytes,saveSchemaVersion:r.saveSchemaVersion,gameVersion:r.gameVersion,dependencyKind:r.dependencyKind,scenarioId:r.scenarioId,scenarioVersionId:r.scenarioVersionId,outcome:r.outcome});
export function createQaCloudRevisionHarness(publication,{syntheticPackages=[],storeLimits}={}){
 check(isQaScenarioPublicationHarness(publication)&&!attached.has(publication),'INVALID_QA_CLOUD_HARNESS');
 check(Array.isArray(syntheticPackages)&&syntheticPackages.length<=128&&syntheticPackages.every(digest)&&new Set(syntheticPackages).size===syntheticPackages.length,'INVALID_QA_CLOUD_CONFIG');
 const approved=new Set(syntheticPackages),{db,sessions}=publication,store=createMemoryRevisionStore(storeLimits);
 attached.add(publication);let busy=false;
 function sessionFor(token){const s=sessions.resolve(token);check(s,'SESSION_INVALID');return s;}
 function current(token,s){check(sessions.resolve(token)===s,'SESSION_INVALID');}
 async function lockAccount(tx,token,s,action){
  current(token,s);
  const a=await one(tx,'SELECT account_id AS "accountId",role,status,governance_revision::text AS "governanceRevision",coalesce(publishing_restricted_until>clock_timestamp(),false) AS "publishingRestricted",erafield_private.staff_discord_current(account_id) AS "discordMembershipCurrent" FROM erafield_private.accounts WHERE account_id=$1 FOR UPDATE',[s.accountId]);
  check(a&&a.governanceRevision===s.governanceRevision,'SESSION_INVALID');
  const decision=authorize({...a,emailVerified:s.emailVerified,profileComplete:s.profileComplete,mfaSatisfied:s.mfaSatisfied,sessionCurrent:true},action,{kind:'cloud',ownerId:s.accountId});
  check(decision.allowed,decision.code);
 }
 // New campaign roots require a currently distributable version. A continuation
 // retains its exact committed base's scenario pin, even after a later update.
 // No public distribution of the historical scenario is implied by this check.
 async function checkDependency(tx,actor,m){
  if(m.baseRevisionId!==null){
   const b=available(await revision(tx,actor,m.baseRevisionId),true);
   check(b.campaignId===m.campaignId&&b.scenarioId===m.scenarioId&&b.scenarioVersionId===m.scenarioVersionId,'CLOUD_BASE_DEPENDENCY_MISMATCH');
   const prior=store.read(actor,b.campaignId,b.revisionId);
   check(prior.length===b.saveBytes&&hash(prior)===b.saveSha256,'CLOUD_STORAGE_INTEGRITY');
  }
  const s=await one(tx,'SELECT visibility,current_version_id FROM erafield_private.scenarios WHERE scenario_id=$1 FOR SHARE',[m.scenarioId]);
  check(s&&s.visibility==='published'&&(m.baseRevisionId!==null||s.current_version_id===m.scenarioVersionId),'CLOUD_DEPENDENCY_UNAVAILABLE');
  const v=await one(tx,'SELECT v.package_sha256 AS sha256,v.package_bytes AS bytes,b.asset_digests AS digests FROM erafield_private.scenario_versions v JOIN erafield_private.scenario_admissions a USING(scenario_id,version_id) JOIN erafield_private.scenario_dependency_bindings b USING(scenario_id,version_id) WHERE v.scenario_id=$1 AND v.version_id=$2',[m.scenarioId,m.scenarioVersionId]);
  check(v,'CLOUD_DEPENDENCY_UNAVAILABLE');
  await tx.query('SELECT asset_sha256 FROM erafield_private.scenario_dependency_assets WHERE asset_sha256=ANY($1::text[]) ORDER BY asset_sha256 FOR UPDATE',[v.digests]);
  const state=await one(tx,'SELECT status FROM erafield_private.scenario_dependency_binding_status($1,$2)',[m.scenarioId,m.scenarioVersionId]);
  check(state?.status==='diagnostic-bound','CLOUD_DEPENDENCY_UNAVAILABLE');
  // Require retained exact synthetic scenario bytes, not just an admission FK.
  const actual=publication.store.readScenario({scenarioId:m.scenarioId,versionId:m.scenarioVersionId,sha256:v.sha256,bytes:v.bytes});
  check(actual.bytes.length===v.bytes&&hash(actual.bytes)===v.sha256,'CLOUD_DEPENDENCY_UNAVAILABLE');
 }
 async function reserve(token,input){
  const m=metadata(input),s=sessionFor(token);
  return db.transaction(async tx=>{
   await lockAccount(tx,token,s,'cloud.upload');
   // Exact retries still use the native SQL ledger; no duplicate quota charge.
   await checkDependency(tx,s.accountId,m);
   const id=(await one(tx,'SELECT erafield_private.reserve_cloud_revision($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS id',[s.accountId,m.campaignId,m.requestId,m.baseRevisionId,m.saveSha256,m.saveBytes,m.saveSchemaVersion,m.gameVersion,m.dependencyKind,m.scenarioId,m.scenarioVersionId])).id;
   const r=available(await revision(tx,s.accountId,id));current(token,s);
   return publicRevision(r);
  });
 }
 async function expect(token,id){
  check(uuid(id),'INVALID_CLOUD_REVISION_ID');const s=sessionFor(token);
  return db.transaction(async tx=>{
   await lockAccount(tx,token,s,'cloud.upload');
   const r=available(await revision(tx,s.accountId,id));current(token,s);return publicRevision(r);
  });
 }
 async function finalize(token,id,input){
  check(uuid(id),'INVALID_CLOUD_REVISION_ID');const s=sessionFor(token);
  check(input instanceof Uint8Array&&input.byteLength>=1&&input.byteLength<=50_000_000,'INVALID_QA_CLOUD_BYTES');
  check(!busy,'QA_CLOUD_BUSY');busy=true;
  try{
   const bytes=Buffer.from(input),sha256=hash(bytes);
   const r=await db.transaction(async tx=>{await lockAccount(tx,token,s,'cloud.upload');return available(await revision(tx,s.accountId,id));});
   check(bytes.length===r.saveBytes&&sha256===r.saveSha256,'CLOUD_INTEGRITY_MISMATCH');
   const inspected=await inspectCloudSavePackagePresentation(bytes);
   const {presentation,...structure}=inspected.structure,technical={...inspected,structure};
   assertCloudReservationMatches(technical,r);
   check(approved.has(sha256),'QA_SYNTHETIC_SAVE_NOT_APPROVED');
   return await db.transaction(async tx=>{
    await lockAccount(tx,token,s,'cloud.upload');
    const fresh=available(await revision(tx,s.accountId,id));
    assertCloudReservationMatches(technical,fresh);
    await checkDependency(tx,s.accountId,fresh);
    current(token,s);
    // The SQL reservation has committed. Registration/put/readback are
    // synchronous within the locked transaction; failed SQL leaves hidden bytes.
    const expected=store.register({ownerId:s.accountId,campaignId:fresh.campaignId,revisionId:id,sha256,bytes:bytes.length,expiresAt:new Date(fresh.expiresAt).getTime()});
    const receipt=store.put(s.accountId,fresh.campaignId,id,bytes);
    const actual=store.read(s.accountId,fresh.campaignId,id);
    check(actual.equals(bytes)&&receipt.simulation===true&&receipt.objectKey===expected.objectKey&&receipt.sha256===sha256&&receipt.bytes===bytes.length,'CLOUD_STORAGE_INTEGRITY');
    const binding={schema:'erafield-qa-cloud-revision-binding/1',simulation:true,ownerId:s.accountId,revisionId:id,...Object.fromEntries(metaKeys.map(k=>[k,fresh[k]]))};
    const validation=hash(JSON.stringify({binding,assessment:'synthetic-fixture-only',technical})),storage=hash(JSON.stringify({binding,receipt}));
    const outcome=(await one(tx,'SELECT erafield_private.finalize_cloud_revision($1,$2,$3,$4,$5,$6) AS outcome',[s.accountId,id,sha256,bytes.length,validation,storage])).outcome;
    check(['advanced','conflict'].includes(outcome),'INVALID_CLOUD_FINALIZATION');
    await tx.query('SELECT erafield_private.record_cloud_presentation($1,$2,$3,$4,$5,$6,$7,$8)',[s.accountId,id,sha256,bytes.length,presentation.name,presentation.scenarioName,presentation.gameDate,presentation.round]);current(token,s);
    return Object.freeze({...publicRevision({...fresh,outcome}),productionAdmissionAllowed:false,nativeImportVerified:false,credentialExclusionVerified:false});
   });
  }finally{busy=false;}
 }
 async function list(token,{includeDependencyPins=false,includeCabinet=false}={}){
  const s=sessionFor(token);
  return db.transaction(async tx=>{
   await lockAccount(tx,token,s,'cloud.list');
   const snapshot=(await one(tx,'SELECT erafield_private.cloud_retention_snapshot($1) AS snapshot',[s.accountId])).snapshot;
   const active=new Set(snapshot.campaigns.filter(c=>!c.deleted).map(c=>c.campaignId));
   const campaigns=snapshot.campaigns.filter(c=>active.has(c.campaignId)).map(c=>({campaignId:c.campaignId,headRevisionId:c.headRevisionId}));
   const revisions=snapshot.revisions.filter(r=>active.has(r.campaignId)&&r.state==='committed').map(r=>({campaignId:r.campaignId,revisionId:r.revisionId,baseRevisionId:r.baseRevisionId,bytes:r.bytes,sha256:r.sha256}));
   if(includeDependencyPins){
    const pins=(await tx.query('SELECT revision_id AS "revisionId",scenario_id AS "scenarioId",scenario_version_id AS "scenarioVersionId",dependency_kind AS "dependencyKind" FROM erafield_private.cloud_revisions WHERE owner_id=$1',[s.accountId])).rows;
    const byId=new Map(pins.map(p=>[p.revisionId,p]));
    for(const r of revisions){const p=byId.get(r.revisionId);check(p&&p.dependencyKind==='workshop'&&uuid(p.scenarioId)&&uuid(p.scenarioVersionId),'CLOUD_DEPENDENCY_UNAVAILABLE');Object.assign(r,{scenarioId:p.scenarioId,scenarioVersionId:p.scenarioVersionId});}
   }
   if(includeCabinet){
    const details=(await tx.query("SELECT r.revision_id AS \"revisionId\",a.finalized_at AS \"savedAt\",a.outcome,v.ordinal AS \"versionOrdinal\",CASE WHEN p.version_id IS NOT NULL THEN 'current' WHEN s.visibility='published' AND s.current_version_id<>r.scenario_version_id AND b.status='diagnostic-bound' THEN 'historical' ELSE 'unavailable' END AS \"dependencyStatus\" FROM erafield_private.cloud_revisions r JOIN erafield_private.cloud_revision_receipts a USING(owner_id,campaign_id,revision_id) JOIN erafield_private.scenario_versions v ON v.scenario_id=r.scenario_id AND v.version_id=r.scenario_version_id JOIN erafield_private.scenarios s ON s.scenario_id=r.scenario_id LEFT JOIN erafield_private.workshop_distributable_publications p ON p.scenario_id=r.scenario_id AND p.version_id=r.scenario_version_id LEFT JOIN LATERAL erafield_private.scenario_dependency_binding_status(r.scenario_id,r.scenario_version_id) b ON true WHERE r.owner_id=$1",[s.accountId])).rows;
    const stored=(await tx.query('SELECT revision_id AS "revisionId",save_sha256 AS sha256,save_bytes AS bytes,campaign_id AS "campaignId",campaign_name AS name,scenario_name AS "scenarioName",game_date AS "gameDate",game_round::text AS round FROM erafield_private.cloud_revision_presentations WHERE owner_id=$1',[s.accountId])).rows;
    const presentations=new Map(stored.map(p=>[p.revisionId,p]));
    const byId=new Map(details.map(d=>[d.revisionId,d]));
    for(const r of revisions){
     const d=byId.get(r.revisionId),p=presentations.get(r.revisionId);
     check(d&&Number.isSafeInteger(d.versionOrdinal)&&d.versionOrdinal>=1&&['advanced','conflict'].includes(d.outcome),'CLOUD_CABINET_METADATA');
     Object.assign(r,{cabinet:{savedAt:new Date(d.savedAt).toISOString(),outcome:d.outcome,versionOrdinal:d.versionOrdinal,dependencyStatus:d.dependencyStatus,presentation:p&&p.campaignId===r.campaignId&&p.sha256===r.sha256&&p.bytes===r.bytes?{name:p.name,scenarioName:p.scenarioName,gameDate:p.gameDate,round:p.round===null?null:Number(p.round)}:null}});
    }
   }
   current(token,s);return Object.freeze({simulation:true,chargedBytes:Number(snapshot.chargedBytes),quotaBytes:50_000_000,campaigns,revisions});
  });
 }
 // Trusted request-ledger recovery only; no route, no automatic retry.
 async function findAttempt(token,requestId){
  check(uuid(requestId),'INVALID_QA_CLOUD_METADATA');const s=sessionFor(token);
  return db.transaction(async tx=>{
   await lockAccount(tx,token,s,'cloud.upload');
   const r=await one(tx,revisionSql+' WHERE r.owner_id=$1 AND r.request_id=$2',[s.accountId,requestId]);
   current(token,s);
   if(!r)return null;
   // Historical acceptance is distinct from current read eligibility.
   return Object.freeze({...publicRevision(r),requestId,live:r.live&&!r.queued&&!r.deleted,available:!r.queued&&!r.deleted});
  });
 }
 async function read(token,id){
  check(uuid(id),'INVALID_CLOUD_REVISION_ID');const s=sessionFor(token);
  return db.transaction(async tx=>{
   await lockAccount(tx,token,s,'cloud.read');
   const r=available(await revision(tx,s.accountId,id),true);
   const bytes=store.read(s.accountId,r.campaignId,id);
   check(bytes.length===r.saveBytes&&hash(bytes)===r.saveSha256,'CLOUD_STORAGE_INTEGRITY');
   current(token,s);
   // Owner recovery remains possible even if a scenario dependency is later
   // revoked; this returns private save bytes, not a scenario or play grant.
   return {metadata:publicRevision(r),bytes};
  });
 }
 async function resolve(token,input){
  check(exact(input,selectionKeys)&&selectionKeys.every(k=>uuid(input[k])),'INVALID_QA_CLOUD_SELECTION');
  const m=Object.freeze(Object.fromEntries(selectionKeys.map(k=>[k,input[k]]))),s=sessionFor(token);
  return db.transaction(async tx=>{
   await lockAccount(tx,token,s,'cloud.resolveConflict');
   for(const id of [m.expectedHead,m.alternateRevision]){
    const r=available(await revision(tx,s.accountId,id),true);
    check(r.campaignId===m.campaignId,'CLOUD_REVISION_NOT_FOUND');
    const bytes=store.read(s.accountId,r.campaignId,id);
    check(bytes.length===r.saveBytes&&hash(bytes)===r.saveSha256,'CLOUD_STORAGE_INTEGRITY');
   }
   const selected=(await one(tx,'SELECT erafield_private.resolve_cloud_conflict($1,$2,$3,$4,$5,$6) AS id',[s.accountId,m.campaignId,m.requestId,m.expectedHead,m.alternateRevision,m.selectedRevision])).id;
   check(selected===m.selectedRevision,'INVALID_CLOUD_SELECTION');current(token,s);return Object.freeze({simulation:true,campaignId:m.campaignId,selectedRevisionId:selected});
  });
 }
 // Privileged synthetic fixture setup only; generated base revision UUIDs
 // are known only after committing the previous test revision.
 function approveSyntheticFixture(sha256){check(digest(sha256)&&(approved.has(sha256)||approved.size<128),'INVALID_QA_CLOUD_CONFIG');approved.add(sha256);}
 const harness=Object.freeze({reserve,expect,finalize,list,listWithDependencies:token=>list(token,{includeDependencyPins:true}),listForCabinet:token=>list(token,{includeDependencyPins:true,includeCabinet:true}),read,resolve,findAttempt,approveSyntheticFixture,retainedBytes:store.retainedBytes});cloudHarnesses.set(harness,publication);return harness;
}
