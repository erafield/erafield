// Native-only asynchronous storage handoff for a future admitted Workshop
// worker. The existing initialized libraryStore remains the sole writer.
// There are exactly two ticketed operations; no paths, arbitrary commands,
// cloud capabilities or caller-supplied profile authority.
import {MessagePort} from "node:worker_threads";
import {randomUUID,createHash} from "node:crypto";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const digest=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const local=v=>typeof v==="string"&&/^[a-z0-9][a-z0-9-]{0,255}$/.test(v);
const epoch=v=>typeof v==="string"&&/^[a-f0-9]{32}$/.test(v);
const size=v=>Number.isSafeInteger(v)&&v>0&&v<=50_000_000;
const sha=b=>createHash("sha256").update(b).digest("hex");
const LIMIT=96_000_000;
const phase=p=>Object.freeze({phase:p});
const failures=new Set(["unavailable","selection_changed","outcome_unknown","native_community_review_required","native_community_profile_lost"]);
const validInstall=v=>exact(v,["scenarioId","versionId","packageBytes","packageSha256","noticeSha256","requestId"])&&[v.scenarioId,v.versionId,v.requestId].every(uuid)&&size(v.packageBytes)&&digest(v.packageSha256)&&digest(v.noticeSha256);
function encode(v){const text=JSON.stringify(v);if(typeof text!=="string"||Buffer.byteLength(text)>LIMIT)throw Error("WORKSHOP_STORAGE_LIMIT");return new TextEncoder().encode(text).buffer;}
function decode(b){if(!(b instanceof ArrayBuffer)||b.byteLength===0||b.byteLength>LIMIT)throw Error("WORKSHOP_STORAGE_LIMIT");return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b));}
function validate(port,ownerEpoch,profileId){if(!(port instanceof MessagePort)||!epoch(ownerEpoch)||!uuid(profileId))throw Error("INVALID_WORKSHOP_STORAGE_LANE");}
const current=f=>{try{return f()===true;}catch{return false;}};
const bundleShape=v=>exact(v,["schema","version","mode","exportedAt","scenario","data","assets","license"])&&v.mode==="full"&&v.scenario&&v.data&&v.assets&&v.license;
const captureShape=(v,localId)=>exact(v,["source","bundle","rightsVerified","reviewSha256"])&&v.source?.status==="candidate"&&uuid(v.source.sourceId)&&v.source.localScenarioId===localId&&v.bundle?.scenario?.id===localId&&v.rightsVerified===false&&digest(v.reviewSha256);
const validNotice=v=>typeof v==="string"&&v.trim()&&Buffer.byteLength(v)<=65536&&!v.includes("\0");

// One native ticket is issued only by the owning host after consent and
// independent selection review. The storage owner's existing authorize
// callback still independently checks the exact detached input at commit.
export function createWorkshopStorageLaneHost({port,ownerEpoch,profileId,storage,assertCustody,assertCurrent,installRequestId}={}){
 validate(port,ownerEpoch,profileId);
 if(!["installScenario","captureCreator"].every(k=>typeof storage?.[k]==="function")||![assertCustody,assertCurrent,installRequestId].every(f=>typeof f==="function"))throw Error("INVALID_WORKSHOP_STORAGE_OWNER");
 let active=null,busy=false,closed=false;
 const live=t=>!closed&&active===t&&current(assertCurrent)&&current(t.isCurrent);
 const proof=async t=>{try{return live(t)&&await assertCustody()===true&&live(t);}catch{return false;}};
 function close(){if(closed)return;closed=true;active=null;port.removeListener("message",receive);port.removeListener("messageerror",close);port.removeListener("close",close);port.close();}
 function issue(kind,input,isCurrent){
  if(closed||busy||active||typeof isCurrent!=="function"||!current(assertCurrent)||!current(isCurrent))return null;
  if(kind==="install"? !validInstall(input):!local(input))return null;
  if(kind==="install"){try{if(installRequestId(profileId,input.scenarioId,input.versionId)!==input.requestId)return null;}catch{return null;}}
  const ticket=randomUUID();active={ticket,kind,input:kind==="install"?Object.freeze({...input}):input,isCurrent};return ticket;
 }
 const fail=(t,p)=>{if(!closed)try{port.postMessage({ownerEpoch,type:"failure",ticket:t.ticket,phase:p});}catch{close();}};
 async function run(t,m){
  let attempted=false;
  try{
   if(!await proof(t))return fail(t,"selection_changed");
   if(t.kind==="capture"){
    const captured=storage.captureCreator(t.input,()=>live(t));
    if(!captureShape(captured,t.input)||!live(t))return fail(t,"selection_changed");
    const bytes=encode(captured);
    if(!live(t))return fail(t,"selection_changed");
    port.postMessage({ownerEpoch,type:"captured",ticket:t.ticket,bytes},[bytes]);return;
   }
   const x=decode(m.bytes);
   if(!exact(x,["bundle","notice"])||!bundleShape(x.bundle)||!validNotice(x.notice)||sha(Buffer.from(x.notice))!==t.input.noticeSha256)return fail(t,"native_community_review_required");
   const receipt=Object.freeze({...t.input,profileId,accountId:null});
   if(!await proof(t))return fail(t,"selection_changed");
   attempted=true;
   // The actual native owner is synchronous and performs its own exact
   // policy, dependency and atomic-directory checks. No await before entry.
   const r=storage.installScenario({bundle:x.bundle,notice:x.notice,receipt},()=>live(t));
   if(!live(t)||r?.localScenarioId!=="workshop-"+receipt.requestId||typeof r.replayed!=="boolean")return fail(t,"outcome_unknown");
   port.postMessage({ownerEpoch,type:"installed",ticket:t.ticket,localScenarioId:r.localScenarioId,replayed:r.replayed});
  }catch(e){const code=e?.code?.toLowerCase();fail(t,code==="native_community_selection_changed"?"selection_changed":failures.has(code)?code:attempted?"outcome_unknown":"unavailable");}
  finally{if(active===t)active=null;busy=false;}
 }
 function receive(m){
  if(closed)return;
  const t=active;
  if(!t||busy||m?.ownerEpoch!==ownerEpoch||m.ticket!==t.ticket||m.type!==t.kind||!(t.kind==="capture"?exact(m,["ownerEpoch","type","ticket"]):exact(m,["ownerEpoch","type","ticket","bytes"])&&m.bytes instanceof ArrayBuffer&&m.bytes.byteLength>0&&m.bytes.byteLength<=LIMIT)){close();return;}
  busy=true;void run(t,m);
 }
 port.on("message",receive);port.on("messageerror",close);port.on("close",close);
 return Object.freeze({issueInstall:(input,isCurrent)=>issue("install",input,isCurrent),issueCapture:(localId,isCurrent)=>issue("capture",localId,isCurrent),cancel(ticket){if(active?.ticket===ticket){active=null;return true;}return false;},dispose:close});
}
export function createWorkshopStorageLaneClient({port,ownerEpoch,profileId,assertCustody,timeoutMs=180_000}={}){
 validate(port,ownerEpoch,profileId);if(typeof assertCustody!=="function"||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>300_000)throw Error("INVALID_WORKSHOP_STORAGE_CLIENT");
 let closed=false,pending=null;
 function close(){if(closed)return;closed=true;if(pending){clearTimeout(pending.timer);pending.resolve(phase(pending.kind==="install"?"outcome_unknown":"unavailable"));pending=null;}port.removeListener("message",receive);port.removeListener("messageerror",close);port.removeListener("close",close);port.close();}
 async function call(kind,ticket,input){
  if(closed||pending||!uuid(ticket))return phase("unavailable");
  if(kind==="capture"?!local(input):!exact(input,["bundle","notice"])||!bundleShape(input.bundle)||!validNotice(input.notice))return phase("unavailable");
  if(!current(assertCustody))return phase("unavailable");
  let bytes;try{if(kind==="install")bytes=encode(input);}catch{return phase("unavailable");}
  if(!current(assertCustody)||closed||pending)return phase("unavailable");
  return new Promise(resolve=>{
   pending={kind,ticket,input:kind==="capture"?input:null,resolve,timer:setTimeout(close,timeoutMs)};
   try{if(kind==="capture")port.postMessage({ownerEpoch,type:kind,ticket});else port.postMessage({ownerEpoch,type:kind,ticket,bytes},[bytes]);}catch{close();}
  });
 }
 function receive(m){
  if(closed)return;
  const p=pending;if(!p||m?.ownerEpoch!==ownerEpoch||m.ticket!==p.ticket){close();return;}
  let r;
  try{
   if(m.type==="failure"&&exact(m,["ownerEpoch","type","ticket","phase"])&&failures.has(m.phase))r=phase(m.phase);
   else if(p.kind==="capture"&&m.type==="captured"&&exact(m,["ownerEpoch","type","ticket","bytes"])){
    const v=decode(m.bytes);if(!captureShape(v,p.input))throw Error();r=Object.freeze({phase:"captured",capture:v});
   }else if(p.kind==="install"&&m.type==="installed"&&exact(m,["ownerEpoch","type","ticket","localScenarioId","replayed"])&&local(m.localScenarioId)&&m.localScenarioId.startsWith("workshop-")&&uuid(m.localScenarioId.slice(9))&&typeof m.replayed==="boolean")r=Object.freeze({phase:"installed",localScenarioId:m.localScenarioId,replayed:m.replayed});
   else throw Error();
  }catch{close();return;}
  pending=null;clearTimeout(p.timer);p.resolve(current(assertCustody)?r:phase(p.kind==="install"?"outcome_unknown":"selection_changed"));
 }
 port.on("message",receive);port.on("messageerror",close);port.on("close",close);
 return Object.freeze({captureCreator:(ticket,localId)=>call("capture",ticket,localId),installScenario:(ticket,input)=>call("install",ticket,input),dispose:close});
}
