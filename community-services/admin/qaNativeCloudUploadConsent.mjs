// CP69B: trusted disposable cloud-upload journal and exact request recovery.
// No provider, production profile, renderer byte intake or automatic upload.
import {createHash,randomUUID} from 'node:crypto';
import {isQaScenarioPublicationHarness} from './qaScenarioPublication.mjs';
import {isQaCloudRevisionHarness} from './qaCloudRevision.mjs';
import {createQaCloudRevisionRequestHandler} from './qaCloudRevisionHttp.mjs';
import {createQaCommunityClient} from './qaCommunityClient.mjs';
import {createQaNativeCommunityWorkflow} from './qaNativeCommunityWorkflow.mjs';
import {openQaCloudJournal} from './qaCreatorJournal.mjs';
import {inspectCloudSavePackagePresentation} from '../validation/zipEnvelope.mjs';
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const local=v=>typeof v==='string'&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v);
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const hash=b=>createHash('sha256').update(b).digest('hex');
const build=v=>typeof v==='string'&&v.trim()===v&&v.length>=1&&v.length<=128&&!/[\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(v);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const size=v=>Number.isSafeInteger(v)&&v>=1&&v<=50_000_000;
const safeCode=e=>typeof e?.code==='string'&&/^[A-Z][A-Z0-9_]{0,79}$/.test(e.code)?e.code:'QA_LOCAL_RECONCILIATION_REQUIRED';
const previewKeys=['schema','simulation','productionSyncVerified','audience','requestId','localGameId','campaignId','baseRevisionId','scenarioId','versionId','sha256','bytes','newCampaign'];
const requestKeys=['requestId','localGameId','newCampaign'];
const requestOf=v=>exact(v,requestKeys)&&uuid(v.requestId)&&local(v.localGameId)&&typeof v.newCampaign==='boolean';
const cancelOf=id=>({simulation:true,requestId:id,cancelled:true});
const stopOf=(id,a)=>({simulation:true,requestId:id,retriesStopped:true,remoteAccepted:a?.outcome?true:null,revisionId:a?.outcome?a.revisionId:null,rollbackPerformed:false});
const resultOf=(p,a,recorded,localError)=>({simulation:true,remoteAccepted:true,revisionId:a.revisionId,outcome:a.outcome,registryRecorded:recorded,...(recorded?{}:{localError}),productionSyncVerified:false,requestId:p.requestId,sha256:p.sha256});
const accepted=a=>a&&['advanced','conflict'].includes(a.outcome);
function validPreview(p,m){
 return exact(p,previewKeys)&&p.schema==='erafield-qa-cloud-upload-preview/1'&&p.simulation===true&&p.productionSyncVerified===false&&p.audience==='private-account'&&requestKeys.every(k=>p[k]===m[k])&&[p.campaignId,p.scenarioId,p.versionId].every(uuid)&&(p.baseRevisionId===null||uuid(p.baseRevisionId))&&p.newCampaign===(p.baseRevisionId===null)&&digest(p.sha256)&&size(p.bytes);
}
function validateJournal(state,bytes){
 const valid=v=>check(v,'QA_CLOUD_JOURNAL_INVALID');
 valid(exact(state,['pending','records'])&&(state.pending===null||uuid(state.pending))&&Array.isArray(state.records)&&state.records.length<=32);
 const ids=new Set();
 for(const entry of state.records){
  valid(Array.isArray(entry)&&entry.length===2&&uuid(entry[0])&&!ids.has(entry[0]));
  const [id,r]=entry;ids.add(id);
  if(exact(r,['phase'])&&r.phase==='cancelled'){valid(id!==state.pending);continue;}
  valid(r&&['prepared','attempted','complete','stopped'].includes(r.phase));
  const keys=['phase','input','preview','localScenarioId','gameVersion'];
  if(r.phase==='complete')keys.push('receipt');
  if(r.phase==='stopped')keys.push('receipt');
  valid(exact(r,keys)&&requestOf(r.input)&&r.input.requestId===id&&validPreview(r.preview,r.input)&&local(r.localScenarioId)&&build(r.gameVersion));
  const p=r.preview,terminal=['complete','stopped'].includes(r.phase);
  valid(terminal?id!==state.pending:id===state.pending);
  if(!terminal)valid(bytes.length===p.bytes&&hash(bytes)===p.sha256);
  if(r.phase==='complete')valid(uuid(r.receipt?.revisionId)&&accepted(r.receipt)&&same(r.receipt,resultOf(p,r.receipt,true)));
  if(r.phase==='stopped'){
   const a=r.receipt?.remoteAccepted===true?{outcome:'advanced',revisionId:r.receipt.revisionId}:null;
   valid((!a||uuid(a.revisionId))&&same(r.receipt,stopOf(id,a)));
  }
 }
 valid(state.pending===null?bytes.length===0:ids.has(state.pending));
}
export async function createQaNativeCloudUploadConsent({publication,cloud,store,bridge,registry,token,gameVersion}={}){
 check(isQaScenarioPublicationHarness(publication)&&isQaCloudRevisionHarness(cloud,publication)&&typeof store?.assertQaCommunityStorageAvailable==='function'&&build(gameVersion),'QA_TRANSFER_CONFIG');
 store.assertQaCommunityStorageAvailable();
 const scope=(await registry.snapshot()).scope,session=publication.sessions.resolve(token);
 check(session,'SESSION_INVALID');check(session.accountId===scope.accountId,'QA_PORTAL_SCOPE');
 function guard(){store.assertQaCommunityStorageAvailable();check(publication.sessions.resolve(token)===session,'SESSION_INVALID');}
 async function current(){guard();const state=await registry.snapshot();check(state.scope.accountId===scope.accountId&&state.scope.profileId===scope.profileId,'QA_PORTAL_SCOPE');await cloud.listWithDependencies(token);guard();return state;}
 await current();
 const handler=createQaCloudRevisionRequestHandler(publication,cloud),client=createQaCommunityClient({request:handler,token}),guest=createQaCommunityClient({request:handler});
 const guardedStore={};
 for(const name of ['captureQaCommunityGame','exportScenarioBundle','importQaCommunityGame','importQaCommunityScenario'])guardedStore[name]=(...args)=>{guard();return store[name](...args);};
 const workflow=createQaNativeCommunityWorkflow({store:guardedStore,client,bridge,registry}),journal=await openQaCloudJournal(registry,scope,validateJournal);
 let records,pending,payload,persist,busy=false;
 async function exclusive(run){
  check(!busy,'QA_TRANSFER_BUSY');busy=true;
  try{return await journal.locked(async(state,bytes,save)=>{
   records=new Map(state.records);pending=state.pending;payload=bytes;
   persist=async()=>{guard();await save({pending,records:[...records]},payload);guard();};
   return run();
  });}finally{records=null;pending=null;payload=null;persist=null;busy=false;}
 }
 function matches(r,a){
  const p=r.preview;
  return a&&a.requestId===p.requestId&&a.campaignId===p.campaignId&&a.baseRevisionId===p.baseRevisionId&&a.saveSha256===p.sha256&&a.saveBytes===p.bytes&&a.scenarioId===p.scenarioId&&a.scenarioVersionId===p.versionId&&a.gameVersion===r.gameVersion&&a.saveSchemaVersion===1&&a.dependencyKind==='workshop'&&uuid(a.revisionId);
 }
 async function attempt(r){
  const a=await cloud.findAttempt(token,r.preview.requestId);guard();
  if(a)check(matches(r,a)&&r.phase!=='prepared','QA_CLOUD_RECOVERY_REQUIRED');
  return a;
 }
 async function reopen(r,state){
  const p=r.preview,pin=state.scenarios.find(x=>x.localScenarioId===r.localScenarioId);
  check(pin&&pin.scenarioId===p.scenarioId&&pin.versionId===p.versionId,'QA_PORTAL_SCENARIO_NOT_BOUND');
  const pkg=await guest.downloadScenario({scenarioId:pin.scenarioId,versionId:pin.versionId,packageBytes:pin.packageBytes,sha256:pin.packageSha256});guard();
  const keys=['localGameId','requestId','campaignId','baseRevisionId','sha256','bytes','scenarioId','versionId'];
  return workflow.reopenPreparedUpload({...Object.fromEntries(keys.map(k=>[k,p[k]])),localScenarioId:r.localScenarioId,gameVersion:r.gameVersion},payload,pkg.bytes);
 }
 async function prepare(input){
  check(requestOf(input),'QA_TRANSFER_METADATA');const m=Object.fromEntries(requestKeys.map(k=>[k,input[k]]));
  return exclusive(async()=>{
   const state=await current(),prior=records.get(m.requestId);
   if(prior){check(!['cancelled','stopped'].includes(prior.phase)&&same(prior.input,m),'QA_TRANSFER_REQUEST_CONFLICT');return Object.freeze({...prior.preview});}
   check(!pending&&records.size<32,'QA_TRANSFER_PENDING');
   check(!await cloud.findAttempt(token,m.requestId),'QA_CLOUD_RECOVERY_REQUIRED');
   const cursor=state.revisions.find(x=>x.localGameId===m.localGameId);
   check(m.newCampaign===!cursor,'QA_WORKFLOW_CAMPAIGN_CURSOR');
   const captured=guardedStore.captureQaCommunityGame(m.localGameId),localScenarioId=captured.bundle.scenarioRef.scenarioId;
   const pin=state.scenarios.find(x=>x.localScenarioId===localScenarioId);check(pin,'QA_PORTAL_SCENARIO_NOT_BOUND');
   const pkg=await guest.downloadScenario({scenarioId:pin.scenarioId,versionId:pin.versionId,packageBytes:pin.packageBytes,sha256:pin.packageSha256});guard();
   const stage=await workflow.prepareUpload({localGameId:m.localGameId,requestId:m.requestId,newCampaignId:m.newCampaign?randomUUID():null,gameVersion},pkg.bytes);guard();
   check(stage.scenarioId===pin.scenarioId&&stage.versionId===pin.versionId&&workflow.preparedLocalScenarioId(stage)===localScenarioId,'QA_WORKFLOW_CAMPAIGN_CURSOR');
   const preview=Object.freeze({schema:'erafield-qa-cloud-upload-preview/1',simulation:true,productionSyncVerified:false,audience:'private-account',requestId:m.requestId,localGameId:m.localGameId,campaignId:stage.campaignId,baseRevisionId:stage.baseRevisionId,scenarioId:stage.scenarioId,versionId:stage.versionId,sha256:stage.sha256,bytes:stage.bytes,newCampaign:m.newCampaign});
   records.set(m.requestId,{phase:'prepared',input:m,preview,localScenarioId,gameVersion});pending=m.requestId;payload=workflow.preparedBytes(stage);await persist();return preview;
  });
 }
 async function confirm(input){
  check(exact(input,['requestId','sha256','acknowledge'])&&uuid(input.requestId)&&digest(input.sha256)&&input.acknowledge==='private-account','QA_TRANSFER_CONSENT_REQUIRED');
  const m={...input};
  return exclusive(async()=>{
   const state=await current(),r=records.get(m.requestId);
   check(r&&!['cancelled','stopped'].includes(r.phase)&&r.preview.sha256===m.sha256,'QA_TRANSFER_CONSENT_MISMATCH');
   const p=r.preview,a=await attempt(r);
   if(r.phase==='complete'){check(accepted(a)&&same(r.receipt,resultOf(p,a,true)),'QA_CLOUD_RECOVERY_REQUIRED');return Object.freeze({...r.receipt});}
   check(pending===m.requestId,'QA_TRANSFER_PENDING');
   let result;
   if(accepted(a)){
    // Even when the local scenario or save has changed, acceptance remains a
    // historical fact. Reconcile only after exact retained bytes are verified.
    try{
     check(a.available,'CLOUD_REVISION_UNAVAILABLE');
     const got=await cloud.read(token,a.revisionId);guard();
     const stage=await reopen(r,state);
     result=await workflow.reconcileAcceptedUpload(stage,got.metadata,got.bytes);
    }catch(e){guard();result=resultOf(p,a,false,safeCode(e));}
   }else{
    // A write-ahead confirmation without an authoritative row is ambiguous.
    // Never allocate a replacement campaign or recapture different bytes.
    check(r.phase==='prepared'||a?.live,'QA_CLOUD_RECOVERY_REQUIRED');
    const stage=await reopen(r,state);
    if(r.phase==='prepared'){
     const cursor=state.revisions.find(x=>x.localGameId===p.localGameId);
     check((cursor?.revisionId??null)===p.baseRevisionId&&(!cursor||cursor.campaignId===p.campaignId),'QA_WORKFLOW_STALE_CURSOR');
     r.phase='attempted';await persist();
    }
    guard();result=await workflow.commitUpload(stage);
   }
   guard();
   check(result.simulation===true&&result.remoteAccepted===true&&result.productionSyncVerified===false&&uuid(result.revisionId)&&accepted(result)&&typeof result.registryRecorded==='boolean','QA_TRANSFER_RECEIPT');
   const receipt=Object.freeze(resultOf(p,result,result.registryRecorded,result.localError));
   if(result.registryRecorded){r.phase='complete';r.receipt=receipt;pending=null;payload=Buffer.alloc(0);await persist();}
   return receipt;
  });
 }
 async function cancel(input){
  check(exact(input,['requestId'])&&uuid(input.requestId),'QA_TRANSFER_METADATA');const id=input.requestId;
  return exclusive(async()=>{
   await current();const r=records.get(id);
   if(r?.phase==='cancelled')return Object.freeze(cancelOf(id));
   if(!r)check(records.size<32&&!await cloud.findAttempt(token,id),'QA_TRANSFER_CANNOT_CANCEL');
   else check(r.phase==='prepared'&&pending===id&&!await attempt(r),'QA_TRANSFER_CANNOT_CANCEL');
   records.set(id,{phase:'cancelled'});if(pending===id){pending=null;payload=Buffer.alloc(0);}
   await persist();return Object.freeze(cancelOf(id));
  });
 }
 async function stopRetrying(input){
  check(exact(input,['requestId','acknowledge'])&&uuid(input.requestId)&&input.acknowledge==='no-rollback','QA_TRANSFER_CONSENT_REQUIRED');const id=input.requestId;
  return exclusive(async()=>{
   await current();const r=records.get(id);
   check(r&&r.phase!=='cancelled','QA_TRANSFER_CANNOT_STOP');
   if(r.phase==='stopped')return Object.freeze({...r.receipt});
   const a=await attempt(r);
   if(r.phase==='complete'){check(accepted(a)&&same(r.receipt,resultOf(r.preview,a,true)),'QA_CLOUD_RECOVERY_REQUIRED');return Object.freeze(stopOf(id,a));}
   check(pending===id,'QA_TRANSFER_CANNOT_STOP');
   // Stop is local only. It never revokes, deletes or rolls back remote data.
   r.phase='stopped';r.receipt=stopOf(id,accepted(a)?a:null);pending=null;payload=Buffer.alloc(0);await persist();return Object.freeze({...r.receipt});
  });
 }
 // Read-only, authenticated recovery. Never returns package bytes.
 async function recover(){
  return exclusive(async()=>{
   await current();
   if(pending===null){
    const r=[...records.values()].at(-1);
    if(r?.phase!=='complete')return Object.freeze({simulation:true,pending:null});
    const a=await attempt(r);check(accepted(a)&&same(r.receipt,resultOf(r.preview,a,true)),'QA_CLOUD_RECOVERY_REQUIRED');
    return {simulation:true,pending:{phase:'accepted',request:{...r.input},preview:{...r.preview},receipt:{...r.receipt}}};
   }
   const r=records.get(pending),a=await attempt(r);
   const inspected=await inspectCloudSavePackagePresentation(payload),s=inspected.structure,p=r.preview;check(inspected.sha256===p.sha256&&inspected.bytes===p.bytes&&s.campaignId===p.campaignId&&s.baseRevisionId===p.baseRevisionId&&s.gameVersion===r.gameVersion&&s.dependency.scenarioId===p.scenarioId&&s.dependency.scenarioVersionId===p.versionId,'QA_CLOUD_RECOVERY_REQUIRED');guard();
   return {simulation:true,pending:{phase:r.phase==='prepared'?'prepared':'confirmed',request:{...r.input},preview:{...r.preview},name:inspected.structure.presentation.name,remoteAccepted:accepted(a)?true:null,revisionId:accepted(a)?a.revisionId:null,outcome:accepted(a)?a.outcome:null,canRetry:r.phase==='attempted'&&(accepted(a)?a.available:!!a?.live)}};
  });
 }
 return Object.freeze({prepare,confirm,cancel,stopRetrying,recover});
}
