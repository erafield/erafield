import {PRIVATE_DESKTOP_BUILD} from "./privateBuild.js";
export function ordinaryWorkshopBridge(){
 if(!PRIVATE_DESKTOP_BUILD||typeof window==="undefined"||window.location.origin!=="http://127.0.0.1:4180")return null;
 const v=window.erafieldOrdinaryWorkshop;
 if(!v)return null;
 const methods=["install","chooseFile","chooseScenario","publish","pending","retry","check"];
 if(Object.hasOwn(v,"inspect"))methods.push("inspect");
 return Object.keys(v).length===methods.length&&methods.every(k=>Object.hasOwn(v,k)&&typeof v[k]==="function")?v:null;
}
