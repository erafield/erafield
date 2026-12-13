// CP56 isolated orchestration: no default fetch, UI, native profile,
// production auth, automatic retry or fixture approval.
import {inspectCloudSavePackage} from '../validation/zipEnvelope.mjs';
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
const local=v=>typeof v==='string'&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v);
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const safeCode=e=>typeof e?.code==='string'&&/^[A-Z][A-Z0-9_]{0,79}$/.test(e.code)?e.code:'QA_LOCAL_RECONCILIATION_REQUIRED';
const copy=v=>{check(v instanceof Uint8Array&&v.byteLength>0&&v.byteLength<=50_000_000,'QA_WORKFLOW_PACKAGE_LIMIT');return Buffer.from(v);};
const sameRow=(a,b)=>['campaignId','revisionId','baseRevisionId','sha256','bytes'].every(k=>a[k]===b[k]);
export function createQaNativeCommunityWorkflow({store,client,bridge,registry}={}){
 check(['captureQaCommunityGame','importQaCommunityGame','exportScenarioBundle'].every(k=>typeof store?.[k]==='function')&&['reserveSave','uploadSave','listSaves','downloadSave'].every(k=>typeof client?.[k]==='function')&&['snapshot','reopenScenario','recordRevision'].every(k=>typeof registry?.[k]==='function')&&['buildCloudPackage','stageCloud','stagedCloudBundle','describeScenarioBinding','verifyCloudLocalProjection'].every(k=>typeof bridge?.[k]==='function'),'QA_WORKFLOW_CONFIG');
 const prepared=new WeakMap();let busy=false;
 function capture(gameId){
  const c=store.captureQaCommunityGame(gameId);
  check(c?.simulation===true&&c.localGameId===gameId&&typeof c.snapshotsText==='string'&&local(c.bundle?.scenarioRef?.scenarioId),'QA_WORKFLOW_CAPTURE');
  return c;
 }
 async function exclusive(run){
  check(!busy,'QA_WORKFLOW_BUSY');busy=true;
  try{return await run();}finally{busy=false;}
 }
 async function prepareUpload(input,scenarioPackageBytes){
  check(exact(input,['localGameId','requestId','newCampaignId','gameVersion'])&&local(input.localGameId)&&uuid(input.requestId)&&(input.newCampaignId===null||uuid(input.newCampaignId))&&typeof input.gameVersion==='string','QA_WORKFLOW_METADATA');
  const m={...input},scenarioBytes=copy(scenarioPackageBytes);
  return exclusive(async()=>{
   const state=await registry.snapshot(),c=capture(m.localGameId),scenarioId=c.bundle.scenarioRef.scenarioId;
   const cursor=state.revisions.find(x=>x.localGameId===m.localGameId);
   check(cursor?m.newCampaignId===null&&cursor.localScenarioId===scenarioId:m.newCampaignId!==null,'QA_WORKFLOW_CAMPAIGN_CURSOR');
   const fresh=store.exportScenarioBundle(scenarioId),binding=await registry.reopenScenario(scenarioId,scenarioBytes,fresh);
   if(cursor)check(cursor.scenarioId===binding.scenarioId&&cursor.versionId===binding.versionId,'QA_WORKFLOW_CAMPAIGN_CURSOR');
   const metadata={campaignId:cursor?.campaignId??m.newCampaignId,baseRevisionId:cursor?.revisionId??null,gameVersion:m.gameVersion};
   const p=await bridge.buildCloudPackage({gameBundle:c.bundle,snapshotsText:c.snapshotsText,binding,localScenarioExport:fresh,metadata});
   const stage=Object.freeze({simulation:true,localGameId:m.localGameId,requestId:m.requestId,campaignId:metadata.campaignId,baseRevisionId:metadata.baseRevisionId,sha256:p.sha256,bytes:p.saveBytes,scenarioId:binding.scenarioId,versionId:binding.versionId});
   prepared.set(stage,{package:copy(p.bytes),metadata:{requestId:m.requestId,...p.metadata},binding,localScenarioId:scenarioId,scenarioBytes});
   return stage;
  });
 }
 // Reopen a sealed, already consented snapshot, never recapture current game.
 async function reopenPreparedUpload(input,packageBytes,scenarioPackageBytes){
  const keys=['localGameId','requestId','campaignId','baseRevisionId','sha256','bytes','scenarioId','versionId','localScenarioId','gameVersion'];
  check(exact(input,keys)&&local(input.localGameId)&&local(input.localScenarioId)&&[input.requestId,input.campaignId,input.scenarioId,input.versionId].every(uuid)&&(input.baseRevisionId===null||uuid(input.baseRevisionId))&&digest(input.sha256)&&typeof input.gameVersion==='string','QA_WORKFLOW_METADATA');
  const m={...input},pkg=copy(packageBytes),scenarioBytes=copy(scenarioPackageBytes);
  return exclusive(async()=>{
   const r=await inspectCloudSavePackage(pkg),d=r.structure.dependency;
   check(r.sha256===m.sha256&&r.bytes===m.bytes&&r.structure.campaignId===m.campaignId&&r.structure.baseRevisionId===m.baseRevisionId&&r.structure.gameVersion===m.gameVersion&&d.scenarioId===m.scenarioId&&d.scenarioVersionId===m.versionId,'QA_WORKFLOW_PACKAGE_IDENTITY');
   const binding=await registry.reopenScenario(m.localScenarioId,scenarioBytes,store.exportScenarioBundle(m.localScenarioId));
   check(binding.scenarioId===m.scenarioId&&binding.versionId===m.versionId,'QA_WORKFLOW_CAMPAIGN_CURSOR');
   const stage=Object.freeze({simulation:true,...Object.fromEntries(keys.slice(0,8).map(k=>[k,m[k]]))});
   prepared.set(stage,{package:pkg,metadata:{requestId:m.requestId,campaignId:m.campaignId,baseRevisionId:m.baseRevisionId,saveSchemaVersion:1,gameVersion:m.gameVersion,dependencyKind:'workshop',scenarioId:m.scenarioId,scenarioVersionId:m.versionId},binding,localScenarioId:m.localScenarioId,scenarioBytes});
   return stage;
  });
 }
 // Test-only exact bytes for the independent synthetic fixture approval.
 function preparedBytes(stage){const p=prepared.get(stage);check(p,'QA_WORKFLOW_PREPARED_REQUIRED');return Buffer.from(p.package);}
 function preparedLocalScenarioId(stage){const p=prepared.get(stage);check(p,'QA_WORKFLOW_PREPARED_REQUIRED');return p.localScenarioId;}
 async function recordLocal({gameId,row,bytes,binding,expectedRevisionId,expectedContentSha256=null}){
  const c=capture(gameId),fresh=store.exportScenarioBundle(binding.localScenarioId);
  const stage=await bridge.stageCloud(bytes,row,binding,fresh);
  const proof=bridge.verifyCloudLocalProjection(stage,fresh,c.bundle,c.snapshotsText);
  check(expectedContentSha256===null||proof.localContentSha256===expectedContentSha256,'QA_WORKFLOW_IMPORT_RECEIPT');
  return registry.recordRevision({localGameId:gameId,stage,binding,localExport:fresh,game:c.bundle,snapshotsText:c.snapshotsText,expectedRevisionId});
 }
 async function commitUpload(stage){
  const p=prepared.get(stage);check(p,'QA_WORKFLOW_PREPARED_REQUIRED');
  return exclusive(async()=>{
   if(p.success)return p.success;
   // Check cursor before contacting the remote service; never silently rebase.
   const state=await registry.snapshot(),cursor=state.revisions.find(x=>x.localGameId===stage.localGameId);
   check((cursor?.revisionId??null)===stage.baseRevisionId&&(!cursor||cursor.campaignId===stage.campaignId),'QA_WORKFLOW_STALE_CURSOR');
   const current=await registry.reopenScenario(p.localScenarioId,p.scenarioBytes,store.exportScenarioBundle(p.localScenarioId));
   check(current.scenarioId===stage.scenarioId&&current.versionId===stage.versionId,'QA_WORKFLOW_CAMPAIGN_CURSOR');
   const reservation=await client.reserveSave(p.metadata,p.package),committed=await client.uploadSave(reservation,p.package);
   check(committed.simulation===true&&committed.productionAdmissionAllowed===false&&uuid(committed.revisionId)&&committed.campaignId===stage.campaignId&&committed.baseRevisionId===stage.baseRevisionId&&committed.saveSha256===stage.sha256&&committed.saveBytes===stage.bytes&&committed.scenarioId===stage.scenarioId&&committed.scenarioVersionId===stage.versionId&&['advanced','conflict'].includes(committed.outcome),'QA_WORKFLOW_REMOTE_RECEIPT');
   const row={campaignId:committed.campaignId,revisionId:committed.revisionId,baseRevisionId:committed.baseRevisionId,sha256:committed.saveSha256,bytes:committed.saveBytes};
   // Remote acceptance is irreversible here. Never report local failure as
   // remote rejection or automatically overwrite changed local data.
   try{
    await recordLocal({gameId:stage.localGameId,row,bytes:p.package,binding:current,expectedRevisionId:stage.baseRevisionId});
    p.success=Object.freeze({simulation:true,remoteAccepted:true,revisionId:row.revisionId,outcome:committed.outcome,registryRecorded:true,productionSyncVerified:false});return p.success;
   }catch(e){
    return Object.freeze({simulation:true,remoteAccepted:true,revisionId:row.revisionId,outcome:committed.outcome,registryRecorded:false,localError:safeCode(e),productionSyncVerified:false});
   }
  });
 }
 // A trusted owner has independently read the exact accepted remote bytes.
 // Do not reserve or upload again, even if a local cursor write was interrupted.
 async function reconcileAcceptedUpload(stage,committed,acceptedBytes){
  const p=prepared.get(stage);check(p,'QA_WORKFLOW_PREPARED_REQUIRED');
  const actual=copy(acceptedBytes);
  return exclusive(async()=>{
   check(actual.equals(p.package)&&committed.simulation===true&&uuid(committed.revisionId)&&committed.campaignId===stage.campaignId&&committed.baseRevisionId===stage.baseRevisionId&&committed.saveSha256===stage.sha256&&committed.saveBytes===stage.bytes&&committed.scenarioId===stage.scenarioId&&committed.scenarioVersionId===stage.versionId&&['advanced','conflict'].includes(committed.outcome),'QA_WORKFLOW_REMOTE_RECEIPT');
   const row={campaignId:stage.campaignId,revisionId:committed.revisionId,baseRevisionId:stage.baseRevisionId,sha256:stage.sha256,bytes:stage.bytes};
   try{
    await recordLocal({gameId:stage.localGameId,row,bytes:p.package,binding:p.binding,expectedRevisionId:stage.baseRevisionId});
    return Object.freeze({simulation:true,remoteAccepted:true,revisionId:row.revisionId,outcome:committed.outcome,registryRecorded:true,productionSyncVerified:false});
   }catch(e){return Object.freeze({simulation:true,remoteAccepted:true,revisionId:row.revisionId,outcome:committed.outcome,registryRecorded:false,localError:safeCode(e),productionSyncVerified:false});}
  });
 }
 async function restoreRevision(input,scenarioPackageBytes){
  check(exact(input,['localScenarioId','revisionId','requestId'])&&local(input.localScenarioId)&&uuid(input.revisionId)&&uuid(input.requestId),'QA_WORKFLOW_METADATA');
  const m={...input},scenarioBytes=copy(scenarioPackageBytes);
  return exclusive(async()=>{
   const state=await registry.snapshot(),listing=await client.listSaves(),row=listing.revisions.find(x=>x.revisionId===m.revisionId);
   check(row&&uuid(row.campaignId)&&digest(row.sha256),'QA_WORKFLOW_REVISION_NOT_LISTED');
   const downloaded=await client.downloadSave(row);
   check(downloaded.revisionId===row.revisionId&&downloaded.campaignId===row.campaignId&&downloaded.sha256===row.sha256,'QA_WORKFLOW_REMOTE_RECEIPT');
   const fresh=store.exportScenarioBundle(m.localScenarioId),binding=await registry.reopenScenario(m.localScenarioId,scenarioBytes,fresh);
   const stage=await bridge.stageCloud(downloaded.bytes,row,binding,fresh);
   const ready=bridge.stagedCloudBundle(stage,fresh);
   const receipt={requestId:m.requestId,...state.scope,campaignId:row.campaignId,revisionId:row.revisionId,baseRevisionId:row.baseRevisionId,scenarioId:binding.scenarioId,versionId:binding.versionId,localScenarioId:m.localScenarioId,scenarioPackageSha256:binding.packageSha256,scenarioLocalProjectionSha256:binding.localProjectionSha256,sha256:row.sha256,bytes:row.bytes};
   const result=store.importQaCommunityGame(ready.bundle,ready.snapshotsText===null?[]:JSON.parse(ready.snapshotsText),receipt);
   check(result.simulation===true&&result.localGameId==='cloud-'+m.requestId&&result.importReceipt?.schema==='erafield-qa-native-import/1'&&result.importReceipt.localGameId===result.localGameId&&digest(result.importReceipt.localContentSha256)&&exact(result.importReceipt.receipt,Object.keys(receipt))&&Object.keys(receipt).every(k=>result.importReceipt.receipt[k]===receipt[k]),'QA_WORKFLOW_IMPORT_RECEIPT');
   // Native directory may already have committed even if the registry is
   // unavailable. Exact operation replay may reconcile it; never delete it.
   try{
    const verified=await recordLocal({gameId:result.localGameId,row,bytes:downloaded.bytes,binding,expectedRevisionId:null,expectedContentSha256:result.importReceipt.localContentSha256});
    check(verified.localContentSha256===result.importReceipt.localContentSha256,'QA_WORKFLOW_IMPORT_RECEIPT');
    return Object.freeze({simulation:true,localImportCommitted:true,localGameId:result.localGameId,revisionId:row.revisionId,replayed:result.replayed,registryRecorded:true,productionSyncVerified:false});
   }catch(e){
    return Object.freeze({simulation:true,localImportCommitted:true,localGameId:result.localGameId,revisionId:row.revisionId,replayed:result.replayed,registryRecorded:false,localError:safeCode(e),productionSyncVerified:false});
   }
  });
 }

 // Only the existing candidate/native import owner may publish the directory.
 // A public catalogue has no independent digest; a retained pin can supply it.
 async function installWorkshop(input){
  check(exact(input,['requestId','scenarioId','versionId','packageBytes','sha256'])&&['requestId','scenarioId','versionId'].every(k=>uuid(input[k]))&&Number.isSafeInteger(input.packageBytes)&&input.packageBytes>0&&input.packageBytes<=50_000_000&&(input.sha256===null||digest(input.sha256)),'QA_WORKFLOW_METADATA');
  check(typeof store.importQaCommunityScenario==='function'&&typeof client.downloadScenario==='function'&&typeof bridge.stagedScenarioInstall==='function'&&typeof bridge.bindScenario==='function'&&typeof registry.recordScenario==='function','QA_WORKFLOW_SCENARIO_UNAVAILABLE');
  const m={...input};
  return exclusive(async()=>{
   const state=await registry.snapshot();
   const got=await client.downloadScenario({scenarioId:m.scenarioId,versionId:m.versionId,packageBytes:m.packageBytes,...(m.sha256===null?{}:{sha256:m.sha256})});
   check(got.scenarioId===m.scenarioId&&got.versionId===m.versionId&&digest(got.sha256)&&(m.sha256===null||got.sha256===m.sha256)&&got.bytes?.byteLength===m.packageBytes,'QA_WORKFLOW_REMOTE_RECEIPT');
   const stage=await bridge.stageWorkshop(got.bytes,{scenarioId:m.scenarioId,versionId:m.versionId,sha256:got.sha256,bytes:m.packageBytes});
   const ready=bridge.stagedScenarioInstall(stage,state.scope,m.requestId);
   const result=store.importQaCommunityScenario(ready.bundle,ready.notice,ready.receipt);
   const r=result.importReceipt,localScenarioId='workshop-'+m.requestId;
   check(result.simulation===true&&result.localScenarioId===localScenarioId&&r?.schema==='erafield-qa-native-scenario-import/1'&&r.localScenarioId===localScenarioId&&digest(r.localProjectionSha256)&&exact(r.receipt,Object.keys(ready.receipt))&&Object.keys(ready.receipt).every(k=>r.receipt[k]===ready.receipt[k]),'QA_WORKFLOW_IMPORT_RECEIPT');
   const base={simulation:true,localImportCommitted:true,localScenarioId,scenarioId:m.scenarioId,versionId:m.versionId,packageSha256:got.sha256,packageBytes:m.packageBytes,replayed:result.replayed,productionSyncVerified:false};
   try{
    const fresh=store.exportScenarioBundle(localScenarioId),binding=bridge.bindScenario(stage,fresh);
    check(binding.localProjectionSha256===r.localProjectionSha256,'QA_WORKFLOW_IMPORT_RECEIPT');
    await registry.recordScenario(binding,fresh);
    return Object.freeze({...base,registryRecorded:true});
   }catch(e){return Object.freeze({...base,registryRecorded:false,localError:safeCode(e)});}
  });
 }
 return Object.freeze({prepareUpload,preparedBytes,preparedLocalScenarioId,reopenPreparedUpload,commitUpload,reconcileAcceptedUpload,restoreRevision,installWorkshop});
}
