// Native-only renderer composition. The bridge is presentation, never account
// authority or a grant to call private operations. Missing bridge stays closed.
import {createErafieldAssuranceController,createErafieldEventAssuranceController,isErafieldAccountController} from "./erafieldAccountController.js";
import {projectAccountSecurity,securityMethods,validPresentedRename} from "./erafieldAccountSecurityProjection.js";
const securityByController=new WeakMap(),detailsByController=new WeakMap();
const detailLifetimeMs=15*60*1000;
// Cache only sanitized presentation, bound to a native process-local epoch.
export function getNativeAccountDetails(controller){
 if(!isErafieldAccountController(controller))return null;
 const entry=detailsByController.get(controller);
 return entry&&entry.epoch===controller.getPresentationEpoch()?entry.value:null;
}
export function nativeAccountDetailsDue(controller){const entry=detailsByController.get(controller);return !getNativeAccountDetails(controller)||performance.now()>=entry.expiresAt;}
export const getNativeAccountSecurity=controller=>isErafieldAccountController(controller)?securityByController.get(controller)??null:null;
const origin="http://127.0.0.1:4180";
const lifecycleByController=new WeakMap();
export const getNativeAccountLifecycle=controller=>isErafieldAccountController(controller)?lifecycleByController.get(controller)??null:null;
const phases=new Set(["signed_in_unverified","signed_in_session_only","sign_in_denied","sign_out_required","invalid_input","busy","unavailable","cancelled","outcome_unknown","signed_out","revocation_unconfirmed"]);
const phase=p=>Object.freeze({phase:p});
export function createNativeAccountPresentation({desktop=false,currentOrigin,bridge,lifecycle=null,security=null}={}){
 if(desktop!==true||currentOrigin!==origin||!bridge||typeof bridge!=="object"||
 ![2,3].includes(Object.keys(bridge).length)||Object.keys(bridge).length===3&&typeof bridge.read!=="function"||typeof bridge.verify!=="function"||typeof bridge.subscribeSessionChange!=="function")return null;
 try{
  const controller=typeof bridge.read==="function"?createErafieldEventAssuranceController(bridge):createErafieldAssuranceController({
   sessionClient:{verify:()=>bridge.verify(),invalidate(){}},
   subscribeSessionChange:fn=>bridge.subscribeSessionChange(fn)
  });
  if(lifecycle&&Object.keys(lifecycle).length===2&&typeof lifecycle.openSignIn==="function"&&typeof lifecycle.signOut==="function"){
   let busy=false;
   const run=async (method,...args)=>{
    if(!isErafieldAccountController(controller))return phase("unavailable");
    if(busy)return phase("busy");busy=true;
    try{
     const v=await lifecycle[method](...args);
     if(!isErafieldAccountController(controller))return phase("outcome_unknown");
     return v&&Object.keys(v).length===1&&phases.has(v.phase)?phase(v.phase):phase("unavailable");
    }catch{return phase("outcome_unknown");}finally{busy=false;}
   };
   lifecycleByController.set(controller,Object.freeze({openSignIn:preset=>preset==="staff_setup"&&controller.eventDriven?run("openSignIn","staff_setup"):run("openSignIn"),signOut:()=>run("signOut")}));
  }
  if(security&&typeof security==="object"){
   const keys=Object.keys(security);
   const management=["accountStatus","renameAccount"],remembered=["rememberSession","restoreRememberedSession","forgetRememberedSession"];
   const linking=["linkDiscord","cancelDiscordLink"];
   const supported=!linking.some(k=>keys.includes(k))||(controller.eventDriven&&management.every(k=>keys.includes(k)));
   if(supported&&keys.length&&keys.every(k=>securityMethods.includes(k)&&typeof security[k]==="function")&&[management,remembered,linking].every(group=>group.every(k=>keys.includes(k))||group.every(k=>!keys.includes(k)))){
    let busy=false,detailFlight=null;
    controller.subscribe(()=>{const entry=detailsByController.get(controller);if(entry&&(entry.epoch!==controller.getPresentationEpoch()||controller.getSnapshot().phase==="verified"&&controller.getSnapshot().assurance.username!==entry.value.username))detailsByController.delete(controller);});
    const run=async(method,args)=>{
     if(!isErafieldAccountController(controller))return phase("unavailable");
     if(method==="renameAccount"?!validPresentedRename(args[0])||args.length!==1:args.length!==0)return phase("invalid_input");
     const epoch=controller.getPresentationEpoch();
     if(method==="cancelDiscordLink"){
      if(!busy)return phase("unavailable");
      try{return projectAccountSecurity(await security.cancelDiscordLink(),method);}
      catch{return phase("outcome_unknown");}
     }
     if(method==="accountStatus"&&detailFlight&&detailFlight.epoch===epoch)return detailFlight.promise;
     if(busy)return phase("busy");
     busy=true;
     const task=Promise.resolve().then(async()=>{
      try{
       const v=projectAccountSecurity(await security[method](...args),method);
       if(!isErafieldAccountController(controller))return phase("outcome_unknown");
       if(method==="accountStatus"||method==="linkDiscord"){
        if(epoch!==controller.getPresentationEpoch())return phase("outcome_unknown");
        if(v.phase==="complete"&&epoch&&["verified","checking"].includes(controller.getSnapshot().phase))detailsByController.set(controller,{epoch,value:v,expiresAt:performance.now()+detailLifetimeMs});
        else if(!["busy","denied","cancelled","expired","not_linked"].includes(v.phase))detailsByController.delete(controller);
       }else if(method==="renameAccount")detailsByController.delete(controller);
       return v;
      }catch{if((method==="accountStatus"||method==="linkDiscord")&&epoch===controller.getPresentationEpoch())detailsByController.delete(controller);return phase("outcome_unknown");}
      finally{busy=false;if(detailFlight?.promise===task)detailFlight=null;}
     });
     if(method==="accountStatus")detailFlight={epoch,promise:task};
     return task;
    };
    securityByController.set(controller,Object.freeze(Object.fromEntries(keys.map(k=>[k,(...args)=>run(k,args)]))));
   }
  }
  return controller;
 }catch{return null;}
}

// One scheduler per renderer composition, not per navigation component.
// This is presentation reconciliation only. Trusted expiry/rotation and
// operation authorization remain in the native runtime.
export function startNativeAccountMaintenance({controller,document,window,clock=()=>performance.now(),schedule=(fn,ms)=>setTimeout(fn,ms),cancel=id=>clearTimeout(id)}={}){
 if(!isErafieldAccountController(controller)||controller.eventDriven===true||typeof document?.addEventListener!=="function"||typeof window?.addEventListener!=="function")return ()=>{};
 const healthyMs=15*60*1000,initialRetryMs=30000,maxRetryMs=5*60*1000;
 let stopped=false,timer=null,due=clock(),retryMs=initialRetryMs,prior=controller.getSnapshot().phase;
 const clear=()=>{if(timer!==null){cancel(timer);timer=null;}};
 const arm=()=>{
  clear();if(stopped||due===null||document.visibilityState==="hidden")return;
  timer=schedule(()=>{timer=null;if(stopped||document.visibilityState==="hidden")return;
   if(due===null)return;if(clock()<due){arm();return;}
   due=null;void controller.verify({quiet:true});
  },Math.max(0,due-clock()));
 };
 function changed(){
  if(stopped)return;
  const phase=controller.getSnapshot().phase,before=prior;prior=phase;
  if(phase==="checking"){due=null;clear();return;}
  if(phase==="verified"){retryMs=initialRetryMs;due=clock()+healthyMs;}
  else if(phase==="signed_out"||phase==="session_invalid"){retryMs=initialRetryMs;due=null;}
  else if(phase==="not_checked"&&before!=="checking"){due=clock()+250;}
  else{due=clock()+retryMs;retryMs=Math.min(maxRetryMs,retryMs*2);}
  arm();
 }
 function resume(){if(!stopped)arm();}
 const unsubscribe=controller.subscribe(changed);
 document.addEventListener("visibilitychange",resume);window.addEventListener("focus",resume);
 if(prior!=="not_checked")changed();else arm();
 return ()=>{if(stopped)return;stopped=true;clear();unsubscribe();document.removeEventListener("visibilitychange",resume);window.removeEventListener("focus",resume);};
}
