// Independently issued, exact archive admission receipts. No HTTP caller,
 // fixture flag or package declaration can confer validator authority.
import {createHash,createPublicKey,verify} from 'node:crypto';
import {admissionReceiptDigest,admissionEvidenceRecord,isAdmissionEvidenceStore,isDurableAdmissionEvidenceStore,isAuthorityBoundEvidenceStore} from '../contracts/admissionEvidenceStore.mjs';
import {admissionBindingRecord,workshopBindingMaterial,cloudBindingMaterial,cloudReceiptPairDigest,inspectAdmissionBindingRecord} from './admissionBinding.mjs';
import {isAdmissionAuthorityPolicy} from './admissionAuthorityPolicy.mjs';
import {isExternalAdmissionTransport} from '../deploy/externalAdmissionTransport.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {createWorkshopEvidenceBroker} from './workshopCurrentEvidence.mjs';
import {createWorkshopDistributionProofProvider,isProductionWorkshopDistributionProofProvider} from './workshopDistributionProofProvider.mjs';
import {check,exact,digest,workshopAttempt,cloudAttempt,workshopKeys,cloudKeys} from './contentWriterContracts.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
const pick=(v,k)=>Object.fromEntries(k.map(x=>[x,v[x]]));
const json=v=>JSON.stringify(v);
const fail='ADMISSION_EVIDENCE_UNVERIFIED';
const roles=Object.freeze(['workshop-technical','workshop-policy','cloud-technical','cloud-privacy']);
const predicates=Object.freeze({
 'workshop-technical':['fullTechnicalValidationVerified','nativeImportVerified'],
 'workshop-policy':['creatorAttestationVerified','rightsVerified'],
 'cloud-technical':['nativeProjectionVerified','nativeImportVerified'],
 'cloud-privacy':['credentialExclusionVerified']
});
const wKeys=['ownerId','reservationId','scenarioId','versionId','nativeSourceId','packageSha256','packageBytes','readinessSha256','planSha256'];
const cKeys=['ownerId','campaignId','revisionId','requestId','saveSha256','saveBytes','technicalSha256'];
const maxEvidence=1_000_000;
const admitted=new WeakMap(),production=new WeakMap(),distributionOwners=new WeakMap();
const realClock=()=>Math.floor(Date.now()/1000);
export const isVerifiedAdmission=v=>admitted.has(v);
export const isDurableVerifiedAdmission=(v,store=admitted.get(v))=>admitted.has(v)&&admitted.get(v)===store&&isDurableAdmissionEvidenceStore(store);
export const isProductionVerifiedAdmission=(v,store=admitted.get(v))=>isDurableVerifiedAdmission(v,store)&&production.has(v)&&isAuthorityBoundEvidenceStore(store,production.get(v));
export const isProductionDistributionForAdmission=(provider,admission)=>isProductionVerifiedAdmission(admission)&&isProductionWorkshopDistributionProofProvider(provider)&&distributionOwners.get(provider)===admission;
// Stable, complete source binding for independently operated validators.
// No volatile reservation state or provider credential is included.
export function admissionSubject(kind,{reservation,binding,bytes}){
 const workshop=kind==='workshop';
 check(workshop||kind==='cloud',fail);
 const r=workshop?workshopAttempt(reservation,reservation?.ownerId):cloudAttempt(reservation,reservation?.ownerId);
 const keys=workshop?wKeys:cKeys;
 check(exact(binding,keys)&&bytes instanceof Uint8Array,fail);
 const expected=workshop?{...pick(r,['ownerId','reservationId','scenarioId','versionId','nativeSourceId']),packageSha256:r.sha256,packageBytes:r.bytes,readinessSha256:binding.readinessSha256,planSha256:binding.planSha256}:{...pick(r,['ownerId','campaignId','revisionId','requestId','saveSha256','saveBytes']),technicalSha256:binding.technicalSha256};
 check(Object.keys(expected).every(k=>binding[k]===expected[k])&&bytes.length===(workshop?r.bytes:r.saveBytes)&&hash(bytes)===(workshop?r.sha256:r.saveSha256)&&[...(workshop?[binding.readinessSha256,binding.planSha256]:[binding.technicalSha256])].every(digest),fail);
 const source=workshop?pick(r,workshopKeys):pick(r,cloudKeys);
 return Object.freeze({schema:'erafield-admission-subject/1',kind,binding:Object.freeze(pick(binding,keys)),source:Object.freeze(source)});
}
// Receipt envelope contains actual evidence bytes and signed statement bytes,
// both independently bounded. Signing keys remain outside this process.
function keyFor(v){
 check(exact(v,['spkiPem','sha256','validatorSha256'])&&typeof v.spkiPem==='string'&&v.spkiPem.length<=1024&&digest(v.sha256)&&digest(v.validatorSha256),fail);
 const key=createPublicKey(v.spkiPem);
 check(key.asymmetricKeyType==='ed25519'&&hash(key.export({type:'spki',format:'der'}))===v.sha256,fail);
 return Object.freeze({key,sha256:v.sha256,validatorSha256:v.validatorSha256});
}
function snapshotReceipt(receipt){
 check(exact(receipt,['statement','signature','evidence'])&&receipt.statement instanceof Uint8Array&&receipt.statement.length>0&&receipt.statement.length<=16384&&receipt.signature instanceof Uint8Array&&receipt.signature.length===64&&receipt.evidence instanceof Uint8Array&&receipt.evidence.length>0&&receipt.evidence.length<=maxEvidence,fail);
 return Object.freeze({statement:Buffer.from(receipt.statement),signature:Buffer.from(receipt.signature),evidence:Buffer.from(receipt.evidence)});
}
function verifyReceipt({statement,signature,evidence},role,subject,key,now,policy){
 check(Number.isSafeInteger(now)&&now>0,fail);
 check(verify(null,statement,key.key,signature),fail);
 const s=strictJson(statement,16384,fail);
 check(exact(s,['schema','role','subjectSha256','validatorSha256','evidenceSha256','issuedEpoch','expiresEpoch','predicates'])&&s.schema==='erafield-independent-admission/1'&&s.role===role&&s.subjectSha256===hash(json(subject))&&s.validatorSha256===key.validatorSha256&&s.evidenceSha256===hash(evidence),fail);
 check(Number.isSafeInteger(s.issuedEpoch)&&Number.isSafeInteger(s.expiresEpoch)&&s.issuedEpoch<=now&&now<s.expiresEpoch&&s.issuedEpoch>0&&s.expiresEpoch-s.issuedEpoch<=300,fail);
 check(exact(s.predicates,predicates[role])&&predicates[role].every(k=>s.predicates[k]===true),fail);
 if(policy)policy.assertCurrent({role,keySha256:key.sha256,validatorSha256:s.validatorSha256,issuedEpoch:s.issuedEpoch,expiresEpoch:s.expiresEpoch},now);
 return admissionReceiptDigest({role,keySha256:key.sha256,statement,signature,evidenceSha256:s.evidenceSha256});
}
// The trusted deployment module supplies the independently reviewed validator
// adapter and pins, not an arbitrary HTTP route or an uploader-supplied key.
// Validator implementations, isolation, rights review and issuance are separate.
export function createVerifiedAdmission({runtimeProfile,paths,policyProfile,expectedPolicyProfileSha256,permanentHoldProfile,authorities,readEvidence,evidenceStore=null,authorityPolicy=null,deadlineMs=20000,clock=realClock}={}){
 check(exact(authorities,roles)&&typeof readEvidence==='function'&&typeof clock==='function'&&paths instanceof Map&&digest(expectedPolicyProfileSha256)&&(evidenceStore===null||isAdmissionEvidenceStore(evidenceStore))&&Number.isSafeInteger(deadlineMs)&&deadlineMs>=1&&deadlineMs<=30000,fail);
 check(authorityPolicy===null||isAdmissionAuthorityPolicy(authorityPolicy)&&isAuthorityBoundEvidenceStore(evidenceStore,authorityPolicy),'ADMISSION_AUTHORITY_UNVERIFIED');
 if(authorityPolicy){const active=authorityPolicy.activeAuthorities(clock());check(roles.every(role=>authorities[role].sha256===active[role].sha256&&authorities[role].validatorSha256===active[role].validatorSha256),fail);}
 const keys=Object.fromEntries(roles.map(role=>[role,keyFor(authorities[role])]));
 check(new Set(roles.map(role=>keys[role].sha256)).size===roles.length,fail);
 const profile=structuredClone(runtimeProfile),policy=structuredClone(policyProfile),hold=structuredClone(permanentHoldProfile),localPaths=new Map(paths);
 let active=false;
 async function assessKind(kind,input,signal){
  check(!signal.aborted&&input?.bytes instanceof Uint8Array&&input.bytes.length>=1&&input.bytes.length<=50_000_000,fail);
  const bytes=Buffer.from(input.bytes),subject=admissionSubject(kind,{...input,bytes}),subjectSha256=hash(json(subject));
  const cloudInput=kind==='cloud'&&evidenceStore!==null?{reservation:cloudAttempt(input.reservation,subject.binding.ownerId),technical:structuredClone(input.technical)}:null;
  if(cloudInput)check(cloudInput.technical&&hash(json(cloudInput.technical))===subject.binding.technicalSha256,fail);
  const checks=kind==='workshop'?roles.slice(0,2):roles.slice(2);
  const receipts=[];
  for(const role of checks){
   // Each validator receives an isolated byte snapshot and exact bound metadata.
   check(!signal.aborted,fail);
   const receipt=await readEvidence(Object.freeze({role,subject:structuredClone(subject),subjectSha256,bytes:Buffer.from(bytes),signal}));
   check(!signal.aborted,fail);
   // Verify both at final time as well, so an earlier receipt cannot expire
   // while the subsequent validator runs.
   receipts.push(snapshotReceipt(receipt));
   verifyReceipt(receipts.at(-1),role,subject,keys[role],clock(),authorityPolicy);
  }
  const now=clock();check(!signal.aborted&&Number.isSafeInteger(now)&&now>0,fail);
  const ids=checks.map((role,i)=>verifyReceipt(receipts[i],role,subject,keys[role],now,authorityPolicy));
  if(evidenceStore!==null){
   for(const [i,role] of checks.entries()){
    check(!signal.aborted,fail);
    const record=admissionEvidenceRecord({receiptSha256:ids[i],keySpki:keys[role].key.export({type:'spki',format:'der'}),...receipts[i]});
    check(await evidenceStore.retain(record)===ids[i],fail);
   }
  }
  check(!signal.aborted,fail);
  const [technical,policyReceipt]=checks.map((role,i)=>verifyReceipt(receipts[i],role,subject,keys[role],clock(),authorityPolicy));
  const binding=subject.binding;
  const proof=Object.freeze(kind==='workshop'?{schema:'erafield-workshop-admission-assessment/1',...binding,validationEvidenceSha256:technical,policyEvidenceSha256:policyReceipt,creatorAttestationVerified:true,fullTechnicalValidationVerified:true,rightsVerified:true,nativeImportVerified:true}:{schema:'erafield-cloud-admission-assessment/1',...binding,validationEvidenceSha256:cloudReceiptPairDigest(technical,policyReceipt),nativeProjectionVerified:true,credentialExclusionVerified:true,nativeImportVerified:true});
  if(evidenceStore!==null){
   const material=kind==='workshop'?Object.values(workshopBindingMaterial(subject.source,binding,proof,expectedPolicyProfileSha256)):[cloudBindingMaterial(cloudInput.reservation,cloudInput.technical,proof)];
   for(const m of material){
    check(!signal.aborted,fail);const index=admissionBindingRecord({material:m,subject,technicalReceiptSha256:technical,secondaryReceiptSha256:policyReceipt});
    check(await evidenceStore.retainBinding(index)===index.bindingSha256,fail);
   }
  }
  check(!signal.aborted,fail);checks.forEach((role,i)=>verifyReceipt(receipts[i],role,subject,keys[role],clock(),authorityPolicy));
  return proof;
 }
 // A timed-out adapter cannot acquire fresh capacity while it is still running.
 // Cancellation is cooperative; no claim that an arbitrary adapter is killed.
 async function run(kind,input){
  check(!active&&(input?.signal===undefined||input.signal instanceof AbortSignal),fail);
  const signal=AbortSignal.any([AbortSignal.timeout(deadlineMs),...(input.signal?[input.signal]:[])]);
  check(!signal.aborted,fail);active=true;
  let abort;
  const stopped=new Promise((_,reject)=>{abort=()=>reject(Object.assign(Error(fail),{code:fail}));signal.addEventListener('abort',abort,{once:true});});
  const pending=assessKind(kind,input,signal).finally(()=>{active=false;});
  try{return await Promise.race([pending,stopped]);}finally{signal.removeEventListener('abort',abort);}
 }
 async function prepareCurrentBindingFence(id,signal){
  check(authorityPolicy&&digest(id)&&!signal?.aborted&&isAuthorityBoundEvidenceStore(evidenceStore,authorityPolicy),fail);
  const index=await evidenceStore.read(id),expected=inspectAdmissionBindingRecord(index);check(index.bindingSha256===id,fail);
  const claims=[];for(const [i,receiptId] of [index.technicalReceiptSha256,index.secondaryReceiptSha256].entries()){
   check(!signal?.aborted,fail);const r=await evidenceStore.read(receiptId),s=strictJson(Buffer.from(r.statement,'base64'),16384,fail);
   check(r.receiptSha256===receiptId&&s.subjectSha256===expected.subjectSha256&&s.role===expected.roles[i],fail);
   claims.push({role:s.role,keySha256:hash(Buffer.from(r.keySpki,'base64')),validatorSha256:s.validatorSha256,issuedEpoch:s.issuedEpoch,expiresEpoch:s.expiresEpoch});
  }
  const fence=()=>{const now=clock();check(!signal?.aborted,fail);for(const claim of claims)authorityPolicy.assertCurrent(claim,now);return true;};
  fence();return fence;
 }
 async function assertCurrentBinding(id,signal){return (await prepareCurrentBindingFence(id,signal))();}
 const result=Object.freeze({createEvidenceBroker({repository,publicStore}={}){
  check(isProductionVerifiedAdmission(result)&&policy.schema==='erafield-publication-policy-profile/2',fail);
  return createWorkshopEvidenceBroker({repository,publicStore,evidenceStore,authorityPolicy});
 },createDistributionProofProvider({policy:distributionPolicy,requestReceipt}={}){
  check(isProductionVerifiedAdmission(result)&&policy.schema==='erafield-publication-policy-profile/2',fail);
  const provider=createWorkshopDistributionProofProvider({policy:distributionPolicy,requestReceipt,evidenceStore,authorityPolicy});
  check(isProductionWorkshopDistributionProofProvider(provider),fail);distributionOwners.set(provider,result);return provider;
 },assertCurrentBinding,prepareCurrentBindingFence,runtimeProfile:profile,paths:localPaths,policyProfile:policy,expectedPolicyProfileSha256,permanentHoldProfile:hold,assess:input=>run('workshop',input),assessCloud:input=>run('cloud',input)});
 admitted.set(result,evidenceStore);if(authorityPolicy&&clock===realClock&&isExternalAdmissionTransport(readEvidence,authorityPolicy)&&isDurableAdmissionEvidenceStore(evidenceStore))production.set(result,authorityPolicy);return result;
}
