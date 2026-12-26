// Private, create-only signed receipt custody. No archive bytes, HTTP routes,
 // signing keys, automatic deletion or assertion of legal/semantic validity.
import {createHash,createPublicKey,verify,randomUUID} from 'node:crypto';
import {open,lstat,realpath,opendir,link,unlink} from 'node:fs/promises';
import path from 'node:path';
import {isAdmissionAuthorityPolicy} from '../api/admissionAuthorityPolicy.mjs';
import {inspectAdmissionBindingRecord} from '../api/admissionBinding.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {check,exact,digest} from '../api/contentWriterContracts.mjs';
import {openDurableObjectDirectory} from './durableObjectDirectory.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const fail='ADMISSION_EVIDENCE_CUSTODY_FAILED';
const maxRecord=1_400_000,active=new Set(),stores=new WeakMap(),authorityStores=new WeakMap();
const roles=Object.freeze({
 'workshop-technical':['fullTechnicalValidationVerified','nativeImportVerified'],
 'workshop-policy':['creatorAttestationVerified','rightsVerified'],
 'cloud-technical':['nativeProjectionVerified','nativeImportVerified'],
 'cloud-privacy':['credentialExclusionVerified']
});
const bound=(n,max)=>Number.isSafeInteger(n)&&n>=1&&n<=max;
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
const unchanged=(a,b)=>same(a,b)&&['size','mtimeMs','ctimeMs','mode','uid','gid'].every(k=>a[k]===b[k]);
const b64=(v,max)=>{
 check(typeof v==='string'&&v.length<=Math.ceil(max/3)*4&&v.length>0,fail);
 const b=Buffer.from(v,'base64');check(bound(b.length,max)&&b.toString('base64')===v,fail);return b;
};
export function admissionReceiptDigest({role,keySha256,statement,signature,evidenceSha256}){
 return hash(JSON.stringify({schema:'erafield-verified-admission-receipt/1',role,keySha256,statementSha256:hash(statement),signatureSha256:hash(signature),evidenceSha256}));
}
function decode(record){
 check(exact(record,['schema','receiptSha256','keySpki','statement','signature','evidence'])&&record.schema==='erafield-retained-admission-evidence/1'&&digest(record.receiptSha256),fail);
 const spki=b64(record.keySpki,128),statement=b64(record.statement,16384),signature=b64(record.signature,64),evidence=b64(record.evidence,1_000_000);
 check(signature.length===64,fail);
 const key=createPublicKey({key:spki,type:'spki',format:'der'});
 check(key.asymmetricKeyType==='ed25519'&&Buffer.from(key.export({type:'spki',format:'der'})).equals(spki)&&verify(null,statement,key,signature),fail);
 const s=strictJson(statement,16384,fail);
 check(exact(s,['schema','role','subjectSha256','validatorSha256','evidenceSha256','issuedEpoch','expiresEpoch','predicates'])&&s.schema==='erafield-independent-admission/1'&&Object.hasOwn(roles,s.role)&&[s.subjectSha256,s.validatorSha256,s.evidenceSha256].every(digest)&&s.evidenceSha256===hash(evidence),fail);
 check(Number.isSafeInteger(s.issuedEpoch)&&Number.isSafeInteger(s.expiresEpoch)&&s.issuedEpoch>0&&s.expiresEpoch>s.issuedEpoch&&s.expiresEpoch-s.issuedEpoch<=300&&exact(s.predicates,roles[s.role])&&roles[s.role].every(k=>s.predicates[k]===true),fail);
 check(record.receiptSha256===admissionReceiptDigest({role:s.role,keySha256:hash(spki),statement,signature,evidenceSha256:s.evidenceSha256}),fail);
 // Signature integrity only. Historical public-key authority is a separate
 // audited deployment pin; embedding a key here cannot establish authority.
 return {record,s};
}
// Independent read-side verification of exact retained receipt bytes. No store brand, signing or write capability.
export function verifyRetainedAdmissionReceipt(record,authorityPolicy,now=Math.floor(Date.now()/1000)){
 check(isAdmissionAuthorityPolicy(authorityPolicy),fail);
 const {s}=decode(record),status=authorityPolicy.historicalStatus({role:s.role,keySha256:hash(Buffer.from(record.keySpki,'base64')),validatorSha256:s.validatorSha256,issuedEpoch:s.issuedEpoch,expiresEpoch:s.expiresEpoch},now);
 check(status.historicallyAuthorized===true&&status.revoked===false&&s.issuedEpoch<=now,fail);
 return Object.freeze({role:s.role,subjectSha256:s.subjectSha256,evidenceSha256:s.evidenceSha256,evidence:Buffer.from(record.evidence,'base64'),status});
}
export function admissionEvidenceRecord({receiptSha256,keySpki,statement,signature,evidence}){
 for(const [b,max] of [[keySpki,128],[statement,16384],[signature,64],[evidence,1_000_000]])check(b instanceof Uint8Array&&bound(b.length,max),fail);
 const record=Object.freeze({schema:'erafield-retained-admission-evidence/1',receiptSha256,keySpki:Buffer.from(keySpki).toString('base64'),statement:Buffer.from(statement).toString('base64'),signature:Buffer.from(signature).toString('base64'),evidence:Buffer.from(evidence).toString('base64')});
 decode(record);return record;
}
export const isAdmissionEvidenceStore=v=>stores.has(v);
export const isDurableAdmissionEvidenceStore=v=>stores.get(v)===true;
export const isAuthorityBoundEvidenceStore=(v,policy)=>stores.has(v)&&authorityStores.has(v)&&authorityStores.get(v)===policy;
export async function createAdmissionEvidenceStore({root,maxBytes=500_000_000,maxRecords=1000,requirePrivateRoot=process.platform==='linux',authorityPolicy=null}={}){
 check((authorityPolicy===null||isAdmissionAuthorityPolicy(authorityPolicy))&&typeof root==='string'&&path.isAbsolute(root)&&path.normalize(root)===root&&bound(maxBytes,10_000_000_000)&&bound(maxRecords,10000)&&typeof requirePrivateRoot==='boolean'&&(!requirePrivateRoot||process.platform==='linux'),fail);
 const st=await lstat(root),canonical=await realpath(root),key=process.platform==='win32'?canonical.toLowerCase():canonical;
 check(st.isDirectory()&&!st.isSymbolicLink()&&path.relative(root,canonical)===''&&!active.has(key),fail);active.add(key);
 const names=new Set();let total=0,busy=false,closed=false,poisoned=false,dir=null;
 const regular=s=>s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&(!requirePrivateRoot||s.uid===process.getuid()&&(s.mode&0o077)===0);
 const filename=id=>{check(digest(id),fail);return id+'.json';};
 async function rootCheck(){if(dir)return dir.assertCurrent();const s=await lstat(root);check(s.isDirectory()&&!s.isSymbolicLink()&&same(st,s)&&path.relative(root,await realpath(root))==='',fail);}
 function verifyAuthority(record){const {s}=decode(record);return authorityPolicy?.historicalStatus({role:s.role,keySha256:hash(Buffer.from(record.keySpki,'base64')),validatorSha256:s.validatorSha256,issuedEpoch:s.issuedEpoch,expiresEpoch:s.expiresEpoch},Math.floor(Date.now()/1000));}
 async function read(name,{sync=false,receiptOnly=false,deferBindingReferences=false}={}){
  await rootCheck();const file=path.join(root,name),before=await lstat(file);
  check(regular(before)&&bound(before.size,maxRecord),fail);
  const h=await open(file,'r');
  try{
   const first=await h.stat();check(regular(first)&&unchanged(first,before),fail);
   const b=Buffer.alloc(first.size);let at=0;while(at<b.length){const x=await h.read(b,at,b.length-at,at);check(x.bytesRead>0,fail);at+=x.bytesRead;}
   const after=await h.stat(),atPath=await lstat(file);
   check(regular(after)&&regular(atPath)&&unchanged(first,after)&&unchanged(after,atPath),fail);
   const record=strictJson(b,maxRecord,fail);
   const binding=record?.schema==='erafield-retained-admission-binding/1';
   check(!receiptOnly||!binding,fail);
   if(binding){if(deferBindingReferences)inspectAdmissionBindingRecord(record);else await verifyBinding(record);}else verifyAuthority(record);
   check(filename(binding?record.bindingSha256:record.receiptSha256)===name&&Buffer.from(JSON.stringify(record)).equals(b),fail);
   if(sync&&dir){await h.sync();await dir.sync();}else await rootCheck();
   return {b,record:Object.freeze(record)};
  }finally{await h.close();}
 }
 async function verifyBinding(record){
  const expected=inspectAdmissionBindingRecord(record),ids=[record.technicalReceiptSha256,record.secondaryReceiptSha256],keys=[];
  for(const [i,id] of ids.entries()){const retained=await read(filename(id),{receiptOnly:true});const {s}=decode(retained.record);check(s.role===expected.roles[i]&&s.subjectSha256===expected.subjectSha256,fail);keys.push(retained.record.keySpki);}
  check(keys[0]!==keys[1],fail);
 }
 try{
  if(process.platform==='linux')dir=await openDurableObjectDirectory({root,rootStat:st,requirePrivateRoot});
  const entries=await opendir(root);
  for await(const entry of entries){
   check(names.size<maxRecords&&/^[a-f0-9]{64}\.json$/.test(entry.name),fail);
   const {b}=await read(entry.name);total+=b.length;check(total<=maxBytes,fail);names.add(entry.name);
  }
  await dir?.sync();
 }catch(e){await dir?.close().catch(()=>{});active.delete(key);throw e;}
 async function exclusive(run){
  check(!busy&&!closed&&!poisoned,fail);busy=true;
  try{await rootCheck();return await run();}finally{busy=false;}
 }
 function retainRecord(record,binding=false){
   // Snapshot and fully verify before any asynchronous filesystem work.
   const b=Buffer.from(JSON.stringify(record));check(bound(b.length,maxRecord),fail);
   const v=strictJson(b,maxRecord,fail);if(binding)inspectAdmissionBindingRecord(v);else verifyAuthority(v);const id=binding?v.bindingSha256:v.receiptSha256,name=filename(id);
   return exclusive(async()=>{
    if(binding){check(names.has(filename(v.technicalReceiptSha256))&&names.has(filename(v.secondaryReceiptSha256)),fail);await verifyBinding(v);}
    if(names.has(name)){const old=await read(name,{sync:true});check(old.b.equals(b),fail);return id;}
    check(names.size<maxRecords&&total+b.length<=maxBytes,fail);
    const tmp=path.join(root,'.stage-'+randomUUID()),dest=path.join(root,name);let h,created=false,linked=false;
    try{
     h=await open(tmp,'wx',0o600);created=true;await h.writeFile(b);await h.sync();await h.close();h=null;
     await rootCheck();await link(tmp,dest);linked=true;await unlink(tmp);created=false;await dir?.sync();
     const saved=await read(name);check(saved.b.equals(b),fail);names.add(name);total+=b.length;return id;
    }catch(e){if(linked||e.code==='EEXIST')poisoned=true;throw e;}
    finally{if(h)await h.close().catch(()=>{poisoned=true;});if(created)try{await unlink(tmp);await dir?.sync();}catch{poisoned=true;}}
   });
 }
 const api=Object.freeze({
  retain:record=>retainRecord(record),
  retainBinding:record=>retainRecord(record,true),
  read(id){const name=filename(id);return exclusive(async()=>{check(names.has(name),fail);return (await read(name)).record;});},
  // One bounded, exclusively owned snapshot; the broker may only request the
  // pair for a current canonical Workshop row. No generic digest lookup across IPC.
  readWorkshopPair(validationId,policyId){
   const namesFor=[filename(validationId),filename(policyId)];check(validationId!==policyId,fail);
   return exclusive(async()=>{
    const bindings=[];for(const name of namesFor){check(names.has(name),fail);bindings.push((await read(name,{deferBindingReferences:true})).record);}
    const [a,b]=bindings,va=inspectAdmissionBindingRecord(a),vb=inspectAdmissionBindingRecord(b);
    check(a.bindingSha256===validationId&&b.bindingSha256===policyId&&va.roles.join(',')==='workshop-technical,workshop-policy'&&va.subjectSha256===vb.subjectSha256&&a.subjectJson===b.subjectJson&&a.technicalReceiptSha256===b.technicalReceiptSha256&&a.secondaryReceiptSha256===b.secondaryReceiptSha256,fail);
    const receipts=[];for(const [i,id] of [a.technicalReceiptSha256,a.secondaryReceiptSha256].entries()){
     const name=filename(id);check(names.has(name),fail);const r=(await read(name,{receiptOnly:true})).record,v=verifyRetainedAdmissionReceipt(r,authorityPolicy);
     check(v.role===va.roles[i]&&v.subjectSha256===va.subjectSha256,fail);receipts.push(r);
    }
    check(receipts[0].keySpki!==receipts[1].keySpki,fail);await rootCheck();
    return Object.freeze({validation:a,policy:b,technicalReceipt:receipts[0],policyReceipt:receipts[1]});
   });
  },
  authorityStatus(id){const name=filename(id);return exclusive(async()=>{check(authorityPolicy!==null&&names.has(name),fail);return verifyAuthority((await read(name,{receiptOnly:true})).record);});},
  // Offline quiesced backup inventory; no bytes copied, deleted or restored.
  inventory(){return exclusive(async()=>{
   async function membership(){const found=[];const entries=await opendir(root);for await(const e of entries){check(found.length<maxRecords&&names.has(e.name),fail);found.push(e.name);}check(found.length===names.size,fail);return found.sort();}
   const listed=await membership(),rows=[];let bytes=0;
   for(const name of listed){const r=await read(name);bytes+=r.b.length;check(bytes<=maxBytes,fail);rows.push(Object.freeze({id:name.slice(0,-5),bytes:r.b.length,sha256:hash(r.b)}));}
   check(bytes===total&&JSON.stringify(await membership())===JSON.stringify(listed),fail);await rootCheck();
   return Object.freeze({schema:'erafield-admission-evidence-inventory/1',authorityPolicySha256:authorityPolicy?.sha256??null,records:rows.length,bytes,rows:Object.freeze(rows)});
  });},
  stats:()=>Object.freeze({records:names.size,bytes:total,closed,poisoned,durable:!!dir&&requirePrivateRoot}),
  async close(){check(!busy,fail);if(!closed){closed=true;stores.delete(api);authorityStores.delete(api);try{await dir?.close();}finally{active.delete(key);}}}
 });
 stores.set(api,!!dir&&requirePrivateRoot);if(authorityPolicy)authorityStores.set(api,authorityPolicy);return api;
}
