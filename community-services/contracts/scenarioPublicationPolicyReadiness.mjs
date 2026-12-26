// Private policy-readiness boundary. Reviewed config is operator-pinned,
// never caller package metadata. A match is not legal rights verification,
// creator authorization, production admission or permission to publish.
import {createHash} from 'node:crypto';
import {inspectRuntimePublicationEvidence,inspectSupportedRuntimePublicationEvidence} from './runtimeMapDependencyEvidence.mjs';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]{64}$/.test(v);
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const defaultSlots=new Set(['cities','countries','regions','regionsGeojson','colors']);
const size=v=>Number.isSafeInteger(v)&&v>0&&v<=10_000_000_000;
const sorted=(rows,key)=>Object.freeze(rows.sort((a,b)=>{const x=key(a),y=key(b);return x<y?-1:x>y?1:0;}));
function unique(rows,key){const keys=rows.map(key);check(new Set(keys).size===keys.length,'DUPLICATE_PUBLICATION_POLICY_RULE');return sorted(rows,key);}
const licenseKey=x=>JSON.stringify([x.declarationSha256,x.noticeSha256]);
const sharedKey=x=>JSON.stringify([x.scope,x.slot,x.sha256,x.bytes,x.registryPolicySha256]);
export function normalizePublicationPolicyProfile(input){
 const dynamic=input?.schema==='erafield-publication-policy-profile/2';
 check(exact(input,['schema','status','runtimeProfileSha256','reviewEvidenceSha256',dynamic?'licenseFamilies':'licenses','sharedAssets','assetHolds'])&&(dynamic||input.schema==='erafield-publication-policy-profile/1')&&['blocked','reviewed-policy'].includes(input.status)&&digest(input.runtimeProfileSha256)&&digest(input.reviewEvidenceSha256),'INVALID_PUBLICATION_POLICY_PROFILE');
 const licenseRows=dynamic?input.licenseFamilies:input.licenses;
 check(Array.isArray(licenseRows)&&licenseRows.length<=32&&Array.isArray(input.sharedAssets)&&input.sharedAssets.length<=4096&&Array.isArray(input.assetHolds)&&input.assetHolds.length<=4096,'PUBLICATION_POLICY_LIMIT');
 const licenses=unique(licenseRows.map(x=>{
  if(dynamic){
   check(exact(x,['declaredId','declarationSha256','reviewEvidenceSha256'])&&typeof x.declaredId==='string'&&x.declaredId.length>0&&x.declaredId.length<=128&&[x.declarationSha256,x.reviewEvidenceSha256].every(digest),'INVALID_PUBLICATION_LICENSE_RULE');
   return Object.freeze({declaredId:x.declaredId,declarationSha256:x.declarationSha256,reviewEvidenceSha256:x.reviewEvidenceSha256});
  }
  check(exact(x,['declarationSha256','noticeSha256','reviewEvidenceSha256'])&&[x.declarationSha256,x.noticeSha256,x.reviewEvidenceSha256].every(digest),'INVALID_PUBLICATION_LICENSE_RULE');
  return Object.freeze({declarationSha256:x.declarationSha256,noticeSha256:x.noticeSha256,reviewEvidenceSha256:x.reviewEvidenceSha256});
 }),dynamic?x=>JSON.stringify([x.declaredId,x.declarationSha256]):licenseKey);
 const sharedAssets=unique(input.sharedAssets.map(x=>{
  check(exact(x,['scope','slot','sha256','bytes','registryPolicySha256','decision','reviewEvidenceSha256'])&&digest(x.sha256)&&size(x.bytes)&&digest(x.reviewEvidenceSha256)&&['allow','hold'].includes(x.decision),'INVALID_PUBLICATION_SHARED_RULE');
  check(x.scope==='runtime-default'?defaultSlots.has(x.slot)&&x.registryPolicySha256===null:x.scope==='registry-tiled'&&x.slot===null&&digest(x.registryPolicySha256),'INVALID_PUBLICATION_SHARED_RULE');
  return Object.freeze({scope:x.scope,slot:x.slot,sha256:x.sha256,bytes:x.bytes,registryPolicySha256:x.registryPolicySha256,decision:x.decision,reviewEvidenceSha256:x.reviewEvidenceSha256});
 }),sharedKey);
 const assetHolds=unique(input.assetHolds.map(x=>{
  check(exact(x,['sha256','reviewEvidenceSha256'])&&digest(x.sha256)&&digest(x.reviewEvidenceSha256),'INVALID_PUBLICATION_ASSET_HOLD');
  return Object.freeze({sha256:x.sha256,reviewEvidenceSha256:x.reviewEvidenceSha256});
 }),x=>x.sha256);
 const profile=Object.freeze({schema:input.schema,status:input.status,runtimeProfileSha256:input.runtimeProfileSha256,reviewEvidenceSha256:input.reviewEvidenceSha256,...(dynamic?{licenseFamilies:licenses}:{licenses}),sharedAssets,assetHolds});
 return Object.freeze({profile,policyProfileSha256:hash(profile)});
}
export async function inspectScenarioPublicationPolicyReadiness(input,db,runtimeProfile,paths,{policyProfile,expectedPolicyProfileSha256,localOptions}={}){
 return inspect(input,db,runtimeProfile,paths,{policyProfile,expectedPolicyProfileSha256,localOptions},false);
}
export async function inspectSupportedScenarioPublicationPolicyReadiness(input,runtimeProfile,paths,options){
 return inspect(input,null,runtimeProfile,paths,options,true);
}
async function inspect(input,db,runtimeProfile,paths,{policyProfile,expectedPolicyProfileSha256,localOptions}={},supportedOnly){
 const {profile,policyProfileSha256}=normalizePublicationPolicyProfile(policyProfile);
 check(digest(expectedPolicyProfileSha256)&&expectedPolicyProfileSha256===policyProfileSha256,'UNPINNED_PUBLICATION_POLICY_PROFILE');
 const technical=await (supportedOnly?inspectSupportedRuntimePublicationEvidence(input,runtimeProfile,paths,localOptions):inspectRuntimePublicationEvidence(input,db,runtimeProfile,paths,localOptions));
 check(profile.runtimeProfileSha256===technical.profileSha256,'PUBLICATION_RUNTIME_PROFILE_MISMATCH');
 const inventory=technical.publicationInventory;
 const holds=new Map(profile.assetHolds.map(x=>[x.sha256,x])),rules=new Map(profile.sharedAssets.map(x=>[sharedKey(x),x]));
 const dynamic=profile.schema==='erafield-publication-policy-profile/2';
 const license=dynamic?profile.licenseFamilies.find(x=>x.declaredId===inventory.license.declaredId&&x.declarationSha256===inventory.license.declarationSha256):profile.licenses.find(x=>licenseKey(x)===licenseKey(inventory.license));
 const shared=[];
 const assess=(target,verified,requirementSlot=null)=>{
  const hold=holds.get(target.sha256),rule=rules.get(sharedKey(target));
  const status=hold||rule?.decision==='hold'?'held':!verified?'bytes-unresolved':rule?.decision==='allow'?'matched-reviewed-rule':'review-required';
  shared.push(Object.freeze({...target,...(requirementSlot===null?{}:{requirementSlot}),status,reviewEvidenceSha256:hold?.reviewEvidenceSha256??rule?.reviewEvidenceSha256??null}));
 };
 for(const d of technical.defaults){
  if(d.rule==='absent-override')continue;
  // Even missing local bytes retain the pinned declared identity.
  const a=d.asset;
  assess({scope:'runtime-default',slot:d.slot,sha256:a.sha256,bytes:a.bytes,registryPolicySha256:null},a.status==='byte-match');
 }
 for(const t of technical.tiled){
  if(!t.registry){shared.push(Object.freeze({scope:'registry-tiled',slot:t.requirement.slot,status:'registry-unresolved'}));continue;}
  assess({scope:'registry-tiled',slot:null,sha256:t.registry.sha256,bytes:t.registry.bytes,registryPolicySha256:t.registry.policySha256},t.asset?.status==='byte-match',t.requirement.slot);
 }
 const containedHolds=[],seenHolds=new Set();
 for(const a of [...inventory.assets,...inventory.containedMedia]){
  const key=JSON.stringify([a.slot,a.sha256]);
  if(holds.has(a.sha256)&&!seenHolds.has(key)){seenHolds.add(key);containedHolds.push(Object.freeze({slot:a.slot,sha256:a.sha256,reviewEvidenceSha256:holds.get(a.sha256).reviewEvidenceSha256}));}
 }
 const policyPrerequisitesMatched=profile.status==='reviewed-policy'&&!!license&&shared.every(x=>x.status==='matched-reviewed-rule')&&containedHolds.length===0&&technical.unsupported.length===0&&inventory.unresolvedInspectedMedia===0;
 const narrowMapChecksPassed=technical.declaredReferencesByteChecked&&technical.allDeclaredMapContentChecked&&technical.regionIdentity.status==='compared';
 const readiness=Object.freeze({schema:'erafield-publication-policy-readiness/1',policyProfileSha256,policyProfileStatus:profile.status,packageSha256:technical.packageSha256,packageBytes:technical.packageBytes,
  runtimeProfileSha256:technical.profileSha256,technicalEvidenceSha256:technical.evidenceSha256,inventory,
  licenseStatus:license?(dynamic?'matched-reviewed-family-notice-assessment-required':'matched-reviewed-declaration'):'review-required',licenseReviewEvidenceSha256:license?.reviewEvidenceSha256??null,
  shared:Object.freeze(shared),containedHolds:Object.freeze(containedHolds),unsupported:technical.unsupported,
  policyPrerequisitesMatched,narrowMapChecksPassed,creatorAttestationVerified:false,fullTechnicalValidationVerified:false,rightsVerified:false,admissionAllowed:false,
  status:policyPrerequisitesMatched&&narrowMapChecksPassed?'creator-policy-assessment-required':'blocked'});
 return Object.freeze({...readiness,readinessSha256:hash(readiness)});
}
