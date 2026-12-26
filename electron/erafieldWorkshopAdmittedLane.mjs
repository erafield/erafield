// Explicit dynamic native-only successor to the R2 storage lane.
// No renderer RPC, generic messages, provider tokens, paths or decoded
// installation authority cross this port. One ticket, one exact selection.
import {MessagePort} from "node:worker_threads";
import {randomUUID,createHash} from "node:crypto";
import {validAdmittedWorkshopTarget,validAdmittedWorkshopPacket} from "./erafieldWorkshopAdmittedInstall.mjs";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const local=v=>typeof v==="string"&&/^[a-z0-9][a-z0-9-]{0,255}$/.test(v);
const digest=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const hash=b=>createHash("sha256").update(b).digest("hex");
const current=f=>{try{return f()===true;}catch{return false;}};
const need=v=>{if(!v)throw Error("WORKSHOP_ADMITTED_HANDOFF_DENIED");};
const sameTarget=(a,b)=>a.scenarioId===b.scenarioId&&a.versionId===b.versionId&&a.packageBytes===b.packageBytes;
const phase=p=>Object.freeze({phase:p});
const CAP=96_000_000;
function validate(port,ownerEpoch,profileId){need(port instanceof MessagePort&&typeof ownerEpoch==="string"&&/^[a-f0-9]{32}$/.test(ownerEpoch)&&uuid(profileId));}
function captureShape(v,id){return exact(v,["source","bundle","rightsVerified","reviewSha256"])&&v.source?.status==="candidate"&&uuid(v.source.sourceId)&&v.source.localScenarioId===id&&v.bundle?.scenario?.id===id&&v.rightsVerified===false&&digest(v.reviewSha256);}
export function createWorkshopAdmittedLaneHost({port,ownerEpoch,profileId,storage,assertCustody,assertCurrent,installRequestId}={}){
 validate(port,ownerEpoch,profileId);need(["installArchive","captureCreator"].every(k=>typeof storage?.[k]==="function")&&[assertCustody,assertCurrent,installRequestId].every(f=>typeof f==="function"));
 let active=null,busy=false,closed=false;
 const live=t=>!closed&&active===t&&current(assertCurrent)&&current(t.isCurrent);
 const proof=async t=>{try{return live(t)&&await assertCustody()===true&&live(t);}catch{return false;}};
 function close(){if(closed)return;closed=true;active=null;port.removeListener("message",receive);port.removeListener("messageerror",close);port.removeListener("close",close);port.close();}
 function issue(kind,input,isCurrent){
  if(closed||busy||active||typeof isCurrent!=="function"||!current(assertCurrent)||!current(isCurrent)||!(kind==="install"?validAdmittedWorkshopTarget(input):local(input)))return null;
  let requestId=null;if(kind==="install"){try{requestId=installRequestId(profileId,input.scenarioId,input.versionId);if(!uuid(requestId))return null;}catch{return null;}}
  const ticket=randomUUID();active={ticket,kind,input:kind==="install"?Object.freeze({...input}):input,requestId,isCurrent};return ticket;
 }
 const fail=(t,p)=>{if(!closed)try{port.postMessage({ownerEpoch,type:"failure",ticket:t.ticket,phase:p});}catch{close();}};
 async function run(t,m){
  let attempted=false;
  try{
   if(!await proof(t))return fail(t,"selection_changed");
   if(t.kind==="capture"){
    const capture=await storage.captureCreator(t.input,()=>live(t));need(captureShape(capture,t.input)&&live(t));
    const text=JSON.stringify(capture);need(Buffer.byteLength(text)<=CAP);const bytes=new TextEncoder().encode(text).buffer;
    if(!live(t))return fail(t,"selection_changed");
    port.postMessage({ownerEpoch,type:"captured",ticket:t.ticket,bytes},[bytes]);return;
   }
   if(!await proof(t))return fail(t,"selection_changed");
   attempted=true;
   const r=await storage.installArchive(t.input,m.packet,()=>live(t));
   if(!live(t)||!exact(r,["localScenarioId","replayed"])||r.localScenarioId!=="workshop-"+t.requestId||typeof r.replayed!=="boolean")return fail(t,"outcome_unknown");
   port.postMessage({ownerEpoch,type:"installed",ticket:t.ticket,...r});
  }catch{fail(t,attempted?"outcome_unknown":"unavailable");}
  finally{if(active===t)active=null;busy=false;}
 }
 function receive(m){
  if(closed)return;const t=active;
  if(!t||busy||m?.ownerEpoch!==ownerEpoch||m.ticket!==t.ticket||m.type!==t.kind||!(t.kind==="capture"?exact(m,["ownerEpoch","type","ticket"]):exact(m,["ownerEpoch","type","ticket","packet"])&&validAdmittedWorkshopPacket(m.packet)&&m.packet.archive.byteLength===t.input.packageBytes)){close();return;}
  busy=true;void run(t,m);
 }
 port.on("message",receive);port.on("messageerror",close);port.on("close",close);
 return Object.freeze({issueInstall:(input,isCurrent)=>issue("install",input,isCurrent),issueCapture:(id,isCurrent)=>issue("capture",id,isCurrent),cancel(ticket){if(active?.ticket===ticket){active=null;return true;}return false;},dispose:close});
}
export function createWorkshopAdmittedLaneClient({port,ownerEpoch,profileId,assertCustody,timeoutMs=180_000}={}){
 validate(port,ownerEpoch,profileId);need(typeof assertCustody==="function"&&Number.isSafeInteger(timeoutMs)&&timeoutMs>=100&&timeoutMs<=300_000);
 let closed=false,pending=null;
 function close(){if(closed)return;closed=true;if(pending){clearTimeout(pending.timer);pending.resolve(phase(pending.kind==="install"?"outcome_unknown":"unavailable"));pending=null;}port.removeListener("message",receive);port.removeListener("messageerror",close);port.removeListener("close",close);port.close();}
 function call(kind,ticket,input,requestId){
  if(closed||pending||!uuid(ticket)||!current(assertCustody)||!(kind==="install"?validAdmittedWorkshopPacket(input)&&uuid(requestId):local(input)))return Promise.resolve(phase("unavailable"));
  return new Promise(resolve=>{pending={kind,ticket,localId:kind==="capture"?input:null,requestId,resolve,timer:setTimeout(close,timeoutMs)};try{if(kind==="install")port.postMessage({ownerEpoch,type:kind,ticket,packet:input},[input.archive]);else port.postMessage({ownerEpoch,type:kind,ticket});}catch{close();}});
 }
 function receive(m){
  if(closed)return;const p=pending;if(!p||m?.ownerEpoch!==ownerEpoch||m.ticket!==p.ticket){close();return;}
  let r;try{
   if(m.type==="failure"&&exact(m,["ownerEpoch","type","ticket","phase"])&&["selection_changed","unavailable","outcome_unknown"].includes(m.phase))r=phase(m.phase);
   else if(p.kind==="capture"&&m.type==="captured"&&exact(m,["ownerEpoch","type","ticket","bytes"])&&m.bytes instanceof ArrayBuffer&&m.bytes.byteLength>0&&m.bytes.byteLength<=CAP){const capture=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(m.bytes));need(captureShape(capture,p.localId));r=Object.freeze({phase:"captured",capture});}
   else if(p.kind==="install"&&m.type==="installed"&&exact(m,["ownerEpoch","type","ticket","localScenarioId","replayed"])&&m.localScenarioId==="workshop-"+p.requestId&&typeof m.replayed==="boolean")r=Object.freeze({phase:"installed",localScenarioId:m.localScenarioId,replayed:m.replayed});
   else throw Error();
  }catch{close();return;}
  pending=null;clearTimeout(p.timer);p.resolve(current(assertCustody)?r:phase(p.kind==="install"?"outcome_unknown":"selection_changed"));
 }
 port.on("message",receive);port.on("messageerror",close);port.on("close",close);
 return Object.freeze({installArchive:(ticket,packet,requestId)=>call("install",ticket,packet,requestId),captureCreator:(ticket,id)=>call("capture",ticket,id,null),dispose:close});
}
// Internal worker composition, not a second SDK or content owner. The
// independently pinned trusted adapter still performs its full inspection
// and verifies the proof; the host gets raw bytes and reconstructs the input.
export function createWorkshopAdmittedWorkerOperations({content,client,profileId,distributionPolicy,createNativeContentOperations,nativeInstallRequestId,getAccountState,zipBundle,unzipBundle,splitBundleFiles,restoreBundleFiles,reviewOutbound,assertCustody}={}){
 need(uuid(profileId)&&["stageWorkshop","takeArchive","stageUpload"].every(k=>typeof content?.[k]==="function")&&["installArchive","captureCreator"].every(k=>typeof client?.[k]==="function")&&[createNativeContentOperations,nativeInstallRequestId,assertCustody].every(f=>typeof f==="function"));
 let active=null,closed=false;
 const live=t=>!closed&&active===t&&current(assertCustody)&&current(t.isCurrent);
 const wrapped={
  async stageWorkshop(input){const t=active;need(t?.kind==="install"&&live(t)&&sameTarget(input,t.target));return content.stageWorkshop(input);},
  async takeArchive(handle){const t=active;need(t?.kind==="install"&&live(t)&&!t.entry);const e=await content.takeArchive(handle);need(e&&live(t)&&Buffer.isBuffer(e.bytes)&&e.bytes.length===t.target.packageBytes&&e.admission&&sameTarget(e.receipt,t.target));t.entry={archive:Uint8Array.from(e.bytes).buffer,proof:e.admission.proof,nonce:e.admission.nonce,packageSha256:hash(e.bytes)};return e;},
  stageUpload(kind,...args){const t=active;need(t?.kind==="capture"&&live(t)&&kind==="workshop");return content.stageUpload(kind,...args);}
 };
 const storage={
  async installAdmittedScenario(input,isCurrent){const t=active,e=t?.entry,r=input?.receipt;need(t?.kind==="install"&&live(t)&&current(isCurrent)&&e&&exact(input,["bundle","notice","receipt","admission"])&&exact(r,["requestId","accountId","profileId","scenarioId","versionId","packageSha256","packageBytes","noticeSha256"])&&r.accountId===null&&r.profileId===profileId&&sameTarget(r,t.target)&&r.packageSha256===e.packageSha256&&r.requestId===nativeInstallRequestId(profileId,r.scenarioId,r.versionId)&&input.admission?.proof===e.proof&&input.admission?.nonce===e.nonce&&typeof input.notice==="string"&&hash(Buffer.from(input.notice))===r.noticeSha256);
   const text=JSON.stringify(input.bundle);need(typeof text==="string"&&Buffer.byteLength(text)<=CAP);const packet={...e,bundleSha256:hash(text),noticeSha256:r.noticeSha256};need(validAdmittedWorkshopPacket(packet));t.entry=null;
   const got=await client.installArchive(t.ticket,packet,r.requestId);need(live(t)&&current(isCurrent)&&got?.phase==="installed"&&got.localScenarioId==="workshop-"+r.requestId&&typeof got.replayed==="boolean");return {localScenarioId:got.localScenarioId,replayed:got.replayed};
  },
  async captureCreator(id,isCurrent){const t=active;need(t?.kind==="capture"&&t.target===id&&live(t)&&current(isCurrent)&&!t.captured);t.captured=true;const r=await client.captureCreator(t.ticket,id);need(live(t)&&current(isCurrent)&&r?.phase==="captured"&&captureShape(r.capture,id));return r.capture;}
 };
 const ops=createNativeContentOperations({content:wrapped,storage,profileId,getAccountState,zipBundle,unzipBundle,splitBundleFiles,restoreBundleFiles,reviewOutbound,workshopOnly:true,distributionPolicy});
 async function run(kind,ticket,target,isCurrent,fn){if(closed||active||!uuid(ticket)||typeof isCurrent!=="function"||!current(assertCustody)||!current(isCurrent))return phase("unavailable");const t={kind,ticket,target,isCurrent,entry:null,captured:false};active=t;try{return await fn(()=>live(t));}finally{t.entry=null;if(active===t)active=null;}}
 return Object.freeze({installDefault:(ticket,target,isCurrent)=>validAdmittedWorkshopTarget(target)?run("install",ticket,Object.freeze({...target}),isCurrent,f=>ops.installDefault(target,f)):Promise.resolve(phase("invalid_input")),stagePublication:(ticket,id,metadata,isCurrent)=>local(id)?run("capture",ticket,id,isCurrent,f=>ops.stagePublication(id,metadata,f)):Promise.resolve(phase("invalid_input")),dispose(){closed=true;ops.dispose();client.dispose();}});
}
