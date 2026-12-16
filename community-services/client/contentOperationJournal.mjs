// Trusted local, append-only content operation journal. No session secrets,
// ambient network, save overwrite or publication authority. Exclusive host root.
import {open,lstat,realpath,opendir,link,unlink} from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {exact,uuid,digest,workshopMetadata,cloudMetadata,check} from '../api/contentWriterContracts.mjs';
import {ordinaryMetadata,WORKSHOP_ARTWORK_RESERVE_LIMIT} from '../api/ordinaryWorkshopContracts.mjs';
import {inspectOrdinaryWorkshopFile} from '../validation/ordinaryWorkshopFile.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {inspectScenarioPackageJsonContent,inspectCloudSavePackage} from '../validation/zipEnvelope.mjs';
import {assertCloudReservationMatches} from '../validation/cloudSaveManifest.mjs';
import {projectContentReceipt} from './contentWriterClient.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
const regular=s=>s.isFile()&&!s.isSymbolicLink()&&s.nlink===1;
const verify=(v,code='CONTENT_JOURNAL_INTEGRITY')=>check(v,code);
const roots=new Set(),idPattern='[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const namePattern=new RegExp('^('+idPattern+')\\.(intent|[0-9]{4}\\.event)$');
const intentName=id=>id+'.intent';
const eventName=(id,n)=>id+'.'+String(n).padStart(4,'0')+'.event';
const maxEvents=128,maxHeader=16384,maxCoverHeader=WORKSHOP_ARTWORK_RESERVE_LIMIT+1024,maxEvent=8192;
const operations=['reserve','upload','reconcile'];
const phases=['reserved','committed','unavailable','not_found','rejected','session_invalid','session_changed','sign_in_required','account_incomplete','invalid_input','reserve_required','reconciliation_required','outcome_unknown','busy'];
const receiptPhases=['reserved','committed','unavailable'];
const normalized=(kind,m)=>kind==='workshop'?(Object.hasOwn(m??{},'mediaType')?ordinaryMetadata(m):workshopMetadata(m)):cloudMetadata(m);
const expected=(kind,m)=>kind==='workshop'?{bytes:m.bytes,sha256:m.sha256}:{bytes:m.saveBytes,sha256:m.saveSha256};
function localContext(v,kind,m){
 verify(exact(v,['schema','profileId','localId','captureReviewSha256','outboundReviewSha256'])&&v.schema==='erafield-local-content-source/1'&&uuid(v.profileId)&&typeof v.localId==='string'&&v.localId.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v.localId)&&!/[^a-z0-9-]/.test(v.localId)&&digest(v.captureReviewSha256)&&digest(v.outboundReviewSha256)&&(kind==='cloud'||v.profileId===m.profileId&&v.localId===m.localScenarioId),'INVALID_CONTENT_LOCAL_SOURCE');
 return Object.freeze({schema:v.schema,profileId:v.profileId,localId:v.localId,captureReviewSha256:v.captureReviewSha256,outboundReviewSha256:v.outboundReviewSha256});
}
function header(v,id){
 const linked=v?.schema==='erafield-content-intent/2';
 verify(exact(v,linked?['schema','kind','ownerId','metadata','localSource']:['schema','kind','ownerId','metadata'])&&(linked||v.schema==='erafield-content-intent/1')&&['workshop','cloud'].includes(v.kind)&&uuid(v.ownerId)&&!(linked&&v.kind==='workshop'&&Object.hasOwn(v.metadata??{},'mediaType')));
 const m=normalized(v.kind,v.metadata);
 verify(m.requestId===id&&JSON.stringify(m)===JSON.stringify(v.metadata));
 return Object.freeze({...v,metadata:m,...(linked?{localSource:localContext(v.localSource,v.kind,m)}:{})});
}
const customHeader=h=>h.kind==="workshop"&&Object.hasOwn(h.metadata,"mediaType")&&Object.hasOwn(h.metadata,"coverBase64");
function decode(b,id,ordinaryWorkshop){
 verify(b.length>4);const n=b.readUInt32BE(0);
 const cap=ordinaryWorkshop?maxCoverHeader:maxHeader;verify(n>0&&n<=cap&&4+n<b.length);
 const h=header(strictJson(b.subarray(4,4+n),cap,'JOURNAL_HEADER_LIMIT'),id),bytes=b.subarray(4+n),e=expected(h.kind,h.metadata);
 verify((ordinaryWorkshop&&customHeader(h)||!customHeader(h)&&n<=maxHeader)&&bytes.length===e.bytes&&hash(bytes)===e.sha256);
 return {header:h,bytes};
}
function initial(digest){return {sequence:0,digest,pending:null,last:null,receipt:null,terminal:false,committed:false};}
function mayBegin(s,op){
 if(op==='reconcile')return true;
 if(s.terminal||s.pending)return false;
 if(op==='reserve')return !s.last||s.last.op==='reconcile'&&['reserved','not_found'].includes(s.last.phase);
 return s.last?.op==='reserve'&&s.last.phase==='reserved';
}
function advance(s,e,h,digest){
 verify(exact(e,['schema','sequence','previousSha256','op','phase','receipt'])&&e.schema==='erafield-content-operation/1'&&
  e.sequence===s.sequence+1&&e.sequence<=maxEvents&&e.previousSha256===s.digest&&operations.includes(e.op));
 const next={...s,sequence:e.sequence,digest};
 if(e.phase==='begin'){
  verify(e.receipt===null&&mayBegin(s,e.op),'CONTENT_RECONCILIATION_REQUIRED');
  next.pending=e.op;return next;
 }
 verify(s.pending===e.op&&phases.includes(e.phase));
 if(e.receipt!==null){
  verify(receiptPhases.includes(e.phase)&&e.receipt.phase===e.phase);
  const r=projectContentReceipt(e.receipt,h.kind,h.metadata,s.receipt);
  verify(!(s.committed&&r.phase==='reserved')&&!(s.terminal&&r.phase==='reserved'));
  if(h.kind==='cloud'&&s.receipt?.outcome!=null)verify(r.outcome===s.receipt.outcome);
  if(e.op==='upload')verify(r.phase==='committed');
  next.receipt=r;next.committed=s.committed||r.phase==='committed'||h.kind==='cloud'&&r.outcome!==null;
  next.terminal=s.terminal||r.phase!=='reserved';
 }else{
  verify(e.phase!=='reserved'&&e.phase!=='committed');
  if(e.phase==='not_found'){verify(e.op==='reconcile'&&!s.receipt);if(h.kind==='workshop'&&Object.hasOwn(h.metadata,'mediaType')&&s.last?.phase==='rejected')next.terminal=true;}
 }
 next.pending=null;next.last=Object.freeze({op:e.op,phase:e.phase});return next;
}
export async function createContentOperationJournal({root,maxIntents=32,maxBytes=500_000_000,ordinaryWorkshop=false}={}){
 verify(typeof ordinaryWorkshop==='boolean'&&typeof root==='string'&&path.isAbsolute(root)&&path.normalize(root)===root&&Number.isSafeInteger(maxIntents)&&maxIntents>=1&&maxIntents<=128&&Number.isSafeInteger(maxBytes)&&maxBytes>=1&&maxBytes<=2_000_000_000,'INVALID_CONTENT_JOURNAL_CONFIG');
 const maxIntent=50_000_000+(ordinaryWorkshop?maxCoverHeader:maxHeader)+4;
 const canonical=await realpath(root),rootStat=await lstat(root);
 verify(path.relative(root,canonical)===''&&rootStat.isDirectory()&&!rootStat.isSymbolicLink(),'INVALID_CONTENT_JOURNAL_ROOT');
 const key=process.platform==='win32'?canonical.toLowerCase():canonical;
 verify(!roots.has(key),'CONTENT_JOURNAL_ALREADY_OPEN');roots.add(key);
 const inventory=new Map();let retained=0,busy=false,closed=false,poisoned=false;
 async function assertRoot(){
  const s=await lstat(root);verify(s.isDirectory()&&!s.isSymbolicLink()&&same(rootStat,s)&&path.relative(root,await realpath(root))==='','CONTENT_JOURNAL_ROOT_CHANGED');
 }
 async function read(name,max){
  const file=path.join(root,name),before=await lstat(file);
  verify(regular(before)&&before.size>0&&before.size<=max);
  const handle=await open(file,'r');
  try{
   const first=await handle.stat();verify(regular(first)&&same(first,before)&&first.size===before.size);
   const b=Buffer.alloc(first.size);let at=0;
   while(at<b.length){const {bytesRead}=await handle.read(b,at,b.length-at,at);verify(bytesRead>0);at+=bytesRead;}
   const after=await handle.stat(),atPath=await lstat(file);
   verify(regular(after)&&regular(atPath)&&same(first,after)&&same(after,atPath)&&first.size===after.size&&after.size===atPath.size&&first.mtimeMs===after.mtimeMs&&after.mtimeMs===atPath.mtimeMs);
   return b;
  }finally{await handle.close();}
 }
 async function appendFile(name,b){
  verify(retained+b.length<=maxBytes,'CONTENT_JOURNAL_CAPACITY');await assertRoot();
  const tmp=path.join(root,'.stage-'+randomUUID()),dest=path.join(root,name);
  let file=null,created=false,linked=false;
  try{
   file=await open(tmp,'wx',0o600);created=true;
   await file.writeFile(b);await file.sync();await file.close();file=null;
   await assertRoot();await link(tmp,dest);linked=true;
   await unlink(tmp);created=false;retained+=b.length;
   verify((await read(name,b.length)).equals(b));
  }catch(e){if(linked||e.code==='EEXIST')poisoned=true;throw e;}
  finally{
   if(file)await file.close().catch(()=>{poisoned=true;});
   if(created)await unlink(tmp).catch(()=>{poisoned=true;});
  }
 }
 async function load(id){
  verify(uuid(id)&&inventory.has(id),'CONTENT_INTENT_NOT_FOUND');
  const files=inventory.get(id),raw=await read(intentName(id),maxIntent),decoded=decode(raw,id,ordinaryWorkshop);
  let state=initial(hash(raw));
  for(let n=1;n<=files.events;n++){
   const b=await read(eventName(id,n),maxEvent),e=strictJson(b,maxEvent,'JOURNAL_EVENT_LIMIT');
   state=advance(state,e,decoded.header,hash(b));
  }
  return {...decoded,state};
 }
 async function exclusive(run){
  verify(!closed&&!poisoned,'CONTENT_JOURNAL_CLOSED');verify(!busy,'CONTENT_JOURNAL_BUSY');busy=true;
  try{await assertRoot();return await run();}finally{busy=false;}
 }
 try{
  const dir=await opendir(root);let count=0;
  for await(const entry of dir){
   verify(++count<=maxIntents*(maxEvents+1),'CONTENT_JOURNAL_CAPACITY');
   const m=namePattern.exec(entry.name);
   verify(m&&uuid(m[1]),'CONTENT_JOURNAL_RECONCILIATION_REQUIRED');
   const stat=await lstat(path.join(root,entry.name)),intent=m[2]==='intent';
   verify(regular(stat)&&stat.size>0&&stat.size<=(intent?maxIntent:maxEvent),'CONTENT_JOURNAL_RECONCILIATION_REQUIRED');
   retained+=stat.size;verify(retained<=maxBytes,'CONTENT_JOURNAL_CAPACITY');
   if(!inventory.has(m[1]))inventory.set(m[1],{intent:false,events:0,indices:new Set()});
   verify(inventory.size<=maxIntents,'CONTENT_JOURNAL_CAPACITY');
   const record=inventory.get(m[1]);
   if(intent)record.intent=true;else{
    const n=Number(m[2].slice(0,4));verify(n>=1&&n<=maxEvents);
    record.indices.add(n);record.events=Math.max(record.events,n);
   }
  }
  for(const [id,r] of inventory){verify(r.intent&&r.indices.size===r.events);delete r.indices;await load(id);}
 }catch(e){roots.delete(key);throw e;}
 function view(x){return Object.freeze({header:x.header,state:Object.freeze({...x.state}),bytes:Buffer.from(x.bytes)});}
 function stage({kind,ownerId,metadata,localSource=null}={},input){
  verify(['workshop','cloud'].includes(kind)&&uuid(ownerId)&&(ordinaryWorkshop?kind==='workshop'&&Object.hasOwn(metadata??{},'mediaType')&&localSource===null:kind!=='workshop'||!Object.hasOwn(metadata??{},'mediaType')),'INVALID_CONTENT_INTENT');
  const m=normalized(kind,metadata),id=m.requestId,e=expected(kind,m);
  verify(input instanceof Uint8Array&&input.byteLength===e.bytes,'INVALID_CONTENT_BYTES');
  const bytes=Buffer.from(input);verify(hash(bytes)===e.sha256,'CONTENT_JOURNAL_INTEGRITY');
  const h=Object.freeze({schema:localSource===null?'erafield-content-intent/1':'erafield-content-intent/2',kind,ownerId,metadata:m,...(localSource===null?{}:{localSource:localContext(localSource,kind,m)})}),hb=Buffer.from(JSON.stringify(h));
  verify(hb.length<=(ordinaryWorkshop&&customHeader(h)?maxCoverHeader:maxHeader),'CONTENT_JOURNAL_CAPACITY');
  return exclusive(async()=>{
   if(inventory.has(id)){
    const old=await load(id);verify(JSON.stringify(old.header)===JSON.stringify(h)&&old.bytes.equals(bytes),'CONTENT_INTENT_CONFLICT');return view(old);
   }
   verify(inventory.size<maxIntents,'CONTENT_JOURNAL_CAPACITY');
   // Narrow technical inspection only; no rights/native-import/secret-free claim.
   if(kind==='workshop'){if(ordinaryWorkshop)await inspectOrdinaryWorkshopFile(bytes,m.mediaType);else await inspectScenarioPackageJsonContent(bytes);}
   else assertCloudReservationMatches(await inspectCloudSavePackage(bytes),m);
   const prefix=Buffer.alloc(4);prefix.writeUInt32BE(hb.length);
   await appendFile(intentName(id),Buffer.concat([prefix,hb,bytes]));
   inventory.set(id,{intent:true,events:0});
   return view(await load(id));
  });
 }
 function event(id,op,phase,receipt=null){
  verify(uuid(id)&&operations.includes(op),'INVALID_CONTENT_TARGET');
  return exclusive(async()=>{
   const x=await load(id),s=x.state;
   verify(s.sequence<maxEvents,'CONTENT_JOURNAL_CAPACITY');
   const e={schema:'erafield-content-operation/1',sequence:s.sequence+1,previousSha256:s.digest,op,phase,receipt};
   const b=Buffer.from(JSON.stringify(e));verify(b.length<=maxEvent,'CONTENT_JOURNAL_CAPACITY');
   // Reserve enough bounded space for a result before dispatch. A disk
   // failure still leaves the durable begin for explicit reconciliation.
   if(phase==='begin')verify(s.sequence+2<=maxEvents&&retained+b.length+maxEvent<=maxBytes,'CONTENT_JOURNAL_CAPACITY');
   const next=advance(s,e,x.header,hash(b));
   await appendFile(eventName(id,e.sequence),b);inventory.get(id).events=e.sequence;
   return Object.freeze(next);
  });
 }
 return Object.freeze({stage,read:id=>exclusive(async()=>view(await load(id))),
  list:()=>exclusive(async()=>Object.freeze([...inventory.keys()].sort())),
  begin:(id,op)=>event(id,op,'begin'),
  finish:(id,op,phase,receipt=null)=>event(id,op,phase,receipt),
  stats:()=>Object.freeze({intents:inventory.size,bytes:retained,closed,poisoned}),
  async close(){verify(!busy,'CONTENT_JOURNAL_BUSY');if(!closed){closed=true;roots.delete(key);}}
 });
}
