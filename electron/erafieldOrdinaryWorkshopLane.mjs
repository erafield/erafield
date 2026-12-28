// Ordinary Workshop native-only typed transfer. No generic RPC, URL, token or path.
import {MessageChannel,MessagePort} from "node:worker_threads";
import {createHash,randomUUID} from "node:crypto";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
export const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const digest=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v),size=v=>Number.isSafeInteger(v)&&v>0&&v<=50_000_000,media=v=>["application/json","application/zip"].includes(v);
export const validTarget=v=>exact(v,["scenarioId","versionId","packageBytes","sha256","mediaType"])&&uuid(v.scenarioId)&&uuid(v.versionId)&&size(v.packageBytes)&&digest(v.sha256)&&media(v.mediaType);
const hash=b=>createHash("sha256").update(b).digest("hex"),phase=p=>Object.freeze({phase:p}),live=f=>{try{return f()===true;}catch{return false;}};
// Acknowledgement stays in the trusted process. Never send credentials,
// installation paths or a local library identifier with a public transfer.
export function workshopDownloadAction({scenarioId,versionId},bytes,accountId){
 const requestId=randomUUID();
 const proof=createHash("sha256").update(["workshop-download-v1",accountId,scenarioId,versionId,requestId].join("/")).update(bytes).digest("hex");
 return {operation:"download",scenarioId,versionId,requestId,proof};
}
export async function installVerifiedWorkshopFile(target,{getAccountState,fetchFile,active,install,acknowledge}){
 const selected=getAccountState();
 const transfer=await fetchFile();
 if(transfer.phase!=="verified_bytes")return transfer;
 let result;
 try{result={phase:"installed",...await install(target,transfer.bytes,active)};}
 catch{return phase("outcome_unknown");}
 // A re-download also fetched and verified the complete archive. A replay
 // only skips writing the local copy. The service deduplicates receipts.
 try{
  if(result.phase==="installed"&&typeof result.replayed==="boolean"&&live(active)&&selected?.phase==="verified"&&
     selected.account.emailVerified===true&&selected.account.profileComplete===true&&getAccountState()===selected){
   const action=workshopDownloadAction(target,transfer.bytes,selected.account.accountId);
   void acknowledge(action).catch(()=>{});
  }
 }catch{/* Accounting is optional and cannot change the local install result. */}
 return result;
}
// Never expose bytes, exception text or an install capability to the renderer.
export async function inspectVerifiedWorkshopFile(target,transfer,decodeFile,current){
 if(!live(current)||!validTarget(target)||transfer?.phase!=="verified_bytes"||!Buffer.isBuffer(transfer.bytes)||
    transfer.bytes.length!==target.packageBytes||hash(transfer.bytes)!==target.sha256)return phase("unavailable");
 let status="file_readable";
 try{await decodeFile(transfer.bytes,target.mediaType);}
 catch{status="file_rejected";}
 return phase(live(current)?status:"selection_changed");
}
const phases=new Set(["disabled","quota","unavailable","busy","wait_expired","invalid_input","not_available","selection_changed","session_changed","session_invalid","sign_in_required","account_incomplete","journal_unavailable","outcome_unknown","reconciliation_required","rejected","committed","reserved","not_found","reserve_required","terminal","staged"]);
const opShape=v=>exact(v,["requestId","phase","terminal"])&&uuid(v.requestId)&&phases.has(v.phase)&&typeof v.terminal==="boolean";
export function validFlagSubmission(v){
 const line=(x,n)=>typeof x==="string"&&x.length>0&&x.length<=n&&x.trim()===x&&!/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(x);
 if(exact(v,["action","rating","flagId"]))return uuid(v.flagId)&&(v.action==="save"&&v.rating===null||v.action==="rate"&&Number.isInteger(v.rating)&&v.rating>=1&&v.rating<=5);
 if(v?.action==="withdraw")return exact(v,["action","flagId"])&&uuid(v.flagId);
 if(v?.action==="withdraw-pack")return exact(v,["action","packId"])&&uuid(v.packId);
 if(v?.action==="publish-pack")return exact(v,["action","packId","title","flagIds"])&&uuid(v.packId)&&line(v.title,80)
  &&Array.isArray(v.flagIds)&&v.flagIds.length>=1&&v.flagIds.length<=128&&v.flagIds.every(uuid)&&new Set(v.flagIds).size===v.flagIds.length;
 if(v?.replaces!==undefined&&!uuid(v.replaces))return false;
 const c=v?.context;
 if(!c||!exact(c,["countries","aliases","ideologies","usage","description"])||
   !Array.isArray(c.countries)||!c.countries.length||c.countries.length>6||!c.countries.every(x=>exact(x,["key","name"])&&line(x.key,100)&&line(x.name,80))||
   !Array.isArray(c.aliases)||c.aliases.length>12||!c.aliases.every(x=>line(x,80))||
   !Array.isArray(c.ideologies)||c.ideologies.length>8||!c.ideologies.every(x=>line(x,32))||!line(c.usage,32)||
   !line(c.description,600))return false;
 const year=n=>n===null||Number.isInteger(n)&&n>=1&&n<=9999;
 return exact(v,["context",...(v.replaces?["replaces"]:[]),"requestId","subjectId","title","classification","flagType","governmentKey","validFromYear","validToYear","tags","attribution","sourceReference","licenseReference","imageBase64","rightsAcknowledged"])&&
  uuid(v.requestId)&&uuid(v.subjectId)&&line(v.title,160)&&line(v.attribution,120)&&
  ["historical","contemporary","alternate-history","fictional"].includes(v.classification)&&
  ["national","state","military","naval","governmental","regional","dynastic","institutional","other"].includes(v.flagType)&&
  (v.governmentKey===null||line(v.governmentKey,64)&&/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v.governmentKey))&&
  year(v.validFromYear)&&year(v.validToYear)&&(!v.validFromYear||!v.validToYear||v.validFromYear<=v.validToYear)&&
  Array.isArray(v.tags)&&v.tags.length>=3&&v.tags.length<=12&&new Set(v.tags).size===v.tags.length&&
  v.tags.every(t=>line(t,32)&&t.length>=2&&/^[a-z0-9]+(-[a-z0-9]+)*$/.test(t))&&
  v.rightsAcknowledged===true&&v.sourceReference==="Original work"&&["CC BY 4.0","CC0 1.0"].includes(v.licenseReference)&&
  typeof v.imageBase64==="string"&&v.imageBase64.length<=2666668&&v.imageBase64.startsWith("iVBORw0KGgo")&&
  Buffer.from(v.imageBase64,"base64").toString("base64")===v.imageBase64;
}
const foreground=kind=>["flag","portable","publish","retry","check"].includes(kind);
const validCancel=(kind,c)=>foreground(kind)?c instanceof SharedArrayBuffer&&c.byteLength===4&&[0,1].includes(Atomics.load(new Int32Array(c),0)):c===null;
const bounded=v=>{try{return Buffer.byteLength(JSON.stringify(v))<=16384;}catch{return false;}};
const artwork=v=>typeof v==="string"&&v.length>=4&&v.length<=85336&&v.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(v)&&Buffer.from(v,"base64").length<=64000&&Buffer.from(v,"base64").toString("base64")===v;
const metadata=v=>{if(!v||typeof v!=="object"||Array.isArray(v))return false;const {coverBase64,...plain}=v;return exact(plain,["requestId","scenarioId","expectedVersionId","title","description","sha256","bytes","mediaType","categories","tags","rightsAcknowledged"])&&(!Object.hasOwn(v,"coverBase64")||artwork(coverBase64))&&uuid(v.requestId)&&size(v.bytes)&&digest(v.sha256)&&media(v.mediaType)&&bounded(plain);};
const traceStages=new Set(["transport_entered","route_rejected","capacity_busy","request_invoked","request_created","response_received","response_accepted","transport_failed"]),traceCodes=new Set(["NOT_FOUND","SESSION_INVALID","COMMUNITY_UNAVAILABLE","CONTENT_WRITER_BUSY","WRITE_RECONCILIATION_REQUIRED","INVALID_CONTENT_TARGET","NOT_OWNER","ACCOUNT_INACTIVE","PUBLISHING_RESTRICTED","INVALID_BODY","INVALID_REQUEST","METHOD_NOT_ALLOWED","ORIGIN_NOT_ALLOWED","UNRECOGNIZED"]);
const validTrace=v=>Array.isArray(v)&&v.length<=12&&v.every(x=>exact(x,['stage','status','code'])&&traceStages.has(x.stage)&&(x.status===null||Number.isInteger(x.status)&&x.status>=100&&x.status<=599)&&(x.code===null||traceCodes.has(x.code)));
const validPortable=(m,b)=>exact(m,["ownerId","operation","id"])&&uuid(m.ownerId)&&(
 m.operation==="list"?m.id===null&&b===null:uuid(m.id)&&
 (m.operation==="download"?b===null:m.operation==="upload"&&b instanceof ArrayBuffer&&size(b.byteLength)));
const label=(v,n)=>v===null||typeof v==="string"&&v.length<=n;
const revision=v=>exact(v,["revisionId","campaignId","baseRevisionId","sha256","bytes","current","createdAt","name","scenario","date","round"])&&
 uuid(v.revisionId)&&uuid(v.campaignId)&&(v.baseRevisionId===null||uuid(v.baseRevisionId))&&digest(v.sha256)&&size(v.bytes)&&
 typeof v.current==="boolean"&&typeof v.createdAt==="string"&&Number.isFinite(Date.parse(v.createdAt))&&
 label(v.name,1024)&&label(v.scenario,1024)&&label(v.date,128)&&(v.round===null||Number.isSafeInteger(v.round));
const valid=(kind,input,bytes)=>kind==="flag"?bytes===null&&exact(input,["ownerId","submission"])&&uuid(input.ownerId)&&validFlagSubmission(input.submission):kind==="portable"?validPortable(input,bytes):kind==="fetch"?validTarget(input)&&bytes===null:kind==="list"?uuid(input)&&bytes===null:["retry","check"].includes(kind)?exact(input,["ownerId","requestId"])&&uuid(input.ownerId)&&uuid(input.requestId)&&bytes===null:kind==="publish"&&exact(input,["ownerId","metadata"])&&uuid(input.ownerId)&&metadata(input.metadata)&&bytes instanceof ArrayBuffer&&bytes.byteLength===input.metadata.bytes;
function validateResult(v,p){
 if(exact(v,["phase"])&&phases.has(v.phase))return phase(v.phase);
 if(p.kind==="portable"){
  const {operation}=p.input;
  if(operation==="download"&&exact(v,["phase","bytes","sha256"])&&v.phase==="downloaded"&&
     v.bytes instanceof ArrayBuffer&&size(v.bytes.byteLength)&&hash(Buffer.from(v.bytes))===v.sha256)
    return {phase:v.phase,bytes:Buffer.from(v.bytes)};
  if(!exact(v,["phase","value"]))return null;
  if(operation==="list"&&v.phase==="history"&&exact(v.value,["revisions","used"])&&
     Number.isSafeInteger(v.value.used)&&v.value.used>=0&&Array.isArray(v.value.revisions)&&
     v.value.revisions.length<=1000&&v.value.revisions.every(revision))return v;
  if(operation==="upload"&&v.phase==="uploaded"&&exact(v.value,["revisionId","outcome"])&&
     uuid(v.value.revisionId)&&["advanced","conflict"].includes(v.value.outcome))return v;
  return null;
 }
 if(p.kind==="check"&&exact(v,["phase","trace"])&&phases.has(v.phase)&&validTrace(v.trace))return v;
 if(p.kind==="fetch"&&exact(v,["phase","bytes"])&&v.phase==="verified_bytes"&&v.bytes instanceof ArrayBuffer&&v.bytes.byteLength===p.input.packageBytes&&hash(Buffer.from(v.bytes))===p.input.sha256)return {phase:v.phase,bytes:Buffer.from(v.bytes)};
 if(p.kind==="list"&&exact(v,["phase","operations"])&&v.phase==="available"&&Array.isArray(v.operations)&&v.operations.length<=128&&v.operations.every(opShape)&&new Set(v.operations.map(x=>x.requestId)).size===v.operations.length)return v;
 return null;
}
export function createOrdinaryWorkshopHost({ownerEpoch,assertCurrent,timeoutMs=180000}){
 if(!/^[a-f0-9]{32}$/.test(ownerEpoch)||typeof assertCurrent!=="function"||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>300000)throw Error("INVALID_WORKSHOP_LANE");
 const {port1,port2}=new MessageChannel();let issued=false,closed=false,pending=null,seq=0;
 const current=()=>!closed&&live(assertCurrent);
 function close(){if(closed)return;closed=true;const p=pending;pending=null;if(p){if(p.cancel)Atomics.store(p.cancel,0,1);clearTimeout(p.timer);p.resolve(phase(["publish","retry","flag"].includes(p.kind)?"outcome_unknown":"unavailable"));}port1.close();port2.close();}
 port1.on("message",m=>{const p=pending;if(!p||!exact(m,["ownerEpoch","id","value"])||m.ownerEpoch!==ownerEpoch||m.id!==p.id){close();return;}const v=validateResult(m.value,p);if(!v){close();return;}pending=null;clearTimeout(p.timer);p.resolve(current()&&live(p.fence)?v:phase(["publish","retry","flag"].includes(p.kind)?"outcome_unknown":"selection_changed"));});
 port1.on("messageerror",close);port1.on("close",close);
 function call(kind,input,bytes,fence){
  if(!issued||!current()||!live(fence))return Promise.resolve(phase("unavailable"));if(pending)return Promise.resolve(phase("busy"));
  const transfer=bytes===null?null:bytes instanceof Uint8Array?new Uint8Array(bytes).buffer:null;
  if(!valid(kind,input,transfer)||bytes!==null&&transfer===null)return Promise.resolve(phase("invalid_input"));
  if(seq>=0x7ffffffe){close();return Promise.resolve(phase("unavailable"));}
  const id=++seq,cancel=foreground(kind)?new Int32Array(new SharedArrayBuffer(4)):null;return new Promise(resolve=>{pending={id,kind,input,fence,resolve,cancel,timer:setTimeout(close,timeoutMs)};try{port1.postMessage({ownerEpoch,id,kind,input,bytes:transfer,cancel:cancel?.buffer??null},transfer?[transfer]:[]);}catch{close();}});
 }
 return Object.freeze({transfer(){if(issued||closed)throw Error("WORKSHOP_LANE_CLOSED");issued=true;return {port:port2,transferList:[port2]};},flag:(ownerId,submission,f)=>call("flag",{ownerId,submission},null,f),portable:(v,b,f)=>call("portable",v,b,f),fetch:(v,f)=>call("fetch",v,null,f),list:(owner,f)=>call("list",owner,null,f),publish:(ownerId,metadata,bytes,f)=>call("publish",{ownerId,metadata},bytes,f),retry:(ownerId,requestId,f)=>call("retry",{ownerId,requestId},null,f),check:(ownerId,requestId,f)=>call("check",{ownerId,requestId},null,f),cancelWaiting(){if(!closed&&pending?.cancel)try{Atomics.store(pending.cancel,0,1);port1.postMessage({ownerEpoch,kind:"cancelWaiting",id:pending.id});}catch{close();}},dispose:close});
}
export function serveOrdinaryWorkshop({port,ownerEpoch,content,getAccountState,assertCustody,canWrite,canList=canWrite,waitForWrite=null}){
 if(!(port instanceof MessagePort)||!/^[a-f0-9]{32}$/.test(ownerEpoch)||![getAccountState,assertCustody,canWrite,canList].every(f=>typeof f==="function")||waitForWrite!==null&&typeof waitForWrite!=="function"||!["stageWorkshop","takeArchive","stageUpload","listOperations","reserve","upload","reconcile","checkAttempt"].every(k=>typeof content?.[k]==="function"))throw Error("INVALID_WORKSHOP_LANE");
 let closed=false,busy=false,privateBusy=false,last=0,waiting=null;
 const owns=()=>!closed&&live(assertCustody);
 function cancelWaiting(){waiting?.abort();}
 function close(){if(closed)return;closed=true;cancelWaiting();port.close();}
 const project=r=>phase(phases.has(r?.phase)?r.phase:"unavailable");
 async function run(m){
  if(!owns())return phase("unavailable");
  if(m.kind==="fetch"){
   const r=await content.stageWorkshop(m.input);if(r?.phase!=="verified_archive")return project(r);
   const v=content.takeArchive(r.handle);
   if(!owns()||!v||!Buffer.isBuffer(v.bytes)||v.bytes.length!==m.input.packageBytes||hash(v.bytes)!==m.input.sha256||v.receipt?.sha256!==m.input.sha256)return phase("selection_changed");
   return {phase:"verified_bytes",bytes:new Uint8Array(v.bytes).buffer};
  }
  const owner=m.kind==="list"?m.input:m.input.ownerId,selected=getAccountState(),cancel=m.cancel===null?null:new Int32Array(m.cancel),sameOwner=()=>owns()&&(!cancel||Atomics.load(cancel,0)===0)&&getAccountState()===selected,current=()=>sameOwner()&&live(m.kind==="list"?canList:canWrite);
  if(selected?.phase!=="verified"||selected.account?.accountId!==owner)return phase("sign_in_required");
  if(cancel&&Atomics.load(cancel,0)!==0)return phase("session_changed");
  if(m.kind!=="list"&&waitForWrite){
   // This is the one foreground slot, not a second mutation or an automatic retry.
   // Cancellation is effective only before admission, never an in-flight write.
   const controller=new AbortController();waiting=controller;let admitted;
   try{admitted=await waitForWrite({signal:controller.signal,current:sameOwner});}
   finally{if(waiting===controller)waiting=null;}
   if(controller.signal.aborted||!sameOwner())return phase("session_changed");
   if(admitted!=="admitted")return phase(["busy","wait_expired","session_changed"].includes(admitted)?admitted:"unavailable");
  }
  if(!current())return phase("busy");
  if(m.kind==="flag"){
    if(typeof content.publishFlag!=="function")return phase("unavailable");
    const result=await content.publishFlag(m.input);
    return current()?result:phase("outcome_unknown");
  }
  if(m.kind==="portable"){
    if(typeof content.portable!=="function")return phase("unavailable");
    const result=await content.portable(m.input,m.bytes);
    return current()?result:phase("session_changed");
  }
  const list=async()=>{const r=await content.listOperations();return current()?r:phase("session_changed");};
  const r=await list();if(r.phase!=="available")return project(r);
  const pending=r.operations.filter(x=>!x.terminal);
  if(m.kind==="list")return {phase:"available",operations:r.operations.map(x=>({requestId:x.requestId,phase:phases.has(x.phase)?x.phase:"unavailable",terminal:x.terminal}))};
  if(m.kind==="check"){
   const id=m.input.requestId;if(!pending.some(x=>x.requestId===id))return phase("not_found");
   const checked=await content.checkAttempt(id);if(!current())return phase("session_changed");
   const result=project(checked);return validTrace(checked?.trace)?{phase:result.phase,trace:checked.trace}:result;
  }
  let id;
  if(m.kind==="publish"){
   if(pending.length)return phase("reconciliation_required");
   id=m.input.metadata.requestId;
   const staged=await content.stageUpload("workshop",m.input.metadata,Buffer.from(m.bytes));
   if(!current())return phase("session_changed");if(staged.phase!=="staged")return project(staged);
  }else{
   id=m.input.requestId;if(!pending.some(x=>x.requestId===id))return phase("not_found");
   const checked=await content.reconcile(id);
   if(!current())return phase("outcome_unknown");if(!["reserved","not_found"].includes(checked.phase))return project(checked);
   if(checked.phase==="not_found"){const after=await list();if(after.phase!=="available")return project(after);if(after.operations.find(x=>x.requestId===id)?.terminal)return phase("not_found");}
  }
  if(!current())return phase("session_changed");
  const reserved=await content.reserve(id);
  if(!current())return phase("outcome_unknown");if(reserved.phase!=="reserved")return project(reserved);
  if(!current())return phase("outcome_unknown");
  const committed=await content.upload(id);
  return current()?project(committed):phase("outcome_unknown");
 }
 port.on("message",m=>{
  if(closed)return;
  if(exact(m,["ownerEpoch","kind","id"])&&m.ownerEpoch===ownerEpoch&&m.kind==="cancelWaiting"&&m.id===last&&last>0){if(busy)cancelWaiting();return;}
  if(busy||!exact(m,["ownerEpoch","id","kind","input","bytes","cancel"])||m.ownerEpoch!==ownerEpoch||m.id!==last+1||!Number.isSafeInteger(m.id)||!valid(m.kind,m.input,m.bytes)||!validCancel(m.kind,m.cancel)){close();return;}
  last=m.id;busy=true;privateBusy=m.kind!=="fetch"&&m.kind!=="list";void (async()=>{let value;try{value=await run(m);}catch{value=phase(["publish","retry","flag"].includes(m.kind)?"outcome_unknown":"unavailable");}finally{busy=false;privateBusy=false;}
   if(!closed)try{port.postMessage({ownerEpoch,id:m.id,value},value.bytes instanceof ArrayBuffer?[value.bytes]:[]);}catch{close();}
  })();
 });port.on("messageerror",close);port.on("close",close);
 return Object.freeze({dispose:close,cancelWaiting,isMutationBusy:()=>privateBusy});
}
