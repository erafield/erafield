// MAIN-owned native-only lifecycle presentation seam. No SDK, timer, vault,
// network, credential or authorization ownership. Integrate only after the
// trusted runtime's exact lifecycle contract and custody wrapper are reviewed.
import {randomBytes} from "node:crypto";
import {validPresentedUsername} from "../src/runtime/erafieldAccountSecurityProjection.js";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const uint=v=>Number.isSafeInteger(v)&&v>=0;
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const phases=new Set(["signed_out","restoring","verified","reconnecting","session_invalid","unavailable"]);
const persistence=new Set(["session_only","remembered","restoring","opted_out","unavailable"]);
const activity=new Set(["idle","reconciling","refreshing","explicit_operation"]);
const keys=["revision","lifecycleGeneration","credentialGeneration","phase","account","username","persistence","activity"];
const accountKeys=["accountId","emailVerified","profileComplete","mfaSatisfied"];
const neutral=(phase="unavailable",p="unavailable",a="idle",displayName=null)=>Object.freeze({phase,assurance:null,presentationEpoch:null,displayName,persistence:p,activity:a});
function normalize(v){
 if(!exact(v,keys)||![v.revision,v.lifecycleGeneration,v.credentialGeneration].every(uint)||!phases.has(v.phase)||!persistence.has(v.persistence)||!activity.has(v.activity))return null;
 if(v.phase!=="verified")return v.account===null&&v.username===null?{...v}:null;
 const a=v.account;
 if(!exact(a,accountKeys)||!uuid(a.accountId)||![a.emailVerified,a.profileComplete,a.mfaSatisfied].every(x=>typeof x==="boolean")||v.username!==null&&(!a.emailVerified||!a.profileComplete||!validPresentedUsername(v.username)))return null;
 return {...v,account:Object.fromEntries(accountKeys.map(k=>[k,a[k]]))};
}
export function createNativeLifecycleProjection(){
 let latest=null,bound=null,fencedGeneration=-1,current=neutral();
 function clear(){bound=null;current=neutral();return current;}
 function fail(generation){
  if(uint(generation))fencedGeneration=Math.max(fencedGeneration,generation);
  if(latest)fencedGeneration=Math.max(fencedGeneration,latest.lifecycleGeneration);
  return clear();
 }
 function accept(raw){
  const v=normalize(raw);
  if(!v)return fail(null);
  if(latest&&v.revision<latest.revision)return null; // superseded, never clear successor
  if(latest&&v.revision===latest.revision){
   // Same revision is immutable, even if a replay uses another object.
   const same=keys.every(k=>k==="account"?(v.account===null?latest.account===null:latest.account!==null&&accountKeys.every(x=>v.account[x]===latest.account[x])):v[k]===latest[k]);
   return same?current:fail(v.lifecycleGeneration);
  }
  if(latest&&(v.lifecycleGeneration<latest.lifecycleGeneration||v.lifecycleGeneration===latest.lifecycleGeneration&&v.credentialGeneration<latest.credentialGeneration))return fail(latest.lifecycleGeneration);
  if(bound&&v.lifecycleGeneration!==bound.generation)bound=null;
  latest=v;
  if(["signed_out","session_invalid","unavailable"].includes(v.phase)){
   fencedGeneration=Math.max(fencedGeneration,v.lifecycleGeneration);bound=null;
   return current=neutral(v.phase,v.persistence,v.activity);
  }
  if(v.phase==="restoring"){
   if(bound)return fail(v.lifecycleGeneration);
   return current=neutral(v.phase,v.persistence,v.activity);
  }
  if(v.phase==="reconnecting"){
   const name=bound&&v.lifecycleGeneration===bound.generation?bound.username:null;
   if(bound)bound.security=null;
   return current=neutral(v.phase,v.persistence,v.activity,name);
  }
  if(v.lifecycleGeneration<=fencedGeneration)return fail(v.lifecycleGeneration);
  const a=v.account;
  if(bound&&bound.accountId!==a.accountId)return fail(v.lifecycleGeneration);
  if(!bound)bound={generation:v.lifecycleGeneration,accountId:a.accountId,epoch:randomBytes(16).toString("hex"),username:null,security:null,securityEpoch:null};
  // Unknown metadata does not become an invented name. A verified incomplete
  // account never exposes a previously known username or account details.
  bound.username=v.username;
  // Separate opaque authority identity from presentation identity. Rotation,
  // assurance change and reconnect invalidate private operations without exposing native generations.
  const security=JSON.stringify([v.credentialGeneration,a.emailVerified,a.profileComplete,a.mfaSatisfied,v.username]);
  if(bound.security!==security){bound.security=security;bound.securityEpoch=randomBytes(16).toString("hex");}
  const assurance=Object.freeze({emailVerified:a.emailVerified,profileComplete:a.profileComplete,mfaSatisfied:a.mfaSatisfied,...(v.username!==null?{username:v.username}:{})});
  return current=Object.freeze({phase:"verified",assurance,presentationEpoch:v.username!==null?bound.epoch:null,securityEpoch:bound.securityEpoch,displayName:v.username,persistence:v.persistence,activity:v.activity});
 }
 return Object.freeze({accept,getSnapshot:()=>current,clear:()=>fail(null)});
}
