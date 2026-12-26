// Production compact distribution issuer transport. Fixed root-owned socket
// paths, no arbitrary endpoint, credentials, signing key, or network fallback.
import {lstat,realpath} from 'node:fs/promises';
import path from 'node:path';
import {check} from '../api/contentWriterContracts.mjs';
import {isWorkshopDistributionPolicy} from '../api/workshopDistributionAdmission.mjs';
import {requestWorkshopDistributionReceipt} from '../api/workshopDistributionIssuerWire.mjs';
const fail='WORKSHOP_DISTRIBUTION_ISSUER_CUSTODY_FAILED',transports=new WeakMap();
const endpoints=Object.freeze({'workshop-technical':'/run/erafield-distribution-issuers/technical.sock','workshop-policy':'/run/erafield-distribution-issuers/policy.sock'});
export const isExternalWorkshopDistributionTransport=(v,policy)=>transports.get(v)===policy&&transports.has(v);
async function socketIdentity(endpoint){
 for(let dir=path.dirname(endpoint);;dir=path.dirname(dir)){
  const s=await lstat(dir);check(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===0&&(s.mode&0o022)===0&&await realpath(dir)===dir,fail);
  if(path.dirname(dir)===dir)break;
 }
 const s=await lstat(endpoint);check(s.isSocket()&&!s.isSymbolicLink()&&s.uid===0&&s.nlink===1&&(s.mode&0o777)===0o660&&await realpath(endpoint)===endpoint,fail);
 return [s.dev,s.ino,s.uid,s.gid,s.mode,s.ctimeMs].join(':');
}
export async function createExternalWorkshopDistributionTransport(policy){
 check(process.platform==='linux'&&typeof process.getuid==='function'&&process.getuid()!==0&&isWorkshopDistributionPolicy(policy),fail);
 const identities=new Map();for(const [role,endpoint] of Object.entries(endpoints))identities.set(role,await socketIdentity(endpoint));
 const read=async(input,signal)=>{
  check(input&&Object.hasOwn(endpoints,input.role)&&input.policySha256===policy.sha256&&signal instanceof AbortSignal&&!signal.aborted,fail);
  const endpoint=endpoints[input.role],expected=identities.get(input.role);
  check(await socketIdentity(endpoint)===expected&&!signal.aborted,fail);
  const result=await requestWorkshopDistributionReceipt(endpoint,input,signal);
  check(await socketIdentity(endpoint)===expected&&!signal.aborted,fail);return result;
 };
 transports.set(read,policy);return Object.freeze(read);
}
