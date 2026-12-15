import {validPresentedUsername} from "./erafieldAccountSecurityProjection.js";
// Native account-status presentation boundary. Trusted composition only.
// No credentials, storage, network, provider access or operation entitlement.
const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const uuid=v=>typeof v==="string"&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const state=(phase,assurance=null,presentationEpoch=null)=>Object.freeze({phase,assurance,...(presentationEpoch?{presentationEpoch}:{})});
// Random, process-local presentation identity. Never a canonical account ID or authorization input.
const presentationEpoch=v=>typeof v==="string"&&/^[a-f0-9]{32}$/.test(v);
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
 const bound=exact(v,["phase","assurance","presentationEpoch"])&&presentationEpoch(v.presentationEpoch);
 if(!(bound||exact(v,["phase","assurance"])))return state("unavailable");
 if(v.phase==="verified"){
  const a=v.assurance;
  const named=exact(a,["emailVerified","profileComplete","mfaSatisfied","username"]);
  if(bound&&!named)return state("unavailable");
  if(!(named||exact(a,["emailVerified","profileComplete","mfaSatisfied"]))||![a.emailVerified,a.profileComplete,a.mfaSatisfied].every(x=>typeof x==="boolean")||named&&(!a.emailVerified||!a.profileComplete||!validPresentedUsername(a.username)))return state("unavailable");
  return state("verified",Object.freeze({emailVerified:a.emailVerified,profileComplete:a.profileComplete,mfaSatisfied:a.mfaSatisfied,...(named?{username:a.username}:{})}),bound&&named?v.presentationEpoch:null);
 }
 return !bound&&v.assurance===null&&["signed_out","session_invalid","unavailable","not_checked"].includes(v.phase)?state(v.phase):state("unavailable");
}
export function createErafieldAccountController(options){
 return createController(options,project);
}
// Renderer-safe adapter for an explicitly composed trusted-process bridge.
// No canonical ID, provider response or token crosses the boundary.
export function createErafieldAssuranceController(options){
 return createController(options,projectAssurance);
}
// Event-driven native presentation. Signals request a zero-I/O snapshot,
// never an authoritative verification; explicit user check is separate.
function projectEventView(v){
 const fields=["phase","assurance","presentationEpoch","displayName","persistence","activity"],bound=exact(v,[...fields,"securityEpoch"])&&presentationEpoch(v.securityEpoch);
 if(!(bound||exact(v,fields))||bound&&v.phase!=="verified"||
 !["signed_out","restoring","verified","reconnecting","session_invalid","unavailable"].includes(v.phase)||
 !["session_only","remembered","restoring","opted_out","unavailable"].includes(v.persistence)||
 !["idle","reconciling","refreshing","explicit_operation"].includes(v.activity))return null;
 if(v.phase==="verified"){
  const p=projectAssurance(v.presentationEpoch?{phase:v.phase,assurance:v.assurance,presentationEpoch:v.presentationEpoch}:{phase:v.phase,assurance:v.assurance});
  if(p.phase!=="verified"||v.displayName!==(p.assurance.username??null)||(v.displayName!==null)!==Boolean(v.presentationEpoch))return null;
  return Object.freeze({...p,...(bound?{securityEpoch:v.securityEpoch}:{}),displayName:v.displayName,persistence:v.persistence,activity:v.activity});
 }
 if(v.assurance!==null||v.presentationEpoch!==null||v.displayName!==null&&(v.phase!=="reconnecting"||!validPresentedUsername(v.displayName)))return null;
 return Object.freeze({...v});
}
export function createErafieldEventAssuranceController(bridge){
 if(!bridge||!["read","verify","subscribeSessionChange"].every(k=>typeof bridge[k]==="function"))throw Error("INVALID_ACCOUNT_EVENT_CONTROLLER");
 let current=Object.freeze({phase:"restoring",assurance:null,persistence:"restoring",activity:"idle"}),sequence=0,disposed=false,flight=null,dirty=false,checking=null,unsubscribe;
 const listeners=new Set();
 const emit=v=>{current=v;for(const f of [...listeners])try{f();}catch{}return current;};
 const apply=packet=>{
  if(disposed||!exact(packet,["sequence","view"])||!Number.isSafeInteger(packet.sequence)||packet.sequence<=sequence)return current;
  sequence=packet.sequence;const v=projectEventView(packet.view);
  // Advance delivery ordering even when a native authority-bound view is identical.
  // Old/unbound verified packets stay conservative; never coalesce them by display alone.
  if(v?.securityEpoch&&v.securityEpoch===current.securityEpoch&&JSON.stringify(v)===JSON.stringify(current))return current;
  return emit(v??Object.freeze({phase:"unavailable",assurance:null,persistence:"unavailable",activity:"idle"}));
 };
 function refreshPresentation(){
  if(disposed)return Promise.resolve(current);
  if(flight){dirty=true;return flight;}
  const p=(async()=>{do{dirty=false;try{apply(await bridge.read());}catch{if(!disposed)emit(Object.freeze({phase:"unavailable",assurance:null,persistence:"unavailable",activity:"idle"}));}}while(dirty&&!disposed);return current;})();
  flight=p;p.finally(()=>{if(flight===p){flight=null;if(dirty&&!disposed)void refreshPresentation();}});return p;
 }
 function verify(){
  if(disposed)return Promise.resolve(current);if(checking)return checking;
  const requested=sequence;const p=Promise.resolve().then(()=>bridge.verify()).then(v=>v===null&&sequence===requested&&!disposed?emit(Object.freeze({phase:"unavailable",assurance:null,persistence:"unavailable",activity:"idle"})):apply(v),()=>sequence===requested&&!disposed?emit(Object.freeze({phase:"unavailable",assurance:null,persistence:"unavailable",activity:"idle"})):current);checking=p;p.finally(()=>{if(checking===p)checking=null;});return p;
 }
 unsubscribe=bridge.subscribeSessionChange(()=>{void refreshPresentation();});
 if(typeof unsubscribe!=="function")throw Error("INVALID_ACCOUNT_EVENT_SUBSCRIPTION");
 const result=Object.freeze({eventDriven:true,getSnapshot:()=>current,getQuietDisplayName:()=>current.phase==="reconnecting"?current.displayName??null:null,getPresentationEpoch:()=>current.phase==="verified"?current.presentationEpoch??null:null,subscribe(f){if(disposed||typeof f!=="function")return ()=>{};listeners.add(f);return ()=>listeners.delete(f);},verify,refreshPresentation,dispose(){if(disposed)return;disposed=true;try{unsubscribe();}finally{listeners.clear();admitted.delete(result);current=Object.freeze({phase:"unavailable",assurance:null});}}});
 admitted.add(result);void refreshPresentation();return result;
}

function createController({sessionClient,subscribeSessionChange}={},projection){
 if(typeof sessionClient?.verify!=="function"||typeof sessionClient?.invalidate!=="function"||typeof subscribeSessionChange!=="function")throw Error("INVALID_ACCOUNT_CONTROLLER");
 let current=state("not_checked"),generation=0,disposed=false,unsubscribe,quietDisplayName=null,quietEpoch=null,flight=null;
 const listeners=new Set();
 const emit=v=>{if(v.phase!=="checking"){quietDisplayName=null;quietEpoch=null;}current=v;for(const listener of [...listeners])try{listener();}catch{/* Presentation must not affect authority. */}return current;};
 const invalidate=()=>{
  generation++;flight=null;
  try{sessionClient.invalidate();}catch{return emit(state("unavailable"));}
  return emit(state("not_checked"));
 };

 function verify({quiet=false}={}){
  if(disposed)return Promise.resolve(current);
  if(flight)return flight.promise;
  const mine=++generation;
  let settle;const promise=new Promise(resolve=>{settle=resolve;});
  const pending={promise};flight=pending;
  // Presentation only; checking never retains assurance or grants access.
  quietDisplayName=quiet===true&&current.phase==="verified"&&current.assurance.emailVerified&&current.assurance.profileComplete?current.assurance.username??null:null;
  quietEpoch=quietDisplayName!==null?current.presentationEpoch??null:null;
  emit(state("checking"));
  void (async()=>{
   let v=state("not_checked");
   if(!disposed&&mine===generation){
    try{v=projection(await sessionClient.verify());}catch{v=state("unavailable");}
   }
   if(!disposed&&mine===generation){
    if(flight===pending)flight=null;
    settle(emit(v));
   }else{if(flight===pending)flight=null;settle(state("not_checked"));}
  })();
  return promise;
 }
 // Subscribe before exposing any snapshot. Provider lifecycle events invalidate,
 // rather than being treated as proof of sign-in or a specific account.
 unsubscribe=subscribeSessionChange(()=>{if(!disposed)invalidate();});
 if(typeof unsubscribe!=="function")throw Error("INVALID_ACCOUNT_SUBSCRIPTION");
 const result=Object.freeze({
  getSnapshot:()=>current,
  getQuietDisplayName:()=>current.phase==="checking"?quietDisplayName:null,
  getPresentationEpoch:()=>current.phase==="verified"?current.presentationEpoch??null:current.phase==="checking"?quietEpoch:null,
  subscribe(listener){if(disposed||typeof listener!=="function")return ()=>{};listeners.add(listener);return ()=>listeners.delete(listener);},
  verify,
  dispose(){if(disposed)return;disposed=true;invalidate();try{unsubscribe();}finally{listeners.clear();admitted.delete(result);}}
 });
 admitted.add(result);
 return result;
}
