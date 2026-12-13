// Native-only renderer composition. The bridge is presentation, never account
// authority or a grant to call private operations. Missing bridge stays closed.
import {createErafieldAssuranceController,isErafieldAccountController} from "./erafieldAccountController.js";
import {projectAccountSecurity,securityMethods,validPresentedRename} from "./erafieldAccountSecurityProjection.js";
const securityByController=new WeakMap();
export const getNativeAccountSecurity=controller=>isErafieldAccountController(controller)?securityByController.get(controller)??null:null;
const origin="http://127.0.0.1:4180";
const lifecycleByController=new WeakMap();
export const getNativeAccountLifecycle=controller=>isErafieldAccountController(controller)?lifecycleByController.get(controller)??null:null;
const phases=new Set(["signed_in_unverified","sign_in_denied","sign_out_required","invalid_input","busy","unavailable","cancelled","outcome_unknown","signed_out","revocation_unconfirmed"]);
const phase=p=>Object.freeze({phase:p});
export function createNativeAccountPresentation({desktop=false,currentOrigin,bridge,lifecycle=null,security=null}={}){
 if(desktop!==true||currentOrigin!==origin||!bridge||typeof bridge!=="object"||
 Object.keys(bridge).length!==2||typeof bridge.verify!=="function"||typeof bridge.subscribeSessionChange!=="function")return null;
 try{
  const controller=createErafieldAssuranceController({
   sessionClient:{verify:()=>bridge.verify(),invalidate(){}},
   subscribeSessionChange:fn=>bridge.subscribeSessionChange(fn)
  });
  if(lifecycle&&Object.keys(lifecycle).length===2&&typeof lifecycle.openSignIn==="function"&&typeof lifecycle.signOut==="function"){
   let busy=false;
   const run=async method=>{
    if(!isErafieldAccountController(controller))return phase("unavailable");
    if(busy)return phase("busy");busy=true;
    try{
     const v=await lifecycle[method]();
     if(!isErafieldAccountController(controller))return phase("outcome_unknown");
     return v&&Object.keys(v).length===1&&phases.has(v.phase)?phase(v.phase):phase("unavailable");
    }catch{return phase("outcome_unknown");}finally{busy=false;}
   };
   lifecycleByController.set(controller,Object.freeze({openSignIn:()=>run("openSignIn"),signOut:()=>run("signOut")}));
  }
  if(security&&typeof security==="object"){
   const keys=Object.keys(security);
   const management=["accountStatus","renameAccount"],remembered=["rememberSession","restoreRememberedSession","forgetRememberedSession"];
   if(keys.length&&keys.every(k=>securityMethods.includes(k)&&typeof security[k]==="function")&&[management,remembered].every(group=>group.every(k=>keys.includes(k))||group.every(k=>!keys.includes(k)))){
    let busy=false;
    const run=async(method,args)=>{
     if(!isErafieldAccountController(controller))return phase("unavailable");
     if(busy)return phase("busy");
     if(method==="renameAccount"?!validPresentedRename(args[0])||args.length!==1:args.length!==0)return phase("invalid_input");
     busy=true;
     try{const v=await security[method](...args);return isErafieldAccountController(controller)?projectAccountSecurity(v,method):phase("outcome_unknown");}
     catch{return phase("outcome_unknown");}finally{busy=false;}
    };
    securityByController.set(controller,Object.freeze(Object.fromEntries(keys.map(k=>[k,(...args)=>run(k,args)]))));
   }
  }
  return controller;
 }catch{return null;}
}
