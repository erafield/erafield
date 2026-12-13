// Sandboxed preload: named status and optional lifecycle capabilities. Do not expose
// ipcRenderer, event objects, credentials or general request methods.
const {contextBridge,ipcRenderer}=require("electron");
const verifyChannel="erafield:account-status:verify",changedChannel="erafield:account-status:changed";
if(process.isMainFrame){
 let active=null;
 contextBridge.exposeInMainWorld("erafieldAccountStatus",Object.freeze({
  verify:()=>ipcRenderer.invoke(verifyChannel),
  subscribeSessionChange(listener){
   if(typeof listener!=="function"||active!==null)throw Error("ACCOUNT_STATUS_SUBSCRIPTION_UNAVAILABLE");
   const relay=()=>{try{listener();}catch{}};
   active=relay;ipcRenderer.on(changedChannel,relay);
   return ()=>{if(active===relay){active=null;ipcRenderer.removeListener(changedChannel,relay);}};
  }
 }));
 if(Array.isArray(process.argv)&&process.argv.includes("--erafield-account-lifecycle")){
  contextBridge.exposeInMainWorld("erafieldAccountLifecycle",Object.freeze({
   openSignIn:()=>ipcRenderer.invoke("erafield:account-lifecycle:open-sign-in"),
   signOut:()=>ipcRenderer.invoke("erafield:account-lifecycle:sign-out")
  }));
 }
 if(Array.isArray(process.argv)&&process.argv.includes("--erafield-connected-content")){
  contextBridge.exposeInMainWorld("erafieldConnectedContent",Object.freeze({
   downloadWorkshop:({scenarioId,versionId,packageBytes})=>ipcRenderer.invoke("erafield:content:download-workshop",{scenarioId,versionId,packageBytes}),
   cloudList:()=>ipcRenderer.invoke("erafield:content:cloud-list"),
   downloadCloud:revisionId=>ipcRenderer.invoke("erafield:content:download-cloud",revisionId)
  }));
 }
 if(Array.isArray(process.argv)&&process.argv.includes("--erafield-connected-content")&&process.argv.includes("--erafield-native-library-content")){
  contextBridge.exposeInMainWorld("erafieldNativeLibraryContent",Object.freeze({
   installWorkshop:({scenarioId,versionId,packageBytes})=>ipcRenderer.invoke("erafield:content:install-scenario",{scenarioId,versionId,packageBytes}),
   restoreCloud:revisionId=>ipcRenderer.invoke("erafield:content:restore-campaign",revisionId)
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
