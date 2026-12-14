// Offline, quiesced restored database and storage reconciliation. No runtime
// login, provider, mutation, backup scheduling, or production activation.
import {createHash} from 'node:crypto';
import {check,exact,digest,uuid,workshopKeys,cloudKeys} from '../api/contentWriterContracts.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {isAuthorityBoundEvidenceStore} from '../contracts/admissionEvidenceStore.mjs';
import {isAdmissionAuthorityPolicy} from '../api/admissionAuthorityPolicy.mjs';
import {inspectAdmissionBindingRecord} from '../api/admissionBinding.mjs';
import {inspectStorageSnapshotRoots} from './encryptedStorageSnapshot.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex'),fail='DATABASE_STORAGE_RECOVERY_UNVERIFIED',verify=v=>check(v,fail);
const max=10000;
const sql={
 workshop:"SELECT v.scenario_id AS \"scenarioId\",v.version_id AS \"versionId\",s.owner_id AS \"ownerId\",v.package_sha256 AS sha256,v.package_bytes AS bytes,r.reservation_id AS \"reservationId\",r.request_id AS \"requestId\",(r.finalized_at IS NOT NULL) AS finalized,a.validation_receipt_sha256 AS validation,a.policy_receipt_sha256 AS policy,a.storage_receipt_sha256 AS storage,r.kind AS kind,(s.current_version_id=v.version_id) AS current FROM erafield_private.scenario_versions v JOIN erafield_private.scenarios s USING(scenario_id) LEFT JOIN erafield_private.publication_reservations r ON r.version_id=v.version_id LEFT JOIN erafield_private.scenario_admissions a ON a.version_id=v.version_id ORDER BY v.version_id LIMIT 10001",
 cloud:"SELECT r.owner_id AS \"ownerId\",r.campaign_id AS \"campaignId\",r.revision_id AS \"revisionId\",r.request_id AS \"requestId\",r.base_revision_id AS \"baseRevisionId\",r.save_schema_version AS \"saveSchemaVersion\",r.game_version AS \"gameVersion\",r.dependency_kind AS \"dependencyKind\",r.scenario_id AS \"scenarioId\",r.scenario_version_id AS \"scenarioVersionId\",floor(extract(epoch FROM r.expires_at)*1000)::text AS \"expiresAt\",r.save_sha256 AS sha256,r.save_bytes AS bytes,c.validation_sha256 AS validation,c.storage_sha256 AS storage,c.outcome,d.reason AS reclamation,(d.completed_at IS NOT NULL) AS reclaimed FROM erafield_private.cloud_revisions r LEFT JOIN erafield_private.cloud_revision_receipts c USING(revision_id) LEFT JOIN erafield_private.cloud_reclamations d USING(revision_id) ORDER BY r.revision_id LIMIT 10001",
 flags:"SELECT asset_sha256 AS sha256,image_bytes AS bytes,media_type AS media FROM erafield_private.flag_assets ORDER BY asset_sha256 LIMIT 10001",
 flagReservations:"SELECT DISTINCT asset_sha256 AS sha256,image_bytes AS bytes FROM erafield_private.flag_upload_reservations ORDER BY asset_sha256,image_bytes LIMIT 10001"
};
async function rows(tx,statement){const result=await tx.query(statement);verify(Array.isArray(result?.rows)&&result.rows.length<=max);return result.rows;}
function inventoryShape(v){
 verify(exact(v,['schema','snapshotId','databaseSnapshotSha256','rows'])&&v.schema==='erafield-storage-snapshot-inventory/1'&&uuid(v.snapshotId)&&digest(v.databaseSnapshotSha256)&&Array.isArray(v.rows)&&v.rows.length<=30000);
}
export async function verifyDatabaseStorageRecovery({db,roots,inventoryBytes,expectedInventorySha256,expectedDatabaseSnapshotSha256,evidenceStore,authorityPolicy}={}){
 verify(typeof db?.transaction==='function'&&inventoryBytes instanceof Uint8Array&&inventoryBytes.byteLength>0&&inventoryBytes.byteLength<=8000000&&digest(expectedInventorySha256)&&digest(expectedDatabaseSnapshotSha256)&&isAdmissionAuthorityPolicy(authorityPolicy)&&isAuthorityBoundEvidenceStore(evidenceStore,authorityPolicy));
 const raw=Buffer.from(inventoryBytes);verify(hash(raw)===expectedInventorySha256);
 const inv=strictJson(raw,8000000,fail);inventoryShape(inv);verify(inv.databaseSnapshotSha256===expectedDatabaseSnapshotSha256&&raw.equals(Buffer.from(JSON.stringify(inv))));
 // Re-read the restored files; don't trust a prior restore receipt or the
 // caller's inventory alone. All service owners must be quiesced.
 const observed=await inspectStorageSnapshotRoots({roots,snapshotId:inv.snapshotId,databaseSnapshotSha256:expectedDatabaseSnapshotSha256});
 verify(observed.inventorySha256===expectedInventorySha256&&observed.inventoryBytes.equals(raw));
 const objects=new Map(inv.rows.filter(r=>r.lane!=='evidence').map(r=>[r.lane+'/'+r.name,r]));
 const evidence=await evidenceStore.inventory(),evRows=inv.rows.filter(r=>r.lane==='evidence');
 verify(evidence.authorityPolicySha256===authorityPolicy.sha256&&evidence.records===evRows.length&&evidence.rows.every((r,i)=>r.id+'.json'===evRows[i]?.name&&r.bytes===evRows[i].bytes&&r.sha256===evRows[i].sha256));
 const needed=new Set(),counts={workshop:0,cloud:0,flags:0,staged:0,reclaimed:0},referencedEvidence=new Set();
 function object(lane,name,sha256,bytes,required,absent=false){
  verify(digest(sha256)&&Number.isSafeInteger(bytes)&&bytes>0&&bytes<=50000000);
  const key=lane+'/'+name,row=objects.get(key);
  verify(!needed.has(key));needed.add(key);
  if(absent){verify(!row);return false;}
  if(!row){verify(!required);return false;}
  verify(row.sha256===sha256&&row.bytes===bytes);
  objects.delete(key);if(!required)counts.staged++;return true;
 }
 async function binding(id,kind,schema,expected){
  verify(digest(id));
  const r=await evidenceStore.read(id);verify(r.bindingSha256===id);
  inspectAdmissionBindingRecord(r);
  const subject=strictJson(Buffer.from(r.subjectJson),32768,fail),material=strictJson(Buffer.from(r.bindingJson),262144,fail);
  verify(subject.kind===kind&&material.schema===schema&&Object.entries(expected).every(([k,v])=>(Object.hasOwn(subject.binding,k)?subject.binding[k]:subject.source[k])===v));
  // These are exact historical receipts, not newly current admission.
  for(const key of [r.technicalReceiptSha256,r.secondaryReceiptSha256]){
   const status=await evidenceStore.authorityStatus(key);verify(status.historicallyAuthorized===true&&status.policySha256===authorityPolicy.sha256);referencedEvidence.add(key);
  }
  referencedEvidence.add(id);return {subjectJson:r.subjectJson,subject,material};
 }
 function verifyStorage(r,kind,name,binding){
  const receipt={schema:'erafield-filesystem-object/1',kind:kind==='workshop'?'public':'private',objectName:name,sha256:r.sha256,bytes:r.bytes,storageVerified:true,admissionVerified:false};
  verify(hash(JSON.stringify({schema:'erafield-'+kind+'-storage-binding/1',binding,receipt}))===r.storage);
 }
 const result=await db.transaction(async tx=>{
  await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const mode=(await tx.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS readonly")).rows;
  verify(mode.length===1&&mode[0].isolation==='repeatable read'&&mode[0].readonly==='on');
  for(const r of await rows(tx,sql.workshop)){
   verify([r.ownerId,r.scenarioId,r.versionId].every(uuid)&&typeof r.finalized==='boolean');
   const committed=r.finalized||r.validation!==null||r.policy!==null||r.current===true;
   // An admitted version without ledger finalization is an unresolved SQL
   // state, not permission to serve bytes.
   verify(!committed||r.finalized&&digest(r.validation)&&digest(r.policy)&&uuid(r.reservationId)&&uuid(r.requestId));
   const name='scenario-'+r.scenarioId+'-'+r.versionId+'.zip';
   object('public',name,r.sha256,r.bytes,committed,r.reservationId===null);
   if(committed){
    const expected={ownerId:r.ownerId,scenarioId:r.scenarioId,versionId:r.versionId,reservationId:r.reservationId,requestId:r.requestId,packageSha256:r.sha256,packageBytes:r.bytes};
    const a=await binding(r.validation,'workshop','erafield-workshop-validation-binding/1',expected),b=await binding(r.policy,'workshop','erafield-workshop-policy-binding/1',expected);verify(a.subjectJson===b.subjectJson&&['new','update'].includes(r.kind));
    const source=Object.fromEntries(workshopKeys.map(k=>[k,a.subject.source[k]]));
    verifyStorage(r,'workshop',name,{...source,ownerId:r.ownerId,reservationId:r.reservationId,versionId:r.versionId,kind:r.kind});counts.workshop++;
   }
  }
  for(const r of await rows(tx,sql.cloud)){
   verify([r.ownerId,r.campaignId,r.revisionId,r.requestId].every(uuid)&&typeof r.reclaimed==='boolean'&&(r.outcome===null||['advanced','conflict'].includes(r.outcome)));
   // A cleanup in flight is not a settled snapshot; operator must reconcile.
   verify(r.reclamation===null||r.reclaimed);
   const name='save-'+r.ownerId+'-'+r.campaignId+'-'+r.revisionId+'.zip',committed=r.outcome!==null;
   object('private',name,r.sha256,r.bytes,committed&&!r.reclaimed,r.reclaimed);
   if(r.reclaimed)counts.reclaimed++;
   if(committed){const b=await binding(r.validation,'cloud','erafield-cloud-validation-binding/1',{ownerId:r.ownerId,campaignId:r.campaignId,revisionId:r.revisionId,requestId:r.requestId,saveSha256:r.sha256,saveBytes:r.bytes,baseRevisionId:r.baseRevisionId,saveSchemaVersion:r.saveSchemaVersion,gameVersion:r.gameVersion,dependencyKind:r.dependencyKind,scenarioId:r.scenarioId,scenarioVersionId:r.scenarioVersionId});
    verify(String(b.material.binding.expiresAt)===r.expiresAt);const source=Object.fromEntries(cloudKeys.map(k=>[k,b.subject.source[k]]));
    verifyStorage(r,'cloud',name,{...source,ownerId:r.ownerId,revisionId:r.revisionId,expiresAt:b.material.binding.expiresAt});counts.cloud++;}
   else verify(r.validation===null);
  }
  const flags=new Map();
  for(const r of await rows(tx,sql.flags)){verify(r.media==='image/png');object('public','flag-'+r.sha256+'.png',r.sha256,r.bytes,true);flags.set(r.sha256,r.bytes);counts.flags++;}
  for(const r of await rows(tx,sql.flagReservations)){
   if(flags.has(r.sha256)){verify(flags.get(r.sha256)===r.bytes);continue;}
   object('public','flag-'+r.sha256+'.png',r.sha256,r.bytes,false);flags.set(r.sha256,r.bytes);
  }
  verify(objects.size===0);
  return Object.freeze({...counts});
 });
 const last=await inspectStorageSnapshotRoots({roots,snapshotId:inv.snapshotId,databaseSnapshotSha256:expectedDatabaseSnapshotSha256});
 verify(last.inventorySha256===expectedInventorySha256&&last.inventoryBytes.equals(raw));
 return Object.freeze({schema:'erafield-database-storage-recovery-verification/1',snapshotId:inv.snapshotId,inventorySha256:expectedInventorySha256,databaseSnapshotSha256:expectedDatabaseSnapshotSha256,authorityPolicySha256:authorityPolicy.sha256,...result,referencedEvidence:referencedEvidence.size,unreferencedEvidence:evidence.records-referencedEvidence.size,objectReferencesVerified:true,historicalEvidenceVerified:true,fullDatabaseSnapshotIdentityVerified:false,productionRestoreAuthorized:false});
}
