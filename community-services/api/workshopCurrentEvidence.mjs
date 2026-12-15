// Read-only current Workshop evidence exchange. The actual owner retains its
// exclusive root. The independent consumer verifies both signatures, exact
// subject and historical authority under its own pin; no broker assertion of
// technical or legal truth is sufficient.
import {createHash,randomBytes} from 'node:crypto';
import {check,exact,digest,uuid,size} from './contentWriterContracts.mjs';
import {inspectAdmissionBindingRecord} from './admissionBinding.mjs';
import {verifyRetainedAdmissionReceipt,isAuthorityBoundEvidenceStore} from '../contracts/admissionEvidenceStore.mjs';
import {isAdmissionAuthorityPolicy} from './admissionAuthorityPolicy.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
const fail='WORKSHOP_CURRENT_EVIDENCE_UNAVAILABLE',require=v=>check(v,fail);
const hash=v=>createHash('sha256').update(v).digest('hex');
const keys=['scenarioId','versionId','sha256','bytes','ownerId','profileSha256','planSha256','validationSha256','policySha256'];
const readers=new WeakMap();
export const isWorkshopEvidenceReader=(v,p)=>readers.has(v)&&readers.get(v)===p;
export function workshopEvidenceTarget(record){
 require(exact(record,keys)&&[record.scenarioId,record.versionId,record.ownerId].every(uuid)&&size(record.bytes)&&[record.sha256,record.profileSha256,record.planSha256,record.validationSha256,record.policySha256].every(digest)&&record.validationSha256!==record.policySha256);
 return Object.freeze(Object.fromEntries(keys.map(k=>[k,record[k]])));
}
const same=(a,b)=>{try{return JSON.stringify(workshopEvidenceTarget(a))===JSON.stringify(workshopEvidenceTarget(b));}catch{return false;}};
export function verifyWorkshopEvidencePair(record,pair,authorityPolicy){
 record=workshopEvidenceTarget(record);
 require(exact(pair,['validation','policy','technicalReceipt','policyReceipt']));
 const {validation:a,policy:b,technicalReceipt:t,policyReceipt:p}=pair,va=inspectAdmissionBindingRecord(a),vb=inspectAdmissionBindingRecord(b);
 require(a.bindingSha256===record.validationSha256&&b.bindingSha256===record.policySha256&&va.subjectSha256===vb.subjectSha256&&a.subjectJson===b.subjectJson&&a.technicalReceiptSha256===b.technicalReceiptSha256&&a.secondaryReceiptSha256===b.secondaryReceiptSha256&&t.receiptSha256===a.technicalReceiptSha256&&p.receiptSha256===a.secondaryReceiptSha256&&t.keySpki!==p.keySpki);
 const v=verifyRetainedAdmissionReceipt(t,authorityPolicy),w=verifyRetainedAdmissionReceipt(p,authorityPolicy);
 require(v.role==='workshop-technical'&&w.role==='workshop-policy'&&v.subjectSha256===va.subjectSha256&&w.subjectSha256===va.subjectSha256);
 const validation=strictJson(Buffer.from(a.bindingJson),262144,fail),policy=strictJson(Buffer.from(b.bindingJson),262144,fail),s=strictJson(Buffer.from(a.subjectJson),32768,fail);
 require(validation.schema==='erafield-workshop-validation-binding/1'&&policy.schema==='erafield-workshop-policy-binding/1'&&s.kind==='workshop'&&s.binding.ownerId===record.ownerId&&s.binding.scenarioId===record.scenarioId&&s.binding.versionId===record.versionId&&s.binding.packageSha256===record.sha256&&s.binding.packageBytes===record.bytes&&s.binding.planSha256===record.planSha256&&uuid(s.binding.nativeSourceId)&&[s.binding.readinessSha256,s.source.licenseDeclarationSha256,s.source.licenseNoticeSha256,s.source.submissionEvidenceSha256,policy.policyProfileSha256].every(digest)&&s.source.scenarioId===record.scenarioId&&s.source.sha256===record.sha256&&s.source.bytes===record.bytes);
 return Object.freeze({record,subject:s,policyProfileSha256:policy.policyProfileSha256,technicalReceiptSha256:t.receiptSha256,policyReceiptSha256:p.receiptSha256,technicalEvidence:v.evidence,policyEvidence:w.evidence});
}
// Same authoritative storage owners; canonical row re-resolved under existing
// lock. Request never selects an arbitrary digest, path, owner, or cloud record.
export function createWorkshopEvidenceBroker({repository,evidenceStore,authorityPolicy,publicStore}={}){
 require(typeof repository?.withScenario==='function'&&isAuthorityBoundEvidenceStore(evidenceStore,authorityPolicy)&&typeof publicStore?.readScenario==='function');
 let admitted=0,tail=Promise.resolve();
 return async function read(input,signal){
  require(admitted<2&&exact(input,['schema','scenarioId','versionId','nonce','operation'])&&input.schema==='erafield-workshop-evidence-read/1'&&[input.scenarioId,input.versionId].every(uuid)&&digest(input.nonce)&&['evidence','archive'].includes(input.operation)&&signal instanceof AbortSignal&&!signal.aborted);input=Object.freeze({...input});admitted++;const before=tail;let release;tail=new Promise(r=>release=r);
  try{await before;require(!signal.aborted);return await repository.withScenario(input.scenarioId,input.versionId,async raw=>{
   const record=workshopEvidenceTarget(raw);require(!signal.aborted&&record.scenarioId===input.scenarioId&&record.versionId===input.versionId);
   if(input.operation==='archive'){
    const a=await publicStore.readScenario(record);require(!signal.aborted&&a.bytes instanceof Uint8Array&&a.bytes.length===record.bytes&&hash(a.bytes)===record.sha256);
    return {record,nonce:input.nonce,operation:'archive',archive:Buffer.from(a.bytes)};
   }
   const pair=await evidenceStore.readWorkshopPair(record.validationSha256,record.policySha256);
   verifyWorkshopEvidencePair(record,pair,authorityPolicy);require(!signal.aborted);
   return {record,nonce:input.nonce,operation:'evidence',pair};
  });}finally{admitted--;release();}
 };
}
// Independently pinned consumer. Transport must be a dedicated private lane;
// freshness of visibility is independently fenced by the issuer repository.
export function createWorkshopEvidenceReader({authorityPolicy,request}={}){
 require(isAdmissionAuthorityPolicy(authorityPolicy)&&typeof request==='function');let busy=false;
 async function read(record,signal,operation){
  record=workshopEvidenceTarget(record);require(!busy&&signal instanceof AbortSignal&&!signal.aborted);busy=true;
  try{
   const nonce=randomBytes(32).toString('hex');
   const r=await request(Object.freeze({schema:'erafield-workshop-evidence-read/1',scenarioId:record.scenarioId,versionId:record.versionId,nonce,operation}),signal);
   require(!signal.aborted&&r?.nonce===nonce&&r.operation===operation&&same(r.record,record));
   if(operation==='archive'){require(exact(r,['record','nonce','operation','archive'])&&r.archive instanceof Uint8Array&&r.archive.length===record.bytes&&hash(r.archive)===record.sha256);return Buffer.from(r.archive);}
   require(exact(r,['record','nonce','operation','pair']));return verifyWorkshopEvidencePair(record,r.pair,authorityPolicy);
  }finally{busy=false;}
 }
 const reader=Object.freeze({readPair:(r,s)=>read(r,s,'evidence'),readArchive:(r,s)=>read(r,s,'archive')});readers.set(reader,authorityPolicy);return reader;
}
