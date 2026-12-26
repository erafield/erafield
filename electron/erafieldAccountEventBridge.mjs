// /10 event-driven presentation bridge. Cached presentation is never a grant.
// Exact game frame, native delivery sequence and per-operation generation.
import {projectAccountSecurity,securityMethods,validPresentedRename} from "../src/runtime/erafieldAccountSecurityProjection.js";
const origin="http://127.0.0.1:4180",neutral=()=>Object.freeze({phase:"unavailable",assurance:null,presentationEpoch:null,displayName:null,persistence:"unavailable",activity:"idle"}),phase=p=>Object.freeze({phase:p});
const signInPhases=new Set(["signed_in_unverified","signed_in_session_only","sign_in_denied","sign_out_required","invalid_input","busy","unavailable","cancelled","revocation_unconfirmed","outcome_unknown"]),signOutPhases=new Set(["signed_out","revocation_unconfirmed","busy","unavailable","outcome_unknown"]);
export function installNativeAccountEventBridge({ipcMain,webContents,runtime,openSignIn}={}){
 if(typeof ipcMain?.handle!=="function"||typeof ipcMain?.removeHandler!=="function"||!["on","removeListener","send","isDestroyed"].every(k=>typeof webContents?.[k]!=="undefined")||!["getPresentation","subscribePresentation","reconcilePresentation","readPresentationDetails","signOut"].every(k=>typeof runtime?.[k]==="function")||typeof openSignIn!=="function")throw Error("Invalid account event bridge.");
 let closed=false,loading=false,epoch=0,delivery=0,busy=false,unsubscribe,reading=null;
 const handlers=[];
 const frame=f=>{try{const u=new URL(f?.url);return !closed&&!loading&&!webContents.isDestroyed()&&f===webContents.mainFrame&&u.origin===origin&&u.pathname==="/"&&!u.username&&!u.password&&!u.search&&!u.hash;}catch{return false;}};
 const allowed=(e,args)=>args.length===0&&e?.sender===webContents&&frame(e.senderFrame);
 const fresh=(f,m)=>m===epoch&&frame(f);
 function notify(){try{if(frame(webContents.mainFrame))webContents.send("erafield:account-status:changed");}catch{}}
 function start(){loading=true;epoch++;}function stop(){loading=false;epoch++;notify();}
 function packet(v=runtime.getPresentation()){return Object.freeze({sequence:++delivery,view:v});}
 const read=(e,...args)=>allowed(e,args)?packet():null;
 async function verify(e,...args){if(!allowed(e,args))return null;const f=e.senderFrame,m=epoch;try{await runtime.reconcilePresentation("user_check");return fresh(f,m)?packet():null;}catch{return fresh(f,m)?packet(neutral()):null;}}
 async function operation(e,args,method){
  if(!allowed(e,method==="renameAccount"?[]:args)||method==="renameAccount"&&(args.length!==1||!validPresentedRename(args[0])))return phase("unavailable");
  const f=e.senderFrame,m=epoch;
  if(method==="accountStatus"){
   if(busy)return phase("busy");
   if(reading&&reading.f===f&&reading.m===m)return reading.promise;
   const before=runtime.getPresentation(),entry={f,m,promise:null};reading=entry;
   entry.promise=(async()=>{try{const r=await runtime.readPresentationDetails({force:true}),after=runtime.getPresentation();
    if(!fresh(f,m)||before.phase!=="verified"||after.phase!=="verified"||!before.presentationEpoch||before.presentationEpoch!==after.presentationEpoch)return phase("session_changed");
    const v=projectAccountSecurity(r?.detail,"accountStatus");return v.phase==="complete"&&after.assurance?.username!==v.username?phase("session_changed"):v;
   }catch{return phase("unavailable");}finally{if(reading===entry)reading=null;}})();return entry.promise;
  }
  if(busy||reading)return phase("busy");busy=true;
  try{
   const r=await (method==="openSignIn"?openSignIn():runtime[method](...args));
   if(!fresh(f,m))return phase("outcome_unknown");
   if(method==="openSignIn"||method==="signOut")return r&&Object.keys(r).length===1&&(method==="openSignIn"?signInPhases:signOutPhases).has(r.phase)?phase(r.phase):phase("unavailable");
   return projectAccountSecurity(r,method);
  }catch{return phase("outcome_unknown");}finally{busy=false;notify();}
 }
 function dispose(){if(closed)return;closed=true;epoch++;for(const h of handlers)ipcMain.removeHandler(h);for(const [k,f] of events)webContents.removeListener(k,f);unsubscribe?.();}
 const events=[["did-start-loading",start],["did-stop-loading",stop],["render-process-gone",dispose],["destroyed",dispose]];
 try{const add=(k,f)=>{ipcMain.handle(k,f);handlers.push(k);};add("erafield:account-status:read",read);add("erafield:account-status:verify",verify);add("erafield:account-lifecycle:open-sign-in",(e,...a)=>operation(e,a,"openSignIn"));add("erafield:account-lifecycle:sign-out",(e,...a)=>operation(e,a,"signOut"));for(const k of securityMethods)if(k==="accountStatus"||typeof runtime[k]==="function")add("erafield:account-security:"+k,(e,...a)=>operation(e,a,k));for(const [k,f] of events)webContents.on(k,f);unsubscribe=runtime.subscribePresentation(notify);if(typeof unsubscribe!=="function")throw Error("Invalid presentation subscription.");}catch(e){dispose();throw e;}
 return Object.freeze({dispose});
}
