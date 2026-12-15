// Native-only, single-owner Workshop archive transfer. No URL, file path,
// account token, generic method or renderer IPC. This is not an admission.
import {MessagePort} from "node:worker_threads";
import {createHash} from "node:crypto";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const digest=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const size=v=>Number.isSafeInteger(v)&&v>0&&v<=50_000_000;
const epoch=v=>typeof v==="string"&&/^[a-f0-9]{32}$/.test(v);
const id=v=>Number.isSafeInteger(v)&&v>0&&v<=0x7ffffffe;
const phase=p=>Object.freeze({phase:p});
const failures=new Set(["not_available","invalid_input","busy","session_invalid","selection_changed","session_changed","sign_in_required","account_incomplete","review_required","unavailable"]);
const selectionKeys=["scenarioId","versionId","packageBytes"];
export const validWorkshopArchiveSelection=v=>exact(v,selectionKeys)&&uuid(v.scenarioId)&&uuid(v.versionId)&&size(v.packageBytes);
const sameSelection=(v,s)=>selectionKeys.every(k=>v[k]===s[k]);
const validReceipt=(v,s)=>exact(v,[...selectionKeys,"sha256"])&&sameSelection(v,s)&&digest(v.sha256);
const sha=b=>createHash("sha256").update(b).digest("hex");
function setup(port,ownerEpoch,...callbacks){if(!(port instanceof MessagePort)||!epoch(ownerEpoch)||!callbacks.every(f=>typeof f==="function"))throw Error("INVALID_WORKSHOP_ARCHIVE_LANE");}
const safeCurrent=f=>{try{return f()===true;}catch{return false;}};

// Main-side adapter. The returned handle is object-identity bound and one-use;
// it is never a worker-supplied path or a handle that a renderer can present.
export function createWorkshopArchiveLaneHost({port,ownerEpoch,assertCurrent,timeoutMs=180_000}={}){
 setup(port,ownerEpoch,assertCurrent);
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>300_000)throw Error("INVALID_WORKSHOP_ARCHIVE_TIMEOUT");
 let next=0,pending=null,staged=null,closed=false;
 const current=()=>!closed&&safeCurrent(assertCurrent);
 function close(){
  if(closed)return;closed=true;staged=null;
  if(pending){clearTimeout(pending.timer);pending.resolve(phase("unavailable"));pending=null;}
  port.removeListener("message",receive);port.removeListener("messageerror",close);port.removeListener("close",close);port.close();
 }
 function receive(m){
  if(closed)return;
  const p=pending;
  if(!p||m?.ownerEpoch!==ownerEpoch||m.id!==p.id){close();return;}
  if(m.type==="failure"&&exact(m,["ownerEpoch","type","id","phase"])&&failures.has(m.phase)){
   pending=null;clearTimeout(p.timer);p.resolve(phase(current()?m.phase:"selection_changed"));return;
  }
  if(m.type!=="archive"||!exact(m,["ownerEpoch","type","id","receipt","bytes"])||!validReceipt(m.receipt,p.selection)||!(m.bytes instanceof ArrayBuffer)||m.bytes.byteLength!==p.selection.packageBytes){close();return;}
  pending=null;clearTimeout(p.timer);
  if(!current()){p.resolve(phase("selection_changed"));return;}
  const receipt=Object.freeze({...m.receipt}),handle=Object.freeze({kind:"workshop",receipt});
  staged={handle,bytes:Buffer.from(m.bytes),receipt}; // transfer, no byte-copy on main
  p.resolve(Object.freeze({phase:"verified_archive",handle}));
 }
 function stageWorkshop(raw){
  if(!validWorkshopArchiveSelection(raw))return Promise.resolve(phase("invalid_input"));
  if(!current())return Promise.resolve(phase("unavailable"));
  if(pending)return Promise.resolve(phase("busy"));
  staged=null;if(next>=0x7ffffffe){close();return Promise.resolve(phase("unavailable"));}
  const selection=Object.freeze({...raw}),id=++next;
  return new Promise(resolve=>{
   pending={id,selection,resolve,timer:setTimeout(close,timeoutMs)};
   try{port.postMessage({ownerEpoch,type:"stageWorkshop",id,selection});}catch{close();}
  });
 }
 function takeArchive(handle){
  const v=staged; // only the exact handle may consume it
  if(!current()){staged=null;return null;}
  if(!v||v.handle!==handle)return null;
  staged=null;return Object.freeze({bytes:v.bytes,receipt:v.receipt});
 }
 port.on("message",receive);port.on("messageerror",close);port.on("close",close);
 return Object.freeze({stageWorkshop,takeArchive,dispose:close});
}

// Worker-side adapter. Only the exact existing trusted content owner can
// stage/take. The independent policy must review both selection and the actual
// verified archive. Neither hashes nor possession of bytes confer rights.
export function serveWorkshopArchiveLane({port,ownerEpoch,content,assertCustody,reviewSelection,reviewArchive}={}){
 setup(port,ownerEpoch,assertCustody,reviewSelection,reviewArchive);
 if(!["stageWorkshop","takeArchive"].every(k=>typeof content?.[k]==="function"))throw Error("INVALID_WORKSHOP_ARCHIVE_OWNER");
 let closed=false,last=0,busy=false;
 const current=async()=>{try{return !closed&&await assertCustody()===true&&!closed;}catch{return false;}};
 function close(){if(closed)return;closed=true;port.removeListener("message",receive);port.removeListener("messageerror",close);port.removeListener("close",close);port.close();}
 function fail(id,p){if(!closed)try{port.postMessage({ownerEpoch,type:"failure",id,phase:failures.has(p)?p:"unavailable"});}catch{close();}}
 async function run(m){
  const selection=Object.freeze({...m.selection});
  try{
   if(!await current())return fail(m.id,"unavailable");
   if(await reviewSelection(selection)!==true)return fail(m.id,"review_required");
   if(!await current())return fail(m.id,"unavailable");
   const r=await content.stageWorkshop(selection);
   if(r?.phase!=="verified_archive")return fail(m.id,r?.phase);
   // Consume even on cancellation; do not retain an orphaned trusted handle.
   const entry=await content.takeArchive(r.handle);
   if(!entry||!await current())return fail(m.id,"selection_changed");
   if(!validReceipt(entry.receipt,selection)||!Buffer.isBuffer(entry.bytes)||entry.bytes.length!==selection.packageBytes||sha(entry.bytes)!==entry.receipt.sha256||entry.inspection?.sha256!==entry.receipt.sha256||entry.inspection?.bytes!==selection.packageBytes||entry.inspection?.dependencies?.tiled?.length!==0||entry.inspection?.dependencies?.unsupported?.length!==0)return fail(m.id,"not_available");
   if(await reviewArchive(entry,selection)!==true)return fail(m.id,"review_required");
   if(!await current()||!validReceipt(entry.receipt,selection)||entry.bytes.length!==selection.packageBytes||sha(entry.bytes)!==entry.receipt.sha256)return fail(m.id,"selection_changed");
   // Dedicated transferable buffer, never a pooled Buffer or shared memory.
   const bytes=new Uint8Array(entry.bytes).buffer,receipt=Object.freeze({...entry.receipt});
   if(!closed)port.postMessage({ownerEpoch,type:"archive",id:m.id,receipt,bytes},[bytes]);
  }catch{fail(m.id,"unavailable");}
  finally{busy=false;}
 }
 function receive(m){
  if(closed)return;
  if(!exact(m,["ownerEpoch","type","id","selection"])||m.ownerEpoch!==ownerEpoch||m.type!=="stageWorkshop"||!id(m.id)||m.id!==last+1||busy||!validWorkshopArchiveSelection(m.selection)){close();return;}
  last=m.id;busy=true;void run(m);
 }
 port.on("message",receive);port.on("messageerror",close);port.on("close",close);
 return Object.freeze({dispose:close});
}
