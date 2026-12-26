// Trusted closed-alpha publication/revision writer orchestration.
// Real SQL/storage candidate, but deliberately unmounted. An independent
// admission assessment is mandatory; the partial archive receipts are not it.
import {createHash} from 'node:crypto';
import {inspectCloudSavePackagePresentation} from '../validation/zipEnvelope.mjs';
import {assertCloudReservationMatches} from '../validation/cloudSaveManifest.mjs';
import {cloudBindingMaterial} from './admissionBinding.mjs';
import {isWorkshopAdmissionInspector} from './workshopAdmissionInspector.mjs';
import {check,exact,uuid,digest,size,workshopMetadata,cloudMetadata,workshopAttempt,cloudAttempt,workshopResult,cloudResult,contextArgs,dependencyProjection,workshopKeys,cloudKeys} from './contentWriterContracts.mjs';
import {ordinaryKeys,ordinaryMetadata,ordinaryAttempt,ordinaryResult} from './ordinaryWorkshopContracts.mjs';
import {inspectOrdinaryHostedPublication,normalizeWorkshopCover} from './ordinaryWorkshopCover.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex'),jsonHash=v=>hash(JSON.stringify(v));
const tokenShape=v=>typeof v==='string'&&v.length<=8192&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)&&! /[^A-Za-z0-9_.-]/.test(v);
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const pick=(v,k)=>Object.fromEntries(k.map(x=>[x,v[x]]));
const immutable=(a,b,keys)=>keys.every(k=>equal(a[k],b[k]));
const cloudIdentity=[...cloudKeys,'ownerId','revisionId','expiresAt'];
const error=code=>Object.assign(Error(code),{code});
const proofKeys=['schema','ownerId','campaignId','revisionId','requestId','saveSha256','saveBytes','technicalSha256','validationEvidenceSha256','nativeProjectionVerified','credentialExclusionVerified','nativeImportVerified'];
function snapshot(input){
 check(input instanceof Uint8Array&&size(input.byteLength),'INVALID_CONTENT_BYTES');return Buffer.from(input);
}
function stored(r,object,kind,input=null){
 const sha256=kind==='public'?r.sha256:r.saveSha256,bytes=kind==='public'?r.bytes:r.saveBytes;
 const objectName=kind==='public'?'scenario-'+r.scenarioId+'-'+r.versionId+'.zip':'save-'+r.ownerId+'-'+r.campaignId+'-'+r.revisionId+'.zip';
 const receipt=object?.receipt;
 check(object?.bytes instanceof Uint8Array&&object.bytes.length===bytes&&hash(object.bytes)===sha256&&(input===null||Buffer.from(object.bytes).equals(input))&&
 exact(receipt,['schema','kind','objectName','sha256','bytes','storageVerified','admissionVerified'])&&receipt.schema==='erafield-filesystem-object/1'&&receipt.kind===kind&&receipt.objectName===objectName&&receipt.sha256===sha256&&receipt.bytes===bytes&&receipt.storageVerified===true&&receipt.admissionVerified===false,'CONTENT_STORAGE_INTEGRITY');
 return Object.freeze(pick(receipt,['schema','kind','objectName','sha256','bytes','storageVerified','admissionVerified']));
}
function verifyStage(staged,receipt){
 check(staged?.receipt&&equal(staged.receipt,receipt),'CONTENT_STORAGE_INTEGRITY');
}
export function createContentWriterCoordinator({repository,sessionAuthority,publicStore,privateStore,inspectWorkshop,assessCloud,verifyAdmissionBinding=null,prepareAdmissionBindingFence=null,ordinaryWorkshop=false}={}){
 const keys=ordinaryWorkshop?[...ordinaryKeys,"coverBase64"]:workshopKeys,workshopIdentity=[...keys,'ownerId','reservationId','versionId','kind'];
 const metadata=ordinaryWorkshop?ordinaryMetadata:workshopMetadata,project=ordinaryWorkshop?ordinaryAttempt:workshopAttempt,result=ordinaryWorkshop?ordinaryResult:workshopResult;
 check(typeof ordinaryWorkshop==='boolean'&&(!ordinaryWorkshop||inspectWorkshop===undefined),'INVALID_CONTENT_WRITER_CONFIG');
 check(typeof repository?.withSession==='function'&&['resolve','isCurrent','currentWriteContext'].every(k=>typeof sessionAuthority?.[k]==='function')&&
 ['stageScenario','readScenario'].every(k=>typeof publicStore?.[k]==='function')&&['stageRevision','readRevision'].every(k=>typeof privateStore?.[k]==='function')&&
 (ordinaryWorkshop||isWorkshopAdmissionInspector(inspectWorkshop))&&typeof assessCloud==='function'&&(verifyAdmissionBinding===null||typeof verifyAdmissionBinding==='function')&&(prepareAdmissionBindingFence===null||typeof prepareAdmissionBindingFence==='function'&&verifyAdmissionBinding!==null),'INVALID_CONTENT_WRITER_CONFIG');
 let busy=false;
 const active=async run=>{check(!busy,'CONTENT_WRITER_BUSY');busy=true;try{return await run();}finally{busy=false;}};
 async function session(token,signal){
  check(tokenShape(token)&&!signal?.aborted,'SESSION_INVALID');
  const s=await sessionAuthority.resolve(token);
  check(s&&uuid(s.accountId)&&!signal?.aborted,'SESSION_INVALID');
  return {token,s,signal};
 }
 async function current({token,s,signal}){
  check(!signal?.aborted&&await sessionAuthority.isCurrent(token,s)===true&&!signal?.aborted,'SESSION_INVALID');
 }
 async function checkBinding(id,auth){if(verifyAdmissionBinding!==null)check(!auth.signal?.aborted&&await verifyAdmissionBinding(id,auth.signal)===true&&!auth.signal?.aborted,'ADMISSION_EVIDENCE_UNVERIFIED');}
 async function finalBindingFences(ids,auth){
  const fences=[];for(const id of ids){
   if(prepareAdmissionBindingFence===null)await checkBinding(id,auth);
   else{check(!auth.signal?.aborted,'ADMISSION_EVIDENCE_UNVERIFIED');const fence=await prepareAdmissionBindingFence(id,auth.signal);check(typeof fence==='function'&&fence()===true&&!auth.signal?.aborted,'ADMISSION_EVIDENCE_UNVERIFIED');fences.push(fence);}
  }return fences;
 }
 async function transaction(auth,run,mutation=false,beforeCommit=null){
  const {token,s,signal}=auth;
  check(!signal?.aborted,'SESSION_INVALID');
  const c=await sessionAuthority.currentWriteContext(token,s);
  check(c&&c.accountId===s.accountId&&c.governanceRevision===s.governanceRevision&&!signal?.aborted,'SESSION_INVALID');contextArgs(c);
  let callbackFinished=false,result;
  try{
   result=await repository.withSession(c,async ops=>{
    const v=await run(ops);await current(auth);if(beforeCommit){const fences=await beforeCommit();await current(auth);for(const fence of fences)check(fence()===true,'ADMISSION_EVIDENCE_UNVERIFIED');}check(!signal?.aborted,'SESSION_INVALID');callbackFinished=true;return v;
   });
  }catch(e){if(mutation&&callbackFinished)throw error('WRITE_RECONCILIATION_REQUIRED');throw e;}
  try{await current(auth);}catch(e){if(mutation)throw error('WRITE_RECONCILIATION_REQUIRED');throw e;}
  return result;
 }
 const w=(r,auth)=>project(r,auth.s.accountId);
 const c=(r,auth)=>cloudAttempt(r,auth.s.accountId);
 async function lookup(ops,auth,kind,id,byRequest=false){
  check(uuid(id),'INVALID_CONTENT_TARGET');
  const r=await (kind==='workshop'?ops.workshopAttempt(id,byRequest):ops.cloudAttempt(id,byRequest));
  if(!r)return null;
  const row=kind==='workshop'?w(r,auth):c(r,auth);
  check((byRequest?row.requestId:kind==='workshop'?row.reservationId:row.revisionId)===id,'INVALID_CONTENT_RESULT');
  return row;
 }
 async function dependency(ops,auth,r){
  const d=dependencyProjection(await ops.cloudDependency(r),{...r,ownerId:auth.s.accountId});
  stored(d,await publicStore.readScenario(d),'public');
  if(d.base)stored(d.base,await privateStore.readRevision(d.base),'private');
  await current(auth);
 }
 async function reserveWorkshop(token,input,signal){
  const m=metadata(input);
  return active(async()=>{
   const auth=await session(token,signal);
   if(ordinaryWorkshop&&Object.hasOwn(m,'coverBase64')){check(await normalizeWorkshopCover(Buffer.from(m.coverBase64,'base64'))!==null,'INVALID_CONTENT_METADATA');await current(auth);}
   return transaction(auth,async ops=>{
    const r=w(await ops.reserveWorkshop(m),auth);
    check(r.requestId===m.requestId&&immutable(r,m,keys.filter(k=>k!=='scenarioId'))&&(m.scenarioId===null?r.kind==='new':r.scenarioId===m.scenarioId),'INVALID_CONTENT_RESULT');
    return result(r);
   },true);
  });
 }
 async function reserveCloud(token,input,signal){
  const m=cloudMetadata(input);
  return active(async()=>{
   const auth=await session(token,signal);
   return transaction(auth,async ops=>{
    // Exact replay is owned by SQL. Never allocate a second quota charge.
    if(!await lookup(ops,auth,'cloud',m.requestId,true))await dependency(ops,auth,{...m,ownerId:auth.s.accountId});
    const r=c(await ops.reserveCloud(m),auth);check(immutable(r,m,cloudKeys),'INVALID_CONTENT_RESULT');
    return cloudResult(r);
   },true);
  });
 }
 async function attempt(token,kind,id,signal){
  check(['workshop','cloud'].includes(kind)&&uuid(id),'INVALID_CONTENT_TARGET');
  return active(async()=>{
   const auth=await session(token,signal);
   return transaction(auth,async ops=>{const r=await lookup(ops,auth,kind,id,true);return r?(kind==='workshop'?result(r):cloudResult(r)):null;});
  });
 }
 // Trusted preflight for an HTTP adapter. No bytes or private identity returned.
 async function expect(token,kind,id,signal){
  check(['workshop','cloud'].includes(kind)&&uuid(id),'INVALID_CONTENT_TARGET');
  return active(async()=>{
   const auth=await session(token,signal);
   return transaction(auth,async ops=>{
    const r=await lookup(ops,auth,kind,id);
    check(r&&(kind==='workshop'?r.finalized||r.live:r.available&&(r.outcome||r.live)),kind==='workshop'?'RESERVATION_NOT_FOUND':'CLOUD_REVISION_NOT_FOUND');
    return Object.freeze({bytes:kind==='workshop'?r.bytes:r.saveBytes,...(kind==='workshop'&&ordinaryWorkshop?{mediaType:r.mediaType}:{})});
   });
  });
 }
 async function finalizeWorkshop(token,id,input,signal){
  check(uuid(id),'INVALID_CONTENT_TARGET');
  return active(async()=>{
   const bytes=snapshot(input),auth=await session(token,signal);
   const initial=await transaction(auth,ops=>lookup(ops,auth,'workshop',id));
   check(initial,'RESERVATION_NOT_FOUND');
   check(initial.bytes===bytes.length&&initial.sha256===hash(bytes),'PACKAGE_IDENTITY_MISMATCH');
   // A historical committed request is not a new publication. Recover its
   // ledger result without rewinding the current version or re-admitting.
   if(initial.finalized)return transaction(auth,async ops=>{
    const r=await lookup(ops,auth,'workshop',id);
    check(r?.finalized&&immutable(initial,r,workshopIdentity),'RESERVATION_CHANGED');
    stored(r,await publicStore.readScenario(r),'public',bytes);return result(r);
   });
   check(initial.live,'RESERVATION_INACTIVE');
   let evidence=ordinaryWorkshop?await inspectOrdinaryHostedPublication(bytes,initial.mediaType):await inspectWorkshop(initial,bytes,signal);
   if(ordinaryWorkshop&&Object.hasOwn(initial,'coverBase64')){const cover=await normalizeWorkshopCover(Buffer.from(initial.coverBase64,'base64'));check(cover!==null,'INVALID_CONTENT_METADATA');evidence={...evidence,cover};}
   await current(auth);let newlyFinalized=false;
   return transaction(auth,async ops=>{
    const r=await lookup(ops,auth,'workshop',id);
    check(r&&immutable(initial,r,workshopIdentity),'RESERVATION_CHANGED');
    if(r.finalized){stored(r,await publicStore.readScenario(r),'public',bytes);return result(r);}
    check(r.live&&r.currentVersionId===r.expectedVersionId&&['draft','published'].includes(r.visibility),'RESERVATION_INACTIVE');
    await current(auth);
    // SQL account lock is held. A failure after staging leaves inaccessible
    // immutable bytes, not a silently deleted object or false admission.
    const staged=await publicStore.stageScenario(r,bytes),receipt=stored(r,await publicStore.readScenario(r),'public',bytes);
    verifyStage(staged,receipt);await current(auth);
    const storageSha256=jsonHash({schema:'erafield-workshop-storage-binding/1',binding:pick(r,workshopIdentity),receipt});
    if(!ordinaryWorkshop){await checkBinding(evidence.validationSha256,auth);await checkBinding(evidence.policySha256,auth);}
    const final=w(await ops.finalizeWorkshop(id,{...evidence,storageSha256}),auth);newlyFinalized=true;
    check(final.finalized&&immutable(final,r,workshopIdentity)&&final.currentVersionId===r.versionId,'INVALID_CONTENT_RESULT');
    return result(final);
   },true,async()=>newlyFinalized&&!ordinaryWorkshop?finalBindingFences([evidence.validationSha256,evidence.policySha256],auth):[]);
  });
 }
 async function finalizeCloud(token,id,input,signal){
  check(uuid(id),'INVALID_CONTENT_TARGET');
  return active(async()=>{
   const bytes=snapshot(input),auth=await session(token,signal);
   const initial=await transaction(auth,ops=>lookup(ops,auth,'cloud',id));
   check(initial?.available,'CLOUD_REVISION_NOT_FOUND');
   check(initial.saveBytes===bytes.length&&initial.saveSha256===hash(bytes),'CLOUD_INTEGRITY_MISMATCH');
   if(initial.outcome)return transaction(auth,async ops=>{
    const r=await lookup(ops,auth,'cloud',id);
    check(r?.available&&r.outcome===initial.outcome&&immutable(initial,r,cloudIdentity),'RESERVATION_CHANGED');
    stored(r,await privateStore.readRevision(r),'private',bytes);return cloudResult(r);
   });
   check(initial.live,'CLOUD_RESERVATION_EXPIRED');
   const inspected=await inspectCloudSavePackagePresentation(bytes),{presentation,...structure}=inspected.structure,technical={...inspected,structure};
   assertCloudReservationMatches(technical,initial);
   const binding=Object.freeze({...pick(initial,['ownerId','campaignId','revisionId','requestId','saveSha256','saveBytes']),technicalSha256:jsonHash(technical)});
   const p=await assessCloud(Object.freeze({reservation:initial,bytes:Buffer.from(bytes),technical:structuredClone(technical),binding,...(signal===undefined?{}:{signal})}));
   check(exact(p,proofKeys)&&p.schema==='erafield-cloud-admission-assessment/1'&&Object.keys(binding).every(k=>p[k]===binding[k])&&digest(p.validationEvidenceSha256)&&[p.nativeProjectionVerified,p.credentialExclusionVerified,p.nativeImportVerified].every(v=>v===true),'CLOUD_ADMISSION_UNVERIFIED');
   const proof=Object.freeze(pick(p,proofKeys));
   const validationSha256=jsonHash(cloudBindingMaterial(initial,technical,proof));
   await current(auth);let newlyFinalized=false;
   return transaction(auth,async ops=>{
    const r=await lookup(ops,auth,'cloud',id);
    check(r?.available&&immutable(initial,r,cloudIdentity),'RESERVATION_CHANGED');
    if(r.outcome){stored(r,await privateStore.readRevision(r),'private',bytes);return cloudResult(r);}
    check(r.live,'CLOUD_RESERVATION_EXPIRED');assertCloudReservationMatches(technical,r);
    await dependency(ops,auth,r);
    const staged=await privateStore.stageRevision(r,bytes),receipt=stored(r,await privateStore.readRevision(r),'private',bytes);
    verifyStage(staged,receipt);await current(auth);
    const storageSha256=jsonHash({schema:'erafield-cloud-storage-binding/1',binding:pick(r,cloudIdentity),receipt});
    await checkBinding(validationSha256,auth);
    const final=c(await ops.finalizeCloud(id,{sha256:r.saveSha256,bytes:r.saveBytes,validationSha256,storageSha256,presentation}),auth);newlyFinalized=true;
    check(final.available&&['advanced','conflict'].includes(final.outcome)&&immutable(final,r,cloudIdentity),'INVALID_CONTENT_RESULT');
    return cloudResult(final);
   },true,async()=>newlyFinalized?finalBindingFences([validationSha256],auth):[]);
  });
 }
 return Object.freeze({reserveWorkshop,reserveCloud,attempt,expect,finalizeWorkshop,finalizeCloud});
}
