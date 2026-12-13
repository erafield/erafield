// Exact existing SQL admission digest preimages. No new admission authority.
// Shared by verifier custody and writer; retain the exact bytes before SQL commit.
import {createHash} from 'node:crypto';
import {exact,check,digest,workshopKeys,cloudKeys} from './contentWriterContracts.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
const json=v=>JSON.stringify(v);
const pick=(v,k)=>Object.fromEntries(k.map(x=>[x,v[x]]));
const fail='ADMISSION_BINDING_UNVERIFIED';
const wSource=['requestId','profileId','localScenarioId','nativeSourceId','reviewId','localProjectionSha256','licenseDeclarationSha256','licenseNoticeSha256','submissionEvidenceSha256','expectedVersionId','title','categories','tags'];
const wBinding=['ownerId','reservationId','scenarioId','versionId','nativeSourceId','packageSha256','packageBytes','readinessSha256','planSha256'];
const cBinding=['ownerId','campaignId','revisionId','requestId','saveSha256','saveBytes','technicalSha256'];
const cIdentity=[...cloudKeys,'ownerId','revisionId','expiresAt'];
const wPred=['creatorAttestationVerified','fullTechnicalValidationVerified','rightsVerified','nativeImportVerified'];
const cPred=['nativeProjectionVerified','credentialExclusionVerified','nativeImportVerified'];
export const cloudReceiptPairDigest=(technical,privacy)=>hash(json({technical,privacy}));
export function workshopBindingMaterial(r,binding,proof,policyProfileSha256){
 const source=pick(r,wSource);
 return {
  validation:{schema:'erafield-workshop-validation-binding/1',source,binding,proof},
  policy:{schema:'erafield-workshop-policy-binding/1',source,binding,policyProfileSha256,proof}
 };
}
export function cloudBindingMaterial(r,technical,proof){
 return {schema:'erafield-cloud-validation-binding/1',binding:pick(r,cIdentity),technical,proof};
}
const same=(a,b)=>json(a)===json(b);
const bounded=(s,max)=>typeof s==='string'&&Buffer.byteLength(s)>0&&Buffer.byteLength(s)<=max;
export function admissionBindingRecord({material,subject,technicalReceiptSha256,secondaryReceiptSha256}){
 const bindingJson=json(material),subjectJson=json(subject);
 const r=Object.freeze({schema:'erafield-retained-admission-binding/1',bindingSha256:hash(bindingJson),bindingJson,subjectJson,technicalReceiptSha256,secondaryReceiptSha256});
 inspectAdmissionBindingRecord(r);return r;
}
// No raw content or signer key here. The exact subject is tied to both
// independently verified retained statements by the custody layer.
export function inspectAdmissionBindingRecord(r){
 check(exact(r,['schema','bindingSha256','bindingJson','subjectJson','technicalReceiptSha256','secondaryReceiptSha256'])&&r.schema==='erafield-retained-admission-binding/1'&&[r.bindingSha256,r.technicalReceiptSha256,r.secondaryReceiptSha256].every(digest)&&r.technicalReceiptSha256!==r.secondaryReceiptSha256&&bounded(r.bindingJson,262144)&&bounded(r.subjectJson,32768)&&hash(r.bindingJson)===r.bindingSha256,fail);
 const m=strictJson(Buffer.from(r.bindingJson),262144,fail),s=strictJson(Buffer.from(r.subjectJson),32768,fail);
 check(json(m)===r.bindingJson&&json(s)===r.subjectJson&&exact(s,['schema','kind','binding','source'])&&s.schema==='erafield-admission-subject/1'&&['workshop','cloud'].includes(s.kind),fail);
 const workshop=s.kind==='workshop',bindingKeys=workshop?wBinding:cBinding,pred=workshop?wPred:cPred;
 check(exact(s.binding,bindingKeys)&&exact(s.source,workshop?workshopKeys:cloudKeys),fail);
 const proof={schema:workshop?'erafield-workshop-admission-assessment/1':'erafield-cloud-admission-assessment/1',...pick(s.binding,bindingKeys),validationEvidenceSha256:workshop?r.technicalReceiptSha256:cloudReceiptPairDigest(r.technicalReceiptSha256,r.secondaryReceiptSha256),...(workshop?{policyEvidenceSha256:r.secondaryReceiptSha256}:{}),...Object.fromEntries(pred.map(k=>[k,true]))};
 if(workshop){
  check(s.source.scenarioId===s.binding.scenarioId&&s.source.nativeSourceId===s.binding.nativeSourceId&&s.source.sha256===s.binding.packageSha256&&s.source.bytes===s.binding.packageBytes,fail);
  const x=workshopBindingMaterial(s.source,pick(s.binding,wBinding),proof,m.policyProfileSha256);
  check(m.schema==='erafield-workshop-validation-binding/1'?same(m,x.validation):m.schema==='erafield-workshop-policy-binding/1'&&digest(m.policyProfileSha256)&&same(m,x.policy),fail);
 }else{
  check(m.schema==='erafield-cloud-validation-binding/1'&&exact(m.binding,cIdentity)&&Number.isSafeInteger(m.binding.expiresAt)&&m.binding.expiresAt>0&&['campaignId','requestId','saveSha256','saveBytes'].every(k=>s.source[k]===s.binding[k])&&m.technical&&hash(json(m.technical))===s.binding.technicalSha256,fail);
  const x=cloudBindingMaterial({...s.source,ownerId:s.binding.ownerId,revisionId:s.binding.revisionId,expiresAt:m.binding.expiresAt},m.technical,proof);
  check(same(m,x),fail);
 }
 return Object.freeze({subjectSha256:hash(r.subjectJson),roles:workshop?['workshop-technical','workshop-policy']:['cloud-technical','cloud-privacy']});
}
