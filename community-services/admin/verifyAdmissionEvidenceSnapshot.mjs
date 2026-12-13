// Offline verification against an independently retained inventory pin.
// Never copy/replace the current service root, delete evidence or certify SQL
// consistency. The caller must quiesce the service and use a separate restore.
import {createHash} from 'node:crypto';
import {isAdmissionEvidenceStore} from '../contracts/admissionEvidenceStore.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {check,exact,digest} from '../api/contentWriterContracts.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex'),fail='ADMISSION_BACKUP_UNVERIFIED',limit=2500000;
export async function captureAdmissionEvidenceInventory(store){
 check(isAdmissionEvidenceStore(store),fail);
 const inventory=await store.inventory(),bytes=Buffer.from(JSON.stringify(inventory));
 check(bytes.length>0&&bytes.length<=limit,fail);
 return Object.freeze({bytes,sha256:hash(bytes),records:inventory.records,totalBytes:inventory.bytes});
}
export async function verifyAdmissionEvidenceSnapshot(store,input,expectedSha256){
 check(isAdmissionEvidenceStore(store)&&input instanceof Uint8Array&&input.length>0&&input.length<=limit&&digest(expectedSha256),fail);
 const bytes=Buffer.from(input);check(hash(bytes)===expectedSha256,fail);
 const v=strictJson(bytes,limit,fail);
 check(exact(v,['schema','authorityPolicySha256','records','bytes','rows'])&&v.schema==='erafield-admission-evidence-inventory/1'&&Buffer.from(JSON.stringify(v)).equals(bytes),fail);
 const observed=await captureAdmissionEvidenceInventory(store);
 check(observed.sha256===expectedSha256&&observed.bytes.equals(bytes),fail);
 return Object.freeze({schema:'erafield-admission-evidence-snapshot-verification/1',inventorySha256:expectedSha256,records:observed.records,bytes:observed.totalBytes,exactInventoryVerified:true,sqlConsistencyVerified:false,productionRestoreAuthorized:false});
}
