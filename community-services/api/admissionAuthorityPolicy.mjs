// Independently reviewed, byte-pinned authority history. A receipt's embedded
// key cannot establish authority. Historical validity is not current admission.
import {createHash,createPublicKey} from 'node:crypto';
import path from 'node:path';
import {check,exact,digest} from './contentWriterContracts.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
export const admissionRoles=Object.freeze(['workshop-technical','workshop-policy','cloud-technical','cloud-privacy']);
const hash=b=>createHash('sha256').update(b).digest('hex');
const fail='ADMISSION_AUTHORITY_UNVERIFIED',policies=new WeakSet();
const epoch=v=>Number.isSafeInteger(v)&&v>0;
const socketPath=v=>typeof v==='string'&&Buffer.byteLength(v)<=100&&/^\/run\/erafield-issuers\/[a-z][a-z0-9-]*\.sock$/.test(v)&&path.posix.normalize(v)===v;
export const isAdmissionAuthorityPolicy=v=>policies.has(v);
export function parseAdmissionAuthorityPolicy(bytes,expectedSha256){
 check(bytes instanceof Uint8Array&&bytes.length>0&&bytes.length<=131072&&digest(expectedSha256),fail);
 const b=Buffer.from(bytes);check(hash(b)===expectedSha256,fail);
 const v=strictJson(b,131072,fail);
 check(exact(v,['schema','authorities','active','endpoints'])&&v.schema==='erafield-admission-authority-policy/1'&&Array.isArray(v.authorities)&&v.authorities.length>=4&&v.authorities.length<=128&&exact(v.active,admissionRoles)&&exact(v.endpoints,admissionRoles),fail);
 const rows=new Map();
 for(const x of v.authorities){
  check(exact(x,['role','spkiPem','sha256','validatorSha256','notBefore','notAfter','revokedAt'])&&admissionRoles.includes(x.role)&&typeof x.spkiPem==='string'&&x.spkiPem.length<=1024&&digest(x.sha256)&&digest(x.validatorSha256)&&epoch(x.notBefore)&&epoch(x.notAfter)&&x.notAfter>x.notBefore&&(x.revokedAt===null||epoch(x.revokedAt)&&x.revokedAt>=x.notBefore&&x.revokedAt<=x.notAfter)&&!rows.has(x.sha256),fail);
  const k=createPublicKey(x.spkiPem);check(k.asymmetricKeyType==='ed25519'&&k.export({type:'spki',format:'pem'})===x.spkiPem&&hash(k.export({type:'spki',format:'der'}))===x.sha256,fail);
  rows.set(x.sha256,Object.freeze({...x}));
 }
 const active=Object.freeze({...v.active}),endpoints=Object.freeze({...v.endpoints});
 check(admissionRoles.every(role=>digest(active[role])&&rows.get(active[role])?.role===role&&socketPath(endpoints[role]))&&new Set(Object.values(endpoints)).size===4,fail);
 function historical({role,keySha256,validatorSha256,issuedEpoch,expiresEpoch}){
  const r=rows.get(keySha256);
  check(r&&r.role===role&&r.validatorSha256===validatorSha256&&epoch(issuedEpoch)&&epoch(expiresEpoch)&&issuedEpoch>=r.notBefore&&expiresEpoch>issuedEpoch&&expiresEpoch<=r.notAfter&&expiresEpoch-issuedEpoch<=300&&(r.revokedAt===null||issuedEpoch<r.revokedAt),fail);
  return r;
 }
 function current(role,now){
  check(admissionRoles.includes(role)&&epoch(now),fail);const r=rows.get(active[role]);
  check(now>=r.notBefore&&now<r.notAfter&&(r.revokedAt===null||now<r.revokedAt),fail);return r;
 }
 const result=Object.freeze({sha256:expectedSha256,endpoints,
  activeAuthorities(now){return Object.freeze(Object.fromEntries(admissionRoles.map(role=>{const r=current(role,now);return [role,Object.freeze({spkiPem:r.spkiPem,sha256:r.sha256,validatorSha256:r.validatorSha256})];})));},
  assertCurrent(claim,now){const r=historical(claim),a=current(claim.role,now);check(r===a&&claim.issuedEpoch<=now&&now<claim.expiresEpoch&&(r.revokedAt===null||claim.expiresEpoch<=r.revokedAt),fail);},
  historicalStatus(claim,now){check(epoch(now),fail);const r=historical(claim);return Object.freeze({historicallyAuthorized:true,current:active[r.role]===r.sha256&&now>=r.notBefore&&now<r.notAfter&&now<claim.expiresEpoch&&now>=claim.issuedEpoch&&(r.revokedAt===null||now<r.revokedAt&&claim.expiresEpoch<=r.revokedAt),revoked:r.revokedAt!==null&&now>=r.revokedAt,policySha256:expectedSha256});}
 });
 policies.add(result);return result;
}
