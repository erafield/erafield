// Compact public distribution proof. The keys/policy are native-pinned,
// never supplied by catalogue, response, renderer or creator. No signer.
import {createHash,createPublicKey,verify,randomBytes} from 'node:crypto';
import {exact,uuid,digest,size,check} from './contentWriterContracts.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
const fail='WORKSHOP_DISTRIBUTION_UNVERIFIED';
const require=v=>check(v,fail);
const hash=v=>createHash('sha256').update(v).digest('hex');
const roles=Object.freeze(['workshop-technical','workshop-policy']);
export const workshopProofHeader='x-erafield-workshop-proof';
export const workshopNonceHeader='x-erafield-workshop-nonce';
export const workshopProofLimit=6144;
export const workshopNonce=()=>randomBytes(32).toString('hex');
const epoch=v=>Number.isSafeInteger(v)&&v>0;
const fields=['schema','scenarioId','versionId','packageSha256','packageBytes','creatorBindingSha256','licenseDeclarationSha256','licenseNoticeSha256','runtimeProfileSha256','dependencyPlanSha256','readinessSha256','validationBindingSha256','policyBindingSha256','technicalReceiptSha256','policyReceiptSha256'];
const digests=fields.filter(k=>k.endsWith('Sha256'));
const claimKeys=['schema','role','subjectSha256','nonce','policySha256','validatorSha256','reviewEvidenceSha256','issuedEpoch','expiresEpoch','predicates'];
const predicates=Object.freeze({'workshop-technical':['originalTechnicalEvidenceVerified','exactArchiveAndDependenciesVerified','currentVersionVerified'],'workshop-policy':['originalPolicyEvidenceVerified','creatorRightsCurrent','licenseCurrent','revocationClear','currentVersionVerified']});
const b64=(s,max)=>{require(typeof s==='string'&&s.length>0&&s.length<=Math.ceil(max/3)*4);const b=Buffer.from(s,'base64url');require(b.length>0&&b.length<=max&&b.toString('base64url')===s);return b;};
const pick=(v,k)=>Object.fromEntries(k.map(x=>[x,v[x]]));
export function workshopDistributionSubject(v){
 require(exact(v,fields)&&v.schema==='erafield-workshop-distribution-subject/1'&&[v.scenarioId,v.versionId].every(uuid)&&size(v.packageBytes)&&digests.every(k=>digest(v[k]))&&v.validationBindingSha256!==v.policyBindingSha256&&v.technicalReceiptSha256!==v.policyReceiptSha256);
 return Object.freeze(pick(v,fields));
}
export function workshopDistributionSubjectDigest(v){return hash(JSON.stringify(workshopDistributionSubject(v)));}
// Native immutable policy pin binds only public keys, validator versions and
// their authorized windows. Rotation/revocation requires a new reviewed pin.
// Fresh nonce-bound statements also require online independent current checks.
const policies=new WeakSet();
export const isWorkshopDistributionPolicy=v=>policies.has(v);
export function parseWorkshopDistributionPolicy(bytes,expectedSha256){
 require(bytes instanceof Uint8Array&&bytes.length<=16384&&digest(expectedSha256)&&hash(bytes)===expectedSha256);
 const p=strictJson(bytes,16384,fail);
 require(exact(p,['schema','authorities'])&&p.schema==='erafield-workshop-distribution-policy/1'&&exact(p.authorities,roles));
 const keys=new Map();
 for(const role of roles){
  const r=p.authorities[role];
  require(exact(r,['spkiPem','keySha256','validatorSha256','notBefore','notAfter'])&&typeof r.spkiPem==='string'&&r.spkiPem.length<=1024&&digest(r.keySha256)&&digest(r.validatorSha256)&&epoch(r.notBefore)&&epoch(r.notAfter)&&r.notBefore<r.notAfter);
  const k=createPublicKey(r.spkiPem);
  require(k.asymmetricKeyType==='ed25519'&&k.export({format:'pem',type:'spki'})===r.spkiPem&&hash(k.export({format:'der',type:'spki'}))===r.keySha256);
  keys.set(role,{...r,key:k});
 }
 require(keys.get(roles[0]).keySha256!==keys.get(roles[1]).keySha256);
 function issuerValidator(role,now){const k=keys.get(role);require(k&&epoch(now)&&now>=k.notBefore&&now+60<=k.notAfter);return k.validatorSha256;}
 function verifyIssuerReceipt(r,role,subjectSha256,nonce,now=Math.floor(Date.now()/1000)){
   const key=keys.get(role);require(key&&epoch(now)&&digest(subjectSha256)&&digest(nonce));
   require(exact(r,['statement','signature']));
   const statement=b64(r.statement,1024),signature=b64(r.signature,64);
   require(signature.length===64&&verify(null,statement,key.key,signature));
   const s=strictJson(statement,1024,fail);
   require(exact(s,claimKeys)&&s.schema==='erafield-workshop-distribution-statement/1'&&s.role===role&&s.subjectSha256===subjectSha256&&s.nonce===nonce&&s.policySha256===expectedSha256&&s.validatorSha256===key.validatorSha256&&digest(s.reviewEvidenceSha256)&&exact(s.predicates,predicates[role])&&predicates[role].every(k=>s.predicates[k]===true)&&epoch(s.issuedEpoch)&&epoch(s.expiresEpoch)&&s.issuedEpoch>=key.notBefore&&s.expiresEpoch<=key.notAfter&&s.issuedEpoch<=now&&now<s.expiresEpoch&&s.expiresEpoch-s.issuedEpoch<=120);
   return Object.freeze({expiresEpoch:s.expiresEpoch});
 }
 function verifyProof(encoded,{scenarioId,versionId,packageSha256,packageBytes,nonce},now=Math.floor(Date.now()/1000)){
  require(epoch(now)&&digest(nonce)&&typeof encoded==='string'&&encoded.length<=workshopProofLimit);
  const data=b64(encoded,4608),v=strictJson(data,4608,fail);
  require(exact(v,['schema','subject','receipts'])&&v.schema==='erafield-workshop-distribution-proof/1'&&exact(v.receipts,roles));
  const subject=workshopDistributionSubject(v.subject);
  require(subject.scenarioId===scenarioId&&subject.versionId===versionId&&subject.packageSha256===packageSha256&&subject.packageBytes===packageBytes);
  const subjectSha256=workshopDistributionSubjectDigest(subject);
  let expires=Number.MAX_SAFE_INTEGER;
  for(const role of roles){
   const s=verifyIssuerReceipt(v.receipts[role],role,subjectSha256,nonce,now);
   expires=Math.min(expires,s.expiresEpoch);
  }
  return Object.freeze({subject,proofSha256:hash(data),expiresEpoch:expires});
 }
 const api=Object.freeze({sha256:expectedSha256,verifyProof,issuerValidator,verifyIssuerReceipt});policies.add(api);return api;
}
// Public encoding only; no signing or assertion of admission.
export function encodeWorkshopDistributionProof(subject,receipts){
 const b=Buffer.from(JSON.stringify({schema:'erafield-workshop-distribution-proof/1',subject:workshopDistributionSubject(subject),receipts}));
 const value=b.toString('base64url');require(value.length<=workshopProofLimit);return value;
}

// Native owner must independently verify actual dependency bytes/profile and
// recheck current selection/cancellation at its commit boundary. This checks
// exact archive/notice/declaration binding, not permission to load by itself.
export function verifyWorkshopArchiveAdmission(policy,admission,receipt,license,noticeBytes){
 require(isWorkshopDistributionPolicy(policy)&&admission&&noticeBytes instanceof Uint8Array&&noticeBytes.length>0&&noticeBytes.length<=65536&&license&&typeof license==='object'&&!Array.isArray(license));
 const verified=policy.verifyProof(admission.proof,{scenarioId:receipt.scenarioId,versionId:receipt.versionId,packageSha256:receipt.sha256??receipt.packageSha256,packageBytes:receipt.packageBytes,nonce:admission.nonce});
 require(verified.subject.licenseDeclarationSha256===hash(JSON.stringify(license))&&verified.subject.licenseNoticeSha256===hash(noticeBytes));
 return verified;
}
