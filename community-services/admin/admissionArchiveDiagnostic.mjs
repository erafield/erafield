// Independently executable technical prerequisite, NOT an issuer. No signing
// key, account provider, native game import, legal grant or positive predicates.
import {createHash} from 'node:crypto';
import {inspectScenarioPackagePublicationDependencies,inspectCloudSavePackagePresentation} from '../validation/zipEnvelope.mjs';
import {assertCloudReservationMatches} from '../validation/cloudSaveManifest.mjs';
import {encodeIssuerRequest,decodeIssuerRequest} from '../api/admissionIssuerWire.mjs';
import {check} from '../api/contentWriterContracts.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
export async function inspectAdmissionArchive(input){
 const x=decodeIssuerRequest(encodeIssuerRequest(input),input.role),{subject,bytes}=x;
 check(input.signal instanceof AbortSignal&&!input.signal.aborted,'ADMISSION_DIAGNOSTIC_CANCELLED');
 let technical;
 if(subject.kind==='workshop'){
  technical=await inspectScenarioPackagePublicationDependencies(bytes);
  const license=technical.publicationInventory?.license;
  check(license?.declarationSha256===subject.source.licenseDeclarationSha256&&license?.noticeSha256===subject.source.licenseNoticeSha256,'WORKSHOP_LICENSE_MISMATCH');
 }else{
  const inspected=await inspectCloudSavePackagePresentation(bytes),{presentation,...structure}=inspected.structure;technical={...inspected,structure};
  assertCloudReservationMatches(technical,subject.source);
  check(hash(JSON.stringify(technical))===subject.binding.technicalSha256,'CLOUD_TECHNICAL_BINDING_MISMATCH');
 }
 check(!input.signal.aborted,'ADMISSION_DIAGNOSTIC_CANCELLED');
 return Object.freeze({schema:'erafield-independent-archive-diagnostic/1',role:x.role,subjectSha256:x.subjectSha256,archiveSha256:technical.sha256,archiveBytes:technical.bytes,technicalSha256:hash(JSON.stringify(technical)),status:'partial',admissionAllowed:false,nativeImportVerified:false,rightsVerified:false,credentialExclusionVerified:false});
}
