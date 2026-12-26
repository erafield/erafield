// Production socket transport. The caller cannot inject a connector, endpoint,
// key or process launcher. Root owns the socket namespace; separate issuer
// provisioning, OS service identity and isolation require independent review.
import {lstat,realpath} from 'node:fs/promises';
import path from 'node:path';
import {check} from '../api/contentWriterContracts.mjs';
import {admissionRoles,isAdmissionAuthorityPolicy} from '../api/admissionAuthorityPolicy.mjs';
import {requestIssuerReceipt} from '../api/admissionIssuerWire.mjs';
const fail='ADMISSION_ISSUER_CUSTODY_FAILED',transports=new WeakMap();
export const isExternalAdmissionTransport=(v,policy)=>transports.has(v)&&transports.get(v)===policy;
async function socketIdentity(endpoint){
 for(let dir=path.dirname(endpoint);;dir=path.dirname(dir)){
  const s=await lstat(dir);
  check(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===0&&(s.mode&0o022)===0&&await realpath(dir)===dir,fail);
  if(path.dirname(dir)===dir)break;
 }
 const s=await lstat(endpoint);
 check(s.isSocket()&&!s.isSymbolicLink()&&s.uid===0&&s.nlink===1&&(s.mode&0o777)===0o660&&await realpath(endpoint)===endpoint,fail);
 return [s.dev,s.ino,s.uid,s.gid,s.mode,s.ctimeMs].join(':');
}
export async function createExternalAdmissionTransport(policy,{workshopOnly=false}={}){
 check(process.platform==='linux'&&typeof process.getuid==='function'&&process.getuid()!==0&&isAdmissionAuthorityPolicy(policy),fail);
 check(typeof workshopOnly==="boolean",fail);
 const roles=workshopOnly?admissionRoles.filter(r=>r.startsWith("workshop-")):admissionRoles;
 const identities=new Map();
 for(const role of roles)identities.set(role,await socketIdentity(policy.endpoints[role]));
 const read=async input=>{
  check(roles.includes(input?.role)&&input.signal instanceof AbortSignal&&!input.signal.aborted,fail);
  const endpoint=policy.endpoints[input.role],expected=identities.get(input.role);
  check(await socketIdentity(endpoint)===expected&&!input.signal.aborted,fail);
  const result=await requestIssuerReceipt(endpoint,input);
  check(await socketIdentity(endpoint)===expected&&!input.signal.aborted,fail);
  return result;
 };
 transports.set(read,policy);return Object.freeze(read);
}
