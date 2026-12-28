// Trusted single-owner filesystem storage candidate. Not an HTTP API, an
// admission authority, a deletion worker or a distributed object store.
// The operator must supply distinct, empty/private, exclusively owned roots.
import {open,lstat,realpath,opendir,link,unlink} from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {inspectFlagPng} from '../validation/flagPng.mjs';
import {inspectPortableUpload} from '../validation/portableUpload.mjs';
import {inspectScenarioPackageJsonContent,inspectCloudSavePackage} from '../validation/zipEnvelope.mjs';
import {inspectOrdinaryWorkshopFile} from '../validation/ordinaryWorkshopFile.mjs';
import {assertCloudReservationMatches} from '../validation/cloudSaveManifest.mjs';
import {openDurableObjectDirectory} from './durableObjectDirectory.mjs';
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]{64}$/.test(v);
const size=(n,max)=>Number.isSafeInteger(n)&&n>=1&&n<=max;
const hash=b=>createHash('sha256').update(b).digest('hex');
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
const idPattern='[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const publicName=new RegExp('^(?:scenario-'+idPattern+'-'+idPattern+'\\.zip|flag-[a-f0-9]{64}\\.png)$');
const privateName=new RegExp('^save-'+idPattern+'-'+idPattern+'-'+idPattern+'\\.zip$');
const activeRoots=new Set();
export async function createFilesystemObjectStore({root,kind,maxBytes=500_000_000,maxObjects=1000,portableSaves=false,now=Date.now,requirePrivateRoot=false,ordinaryWorkshop=false}={}){
 check(typeof root==='string'&&path.isAbsolute(root)&&path.normalize(root)===root&&['public','private'].includes(kind)&&size(maxBytes,10_000_000_000)&&size(maxObjects,10000)&&typeof now==='function'&&typeof ordinaryWorkshop==='boolean'&&(!ordinaryWorkshop||kind==='public')&&typeof requirePrivateRoot==='boolean'&&(!requirePrivateRoot||process.platform==='linux'),'INVALID_OBJECT_STORE_CONFIG');
 // Do not create or adopt a root automatically. Reject junctions/symlinked ancestors.
 const canonical=await realpath(root),rootStat=await lstat(root);
 check(path.relative(root,canonical)===''&&rootStat.isDirectory()&&!rootStat.isSymbolicLink(),'INVALID_OBJECT_STORE_ROOT');
 const key=process.platform==='win32'?canonical.toLowerCase():canonical;
 check(!activeRoots.has(key),'OBJECT_STORE_ALREADY_OPEN');activeRoots.add(key);
 const namePattern=kind==='public'?publicName:privateName;
 let busy=false,closed=false,poisoned=false,retained=0,objects=0,directory=null;
 const regular=s=>s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&(!requirePrivateRoot||s.uid===process.getuid()&&(s.mode&0o077)===0);
 const names=new Set();
 try{
  if(process.platform==='linux')directory=await openDurableObjectDirectory({root,rootStat,requirePrivateRoot});
  // Stream directory inventory bounded by the configured count. A leftover
  // staging file or unknown entry requires operator reconciliation, not GC.
  const dir=await opendir(root);
  for await(const entry of dir){
   check(objects<maxObjects,'OBJECT_STORE_CAPACITY');
   const name=entry.name;
   check(!/[\x00-\x20\x7f]/.test(name)&&namePattern.test(name),'OBJECT_STORE_RECONCILIATION_REQUIRED');
   const stat=await lstat(path.join(root,name));
   check(regular(stat)&&size(stat.size,name.startsWith('flag-')?2_000_000:50_000_000),'OBJECT_STORE_RECONCILIATION_REQUIRED');
   retained+=stat.size;objects++;names.add(name);
   check(retained<=maxBytes,'OBJECT_STORE_CAPACITY');
  }
  if(directory)await directory.sync();
 }catch(e){await directory?.close().catch(()=>{});activeRoots.delete(key);throw e;}
 async function assertRoot(){
  if(directory){await directory.assertCurrent();return;}
  const stat=await lstat(root);
  check(stat.isDirectory()&&!stat.isSymbolicLink()&&same(stat,rootStat)&&path.relative(root,await realpath(root))==='','OBJECT_STORE_ROOT_CHANGED');
 }
 async function exclusive(run){
  check(!closed&&!poisoned,'OBJECT_STORE_CLOSED');check(!busy,'OBJECT_STORE_BUSY');busy=true;
  try{await assertRoot();return await run();}finally{busy=false;}
 }
 function expectation(name,sha256,bytes,max){
  check(namePattern.test(name)&&digest(sha256)&&size(bytes,max),'INVALID_OBJECT_EXPECTATION');
  return {name,sha256,bytes,max};
 }
 const scenario=m=>{check(kind==='public'&&uuid(m?.scenarioId)&&uuid(m.versionId),'INVALID_OBJECT_ID');return expectation('scenario-'+m.scenarioId+'-'+m.versionId+'.zip',m.sha256,m.bytes,50_000_000);};
 const flag=m=>{check(kind==='public'&&digest(m?.sha256)&&m.mediaType==='image/png','INVALID_OBJECT_ID');return expectation('flag-'+m.sha256+'.png',m.sha256,m.bytes,2_000_000);};
 const revision=m=>{check(kind==='private'&&[m?.ownerId,m?.campaignId,m?.revisionId].every(uuid),'INVALID_OBJECT_ID');return expectation('save-'+m.ownerId+'-'+m.campaignId+'-'+m.revisionId+'.zip',m.saveSha256,m.saveBytes,50_000_000);};
 const receipt=e=>Object.freeze({schema:'erafield-filesystem-object/1',kind,objectName:e.name,sha256:e.sha256,bytes:e.bytes,storageVerified:true,admissionVerified:false});
 async function read(e,durableReplay=false){
  const file=path.join(root,e.name);
  check(names.has(e.name),'OBJECT_UNAVAILABLE');
  const before=await lstat(file);
  check(regular(before)&&before.size===e.bytes,'OBJECT_BINDING_MISMATCH');
  const h=await open(file,'r');
  try{
   const first=await h.stat();check(regular(first)&&same(before,first)&&first.size===e.bytes,'OBJECT_BINDING_MISMATCH');
   const b=Buffer.alloc(e.bytes);let offset=0;
   while(offset<b.length){const {bytesRead}=await h.read(b,offset,b.length-offset,offset);check(bytesRead>0,'OBJECT_INTEGRITY_FAILURE');offset+=bytesRead;}
   const after=await h.stat(),atPath=await lstat(file);
   check(regular(after)&&regular(atPath)&&same(first,after)&&same(after,atPath)&&after.size===e.bytes&&first.mtimeMs===after.mtimeMs&&first.ctimeMs===after.ctimeMs&&after.mtimeMs===atPath.mtimeMs&&after.ctimeMs===atPath.ctimeMs&&atPath.size===e.bytes&&hash(b)===e.sha256,'OBJECT_INTEGRITY_FAILURE');
   if(durableReplay&&directory){try{await h.sync();await directory.sync();}catch(e){poisoned=true;throw e;}}
   else if(directory)await directory.assertCurrent();
   return {bytes:b,receipt:receipt(e)};
  }finally{await h.close();}
 }
 async function commit(e,b){
  if(names.has(e.name)){
   const r=await read(e,true);check(r.bytes.equals(b),'OBJECT_BINDING_CONFLICT');return r.receipt;
  }
  check(objects<maxObjects&&retained+b.length<=maxBytes,'OBJECT_STORE_CAPACITY');
  const tmp=path.join(root,'.stage-'+randomUUID()),dest=path.join(root,e.name);
  let file=null,created=false,linked=false;
  try{
   await assertRoot();file=await open(tmp,'wx',0o600);created=true;
   await file.writeFile(b);await file.sync();await file.close();file=null;
   // Same filesystem hard-link is create-only. Never rename over a target.
   await assertRoot();await link(tmp,dest);linked=true;
   await unlink(tmp);created=false;
   // File bytes were synced before link; persist the final directory entry
   // and staging-name removal before a receipt can reach SQL finalization.
   if(directory)await directory.sync();
   names.add(e.name);objects++;retained+=b.length;
   return (await read(e)).receipt;
  }catch(e){
   // Ambiguous or unexpected existing destination must be reconciled before reuse.
   if(linked||e.code==='EEXIST')poisoned=true;
   throw e;
  }finally{
   if(file)await file.close().catch(()=>{poisoned=true;});
   if(created){try{await unlink(tmp);if(directory)await directory.sync();}catch{poisoned=true;}}
  }
 }
 function snapshot(input,e){
  check(input instanceof Uint8Array&&input.byteLength===e.bytes,'OBJECT_BINDING_MISMATCH');
  const b=Buffer.from(input);check(hash(b)===e.sha256,'OBJECT_BINDING_MISMATCH');return b;
 }
 function currentExpiry(m){const t=now();check(Number.isSafeInteger(t)&&Number.isSafeInteger(m.expiresAt)&&m.expiresAt>t,'RESERVATION_EXPIRED');}
 const api={
  async close(){check(!busy,'OBJECT_STORE_BUSY');if(!closed){closed=true;await directory?.close();activeRoots.delete(key);}},
  stats:()=>Object.freeze({objects,bytes:retained,closed,poisoned}),
  stageScenario(m,input){
   const e=scenario(m),b=snapshot(input,e);
   return exclusive(async()=>{const technical=ordinaryWorkshop?await inspectOrdinaryWorkshopFile(b,m.mediaType):await inspectScenarioPackageJsonContent(b);return {receipt:await commit(e,b),technical};});
  },
  readScenario(m){const e=scenario(m);return exclusive(()=>read(e));},
  stageFlag(m,input){
   const e=flag(m),b=snapshot(input,e),{widthPx,heightPx}=m;
   return exclusive(async()=>{const technical=inspectFlagPng(b);check(technical.widthPx===widthPx&&technical.heightPx===heightPx,'OBJECT_BINDING_MISMATCH');return {receipt:await commit(e,b),technical};});
  },
  readFlag(m){const e=flag(m),{widthPx,heightPx}=m;return exclusive(async()=>{const r=await read(e),t=inspectFlagPng(r.bytes);check(t.widthPx===widthPx&&t.heightPx===heightPx,'OBJECT_BINDING_MISMATCH');return r;});},
  stagePortable(m,input){
   const reservation={...m},e=revision(reservation),b=snapshot(input,e);
   return exclusive(async()=>{
    currentExpiry(reservation);
    const verified=await inspectPortableUpload(b);
    check(verified.sha256===e.sha256&&verified.bytes===e.bytes&&verified.manifest.campaignId===reservation.campaignId&&
      verified.manifest.baseRevisionId===reservation.baseRevisionId,'CLOUD_RESERVATION_MISMATCH');
    currentExpiry(reservation);
    return commit(e,b);
   });
  },
  stageRevision(m,input){
   // Snapshot the trusted reservation before awaiting validation.
   const reservation={...m},e=revision(reservation),b=snapshot(input,e);
   return exclusive(async()=>{currentExpiry(reservation);const technical=await inspectCloudSavePackage(b);assertCloudReservationMatches(technical,reservation);currentExpiry(reservation);return {receipt:await commit(e,b),technical};});
  },
  readRevision(m){const e=revision(m);return exclusive(()=>read(e));}
 };
 // No cross-namespace methods exposed to the caller.
 return Object.freeze(kind==='public'?{close:api.close,stats:api.stats,stageScenario:api.stageScenario,readScenario:api.readScenario,stageFlag:api.stageFlag,readFlag:api.readFlag}:{close:api.close,stats:api.stats,stageRevision:api.stageRevision,...(portableSaves?{stagePortable:api.stagePortable}:{}),readRevision:api.readRevision});
}
