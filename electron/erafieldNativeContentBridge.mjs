// Trusted desktop Community archive download. Explicit user-selected new
// file only by default; optional admitted library operations never activate or overwrite.
import path from "node:path";
import {open,link,unlink,lstat,realpath} from "node:fs/promises";
import {randomUUID,webcrypto} from "node:crypto";
const origin="http://127.0.0.1:4180";
export const CONTENT_CHANNELS=Object.freeze({workshop:"erafield:content:download-workshop",list:"erafield:content:cloud-list",cloud:"erafield:content:download-cloud"});
export const LIBRARY_CHANNELS=Object.freeze({install:"erafield:content:install-scenario",restore:"erafield:content:restore-campaign"});
export const OUTBOUND_CHANNELS=Object.freeze({outboundList:"erafield:content:outbound-list",outboundPrepare:"erafield:content:outbound-prepare",outboundAct:"erafield:content:outbound-act"});
const phase=p=>Object.freeze({phase:p});
const libraryPhases=new Set(["installed","restored","outcome_unknown","review_required","busy","invalid_input","selection_changed","session_changed","sign_in_required","account_incomplete","session_invalid","selection_required","not_available","dependency_mismatch","native_community_review_required","native_community_binding_required","native_community_binding_changed","native_community_binding_mismatch","native_community_pending_turn","native_community_selection_required","native_community_profile_lost"]);
const uuid=v=>typeof v==="string"&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const size=v=>Number.isSafeInteger(v)&&v>0&&v<=50_000_000;
const digest=v=>typeof v==="string"&&v.length===64&&/^[a-f0-9]{64}$/.test(v);
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const outboundPhases=new Set([...libraryPhases,"available","staged","reserved","committed","cancelled","review_required","existing_operation","legacy_recovery_required","reconciliation_required","outcome_unknown","not_found","rejected","journal_unavailable","reserve_required","terminal","unavailable"]);
const localId=v=>typeof v==="string"&&v.length>=1&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v)&&!/[^a-z0-9-]/.test(v);
const safeTitle=v=>typeof v==="string"&&v.length>=1&&v.length<=512&&v.trim()===v&&!/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(v);
const nullableId=v=>v===null||uuid(v);
function validDraft(v){
 if(v?.kind==="cloud")return exact(v,["kind","localId"])&&localId(v.localId);
 return exact(v,["kind","localId","title","categories","tags"])&&v.kind==="workshop"&&localId(v.localId)&&safeTitle(v.title)&&Array.isArray(v.categories)&&v.categories.length>=1&&v.categories.length<=4&&new Set(v.categories).size===v.categories.length&&v.categories.every(x=>["historical","alternate-history","fictional","modern-day"].includes(x))&&Array.isArray(v.tags)&&v.tags.length<=10&&new Set(v.tags).size===v.tags.length&&v.tags.every(x=>typeof x==="string"&&x.length>=2&&x.length<=32&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x)&&!/[^a-z0-9-]/.test(x));
}
function validOperation(v){
 return exact(v,["requestId","kind","localId","title","bytes","sha256","phase","nextAction","fingerprint","terminal","conflict","targetId","versionId"])&&uuid(v.requestId)&&localId(v.localId)&&["workshop","cloud"].includes(v.kind)&&(v.kind==="cloud"?v.title===null:safeTitle(v.title))&&size(v.bytes)&&digest(v.sha256)&&outboundPhases.has(v.phase)&&[null,"reserve","upload","reconcile"].includes(v.nextAction)&&digest(v.fingerprint)&&typeof v.terminal==="boolean"&&(v.terminal===(v.nextAction===null))&&typeof v.conflict==="boolean"&&nullableId(v.targetId)&&nullableId(v.versionId);
}
export const hasNativeOutboundCapability=v=>!!v&&["list","prepare","act"].every(k=>typeof v[k]==="function");

async function saveNewArchive(file,bytes,isCurrent){
 if(typeof file!=="string"||!path.isAbsolute(file)||path.normalize(file)!==file||path.extname(file).toLowerCase()!==".zip"||file.startsWith("\\\\")||!size(bytes?.length))throw Error("INVALID_ARCHIVE_DESTINATION");
 if(process.platform==="win32"&&!/^[A-Za-z]:[\\/]/.test(file))throw Error("INVALID_ARCHIVE_DESTINATION");
 const parent=path.dirname(file),name=path.basename(file);
 if(/[:<>|?*"\x00-\x1f]/.test(name)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))throw Error("INVALID_ARCHIVE_DESTINATION");
 const before=await lstat(parent);
 if(!before.isDirectory()||before.isSymbolicLink()||path.relative(parent,await realpath(parent))!=="")throw Error("INVALID_ARCHIVE_DESTINATION");
 const tmp=path.join(parent,".erafield-download-"+randomUUID());
 let handle,created=false;
 try{
  handle=await open(tmp,"wx",0o600);created=true;await handle.writeFile(bytes);await handle.sync();await handle.close();handle=null;
  const after=await lstat(parent);
  if(!isCurrent()||after.dev!==before.dev||after.ino!==before.ino||path.relative(parent,await realpath(parent))!=="")throw Error("ARCHIVE_SELECTION_CHANGED");
  // Exclusive commit, even if a platform dialog offered overwrite.
  await link(tmp,file);
 }finally{
  if(handle)await handle.close().catch(()=>{});
  if(created)await unlink(tmp).catch(()=>{});
 }
}
export function installNativeContentBridge({ipcMain,webContents,parent,dialog,content,accountRuntime,nativeLibrary=null,workshopContentOnly=false}={}){
 if(typeof workshopContentOnly!=="boolean")throw Error("INVALID_CONTENT_SCOPE");
 const contentMethods=workshopContentOnly?["stageWorkshop","takeArchive"]:["stageWorkshop","cloudList","stageCloud","takeArchive"];
 const libraryMethods=workshopContentOnly?["installDefault"]:["installDefault","restoreDefault"];
 if(typeof ipcMain?.handle!=="function"||typeof ipcMain?.removeHandler!=="function"||typeof dialog?.showSaveDialog!=="function"||!contentMethods.every(k=>typeof content?.[k]==="function")||typeof accountRuntime?.subscribeSessionChange!=="function")throw Error("INVALID_CONTENT_BRIDGE");
 if(nativeLibrary!==null&&(!libraryMethods.every(k=>typeof nativeLibrary?.[k]==="function")||typeof dialog.showMessageBox!=="function"))throw Error("INVALID_LIBRARY_CONTENT_BRIDGE");
 const outbound=hasNativeOutboundCapability(nativeLibrary?.outbound)?nativeLibrary.outbound:null;
 let busy=false,closed=false,loading=false,generation=0,selection=null,pendingUploads=null,unsubscribe;
 const registered=[];
 const changed=()=>{generation++;selection=null;pendingUploads=null;};
 const start=()=>{loading=true;changed();},stop=()=>{loading=false;changed();};
 const valid=(e)=>{try{return !closed&&!loading&&!webContents.isDestroyed()&&e?.sender===webContents&&e.senderFrame===webContents.mainFrame&&e.senderFrame.url===origin+"/";}catch{return false;}};
 async function run(e,args,kind){
  if(workshopContentOnly&&["list","cloud","restore"].includes(kind))return phase("unavailable");
  if(!valid(e)||args.length!==(["list","outboundList"].includes(kind)?0:1))return phase("unavailable");
  if(busy)return phase("busy");busy=true;
  const mine=generation,frame=e.senderFrame,current=()=>mine===generation&&valid(e)&&frame===webContents.mainFrame;
  try{
   if(kind==="outboundList"||kind==="outboundPrepare"||kind==="outboundAct"){
    if(!outbound)return phase("unavailable");
    if(kind==="outboundList"){
     pendingUploads=null;
     const r=await outbound.list(current);
     if(!current())return phase("selection_changed");
     if(r?.phase!=="available")return phase(outboundPhases.has(r?.phase)?r.phase:"unavailable");
     if(!Array.isArray(r.operations)||r.operations.length>128||!r.operations.every(validOperation)||new Set(r.operations.map(o=>o.requestId)).size!==r.operations.length)return phase("unavailable");
     pendingUploads=new Map(r.operations.filter(o=>!workshopContentOnly||o.kind==="workshop").map(o=>[o.requestId,Object.freeze({...o})]));
     return Object.freeze({phase:"available",operations:Object.freeze([...pendingUploads.values()])});
    }
    const input=args[0];
    if(kind==="outboundPrepare"){
     if(!validDraft(input)||workshopContentOnly&&input.kind!=="workshop")return phase("invalid_input");
     const consent=await dialog.showMessageBox(parent,{type:"question",title:input.kind==="workshop"?"Prepare scenario":"Prepare private cloud save",message:input.kind==="workshop"?"Prepare a copy of this scenario?":"Prepare a copy of this campaign?",detail:input.kind==="workshop"?"Only share content you have permission to distribute. Nothing is uploaded yet, and your original scenario is unchanged.":"Nothing is uploaded yet, and your original campaign is unchanged.",buttons:["Cancel","Prepare"],defaultId:0,cancelId:0,noLink:true});
     if(!current())return phase("selection_changed");if(consent.response!==1)return phase("cancelled");
     pendingUploads=null;
     const r=await outbound.prepare(input,current);
     if(!current())return phase("selection_changed");
     return phase(outboundPhases.has(r?.phase)?r.phase:"unavailable");
    }
    if(!exact(input,["requestId","action","fingerprint"])||!uuid(input.requestId)||!digest(input.fingerprint)||!["reserve","upload","reconcile"].includes(input.action))return phase("invalid_input");
    const o=pendingUploads?.get(input.requestId);
    if(!o||o.fingerprint!==input.fingerprint||o.nextAction!==input.action)return phase("selection_required");
    const action=input.action,publicCopy=o.kind==="workshop";
    const verb=action==="reserve"?"Prepare upload":action==="reconcile"?"Check status":publicCopy?"Submit for publication":"Upload save";
    const detail=(publicCopy?"Public Workshop scenario: "+o.title:"Private campaign save: "+o.localId)+"\n"+o.bytes.toLocaleString("en-US")+" bytes\nSHA-256: "+o.sha256+"\nRequest: "+o.requestId+"\n"+(action==="reconcile"?"This checks the existing request without starting a new upload.":action==="reserve"?"This prepares the same upload. No archive is uploaded yet.":publicCopy?"The prepared copy will be submitted for publication. Later edits to your scenario are not included.":"The exact captured save will be uploaded. It will not overwrite local progress.");
    const consent=await dialog.showMessageBox(parent,{type:"question",title:verb,message:verb+"?",detail,buttons:["Cancel",verb],defaultId:0,cancelId:0,noLink:true});
    if(!current())return phase("selection_changed");if(consent.response!==1)return phase("cancelled");
    pendingUploads=null;
    const r=await outbound.act(o.requestId,action,o.fingerprint,current);
    // A changed session cannot be told that an uncertain remote mutation
    // failed. Refresh/reconcile the same durable request on the next session.
    if(!current())return phase("selection_changed");
    return phase(outboundPhases.has(r?.phase)?r.phase:"unavailable");
   }
   if(kind==="list"){
    selection=null;const r=await content.cloudList();if(!current())return phase("selection_changed");
    if(r.phase!=="available")return phase(["sign_in_required","account_incomplete","session_invalid"].includes(r.phase)?r.phase:"unavailable");
    selection=r.snapshot;
    return Object.freeze({phase:"available",quotaBytes:selection.quotaBytes,chargedBytes:selection.chargedBytes,revisions:selection.revisions.map(x=>Object.freeze({revisionId:x.revisionId,campaignId:x.campaignId,bytes:x.bytes,head:selection.campaigns.some(c=>c.campaignId===x.campaignId&&c.headRevisionId===x.revisionId)}))});
   }
   let input=args[0],name;
   if(kind==="workshop"||kind==="install"){
    if(!exact(input,["scenarioId","versionId","packageBytes"])||!uuid(input.scenarioId)||!uuid(input.versionId)||!size(input.packageBytes))return phase("invalid_input");
    name="erafield-workshop-"+input.scenarioId+"-"+input.versionId+".zip";
   }else{
    if(!uuid(input))return phase("invalid_input");
    input=selection?.revisions.find(r=>r.revisionId===input);
    if(!input)return phase("selection_required");
    name="erafield-cloud-"+input.revisionId+".zip";
   }
   if(kind==="install"||kind==="restore"){
    if(nativeLibrary===null)return phase("unavailable");
    const install=kind==="install";
    const consent=await dialog.showMessageBox(parent,{type:"question",title:install?"Install Workshop scenario":"Restore cloud campaign",message:install?"Install this exact Workshop version?":"Restore this cloud revision as a separate campaign?",detail:install?"The existing scenario selection and all campaigns will remain unchanged.":"The current campaign will not be overwritten or activated. The exact Workshop dependency must already be installed.",buttons:["Cancel",install?"Install":"Restore"],defaultId:0,cancelId:0,noLink:true});
    if(!current())return phase("selection_changed");
    if(consent.response!==1)return phase("cancelled");
    const r=await (install?nativeLibrary.installDefault(input,current):nativeLibrary.restoreDefault(input,current));
    if(!current())return phase(["installed","restored","outcome_unknown"].includes(r?.phase)?"outcome_unknown":"selection_changed");
    if(!libraryPhases.has(r?.phase))return phase("unavailable");
    if(r.phase==="installed"||r.phase==="restored")return Object.freeze({phase:r.phase,replayed:r.replayed===true});
    return phase(r.phase);
   }
   const chosen=await dialog.showSaveDialog(parent,{title:kind==="workshop"?"Download scenario archive":"Save private cloud archive",defaultPath:name,filters:[{name:"ZIP archive",extensions:["zip"]}]});
   if(!current())return phase("selection_changed");
   if(chosen.canceled)return phase("cancelled");
   const r=await (kind==="workshop"?content.stageWorkshop(input):content.stageCloud(input));
   if(r.phase!=="verified_archive")return phase(["not_available","session_invalid","selection_changed","session_changed","selection_required","sign_in_required","review_required"].includes(r.phase)?r.phase:"unavailable");
   const entry=await content.takeArchive(r.handle);
   if(!current()||!entry)return phase("selection_changed");
   const expected=kind==="workshop"?input.packageBytes:input.bytes;
   if(!Buffer.isBuffer(entry.bytes)||entry.bytes.length!==expected||!digest(entry.receipt.sha256)||Buffer.from(await webcrypto.subtle.digest("SHA-256",entry.bytes)).toString("hex")!==entry.receipt.sha256||kind==="cloud"&&(entry.receipt.sha256!==input.sha256||entry.receipt.revisionId!==input.revisionId)||kind==="workshop"&&(entry.receipt.scenarioId!==input.scenarioId||entry.receipt.versionId!==input.versionId||entry.receipt.packageBytes!==input.packageBytes))throw Error("INVALID_ARCHIVE_RECEIPT");
   if(!current())return phase("selection_changed");
   await saveNewArchive(chosen.filePath,entry.bytes,current);
   return phase("downloaded");
  }catch{return phase("unavailable");}
  finally{busy=false;}
 }
 function dispose(){if(closed)return;closed=true;changed();for(const k of registered)ipcMain.removeHandler(k);for(const [k,f] of events)webContents.removeListener(k,f);unsubscribe?.();}
 const events=[["did-start-loading",start],["did-stop-loading",stop],["destroyed",dispose],["render-process-gone",dispose]];
 try{for(const [kind,k] of Object.entries(nativeLibrary===null?CONTENT_CHANNELS:{...CONTENT_CHANNELS,...LIBRARY_CHANNELS,...(outbound?OUTBOUND_CHANNELS:{})})){if(workshopContentOnly&&["list","cloud","restore"].includes(kind))continue;ipcMain.handle(k,(e,...args)=>run(e,args,kind));registered.push(k);}for(const [k,f] of events)webContents.on(k,f);unsubscribe=accountRuntime.subscribeSessionChange(changed);if(typeof unsubscribe!=="function")throw Error("INVALID_CONTENT_SUBSCRIPTION");}catch(e){dispose();throw e;}
 return Object.freeze({dispose});
}
