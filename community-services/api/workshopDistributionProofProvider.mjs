// Server-side projection from canonical current-public rows and the exact
// retained independent publication receipts. No private evidence in the
// public envelope; no signing key or issuer authority in the API process.
import {createHash} from 'node:crypto';
import {check,exact,digest,uuid,size} from './contentWriterContracts.mjs';
import {verifyWorkshopEvidencePair,isWorkshopEvidenceReader,workshopEvidenceTarget} from './workshopCurrentEvidence.mjs';
import {isExternalWorkshopDistributionTransport} from '../deploy/externalWorkshopDistributionTransport.mjs';
import {isDurableAdmissionEvidenceStore,isAuthorityBoundEvidenceStore} from '../contracts/admissionEvidenceStore.mjs';
import {workshopDistributionSubject,workshopDistributionSubjectDigest,encodeWorkshopDistributionProof,isWorkshopDistributionPolicy} from './workshopDistributionAdmission.mjs';
const fail='WORKSHOP_DISTRIBUTION_UNVERIFIED';
const require=v=>check(v,fail);
const hash=v=>createHash('sha256').update(v).digest('hex');
const roles=['workshop-technical','workshop-policy'];
const providers=new WeakMap();
const keys=['scenarioId','versionId','sha256','bytes','ownerId','profileSha256','planSha256','validationSha256','policySha256'];
const same=(a,b)=>keys.every(k=>a?.[k]===b?.[k]);
export const sameWorkshopDistributionRecord=(a,b)=>exact(a,keys)&&exact(b,keys)&&same(a,b);
export const isWorkshopDistributionProofProvider=v=>providers.has(v);
export const isProductionWorkshopDistributionProofProvider=v=>providers.get(v)?.production===true;
// Exact record is obtained under existing public scenario/dependency lock.
// Both retained bindings are independently inspected and must resolve to
// the same subject and independent receipt pair.
export async function projectWorkshopDistributionSubject(record,{evidenceStore=null,evidenceReader=null,authorityPolicy,signal}={}){
 record=workshopEvidenceTarget(record);
 require(signal instanceof AbortSignal&&!signal.aborted&&(evidenceReader===null?isAuthorityBoundEvidenceStore(evidenceStore,authorityPolicy):evidenceStore===null&&isWorkshopEvidenceReader(evidenceReader,authorityPolicy)));
 const v=evidenceReader===null?verifyWorkshopEvidencePair(record,await evidenceStore.readWorkshopPair(record.validationSha256,record.policySha256),authorityPolicy):await evidenceReader.readPair(record,signal);
 require(!signal.aborted);
 return workshopDistributionSubjectFromEvidence(record,v);
}
export function workshopDistributionSubjectFromEvidence(record,v){
 record=workshopEvidenceTarget(record);const s=v.subject;
 return workshopDistributionSubject({
  schema:'erafield-workshop-distribution-subject/1',scenarioId:record.scenarioId,versionId:record.versionId,packageSha256:record.sha256,packageBytes:record.bytes,
  creatorBindingSha256:hash(JSON.stringify({schema:'erafield-public-creator-binding/1',scenarioId:record.scenarioId,ownerId:record.ownerId,nativeSourceId:s.binding.nativeSourceId,submissionEvidenceSha256:s.source.submissionEvidenceSha256})),
  licenseDeclarationSha256:s.source.licenseDeclarationSha256,licenseNoticeSha256:s.source.licenseNoticeSha256,runtimeProfileSha256:record.profileSha256,dependencyPlanSha256:record.planSha256,readinessSha256:s.binding.readinessSha256,
  validationBindingSha256:record.validationSha256,policyBindingSha256:record.policySha256,technicalReceiptSha256:v.technicalReceiptSha256,policyReceiptSha256:v.policyReceiptSha256
 });
}
// A single bounded flight, no release of capacity while an issuer ignores
// cancellation. External issuer adapters must independently resolve current
// state and make their own role-specific decision; these functions do not sign.
export function createWorkshopDistributionProofProvider({policy,evidenceStore,authorityPolicy,requestReceipt}={}){
 require(isWorkshopDistributionPolicy(policy)&&isAuthorityBoundEvidenceStore(evidenceStore,authorityPolicy)&&typeof requestReceipt==='function');
 let busy=false;
 const verify=(proof,record,nonce)=>policy.verifyProof(proof,{scenarioId:record.scenarioId,versionId:record.versionId,packageSha256:record.sha256,packageBytes:record.bytes,nonce});
 async function issue(record,nonce,signal){
  require(!busy&&digest(nonce)&&signal instanceof AbortSignal&&!signal.aborted);busy=true;
  const scoped=AbortSignal.any([signal,AbortSignal.timeout(6000)]);
  try{
   const snapshot=Object.freeze({...record}),subject=await projectWorkshopDistributionSubject(snapshot,{evidenceStore,authorityPolicy,signal:scoped});
   require(!scoped.aborted);
   // All settled before releasing this flight, even if one lane rejects early.
   const settled=await Promise.allSettled(roles.map(role=>Promise.resolve().then(()=>requestReceipt(Object.freeze({schema:'erafield-workshop-distribution-request/1',role,subject,nonce,policySha256:policy.sha256}),scoped))));
   require(!scoped.aborted&&settled.every(r=>r.status==='fulfilled'));
   const receipts=Object.fromEntries(roles.map((role,i)=>[role,settled[i].value]));
   const proof=encodeWorkshopDistributionProof(subject,receipts);
   require(workshopDistributionSubjectDigest(verify(proof,snapshot,nonce).subject)===workshopDistributionSubjectDigest(subject));
   // Re-read original authority after the external awaits.
   const fresh=await projectWorkshopDistributionSubject(snapshot,{evidenceStore,authorityPolicy,signal:scoped});
   require(!scoped.aborted&&workshopDistributionSubjectDigest(fresh)===workshopDistributionSubjectDigest(subject));
   verify(proof,snapshot,nonce);
   return proof;
  }finally{busy=false;}
 }
 const result=Object.freeze({issue,verify});providers.set(result,{production:isDurableAdmissionEvidenceStore(evidenceStore)&&isExternalWorkshopDistributionTransport(requestReceipt,policy)});return result;
}
