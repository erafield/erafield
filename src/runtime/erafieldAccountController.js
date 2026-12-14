import {validPresentedUsername} from "./erafieldAccountSecurityProjection.js";
// Native account-status presentation boundary. Trusted composition only.
// No credentials, storage, network, provider access or operation entitlement.
const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const uuid=v=>typeof v==="string"&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const state=(phase,assurance=null)=>Object.freeze({phase,assurance});
function project(v){
 if(!exact(v,["phase","account"]))return state("unavailable");
 if(v.phase==="verified"){
  const a=v.account;
  if(!exact(a,["accountId","emailVerified","profileComplete","mfaSatisfied"])||!uuid(a.accountId)||![a.emailVerified,a.profileComplete,a.mfaSatisfied].every(x=>typeof x==="boolean"))return state("unavailable");
  return state("verified",Object.freeze({emailVerified:a.emailVerified,profileComplete:a.profileComplete,mfaSatisfied:a.mfaSatisfied}));
 }
 return v.account===null&&["signed_out","session_invalid","unavailable"].includes(v.phase)?state(v.phase):state("unavailable");
}
const admitted=new WeakSet();
export const isErafieldAccountController=v=>!!v&&admitted.has(v);
function projectAssurance(v){
 if(!exact(v,["phase","assurance"]))return state("unavailable");
 if(v.phase==="verified"){
  const a=v.assurance;
  const named=exact(a,["emailVerified","profileComplete","mfaSatisfied","username"]);
  if(!(named||exact(a,["emailVerified","profileComplete","mfaSatisfied"]))||![a.emailVerified,a.profileComplete,a.mfaSatisfied].every(x=>typeof x==="boolean")||named&&(!a.emailVerified||!a.profileComplete||!validPresentedUsername(a.username)))return state("unavailable");
  return state("verified",Object.freeze({emailVerified:a.emailVerified,profileComplete:a.profileComplete,mfaSatisfied:a.mfaSatisfied,...(named?{username:a.username}:{})}));
 }
 return v.assurance===null&&["signed_out","session_invalid","unavailable","not_checked"].includes(v.phase)?state(v.phase):state("unavailable");
}
export function createErafieldAccountController(options){
 return createController(options,project);
}
// Renderer-safe adapter for an explicitly composed trusted-process bridge.
// No canonical ID, provider response or token crosses the boundary.
export function createErafieldAssuranceController(options){
 return createController(options,projectAssurance);
}
function createController({sessionClient,subscribeSessionChange}={},projection){
 if(typeof sessionClient?.verify!=="function"||typeof sessionClient?.invalidate!=="function"||typeof subscribeSessionChange!=="function")throw Error("INVALID_ACCOUNT_CONTROLLER");
 let current=state("not_checked"),generation=0,disposed=false,unsubscribe,quietDisplayName=null;
 const listeners=new Set();
 const emit=v=>{if(v.phase!=="checking")quietDisplayName=null;current=v;for(const listener of [...listeners])try{listener();}catch{/* Presentation must not affect authority. */}return current;};
 const invalidate=()=>{
  generation++;
  try{sessionClient.invalidate();}catch{return emit(state("unavailable"));}
  return emit(state("not_checked"));
 };
 async function verify({quiet=false}={}){
  if(disposed||current.phase==="checking")return current;
  const mine=++generation;
  // Presentation only. Never preserve assurance, entitlement or an identity after invalidation.
  quietDisplayName=quiet===true&&current.phase==="verified"&&current.assurance.emailVerified&&current.assurance.profileComplete?current.assurance.username??null:null;
  emit(state("checking"));
  if(disposed||mine!==generation)return current;
  let v;
  try{v=projection(await sessionClient.verify());}catch{v=state("unavailable");}
  return !disposed&&mine===generation?emit(v):current;
 }
 // Subscribe before exposing any snapshot. Provider lifecycle events invalidate,
 // rather than being treated as proof of sign-in or a specific account.
 unsubscribe=subscribeSessionChange(()=>{if(!disposed)invalidate();});
 if(typeof unsubscribe!=="function")throw Error("INVALID_ACCOUNT_SUBSCRIPTION");
 const result=Object.freeze({
  getSnapshot:()=>current,
  getQuietDisplayName:()=>current.phase==="checking"?quietDisplayName:null,
  subscribe(listener){if(disposed||typeof listener!=="function")return ()=>{};listeners.add(listener);return ()=>listeners.delete(listener);},
  verify,
  dispose(){if(disposed)return;disposed=true;invalidate();try{unsubscribe();}finally{listeners.clear();admitted.delete(result);}}
 });
 admitted.add(result);
 return result;
}
