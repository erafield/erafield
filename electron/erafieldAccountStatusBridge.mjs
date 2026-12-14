// Trusted Electron-main status and optional lifecycle bridge. The game
// renderer receives only assurance and a process-local presentation epoch.
import {randomBytes} from "node:crypto";
import {createErafieldAccountController} from "../src/runtime/erafieldAccountController.js";
import {projectAccountSecurity,securityMethods,validPresentedUsername,validPresentedRename} from "../src/runtime/erafieldAccountSecurityProjection.js";
export const ACCOUNT_STATUS_VERIFY="erafield:account-status:verify";
export const ACCOUNT_STATUS_CHANGED="erafield:account-status:changed";
export const ACCOUNT_SIGN_IN="erafield:account-lifecycle:open-sign-in";
export const ACCOUNT_SIGN_OUT="erafield:account-lifecycle:sign-out";
const origin="http://127.0.0.1:4180";
const state=phase=>Object.freeze({phase,assurance:null});
const lifecyclePhase=phase=>Object.freeze({phase});
const signInPhases=new Set(["signed_in_unverified","signed_in_session_only","sign_in_denied","sign_out_required","invalid_input","busy","unavailable","cancelled","revocation_unconfirmed","outcome_unknown"]);
const signOutPhases=new Set(["signed_out","revocation_unconfirmed","busy","unavailable","outcome_unknown"]);
// One attempt per native runtime, not per renderer, menu or window.
const startupByRuntime=new WeakMap();
const profileLifetimeMs=60*60*1000;
export function installNativeAccountStatusBridge({ipcMain,webContents,runtime,openSignIn=null,restoreOnStartup=false}={}){
 if(typeof ipcMain?.handle!=="function"||typeof ipcMain?.removeHandler!=="function"||
 !webContents||!["on","removeListener","send","isDestroyed"].every(k=>typeof webContents[k]==="function")||
 webContents.isDestroyed()||typeof runtime?.sessionClient?.verify!=="function"||
 typeof runtime?.sessionClient?.invalidate!=="function"||typeof runtime?.subscribeSessionChange!=="function"||
 typeof restoreOnStartup!=="boolean"||restoreOnStartup&&typeof runtime.restoreRememberedSession!=="function")
 throw Error("INVALID_ACCOUNT_STATUS_BRIDGE");
 if(openSignIn!==null&&(typeof openSignIn!=="function"||typeof runtime.signOut!=="function"))throw Error("INVALID_ACCOUNT_LIFECYCLE_BRIDGE");
 const controller=createErafieldAccountController({sessionClient:runtime.sessionClient,subscribeSessionChange:fn=>runtime.subscribeSessionChange(fn)});
 let disposed=false,loading=false,generation=0,frameEpoch=0,busy=false,unsubscribe,reading=null,restoring=false,identity=null;
 const registered=new Set();
 const validFrame=frame=>{
  try{
   if(disposed||webContents.isDestroyed()||!frame||frame!==webContents.mainFrame)return false;
   const url=new URL(frame.url);
   return url.origin===origin&&url.pathname==="/"&&!url.username&&!url.password&&!url.search&&!url.hash;
  }catch{return false;}
 };
 function notify(){
  generation++;identity=null;
  try{if(validFrame(webContents.mainFrame))webContents.send(ACCOUNT_STATUS_CHANGED);}catch{/* Renderer has gone. */}
 }
 function sessionChanged(){
  // Startup restore is exclusive and is followed by a fresh verification.
  // Frame changes still fence it independently; no transient signed-out push.
  if(!restoring)notify();
 }
 function start(){loading=true;frameEpoch++;try{runtime.sessionClient.invalidate();}catch{}notify();}
 function stop(){loading=false;frameEpoch++;notify();}
 function dispose(){
  if(disposed)return;disposed=true;generation++;identity=null;
  for(const channel of registered)ipcMain.removeHandler(channel);registered.clear();
  for(const [name,fn] of events)webContents.removeListener(name,fn);
  try{unsubscribe?.();}finally{controller.dispose();}
 }
 const events=[["did-start-loading",start],["did-stop-loading",stop],["render-process-gone",dispose],["destroyed",dispose]];
 const fresh=(frame,mine,epoch)=>!disposed&&!loading&&mine===generation&&epoch===frameEpoch&&validFrame(frame);
 async function restoreOnce(){
  if(!restoreOnStartup)return true;
  let attempt=startupByRuntime.get(runtime);
  if(!attempt){
   attempt={phase:null,promise:null};startupByRuntime.set(runtime,attempt);
   attempt.promise=Promise.resolve().then(()=>runtime.restoreRememberedSession()).then(v=>{
    const p=v&&Object.keys(v).length===1?v.phase:null;
    attempt.phase=["restored","restored_session_only","sign_in_required"].includes(p)?"settled":"unconfirmed";
   },()=>{attempt.phase="unconfirmed";});
  }
  restoring=true;
  try{await attempt.promise;return attempt.phase==="settled";}
  finally{restoring=false;}
 }
 function resolveStartup(){
  const a=startupByRuntime.get(runtime);
  if(a)a.phase="settled";else if(restoreOnStartup)startupByRuntime.set(runtime,{phase:"settled",promise:Promise.resolve()});
 }
 function setIdentity(accountId,username){
  const next=identity?.accountId===accountId?identity.epoch:randomBytes(16).toString("hex");
  identity={accountId,username,epoch:next,expiresAt:performance.now()+profileLifetimeMs};
  return identity;
 }
 function projected(result,id){
  return Object.freeze({phase:"verified",assurance:Object.freeze({...result.assurance,username:id.username}),presentationEpoch:id.epoch});
 }
 // Join identical reads. Different read types serialize so the trusted
 // runtime's authoritative state cannot be invalidated by an overlapping read.
 async function read(event,kind,fn,failure){
  const frame=event.senderFrame,mine=generation,epoch=frameEpoch;
  if(reading){
   const current=reading;
   if(current.frame===frame&&current.generation===mine&&current.epoch===epoch&&current.kind===kind)return current.promise;
   await current.promise;
   if(!fresh(frame,mine,epoch)||busy)return failure("not_checked");
   return read(event,kind,fn,failure);
  }
  if(busy)return failure(kind==="verify"?"not_checked":"busy");
  const entry={frame,generation:mine,epoch,kind,promise:null};
  entry.promise=Promise.resolve().then(()=>fresh(frame,mine,epoch)?fn(frame,mine,epoch):failure("not_checked"))
   .catch(()=>failure("unavailable")).finally(()=>{if(reading===entry)reading=null;});
  reading=entry;return entry.promise;
 }
 async function verify(event,...args){
  if(args.length||event?.sender!==webContents||!validFrame(event.senderFrame)||loading)return state("unavailable");
  return read(event,"verify",async(frame,mine,epoch)=>{
   if(!await restoreOnce()){identity=null;return state("unavailable");}
   if(!fresh(frame,mine,epoch))return state("not_checked");
   let result=await controller.verify();
   if(!fresh(frame,mine,epoch))return state("not_checked");
   if(result.phase!=="verified"||!result.assurance.emailVerified||!result.assurance.profileComplete){identity=null;return result;}
   if(typeof runtime.profileStatus!=="function"||typeof runtime.sessionClient.getState!=="function")return result;
   const before=runtime.sessionClient.getState();
   if(before?.phase!=="verified"||!before.account?.accountId){identity=null;return state("not_checked");}
   // Username is presentation only, never cached assurance. Each verification
   // above is fresh. Cache is scoped to the canonical native account and bounded.
   if(identity?.accountId===before.account.accountId&&identity.expiresAt>performance.now())return projected(result,identity);
   if(identity?.accountId!==before.account.accountId)identity=null;
   const profile=await runtime.profileStatus();
   if(!fresh(frame,mine,epoch))return state("not_checked");
   // Current runtime invalidates on GET profile; retain the second authoritative
   // verification until TECHNICAL supplies a reviewed alternative.
   result=await controller.verify();
   if(!fresh(frame,mine,epoch))return state("not_checked");
   const after=runtime.sessionClient.getState();
   if(after?.phase!=="verified"||after.account?.accountId!==before.account.accountId){identity=null;return state("not_checked");}
   if(result.phase==="verified"&&result.assurance.emailVerified&&result.assurance.profileComplete&&profile?.phase==="complete"&&Object.keys(profile).length===2&&validPresentedUsername(profile.username))return projected(result,setIdentity(after.account.accountId,profile.username));
   identity=null;return result;
  },state);
 }
 async function lifecycle(event,args,kind){
  if(args.length||event?.sender!==webContents||!validFrame(event.senderFrame)||loading)return lifecyclePhase("unavailable");
  if(busy||reading)return lifecyclePhase("busy");
  busy=true;const epoch=frameEpoch,frame=event.senderFrame;notify();
  try{
   const value=await (kind==="in"?openSignIn():runtime.signOut());
   if(disposed||epoch!==frameEpoch||loading||!validFrame(frame))return lifecyclePhase("outcome_unknown");
   const phases=kind==="in"?signInPhases:signOutPhases;
   if(!value||Object.keys(value).length!==1||!phases.has(value.phase))return lifecyclePhase("unavailable");
   if(["signed_in_unverified","signed_in_session_only","signed_out"].includes(value.phase))resolveStartup();
   return lifecyclePhase(value.phase);
  }catch{return lifecyclePhase("outcome_unknown");}
  finally{busy=false;if(!disposed)notify();}
 }
 async function security(event,args,method){
  if(event?.sender!==webContents||!validFrame(event.senderFrame)||loading||typeof runtime[method]!=="function"||(method==="renameAccount"?args.length!==1||!validPresentedRename(args[0]):args.length!==0))return lifecyclePhase("unavailable");
  if(method==="accountStatus")return read(event,method,async(frame,mine,epoch)=>{
   const v=projectAccountSecurity(await runtime[method](),method);
   if(!fresh(frame,mine,epoch))return lifecyclePhase("outcome_unknown");
   if(v.phase==="complete"&&typeof runtime.sessionClient.getState==="function"){
    const actual=runtime.sessionClient.getState();
    if(actual?.phase!=="verified"||!actual.account?.accountId||actual.account.emailVerified!==true||actual.account.profileComplete!==true||identity&&identity.accountId!==actual.account.accountId){
     notify();return lifecyclePhase("session_changed");
    }
    setIdentity(actual.account.accountId,v.username);
   }
   if(["session_invalid","session_changed"].includes(v.phase)){identity=null;notify();}
   return v;
  },p=>lifecyclePhase(p==="not_checked"?"outcome_unknown":p));
  if(busy||reading)return lifecyclePhase("busy");
  busy=true;const epoch=frameEpoch,frame=event.senderFrame;
  // Device custody changes alone do not change the canonical identity.
  // Actual runtime session events still invalidate every authority/cache.
  const affectsIdentity=method==="renameAccount"||method==="restoreRememberedSession";
  if(affectsIdentity)notify();
  try{
   const v=await runtime[method](...args);
   if(disposed||epoch!==frameEpoch||loading||!validFrame(frame))return lifecyclePhase("outcome_unknown");
   const result=projectAccountSecurity(v,method);
   if(method==="restoreRememberedSession"&&["restored","restored_session_only","sign_in_required"].includes(result.phase)||method==="forgetRememberedSession"&&result.phase==="forgotten")resolveStartup();
   if(["session_invalid","session_changed","revocation_unconfirmed"].includes(result.phase))notify();
   return result;
  }catch{return lifecyclePhase("outcome_unknown");}
  finally{busy=false;if(affectsIdentity&&!disposed)notify();}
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
  unsubscribe=runtime.subscribeSessionChange(sessionChanged);
  if(typeof unsubscribe!=="function")throw Error("INVALID_ACCOUNT_STATUS_SUBSCRIPTION");
 }catch(e){dispose();throw e;}
 return Object.freeze({dispose});
}
