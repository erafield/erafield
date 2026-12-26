// Native-only control lane for one exact Workshop installation at a time.
// The archive/storage port remains separate; no URL, bytes, token or generic RPC.
import {MessageChannel,MessagePort} from "node:worker_threads";
import {createWorkshopAdmittedLaneHost,createWorkshopAdmittedLaneClient,createWorkshopAdmittedWorkerOperations} from "./erafieldWorkshopAdmittedLane.mjs";
import {validAdmittedWorkshopTarget} from "./erafieldWorkshopAdmittedInstall.mjs";
import {regularConnectedPath} from "./erafieldConnectedRuntimeVerification.mjs";
import fs from "node:fs";
import path from "node:path";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const digest=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const live=f=>{try{return f()===true;}catch{return false;}};
const need=v=>{if(!v)throw Error("WORKSHOP_INSTALL_CONTROL_DENIED");};
const phase=p=>Object.freeze({phase:p});
const failures=new Set(["busy","unavailable","selection_changed","session_changed","session_invalid","invalid_input","not_available","review_required","outcome_unknown","sign_in_required","account_incomplete","native_community_review_required","native_community_profile_lost","native_community_selection_required"]);
function result(v,requestId){
 if(exact(v,["phase"])&&failures.has(v.phase))return phase(v.phase);
 if(exact(v,["phase","localScenarioId","replayed"])&&v.phase==="installed"&&v.localScenarioId==="workshop-"+requestId&&typeof v.replayed==="boolean")return Object.freeze({...v});
 return phase("outcome_unknown");
}
function validateEpoch(ownerEpoch,profileId){need(typeof ownerEpoch==="string"&&/^[a-f0-9]{32}$/.test(ownerEpoch)&&uuid(profileId));}
export function validWorkshopWorkerPolicy(v){return exact(v,["policyFile","policySha256"])&&typeof v.policyFile==="string"&&path.isAbsolute(v.policyFile)&&path.normalize(v.policyFile)===v.policyFile&&digest(v.policySha256);}
export function readWorkshopWorkerPolicy(v,parse){
 need(validWorkshopWorkerPolicy(v)&&typeof parse==="function");
 const st=regularConnectedPath(v.policyFile);need(st.size>0&&st.size<=16384);
 return parse(fs.readFileSync(v.policyFile),v.policySha256);
}
// A native caller must supply independently verified policy pins and the
// existing single authoritative storage owner. Not a launcher admission.
export function createWorkshopInstallControlHost({ownerEpoch,profileId,storage,assertCustody,assertCurrent,installRequestId,policy,timeoutMs=180000}={}){
 validateEpoch(ownerEpoch,profileId);need(validWorkshopWorkerPolicy(policy)&&["installArchive","dispose"].every(k=>typeof storage?.[k]==="function")&&[assertCustody,assertCurrent,installRequestId].every(f=>typeof f==="function")&&Number.isSafeInteger(timeoutMs)&&timeoutMs>=100&&timeoutMs<=300000);
 const command=new MessageChannel(),data=new MessageChannel();
 let issued=false,closed=false,pending=null,closeOk=true;
 const host=createWorkshopAdmittedLaneHost({port:data.port1,ownerEpoch,profileId,storage:{async installArchive(target,packet,isCurrent){const p=pending;need(p&&!p.attempted);p.attempted=true;const r=await storage.installArchive(target,packet,isCurrent);if(pending===p&&exact(r,["localScenarioId","replayed"])&&typeof r.replayed==="boolean")p.committed=Object.freeze({...r});return r;},captureCreator(){throw Error("WORKSHOP_CREATOR_NOT_ADMITTED");}},assertCustody,assertCurrent,installRequestId});
 const current=()=>!closed&&live(assertCurrent);
 function close(){
  if(closed)return closeOk;closed=true;
  if(pending){const p=pending;pending=null;clearTimeout(p.timer);host.cancel(p.ticket);p.resolve(phase("outcome_unknown"));}
  try{host.dispose();}catch{closeOk=false;}try{if(storage.dispose()===false)closeOk=false;}catch{closeOk=false;}finally{command.port1.close();command.port2.close();data.port2.close();}return closeOk;
 }
 function receive(m){
  if(closed)return;
  const p=pending;
  if(!p||!exact(m,["ownerEpoch","type","ticket","value"])||m.ownerEpoch!==ownerEpoch||m.type!=="installResult"||m.ticket!==p.ticket){close();return;}
  pending=null;clearTimeout(p.timer);host.cancel(p.ticket); // even if worker returned before handoff
  let r=result(m.value,p.requestId);
  if(r.phase==="installed"&&(!p.committed||p.committed.localScenarioId!==r.localScenarioId||p.committed.replayed!==r.replayed)||p.attempted&&r.phase!=="installed")r=phase("outcome_unknown");
  p.resolve(current()&&live(p.isCurrent)?r:phase(r.phase==="installed"||r.phase==="outcome_unknown"?"outcome_unknown":"selection_changed"));
 }
 command.port1.on("message",receive);command.port1.on("messageerror",close);command.port1.on("close",close);
 function transfer(){need(!issued&&!closed);issued=true;return {workerData:{policy:Object.freeze({...policy}),commandPort:command.port2,storagePort:data.port2},transferList:[command.port2,data.port2]};}
 function installDefault(target,isCurrent){
  if(!validAdmittedWorkshopTarget(target)||typeof isCurrent!=="function")return Promise.resolve(phase("invalid_input"));
  if(!issued||!current()||!live(isCurrent))return Promise.resolve(phase("unavailable"));
  if(pending)return Promise.resolve(phase("busy"));
  const selection=Object.freeze({...target}),ticket=host.issueInstall(selection,isCurrent);
  if(!ticket)return Promise.resolve(phase("unavailable"));
  let requestId;try{requestId=installRequestId(profileId,selection.scenarioId,selection.versionId);need(uuid(requestId));}catch{host.cancel(ticket);return Promise.resolve(phase("unavailable"));}
  return new Promise(resolve=>{
   pending={ticket,requestId,isCurrent,resolve,timer:setTimeout(close,timeoutMs)};
   try{command.port1.postMessage({ownerEpoch,type:"install",ticket,target:selection});}catch{close();}
  });
 }
 return Object.freeze({transfer,installDefault,dispose:close});
}
// Fixed worker dispatch, independent of the existing account RPC vocabulary.
// Only the exact native storage ticket may commit. No queued install/retry.
export function serveWorkshopInstallControl({port,ownerEpoch,profileId,operations,installRequestId,assertCustody}={}){
 validateEpoch(ownerEpoch,profileId);need(port instanceof MessagePort&&typeof operations?.installDefault==="function"&&typeof operations?.dispose==="function"&&[installRequestId,assertCustody].every(f=>typeof f==="function"));
 let active=null,closed=false;
 function close(){if(closed)return;closed=true;try{operations.dispose();}finally{port.close();}}
 async function run(m){
  const token={};active=token;
  let v=phase("unavailable");
  const current=()=>!closed&&active===token&&live(assertCustody);
  try{
   if(current()){
    const requestId=installRequestId(profileId,m.target.scenarioId,m.target.versionId);need(uuid(requestId));
    v=result(await operations.installDefault(m.ticket,Object.freeze({...m.target}),current),requestId);
    if(!current())v=phase(v.phase==="installed"||v.phase==="outcome_unknown"?"outcome_unknown":"selection_changed");
   }
  }catch{v=phase("outcome_unknown");}
  finally{active=null;}
  if(!closed)try{port.postMessage({ownerEpoch,type:"installResult",ticket:m.ticket,value:v});}catch{close();}
 }
 function receive(m){
  if(closed)return;
  if(active||!exact(m,["ownerEpoch","type","ticket","target"])||m.ownerEpoch!==ownerEpoch||m.type!=="install"||!uuid(m.ticket)||!validAdmittedWorkshopTarget(m.target)){close();return;}
  void run(m);
 }
 port.on("message",receive);port.on("messageerror",close);port.on("close",close);
 return Object.freeze({dispose:close});
}
export function createWorkshopInstallWorker({config,ownerEpoch,profileId,runtime,distributionPolicy,createNativeContentOperations,nativeInstallRequestId,codec,assertCustody}={}){
 need(exact(config,["policy","commandPort","storagePort"])&&validWorkshopWorkerPolicy(config.policy)&&config.commandPort instanceof MessagePort&&config.storagePort instanceof MessagePort&&typeof runtime?.accountRuntime?.sessionClient?.getState==="function"&&runtime.content&&exact(codec,["zipBundle","unzipBundle","splitBundleFiles","restoreBundleFiles"])&&Object.values(codec).every(f=>typeof f==="function"));
 const client=createWorkshopAdmittedLaneClient({port:config.storagePort,ownerEpoch,profileId,assertCustody});
 try{
  const operations=createWorkshopAdmittedWorkerOperations({content:runtime.content,client,profileId,distributionPolicy,createNativeContentOperations,nativeInstallRequestId,getAccountState:runtime.accountRuntime.sessionClient.getState,...codec,reviewOutbound:()=>null,assertCustody});
  try{return serveWorkshopInstallControl({port:config.commandPort,ownerEpoch,profileId,operations,installRequestId:nativeInstallRequestId,assertCustody});}catch(e){operations.dispose();throw e;}
 }catch(e){client.dispose();throw e;}
}
