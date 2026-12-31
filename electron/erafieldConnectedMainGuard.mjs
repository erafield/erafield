// Trusted main-process guard for a separately admitted connected build.
// A request's classification is an additional transport boundary, not a
// grant of account, source, publication, storage or distribution authority.
import http from "node:http";
import https from "node:https";
import dgram from "node:dgram";
import cp from "node:child_process";
import {syncBuiltinESMExports} from "node:module";
import {classifyAccountOnlyRequest} from "./erafieldAccountOnlyNetworkAdmission.mjs";
import {relayTargetAllowed} from "../server/security.js";
const community="api.erafield.net",auth="dojiwnpjggufhpimpzmz.supabase.co";
const communityKeys=new Set(["method","agent","family","autoSelectFamily","servername","rejectUnauthorized","minVersion","maxHeaderSize","lookup","signal","headers"]);
const providerKeys=new Set(["method","headers","signal","lookup","family","agent","rejectUnauthorized"]);
const bearer=s=>typeof s==="string"&&s.length<=8199&&/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(s);
const allowed=(obj,keys)=>Object.keys(obj).every(k=>keys.has(k));
const headerMap=h=>{
 if(!h||typeof h!=="object"||Array.isArray(h))throw Error();
 const map=new Map();
 for(const [k,v] of Object.entries(h)){const n=k.toLowerCase();if(map.has(n)||typeof v!=="string"||/[\r\n\0]/.test(v))throw Error();map.set(n,v);}
 return map;
};
const exact=(h,keys)=>h.size===keys.length&&keys.every(k=>h.has(k));
export function createConnectedRequestClassifier({mode,publishableKey,productionAccounts=false,recoveryEnabled=false,socialEnabled=false,accountManagement=false,lifecycleRoute=null,staffModeration=false,contentReadRoute=null,contentWriteRoute=null,portableSaves=false,cloudEnabled=false,passwordAuthenticatorActive=null,authenticatorSetupOperation=null}={}){
 const dynamic=mode==="workshop-distribution",ordinary=mode==="workshop-ordinary";
 if(!["account-only","community-read","full","production-full","workshop-distribution","workshop-ordinary"].includes(mode)||typeof publishableKey!=="string"||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)||publishableKey.length>256)throw Error("Invalid connected guard configuration.");
 if(![productionAccounts,recoveryEnabled,socialEnabled,accountManagement].every(v=>typeof v==="boolean")||(!productionAccounts&&(recoveryEnabled||socialEnabled||accountManagement))||mode==="full"&&productionAccounts||(mode==="production-full"||dynamic||ordinary)&&(!productionAccounts||!accountManagement))throw Error("Invalid account lifecycle guard configuration.");
 if(typeof staffModeration!=="boolean"||(["community-read","production-full","workshop-distribution","workshop-ordinary"].includes(mode)?(!productionAccounts||!accountManagement||typeof lifecycleRoute!=="function"):lifecycleRoute!==null||staffModeration))throw Error("Invalid Community lifecycle guard configuration.");
 if(["full","production-full","workshop-distribution","workshop-ordinary"].includes(mode)&&(typeof contentReadRoute!=="function"||typeof contentWriteRoute!=="function"))throw Error("Full Community routes required.");
 if(authenticatorSetupOperation!==null&&(!ordinary||typeof authenticatorSetupOperation!=="function"))throw Error("Invalid authenticator setup scope.");
 if(passwordAuthenticatorActive!==null&&(!ordinary||typeof passwordAuthenticatorActive!=="function"))throw Error("Invalid desktop authenticator scope.");
 if(typeof portableSaves!=="boolean"||portableSaves&&!ordinary||cloudEnabled!==false||(mode==="production-full"||dynamic||ordinary)&&staffModeration)throw Error("Invalid cloud scope.");
 return (url,options,secure)=>{
  try{
   const base=classifyAccountOnlyRequest(url,options,{publishableKey,https:secure,productionAccounts,recoveryEnabled,socialEnabled,accountManagement,
    passwordAuthenticator:passwordAuthenticatorActive?.()===true,authenticatorSetup:authenticatorSetupOperation?.()??null});
   if(base==="ordinary-provider"){
    return allowed(options,providerKeys)&&options.signal instanceof AbortSignal&&!options.signal.aborted&&relayTargetAllowed(url).allowed?"ordinary-provider":"deny";
   }
   if(base!=="deny")return base;
   if(["community-read","production-full","workshop-distribution","workshop-ordinary"].includes(mode)){
    if(!(url instanceof URL)||secure!==true||url.origin!=="https://"+community||url.username||url.password||url.hash||!options||!allowed(options,communityKeys)||options.agent!==false||options.family!==4||options.autoSelectFamily!==false||options.servername!==community||options.rejectUnauthorized!==true||options.minVersion!=="TLSv1.2"||options.maxHeaderSize!==16384||typeof options.lookup!=="function"||!(options.signal instanceof AbortSignal)||options.signal.aborted)return "deny";
    const r=lifecycleRoute(url,options.method,{workshopLifecycle:true,staffModeration,ordinaryWorkshop:ordinary});
    if(r){
    const h=headerMap(options.headers),keys=["accept","accept-encoding","cache-control",...(r.private?["authorization"]:[]),...(r.requestLimit?["content-type","content-length"]:[])];
    if(!exact(h,keys)||h.get("accept")!=="application/json"||h.get("accept-encoding")!=="identity"||h.get("cache-control")!=="no-store"||r.private&&!bearer(h.get("authorization")))return "deny";
    if(r.requestLimit&&(!/^[1-9][0-9]{0,5}$/.test(h.get("content-length"))||Number(h.get("content-length"))>r.requestLimit||h.get("content-type")!=="application/json"))return "deny";
    return r.kind==="staff-moderation"&&staffModeration?"community-staff-moderation":["workshop-actions","workshop-reviews"].includes(r.kind)?"community-workshop-lifecycle":"deny";
    }
    if(mode==="community-read")return "deny";
   }
   if(!["full","production-full","workshop-distribution","workshop-ordinary"].includes(mode)||!(url instanceof URL)||secure!==true||url.origin!=="https://"+community||url.username||url.password||url.hash||url.href.includes("?")||url.pathname.includes("%")||!options||!allowed(options,communityKeys)||options.agent!==false||options.family!==4||options.autoSelectFamily!==false||options.servername!==community||options.rejectUnauthorized!==true||options.minVersion!=="TLSv1.2"||options.maxHeaderSize!==16384||typeof options.lookup!=="function"||!(options.signal instanceof AbortSignal)||options.signal.aborted)return "deny";
   // Use the exact independently frozen service route owners, including the
   // shared cloud package GET/PUT path. Flag submission has a separate JSON route.
   const portable=portableSaves&&contentReadRoute(url.pathname,true)?.portable===true;
   if((mode==="production-full"||dynamic||ordinary)&&!portable&&url.pathname.startsWith("/v1/me/cloud/"))return "deny";
   const w=contentWriteRoute(url.pathname,ordinary),write=w?.method===options.method?w:null;
   const read=!write&&options.method==="GET"?contentReadRoute(url.pathname,portable):null;
   if(!write&&!read||read?.binary&&read.media!=="application/zip")return "deny";
   const h=headerMap(options.headers),privateRoute=!!write||read?.private===true;
   if(portable&&(!privateRoute||(write?write.kind!=="portable":!read?.portable)))return "deny";
   if(ordinary&&!portable&&(write?write.kind!=="workshop"&&!(portableSaves&&write.kind==="flag"&&["/v1/flags/publish","/v1/flags/activity"].includes(url.pathname)):read?.workshop!==true||privateRoute||!read.binary))return "deny";
   if(dynamic&&(write?write.kind!=="workshop":read?.workshop!==true||privateRoute||!read.binary||!/^[a-f0-9]{64}$/.test(h.get("x-erafield-workshop-nonce")??"")))return "deny";
   const keys=["accept","accept-encoding","cache-control",...(dynamic&&!write?["x-erafield-workshop-nonce"]:[]),...(privateRoute?["authorization"]:[]),...(write?.limit?["content-type","content-length"]:[])];
   if(!exact(h,keys)||!(ordinary&&read?.workshop?["application/json","application/zip"].includes(h.get("accept")):h.get("accept")===(read?.binary?"application/zip":"application/json"))||h.get("accept-encoding")!=="identity"||h.get("cache-control")!=="no-store"||privateRoute&&!bearer(h.get("authorization")))return "deny";
   if(write?.limit){const n=h.get("content-length");if(!/^[1-9][0-9]{0,7}$/.test(n)||Number(n)>write.limit||!(ordinary&&write.kind==="workshop"&&write.op==="upload"?["application/json","application/zip"].includes(h.get("content-type")):h.get("content-type")===write.media))return "deny";}
   return write?"community-content-write":"community-content-read";
  }catch{return "deny";}
 };
}
// One installation, before SDK/server imports. The native relay and its DNS
// checks remain the owner of configured provider routing. No raw function is
// returned, and the sole subprocess exception is the exact read-only ACL
// invocation of the selected profile verifier. This is not an OS sandbox.
let installed=false;
export function installConnectedMainProcessGuard({classify,matchAclInvocation,assertCommunityCustody,assertDispatch=null}={}){
 if(installed||assertDispatch!==null&&typeof assertDispatch!=="function"||![classify,matchAclInvocation,assertCommunityCustody].every(f=>typeof f==="function"))throw Error("Connected guard installation refused.");
 installed=true;
 const deny=()=>{throw Error("Outbound operation refused by connected desktop guard.");};
 for(const [transport,secure] of [[http,false],[https,true]]){
  const request=transport.request;
  transport.request=function(url,options,callback){
   const kind=classify(url,options,secure);
   if(kind==="deny"||kind!=="ordinary-provider"&&assertCommunityCustody()!==true||assertDispatch!==null&&assertDispatch(url,options,kind)!==true)return deny();
   return request.call(transport,url,options,callback);
  };
  transport.get=deny;
 }
 const execFileSync=cp.execFileSync;
 cp.execFileSync=function(file,args,options){
  if(matchAclInvocation(file,args,options)!==true)return deny();
  return execFileSync.call(cp,file,args,options);
 };
 for(const k of ["spawn","spawnSync","exec","execFile","execSync","fork"])cp[k]=deny;
 globalThis.fetch=deny;dgram.createSocket=deny;
 syncBuiltinESMExports();
}
