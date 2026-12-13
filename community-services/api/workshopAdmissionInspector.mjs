// Real technical/policy prerequisite inspection plus independently supplied
// trusted admission assessment. Partial validators cannot authorize publication.
// No production assessor is installed by this module; no client-supplied proof.
import {createHash} from 'node:crypto';
import {normalizeRuntimeDefaultProfile,inspectRuntimeDependencyPlan} from '../contracts/runtimeDefaultProfile.mjs';
import {normalizePublicationPolicyProfile,inspectScenarioPublicationPolicyReadiness} from '../contracts/scenarioPublicationPolicyReadiness.mjs';
import {check,exact,digest,workshopAttempt} from './contentWriterContracts.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
const jsonHash=v=>hash(JSON.stringify(v));
const permanentHoldSha='f61de6e5e3e5821196a96a03094f044d625aaa3000f68f317cfca1e0961e0cf4';
const proofKeys=['schema','ownerId','reservationId','scenarioId','versionId','nativeSourceId','packageSha256','packageBytes','readinessSha256','planSha256','validationEvidenceSha256','policyEvidenceSha256','creatorAttestationVerified','fullTechnicalValidationVerified','rightsVerified','nativeImportVerified'];
const sharedPlan=plan=>[
 ...plan.defaults.filter(d=>d.rule!=='absent-override').map(d=>({scope:'runtime-default',slot:d.slot,sha256:d.asset.sha256,bytes:d.asset.bytes,registryPolicySha256:null})),
 ...plan.tiled.map(t=>({scope:'registry-tiled',slot:null,sha256:t.registry.sha256,bytes:t.registry.bytes,registryPolicySha256:t.registry.policySha256,requirementSlot:t.requirement.slot}))
];
const admitted=new WeakSet();
export const isWorkshopAdmissionInspector=v=>typeof v==='function'&&admitted.has(v);
export function createWorkshopAdmissionInspector({db,runtimeProfile,paths,policyProfile,expectedPolicyProfileSha256,permanentHoldProfile,assess}={}){
 check(typeof db?.query==='function'&&paths instanceof Map&&typeof assess==='function','INVALID_WORKSHOP_ADMISSION_CONFIG');
 const {profile,profileSha256}=normalizeRuntimeDefaultProfile(runtimeProfile);
 const policy=normalizePublicationPolicyProfile(policyProfile);
 const held=normalizePublicationPolicyProfile(permanentHoldProfile);
 check(policy.policyProfileSha256===expectedPolicyProfileSha256&&policy.profile.runtimeProfileSha256===profileSha256&&held.policyProfileSha256===permanentHoldSha&&held.profile.status==='blocked','WORKSHOP_POLICY_PIN_MISMATCH');
 const localPaths=new Map(paths),heldDigests=new Set(held.profile.assetHolds.map(x=>x.sha256));
 const inspect=async function(reservation,input){
  const r=workshopAttempt(reservation,reservation?.ownerId);
  check(input instanceof Uint8Array&&input.byteLength===r.bytes,'PACKAGE_IDENTITY_MISMATCH');
  const bytes=Buffer.from(input);check(hash(bytes)===r.sha256,'PACKAGE_IDENTITY_MISMATCH');
  const readiness=await inspectScenarioPublicationPolicyReadiness(bytes,db,profile,localPaths,{policyProfile:policy.profile,expectedPolicyProfileSha256});
  check(readiness.packageSha256===r.sha256&&readiness.packageBytes===r.bytes&&readiness.runtimeProfileSha256===profileSha256,'PACKAGE_IDENTITY_MISMATCH');
  check(readiness.inventory.license.declarationSha256===r.licenseDeclarationSha256&&readiness.inventory.license.noticeSha256===r.licenseNoticeSha256,'WORKSHOP_LICENSE_MISMATCH');
  check(![...readiness.shared,...readiness.inventory.assets,...readiness.inventory.containedMedia].some(x=>heldDigests.has(x.sha256)),'WORKSHOP_ASSET_HELD');
  check(readiness.status==='creator-policy-assessment-required'&&readiness.policyPrerequisitesMatched===true&&readiness.narrowMapChecksPassed===true,'PUBLICATION_POLICY_BLOCKED');
  const plan=await inspectRuntimeDependencyPlan(bytes,db,profile,localPaths);
  check(plan.declaredReferencesByteChecked===true&&plan.packageSha256===r.sha256&&plan.packageBytes===r.bytes&&plan.profileSha256===profileSha256&&JSON.stringify(sharedPlan(plan))===JSON.stringify(readiness.shared.map(({status,reviewEvidenceSha256,...x})=>x)),'PUBLICATION_DEPENDENCY_CHANGED');
  const {planSha256,...planBody}=plan,{readinessSha256,...readinessBody}=readiness;
  const planText=JSON.stringify(planBody);
  check(digest(planSha256)&&hash(planText)===planSha256&&digest(readinessSha256)&&jsonHash(readinessBody)===readinessSha256,'INVALID_CONTENT_EVIDENCE');
  const binding=Object.freeze({ownerId:r.ownerId,reservationId:r.reservationId,scenarioId:r.scenarioId,versionId:r.versionId,nativeSourceId:r.nativeSourceId,packageSha256:r.sha256,packageBytes:r.bytes,readinessSha256,planSha256});
  // Separate trusted assessor: neither partial readiness nor native creator
  // declaration constitutes rights or semantic import proof. No fallback.
  const p=await assess(Object.freeze({reservation:r,bytes:Buffer.from(bytes),readiness,plan,binding}));
  check(exact(p,proofKeys)&&p.schema==='erafield-workshop-admission-assessment/1'&&Object.keys(binding).every(k=>p[k]===binding[k])&&[p.validationEvidenceSha256,p.policyEvidenceSha256].every(digest)&&[p.creatorAttestationVerified,p.fullTechnicalValidationVerified,p.rightsVerified,p.nativeImportVerified].every(v=>v===true),'WORKSHOP_ADMISSION_UNVERIFIED');
  const proof=Object.freeze(Object.fromEntries(proofKeys.map(k=>[k,p[k]])));
  // Exact immutable submitted identity, technical plan and reviewed assessment
  // are bound together. These hashes are not self-authenticating rights grants.
  const source={requestId:r.requestId,profileId:r.profileId,localScenarioId:r.localScenarioId,nativeSourceId:r.nativeSourceId,reviewId:r.reviewId,localProjectionSha256:r.localProjectionSha256,licenseDeclarationSha256:r.licenseDeclarationSha256,licenseNoticeSha256:r.licenseNoticeSha256,submissionEvidenceSha256:r.submissionEvidenceSha256,expectedVersionId:r.expectedVersionId,title:r.title,categories:r.categories,tags:r.tags};
  return Object.freeze({profileSha256,planSha256,planText,validationSha256:jsonHash({schema:'erafield-workshop-validation-binding/1',source,binding,proof}),policySha256:jsonHash({schema:'erafield-workshop-policy-binding/1',source,binding,policyProfileSha256:expectedPolicyProfileSha256,proof})});
 };
 admitted.add(inspect);return Object.freeze(inspect);
}
