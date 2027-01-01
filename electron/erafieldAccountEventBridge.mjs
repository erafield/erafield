// /10 event-driven presentation bridge. Cached presentation is never a grant.
// Exact game frame, native delivery sequence and per-operation generation.
import {projectAccountSecurity,securityMethods,validPresentedRename} from "../src/runtime/erafieldAccountSecurityProjection.js";
const origin="http://127.0.0.1:4180",neutral=()=>Object.freeze({phase:"unavailable",assurance:null,presentationEpoch:null,displayName:null,persistence:"unavailable",activity:"idle"}),phase=p=>Object.freeze({phase:p});
const signInPhases=new Set(["signed_in_unverified","signed_in_session_only","sign_in_denied","sign_out_required","invalid_input","busy","unavailable","cancelled","revocation_unconfirmed","outcome_unknown"]),signOutPhases=new Set(["signed_out","revocation_unconfirmed","busy","unavailable","outcome_unknown"]);
export function installNativeAccountEventBridge({ipcMain,webContents,runtime,openSignIn,setupMethods=[]}={}){
 if(typeof ipcMain?.handle!=="function"||typeof ipcMain?.removeHandler!=="function"||!["on","removeListener","send","isDestroyed"].every(k=>typeof webContents?.[k]!=="undefined")||!["getPresentation","subscribePresentation","reconcilePresentation","readPresentationDetails","signOut"].every(k=>typeof runtime?.[k]==="function")||typeof openSignIn!=="function")throw Error("Invalid account event bridge.");
 let closed=false,loading=false,epoch=0,delivery=0,busy=false,unsubscribe,reading=null,linking=false;
 const handlers=[];
 const frame=f=>{try{const u=new URL(f?.url);return !closed&&!loading&&!webContents.isDestroyed()&&f===webContents.mainFrame&&u.origin===origin&&u.pathname==="/"&&!u.username&&!u.password&&!u.search&&!u.hash;}catch{return false;}};
 const allowed=(e,args)=>args.length===0&&e?.sender===webContents&&frame(e.senderFrame);
 const fresh=(f,m)=>m===epoch&&frame(f);
 function notify(){try{if(frame(webContents.mainFrame))webContents.send("erafield:account-status:changed");}catch{}}
 function stopLink(){if(linking)void Promise.resolve().then(()=>runtime.cancelDiscordLink()).catch(()=>{});}
 function start(){loading=true;epoch++;stopLink();}function stop(){loading=false;epoch++;notify();}
 function packet(v=runtime.getPresentation()){return Object.freeze({sequence:++delivery,view:v});}
 const read=(e,...args)=>allowed(e,args)?packet():null;
 async function verify(e,...args){if(!allowed(e,args))return null;const f=e.senderFrame,m=epoch;try{await runtime.reconcilePresentation("user_check");return fresh(f,m)?packet():null;}catch{return fresh(f,m)?packet(neutral()):null;}}
 function accountDetails(f,m){
  if(reading&&reading.f===f&&reading.m===m)return reading.promise;
  const before=runtime.getPresentation(),entry={f,m,promise:null};reading=entry;
  entry.promise=(async()=>{try{const r=await runtime.readPresentationDetails({force:true}),after=runtime.getPresentation();
   if(!fresh(f,m)||before.phase!=="verified"||after.phase!=="verified"||!before.presentationEpoch||before.presentationEpoch!==after.presentationEpoch)return phase("session_changed");
   const v=projectAccountSecurity(r?.detail,"accountStatus");return v.phase==="complete"&&after.assurance?.username!==v.username?phase("session_changed"):v;
  }catch{return phase("unavailable");}finally{if(reading===entry)reading=null;}})();return entry.promise;
 }
 async function operation(e,args,method){
  // A single optional screen selector. It grants no credential or account access.
  const setup=method==="openSignIn"&&args.length===1&&args[0]==="staff_setup";
  if(!allowed(e,method==="renameAccount"||setup?[]:args)||method==="renameAccount"&&(args.length!==1||!validPresentedRename(args[0])))return phase("unavailable");
  const f=e.senderFrame,m=epoch;
  if(method==="cancelDiscordLink"){
   if(!linking)return phase("unavailable");
   try{return projectAccountSecurity(await runtime.cancelDiscordLink(),method);}
   catch{return phase("outcome_unknown");}
  }
  if(method==="accountStatus")return busy?phase("busy"):accountDetails(f,m);
  if(busy||reading&&!setup)return phase("busy");busy=true;
  try{
   if(setup){
    // The game can request setup, but only the trusted account service can
    // supply the linked methods. Finish this read before ending the session.
    const before=runtime.getPresentation();
    if(before?.phase!=="verified"||!before.presentationEpoch||!before.assurance?.emailVerified||
       !before.assurance.profileComplete||before.assurance.mfaSatisfied!==false||!setupMethods.length)return phase("unavailable");
    const details=await accountDetails(f,m);
    const after=runtime.getPresentation();
    if(!fresh(f,m)||after?.phase!=="verified"||after.presentationEpoch!==before.presentationEpoch||
       !after.assurance?.emailVerified||!after.assurance.profileComplete||after.assurance.mfaSatisfied!==false||
       details.phase!=="complete"||details.username!==after.assurance.username||details.mfaSatisfied)return phase("unavailable");
    const linked=Object.freeze(setupMethods.filter(method=>details.linkedProviders.includes(method)));
    if(!linked.length)return phase("unavailable");
    const out=await runtime.signOut();
    if(!fresh(f,m)||out?.phase!=="signed_out"||runtime.getPresentation()?.phase!=="signed_out")return phase("unavailable");
    const result=await openSignIn("staff_setup",linked);
    return fresh(f,m)&&signInPhases.has(result?.phase)?phase(result.phase):phase("outcome_unknown");
   }
   if(method==="linkDiscord"){
    const before=runtime.getPresentation();
    if(before?.phase!=="verified"||!before.presentationEpoch||!before.assurance?.emailVerified||
       !before.assurance.profileComplete)return phase("session_invalid");
    const identity=before.presentationEpoch;
    const current=()=>fresh(f,m)&&runtime.getPresentation()?.phase==="verified"&&
      runtime.getPresentation()?.presentationEpoch===identity;
    linking=true;
    const outcome=await runtime.linkDiscord();
    if(!current())return phase("session_changed");
    if(outcome?.phase!=="linked")return projectAccountSecurity(outcome,method);
    // The worker has just refreshed the original account's provider list.
    const details=await runtime.readPresentationDetails({force:false});
    const result=projectAccountSecurity(details?.detail,"accountStatus");
    return current()&&result.phase==="complete"&&result.linkedProviders.includes("discord")&&
      runtime.getPresentation().assurance.username===result.username?result:phase("outcome_unknown");
   }
   const r=await (method==="openSignIn"?openSignIn(...args):runtime[method](...args));
   if(!fresh(f,m))return phase("outcome_unknown");
   if(method==="openSignIn"||method==="signOut")return r&&Object.keys(r).length===1&&(method==="openSignIn"?signInPhases:signOutPhases).has(r.phase)?phase(r.phase):phase("unavailable");
   return projectAccountSecurity(r,method);
  }catch{return phase("outcome_unknown");}finally{linking=false;busy=false;notify();}
 }
 function dispose(){if(closed)return;closed=true;epoch++;stopLink();for(const h of handlers)ipcMain.removeHandler(h);for(const [k,f] of events)webContents.removeListener(k,f);unsubscribe?.();}
 const events=[["did-start-loading",start],["did-stop-loading",stop],["render-process-gone",dispose],["destroyed",dispose]];
 try{const add=(k,f)=>{ipcMain.handle(k,f);handlers.push(k);};add("erafield:account-status:read",read);add("erafield:account-status:verify",verify);add("erafield:account-lifecycle:open-sign-in",(e,...a)=>operation(e,a,"openSignIn"));add("erafield:account-lifecycle:sign-out",(e,...a)=>operation(e,a,"signOut"));for(const k of securityMethods)if(k==="accountStatus"||typeof runtime[k]==="function")add("erafield:account-security:"+k,(e,...a)=>operation(e,a,k));for(const [k,f] of events)webContents.on(k,f);unsubscribe=runtime.subscribePresentation(notify);if(typeof unsubscribe!=="function")throw Error("Invalid presentation subscription.");}catch(e){dispose();throw e;}
 return Object.freeze({dispose});
}
