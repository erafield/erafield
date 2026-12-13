// Trusted Electron-main status and optional lifecycle bridge. The game
// renderer receives only assurance and can request the isolated sign-in window.
import {createErafieldAccountController} from "../src/runtime/erafieldAccountController.js";
import {projectAccountSecurity,securityMethods,validPresentedUsername,validPresentedRename} from "../src/runtime/erafieldAccountSecurityProjection.js";
export const ACCOUNT_STATUS_VERIFY="erafield:account-status:verify";
export const ACCOUNT_STATUS_CHANGED="erafield:account-status:changed";
export const ACCOUNT_SIGN_IN="erafield:account-lifecycle:open-sign-in";
export const ACCOUNT_SIGN_OUT="erafield:account-lifecycle:sign-out";
const origin="http://127.0.0.1:4180";
const state=phase=>Object.freeze({phase,assurance:null});
const lifecyclePhase=phase=>Object.freeze({phase});
const signInPhases=new Set(["signed_in_unverified","sign_in_denied","sign_out_required","invalid_input","busy","unavailable","cancelled","outcome_unknown"]);
const signOutPhases=new Set(["signed_out","revocation_unconfirmed","busy","unavailable","outcome_unknown"]);
export function installNativeAccountStatusBridge({ipcMain,webContents,runtime,openSignIn=null}={}){
 if(typeof ipcMain?.handle!=="function"||typeof ipcMain?.removeHandler!=="function"||
 !webContents||!["on","removeListener","send","isDestroyed"].every(k=>typeof webContents[k]==="function")||
 webContents.isDestroyed()||typeof runtime?.sessionClient?.verify!=="function"||
 typeof runtime?.sessionClient?.invalidate!=="function"||typeof runtime?.subscribeSessionChange!=="function")
 throw Error("INVALID_ACCOUNT_STATUS_BRIDGE");
 if(openSignIn!==null&&(typeof openSignIn!=="function"||typeof runtime.signOut!=="function"))throw Error("INVALID_ACCOUNT_LIFECYCLE_BRIDGE");
 const controller=createErafieldAccountController({sessionClient:runtime.sessionClient,subscribeSessionChange:fn=>runtime.subscribeSessionChange(fn)});
 let disposed=false,loading=false,generation=0,frameEpoch=0,busy=false,unsubscribe;
 const registered=new Set();
 const validFrame=frame=>{
  try{
   if(disposed||webContents.isDestroyed()||!frame||frame!==webContents.mainFrame)return false;
   const url=new URL(frame.url);
   return url.origin===origin&&url.pathname==="/"&&!url.username&&!url.password&&!url.search&&!url.hash;
  }catch{return false;}
 };
 function notify(){
  generation++;
  try{if(validFrame(webContents.mainFrame))webContents.send(ACCOUNT_STATUS_CHANGED);}catch{/* Renderer has gone. */}
 }
 function start(){loading=true;frameEpoch++;try{runtime.sessionClient.invalidate();}catch{}notify();}
 function stop(){loading=false;frameEpoch++;notify();}
 function dispose(){
  if(disposed)return;disposed=true;generation++;
  for(const channel of registered)ipcMain.removeHandler(channel);registered.clear();
  for(const [name,fn] of events)webContents.removeListener(name,fn);
  try{unsubscribe?.();}finally{controller.dispose();}
 }
 const events=[["did-start-loading",start],["did-stop-loading",stop],["render-process-gone",dispose],["destroyed",dispose]];
 async function verify(event,...args){
  if(args.length||event?.sender!==webContents||!validFrame(event.senderFrame)||loading||busy)return state("unavailable");
  busy=true;const mine=generation,frame=event.senderFrame;
  try{
   let result=await controller.verify();
   if(disposed||mine!==generation||loading||!validFrame(frame))return state("not_checked");
   if(result.phase==="verified"&&result.assurance.emailVerified&&result.assurance.profileComplete&&typeof runtime.profileStatus==="function"&&typeof runtime.sessionClient.getState==="function"){
    const before=runtime.sessionClient.getState();
    if(before?.phase!=="verified"||!before.account?.accountId)return state("not_checked");
    const profile=await runtime.profileStatus();
    if(disposed||mine!==generation||loading||!validFrame(frame))return state("not_checked");
    result=await controller.verify();
    if(disposed||mine!==generation||loading||!validFrame(frame))return state("not_checked");
    const after=runtime.sessionClient.getState();
    if(after?.phase!=="verified"||after.account?.accountId!==before.account.accountId)return state("not_checked");
    if(result.phase==="verified"&&result.assurance.emailVerified&&result.assurance.profileComplete&&profile?.phase==="complete"&&Object.keys(profile).length===2&&validPresentedUsername(profile.username))return Object.freeze({phase:"verified",assurance:Object.freeze({...result.assurance,username:profile.username})});
   }
   return result;
  }catch{return state("unavailable");}
  finally{busy=false;}
 }
 async function lifecycle(event,args,kind){
  if(args.length||event?.sender!==webContents||!validFrame(event.senderFrame)||loading)return lifecyclePhase("unavailable");
  if(busy)return lifecyclePhase("busy");
  busy=true;const epoch=frameEpoch,frame=event.senderFrame;notify();
  try{
   const value=await (kind==="in"?openSignIn():runtime.signOut());
   if(disposed||epoch!==frameEpoch||loading||!validFrame(frame))return lifecyclePhase("outcome_unknown");
   const phases=kind==="in"?signInPhases:signOutPhases;
   return value&&Object.keys(value).length===1&&phases.has(value.phase)?lifecyclePhase(value.phase):lifecyclePhase("unavailable");
  }catch{return lifecyclePhase("outcome_unknown");}
  finally{busy=false;if(!disposed)notify();}
 }
 async function security(event,args,method){
  if(event?.sender!==webContents||!validFrame(event.senderFrame)||loading||typeof runtime[method]!=="function"||(method==="renameAccount"?args.length!==1||!validPresentedRename(args[0]):args.length!==0))return lifecyclePhase("unavailable");
  if(busy)return lifecyclePhase("busy");
  const mutation=method!=="accountStatus";busy=true;const epoch=frameEpoch,frame=event.senderFrame;if(mutation)notify();
  const mine=generation;
  try{
   const v=await runtime[method](...args);
   if(disposed||epoch!==frameEpoch||loading||!validFrame(frame)||!mutation&&mine!==generation)return lifecyclePhase("outcome_unknown");
   return projectAccountSecurity(v,method);
  }catch{return lifecyclePhase("outcome_unknown");}
  finally{busy=false;if(mutation&&!disposed)notify();}
 }
 try{
  const register=(channel,handler)=>{ipcMain.handle(channel,handler);registered.add(channel);};
  register(ACCOUNT_STATUS_VERIFY,verify);
  if(openSignIn!==null){
   register(ACCOUNT_SIGN_IN,(event,...args)=>lifecycle(event,args,"in"));
   register(ACCOUNT_SIGN_OUT,(event,...args)=>lifecycle(event,args,"out"));
  }
  for(const method of securityMethods)if(typeof runtime[method]==="function")register("erafield:account-security:"+method,(event,...args)=>security(event,args,method));
  for(const [name,fn] of events)webContents.on(name,fn);
  unsubscribe=runtime.subscribeSessionChange(notify);
  if(typeof unsubscribe!=="function")throw Error("INVALID_ACCOUNT_STATUS_SUBSCRIPTION");
 }catch(e){dispose();throw e;}
 return Object.freeze({dispose});
}
