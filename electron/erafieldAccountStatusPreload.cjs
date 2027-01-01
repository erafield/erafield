// Sandboxed preload: named status and optional lifecycle capabilities. Do not expose
// ipcRenderer, event objects, credentials or general request methods.
const {contextBridge,ipcRenderer}=require("electron");
const verifyChannel="erafield:account-status:verify",changedChannel="erafield:account-status:changed";
const presenceOnly = process.argv?.includes("--erafield-presence-only");
if (process.isMainFrame && (presenceOnly || process.argv?.includes("--erafield-presence"))) {
  // A single, bounded status channel. No generic IPC or account access.
  contextBridge.exposeInMainWorld("erafieldDiscordPresence", Object.freeze({
    update(body) {
      let consent = false;
      try { consent = localStorage.getItem("erafield_discord_presence_v1") === "1"; } catch {}
      ipcRenderer.send("erafield:discord-presence", consent && typeof body === "string" && body.length <= 2048 ? body : null);
    }
  }));
}
if(process.isMainFrame && !presenceOnly){
 if(Array.isArray(process.argv)&&process.argv.includes("--erafield-desktop-updates")){
  contextBridge.exposeInMainWorld("erafieldDesktopUpdates",Object.freeze({
   check:()=>ipcRenderer.invoke("erafield:desktop:check-updates")
  }));
 }
 let active=null;
 contextBridge.exposeInMainWorld("erafieldAccountStatus",Object.freeze({
  verify:()=>ipcRenderer.invoke(verifyChannel),
  ...(Array.isArray(process.argv)&&process.argv.includes("--erafield-account-event-presentation")?{read:()=>ipcRenderer.invoke("erafield:account-status:read")}:{}),
  subscribeSessionChange(listener){
   if(typeof listener!=="function"||active!==null)throw Error("ACCOUNT_STATUS_SUBSCRIPTION_UNAVAILABLE");
   const relay=()=>{try{listener();}catch{}};
   active=relay;ipcRenderer.on(changedChannel,relay);
   return ()=>{if(active===relay){active=null;ipcRenderer.removeListener(changedChannel,relay);}};
  }
 }));
 if(Array.isArray(process.argv)&&process.argv.includes("--erafield-account-lifecycle")){
  contextBridge.exposeInMainWorld("erafieldAccountLifecycle",Object.freeze({
   openSignIn:(...args)=>ipcRenderer.invoke("erafield:account-lifecycle:open-sign-in",
    ...(args.length===1&&args[0]==="staff_setup"&&process.argv.includes("--erafield-account-event-presentation")?["staff_setup"]:[])),
   signOut:()=>ipcRenderer.invoke("erafield:account-lifecycle:sign-out")
  }));
 }
 if(Array.isArray(process.argv)&&(process.argv.includes("--erafield-account-management")||process.argv.includes("--erafield-remembered-session"))){
  const management=process.argv.includes("--erafield-account-management"),remembered=process.argv.includes("--erafield-remembered-session");
  contextBridge.exposeInMainWorld("erafieldAccountSecurity",Object.freeze({
   ...(management&&process.argv.includes("--erafield-link-discord")&&process.argv.includes("--erafield-account-event-presentation")?{
    linkDiscord:()=>ipcRenderer.invoke("erafield:account-security:linkDiscord"),
    cancelDiscordLink:()=>ipcRenderer.invoke("erafield:account-security:cancelDiscordLink")
   }:{}),
   ...(management?{accountStatus:()=>ipcRenderer.invoke("erafield:account-security:accountStatus"),renameAccount:v=>ipcRenderer.invoke("erafield:account-security:renameAccount",{expectedUsername:v?.expectedUsername,username:v?.username})}:{}),
   ...(remembered?{rememberSession:()=>ipcRenderer.invoke("erafield:account-security:rememberSession"),restoreRememberedSession:()=>ipcRenderer.invoke("erafield:account-security:restoreRememberedSession"),forgetRememberedSession:()=>ipcRenderer.invoke("erafield:account-security:forgetRememberedSession")}:{}),
  }));
 }
 if(Array.isArray(process.argv)&&process.argv.includes("--erafield-workshop-lifecycle")){
  contextBridge.exposeInMainWorld("erafieldWorkshopLifecycle",Object.freeze({
   action:v=>ipcRenderer.invoke("erafield:workshop-lifecycle:action",v),
   reviews:v=>ipcRenderer.invoke("erafield:workshop-lifecycle:reviews",v),
   ...(process.argv.includes("--erafield-saved-scenarios")?{savedScenarios:v=>ipcRenderer.invoke("erafield:workshop-lifecycle:action",v)}:{})
  }));
  if(process.argv.includes("--erafield-staff-moderation"))contextBridge.exposeInMainWorld("erafieldStaffModeration",Object.freeze({run:v=>ipcRenderer.invoke("erafield:staff-moderation:run",v)}));
 }
 if(Array.isArray(process.argv)&&process.argv.includes("--erafield-ordinary-workshop")){
  const invoke=(k,...args)=>ipcRenderer.invoke("erafield:ordinary-workshop:"+k,...args);
  if(process.argv.includes("--erafield-portable-saves")){
    contextBridge.exposeInMainWorld("erafieldFlags",Object.freeze({publish:v=>invoke("flag",v),activity:(flagId,action,rating=null)=>invoke("flag",{flagId,action,rating})}));
    contextBridge.exposeInMainWorld("erafieldBackups",Object.freeze({
      list:()=>invoke("backup",{operation:"list",id:null}),
      save:id=>invoke("backup",{operation:"upload",id}),
      restore:id=>invoke("backup",{operation:"restore",id}),
      automatic:id=>invoke("backup",{operation:"automatic",id}),
      stop:()=>invoke("backup",{operation:"stop",id:null}),
      status:()=>invoke("backup",{operation:"status",id:null}),
    }));
  }
  contextBridge.exposeInMainWorld("erafieldOrdinaryWorkshop",Object.freeze({install:v=>invoke("install",v),inspect:v=>invoke("inspect",v),chooseFile:()=>invoke("chooseFile"),chooseScenario:id=>invoke("chooseScenario",id),publish:v=>invoke("publish",v),pending:()=>invoke("pending"),retry:id=>invoke("retry",id),check:id=>invoke("check",id)}));
 }
 if(Array.isArray(process.argv)&&process.argv.includes("--erafield-connected-content")){
  contextBridge.exposeInMainWorld("erafieldConnectedContent",Object.freeze({
   downloadWorkshop:({scenarioId,versionId,packageBytes})=>ipcRenderer.invoke("erafield:content:download-workshop",{scenarioId,versionId,packageBytes}),
   ...(process.argv.includes("--erafield-workshop-content-only")?{}:{cloudList:()=>ipcRenderer.invoke("erafield:content:cloud-list"),downloadCloud:revisionId=>ipcRenderer.invoke("erafield:content:download-cloud",revisionId)})
  }));
 }
 if(Array.isArray(process.argv)&&process.argv.includes("--erafield-connected-content")&&process.argv.includes("--erafield-native-library-content")){
  contextBridge.exposeInMainWorld("erafieldNativeLibraryContent",Object.freeze({
   installWorkshop:({scenarioId,versionId,packageBytes})=>ipcRenderer.invoke("erafield:content:install-scenario",{scenarioId,versionId,packageBytes}),
   ...(process.argv.includes("--erafield-workshop-content-only")?{}:{restoreCloud:revisionId=>ipcRenderer.invoke("erafield:content:restore-campaign",revisionId)})
  }));
 }
 if(Array.isArray(process.argv)&&["--erafield-connected-content","--erafield-native-library-content","--erafield-native-outbound-content"].every(flag=>process.argv.includes(flag))){
  contextBridge.exposeInMainWorld("erafieldNativeOutboundContent",Object.freeze({
   list:()=>ipcRenderer.invoke("erafield:content:outbound-list"),
   prepare:v=>ipcRenderer.invoke("erafield:content:outbound-prepare",v?.kind==="cloud"?{kind:v.kind,localId:v.localId}:{kind:v?.kind,localId:v?.localId,title:v?.title,categories:v?.categories,tags:v?.tags}),
   act:({requestId,action,fingerprint})=>ipcRenderer.invoke("erafield:content:outbound-act",{requestId,action,fingerprint})
  }));
 }
}
