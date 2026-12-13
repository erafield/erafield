// Declarative reviewed profiles only. No dynamic module import or caller
// executable code. File/ancestor custody and raw byte pin checked at startup.
import path from 'node:path';
import {createHash} from 'node:crypto';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {exact,check,digest} from '../api/contentWriterContracts.mjs';
import {normalizeRuntimeDefaultProfile} from '../contracts/runtimeDefaultProfile.mjs';
import {normalizePublicationPolicyProfile} from '../contracts/scenarioPublicationPolicyReadiness.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex'),fail='ADMISSION_PROFILE_UNVERIFIED';
const permanentHoldSha='f61de6e5e3e5821196a96a03094f044d625aaa3000f68f317cfca1e0961e0cf4';
export function parseAdmissionProfiles(input,expectedSha256,{excludedRoots=[]}={}){
 check(input instanceof Uint8Array&&input.length>0&&input.length<=4_000_000&&digest(expectedSha256),fail);
 const b=Buffer.from(input);check(hash(b)===expectedSha256,fail);
 const v=strictJson(b,4_000_000,fail);
 check(exact(v,['schema','runtimeProfile','policyProfile','expectedPolicyProfileSha256','permanentHoldProfile','paths'])&&v.schema==='erafield-admission-profiles/1'&&Array.isArray(v.paths)&&v.paths.length<=4096&&Array.isArray(excludedRoots)&&excludedRoots.every(x=>typeof x==='string'&&path.isAbsolute(x)&&path.normalize(x)===x),fail);
 const runtime=normalizeRuntimeDefaultProfile(v.runtimeProfile),policy=normalizePublicationPolicyProfile(v.policyProfile),hold=normalizePublicationPolicyProfile(v.permanentHoldProfile);
 check(policy.policyProfileSha256===v.expectedPolicyProfileSha256&&policy.profile.runtimeProfileSha256===runtime.profileSha256&&hold.policyProfileSha256===permanentHoldSha&&hold.profile.status==='blocked',fail);
 const paths=new Map();
 for(const x of v.paths){
  check(exact(x,['sha256','path'])&&digest(x.sha256)&&typeof x.path==='string'&&x.path.length<=1024&&path.isAbsolute(x.path)&&path.normalize(x.path)===x.path&&!x.path.includes('\0')&&!paths.has(x.sha256),fail);
  check(excludedRoots.every(root=>{const relative=path.relative(root,x.path);return relative!==''&&(path.isAbsolute(relative)||relative==='..'||relative.startsWith('..'+path.sep));}),fail);
  paths.set(x.sha256,x.path);
 }
 return Object.freeze({runtimeProfile:runtime.profile,policyProfile:policy.profile,expectedPolicyProfileSha256:policy.policyProfileSha256,permanentHoldProfile:hold.profile,paths});
}
