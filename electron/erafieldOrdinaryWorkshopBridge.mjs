// Native dialog + exact main-frame IPC. Raw archives and paths remain native.
import {randomUUID} from "node:crypto";
import {validTarget,uuid,validFlagSubmission} from "./erafieldOrdinaryWorkshopLane.mjs";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const phase=p=>Object.freeze({phase:p});
// Only fixed, player-readable categories cross IPC; never a path or exception.
const fileFailure=code=>{
 if(code==="SCENARIO_FILE_LIMIT"||code==="TOO_LARGE")return "file_too_large";
 if(["WORKSHOP_FILE_CHANGED","WORKSHOP_SELECTION_CHANGED"].includes(code))return "file_changed";
 if(["JSON_VALUE_LIMIT","JSON_DEPTH_LIMIT","SCENARIO_BUNDLE_LIMIT","MANIFEST_SIZE_LIMIT","LIFTED_JSON_SIZE_LIMIT","ENTRY_SIZE_LIMIT","DECODED_SIZE_LIMIT","ENTRY_COUNT_LIMIT","COMPRESSED_SIZE_LIMIT","LICENSE_SIZE_LIMIT"].includes(code))return "file_complex";
 return "file_invalid";
};
// The decoder owns actual raster verification and thumbnail encoding. Bound the IPC projection too.
const coverPreview=v=>{
 if(!v||v.mediaType!=="image/jpeg"||typeof v.base64!=="string"||v.base64.length>85336||v.base64.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(v.base64)||!Number.isSafeInteger(v.width)||v.width<=0||v.width>640||!Number.isSafeInteger(v.height)||v.height<=0||v.height>480)return null;
 const b=Buffer.from(v.base64,"base64");if(b.length<4||b.length>64_000||b.toString("base64")!==v.base64||b[0]!==255||b[1]!==216||b.at(-2)!==255||b.at(-1)!==217)return null;
 return {mediaType:v.mediaType,base64:v.base64,width:v.width,height:v.height};
};
const methods=["install","chooseFile","chooseScenario","publish","pending","retry","check"];
export const ordinaryChannels=Object.freeze(Object.fromEntries([...methods,"inspect","backup","flag"].map(k=>[k,"erafield:ordinary-workshop:"+k])));
const local=v=>typeof v==="string"&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v);
const text=(v,n)=>typeof v==="string"&&[...v].length<=n;
const input=v=>exact(v,["sourceId","scenarioId","expectedVersionId","title","description","categories","tags","rightsAcknowledged",...(Object.hasOwn(v??{},"coverBase64")?["coverBase64"]:[])])&&uuid(v.sourceId)&&(v.scenarioId===null&&v.expectedVersionId===null||uuid(v.scenarioId)&&uuid(v.expectedVersionId))&&text(v.title,512)&&v.title.trim()===v.title&&v.title.length>0&&text(v.description,4000)&&Array.isArray(v.categories)&&v.categories.length<=4&&v.categories.every(x=>["historical","alternate-history","fictional","modern-day"].includes(x))&&new Set(v.categories).size===v.categories.length&&Array.isArray(v.tags)&&v.tags.length<=10&&v.tags.every(x=>typeof x==="string"&&x.length>=2&&x.length<=32&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x))&&new Set(v.tags).size===v.tags.length&&v.rightsAcknowledged===true&&(!Object.hasOwn(v,"coverBase64")||typeof v.coverBase64==="string"&&v.coverBase64.length<=85336);
export function installOrdinaryWorkshopBridge({ipcMain,webContents,parent,dialog,accountRuntime,workshop,readFile,decodeFile,normalizeMetadata}){
 if(!methods.every(k=>typeof workshop?.[k==="chooseFile"?"capture":k==="chooseScenario"?"capture":k==="pending"?"list":k]==="function")||![readFile,decodeFile,normalizeMetadata].every(f=>typeof f==="function"))throw Error("INVALID_ORDINARY_WORKSHOP_BRIDGE");
 let closed=false,loading=false,generation=0,busy=false,source=null,uncertain=null;
 const valid=e=>{try{return !closed&&!loading&&!webContents.isDestroyed()&&e.sender===webContents&&e.senderFrame===webContents.mainFrame&&e.senderFrame.url==="http://127.0.0.1:4180/";}catch{return false;}};
 let subscription=null,lastBackup=null;
 function stopBackup(){
  if(subscription)clearInterval(subscription.timer);
  subscription=null;
 }
 function backupFailure(error){
  if(error?.code==="NATIVE_COMMUNITY_PENDING_TURN")return phase("pending_turn");
  if(["too_large","TOO_LARGE","CLOUD_ENTRY_LIMIT","CLOUD_CAPTURE_LIMIT","NATIVE_COMMUNITY_LIMIT"].includes(error?.code))return phase("too_large");
  if(["selection_changed","session_changed"].includes(error?.code))return phase(error.code);
  return phase("invalid_save");
 }
 const changed=()=>{stopBackup();lastBackup=null;generation++;source=null;uncertain=null;workshop.cancelWaiting?.();},start=()=>{loading=true;changed();},stop=()=>{loading=false;changed();};
 const unsubscribe=accountRuntime.subscribeSessionChange(changed);
 const registered=[];
 async function run(e,args,kind){
  if(!valid(e)||args.length!==(["chooseFile","pending"].includes(kind)?0:1))return phase("unavailable");if(busy)return phase("busy");busy=true;
  const mine=generation,frame=e.senderFrame,selected=accountRuntime.sessionClient.getState(),current=()=>mine===generation&&valid(e)&&frame===webContents.mainFrame;
  const privateCurrent=()=>current()&&accountRuntime.sessionClient.getState()===selected&&selected.phase==="verified"&&selected.account.emailVerified&&selected.account.profileComplete;
  try{
   if(kind==="flag"){
    if(!privateCurrent())return phase("sign_in_required");
    const v=args[0];
    if(!validFlagSubmission(v))return phase("invalid_input");
    if(v.action==="rate"||v.action==="save"){
     const result=await workshop.flag(selected.account.accountId,v,privateCurrent);
     return privateCurrent()?result:phase("outcome_unknown");
    }
    const remove=v.action==="withdraw"||v.action==="withdraw-pack";
    const pack=v.action==="publish-pack";
    const verb=remove?"Unpublish":pack?"Publish pack":v.replaces?"Update flag":"Publish flag";
    const result=await dialog.showMessageBox(parent,{type:"question",buttons:["Cancel",verb],defaultId:0,cancelId:0,
     title:"Community flags",message:remove?(v.packId?"Unpublish this pack?":"Unpublish this flag?"):pack?"Publish this collection publicly?":v.replaces?"Replace this public flag?":"Publish this flag publicly?",
     detail:remove?"Existing downloads and campaigns will keep their copies.":pack?v.title+" ("+v.flagIds.length+" published flags)":v.title+" by "+v.attribution+" ("+v.licenseReference+")\nAnyone can download and reuse this image. Deleting your local copy will leave the public listing online."});
    if(!privateCurrent())return phase("session_changed");
    if(result.response!==1)return phase("cancelled");
    const r=await workshop.flag(selected.account.accountId,v,privateCurrent);
    return privateCurrent()?r:phase("outcome_unknown");
   }
   if(kind==="backup"){
    if(!privateCurrent())return phase("sign_in_required");
    if(!exact(args[0],["operation","id"]))return phase("invalid_input");
    const {operation,id}=args[0],owner=selected.account.accountId;
    if(!(["list","status","stop"].includes(operation)?id===null:operation==="restore"?uuid(id):
       ["upload","automatic"].includes(operation)&&local(id)))return phase("invalid_input");
    if(operation==="stop"){stopBackup();lastBackup=null;return phase("stopped");}
    if(operation==="status")return {phase:"status",id:subscription?.id??null,lastBackup};
    const restore=operation==="restore",automatic=operation==="automatic";
    let identity;
    const consent=async info=>{
     identity=info.identity;
     const action=restore?"Restore a new copy":automatic?"Enable automatic backup":"Back up now";
     const detail=[info.name,info.scenario].map(v=>String(v||"").replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g," ").slice(0,100)).join(" / ");
     const result=await dialog.showMessageBox(parent,{type:"question",buttons:["Cancel",action],defaultId:0,cancelId:0,
      title:"Private cloud saves",message:action+"?",detail:detail+"\n"+(restore?
        "A new local game and map will be created. Your open campaign stays selected.":
        "Your campaign, messages, restore points and scenario will be sent to your signed-in account."+
        (automatic?" Changed saves will be backed up every five minutes this session until stopped. This replaces any previous automatic selection.":""))});
     return privateCurrent()&&result.response===1;
    };
    try{
     const result=await workshop.backup(owner,operation,id,privateCurrent,consent);
     if(!privateCurrent())return phase("session_changed");
     if(automatic&&["advanced","unchanged"].includes(result.phase)){
      stopBackup();
      const session={id,identity};
      subscription=session;lastBackup=result.phase;
      session.timer=setInterval(async()=>{
       if(busy||session!==subscription||!privateCurrent())return;
       busy=true;
       try{
        const fence=()=>privateCurrent()&&session===subscription;
        const r=await workshop.backup(owner,"tick",id,fence,async info=>fence()&&info.identity===identity);
        if(fence())lastBackup=r.phase;
       }catch(error){if(session===subscription)lastBackup=backupFailure(error).phase;}
       finally{
        if(session===subscription&&!["advanced","unchanged","pending_turn","busy"].includes(lastBackup))stopBackup();
        busy=false;
       }
      },300000);
      session.timer.unref?.();
      return phase("enabled");
     }
     if(result.phase==="conflict"&&subscription?.id===id)stopBackup();
     return result;
    }catch(error){return backupFailure(error);}
   }
   if(kind==="inspect"){
    if(!validTarget(args[0]))return phase("invalid_input");
    const result=await workshop.inspect(args[0],current);
    if(!current())return phase("selection_changed");
    return phase(["file_readable","file_rejected"].includes(result?.phase)?result.phase:"unavailable");
   }
   if(kind==="install"){if(!validTarget(args[0]))return phase("invalid_input");const v=await workshop.install(args[0],current);return current()?v:phase(v.phase==="installed"?"outcome_unknown":"selection_changed");}
   if(!privateCurrent())return phase("sign_in_required");
   const owner=selected.account.accountId;
   if(kind==="pending"){const r=await workshop.list(owner,privateCurrent);if(!privateCurrent())return phase("session_changed");if(r.phase!=="available")return r;const settled=uncertain?r.operations.find(x=>x.requestId===uncertain):null;let resolved=null;if(uncertain&&(!settled||settled.terminal)){if(settled?.phase==="committed"){source=null;resolved="committed";}else if(settled)resolved=settled.phase;uncertain=null;}return {phase:"available",operations:r.operations.filter(x=>!x.terminal).map(({requestId,phase})=>({requestId,phase})),resolved};}
   if(kind==="chooseFile"||kind==="chooseScenario"){
    let captured;
    if(kind==="chooseFile"){const r=await dialog.showOpenDialog(parent,{title:"Choose a scenario",properties:["openFile"],filters:[{name:"Scenario files",extensions:["zip","json"]}]});if(!privateCurrent())return phase("session_changed");if(r.canceled||r.filePaths.length!==1)return phase("cancelled");source=null;captured=await readFile(r.filePaths[0],privateCurrent);}
    else{if(!local(args[0]))return phase("invalid_input");source=null;captured=await workshop.capture(args[0],privateCurrent);}
    if(!privateCurrent()||!captured||!Buffer.isBuffer(captured.bytes))return phase("selection_changed");
    const {bundle,preview}=await decodeFile(captured.bytes,captured.mediaType);
    if(!privateCurrent())return phase("session_changed");
    const title=typeof bundle.scenario.name==="string"?bundle.scenario.name.slice(0,512):"Untitled scenario";
    source={...captured,sourceId:randomUUID(),title};const cover=coverPreview(preview);return {phase:"selected",sourceId:source.sourceId,title,packageBytes:source.bytes.length,mediaType:source.mediaType,...(cover?{coverPreview:cover}:{})};
   }
   if(kind==="publish"){
    if(uncertain)return phase("reconciliation_required");
    const v=args[0],s=source;if(!input(v)||!s||v.sourceId!==s.sourceId)return phase("invalid_input");
    const {sourceId,...fields}=v,m=normalizeMetadata({requestId:randomUUID(),...fields,sha256:s.sha256,bytes:s.bytes.length,mediaType:s.mediaType});
    const consent=await dialog.showMessageBox(parent,{type:"question",title:"Publish scenario",message:v.scenarioId?"Publish an update to this scenario?":"Share this scenario publicly?",detail:m.title+"\n"+m.bytes.toLocaleString("en-US")+" bytes\nOther players will be able to download and play it. Only share content you have permission to share."+(Object.hasOwn(m,"coverBase64")?"\nIncludes custom Workshop cover artwork.":""),buttons:["Cancel","Publish"],defaultId:0,cancelId:0,noLink:true});
    if(!privateCurrent()||source!==s)return phase("selection_changed");if(consent.response!==1)return phase("cancelled");
    uncertain=m.requestId;const r=await workshop.publish(owner,m,s.bytes,privateCurrent);
    if(!privateCurrent())return phase("outcome_unknown");if(r.phase==="committed"){source=null;uncertain=null;}return r;
   }
   if(kind==="check"){
    if(!uuid(args[0]))return phase("invalid_input");
    const listed=await workshop.list(owner,privateCurrent);if(!privateCurrent()||listed.phase!=="available"||!listed.operations.some(x=>x.requestId===args[0]&&!x.terminal))return phase("not_found");
    const r=await workshop.check(owner,args[0],privateCurrent);if(!privateCurrent())return phase("session_changed");
    if(r.phase==="committed"){source=null;uncertain=null;}return r;
   }
   if(kind==="retry"){
    if(!uuid(args[0]))return phase("invalid_input");
    const listed=await workshop.list(owner,privateCurrent);if(!privateCurrent()||listed.phase!=="available"||!listed.operations.some(x=>x.requestId===args[0]&&!x.terminal))return phase("not_found");
    const consent=await dialog.showMessageBox(parent,{type:"question",title:"Resume upload",message:"Resume your unfinished upload?",detail:"We will continue your previous upload using the same file. This will not create a duplicate scenario or version.",buttons:["Cancel","Resume"],defaultId:0,cancelId:0,noLink:true});
    if(!privateCurrent())return phase("session_changed");if(consent.response!==1)return phase("cancelled");
    uncertain=args[0];const r=await workshop.retry(owner,args[0],privateCurrent);if(!privateCurrent())return phase("outcome_unknown");if(r.phase==="committed"){source=null;uncertain=null;}return r;
   }
   return phase("invalid_input");
  }catch(e){if(kind==="chooseFile"||kind==="chooseScenario"){source=null;return phase(privateCurrent()?fileFailure(e?.code):"session_changed");}return phase("unavailable");}finally{busy=false;}
 }
 function dispose(){if(closed)return;closed=true;changed();unsubscribe();for(const ch of registered)ipcMain.removeHandler(ch);webContents.removeListener("did-start-loading",start);webContents.removeListener("did-stop-loading",stop);webContents.removeListener("destroyed",dispose);webContents.removeListener("render-process-gone",dispose);}
 try{for(const k of Object.keys(ordinaryChannels)){if(k==="flag"&&typeof workshop.flag!=="function")continue;if(k==="backup"&&typeof workshop.backup!=="function")continue;if(k==="inspect"&&typeof workshop.inspect!=="function")continue;const ch=ordinaryChannels[k];ipcMain.handle(ch,(e,...args)=>run(e,args,k));registered.push(ch);}webContents.on("did-start-loading",start);webContents.on("did-stop-loading",stop);webContents.once("destroyed",dispose);webContents.once("render-process-gone",dispose);return Object.freeze({dispose});}catch(e){dispose();throw e;}
}
