// Account-only connected launcher admission predicate. It does NOT install
// a network guard or grant a host approval. Use in an independently admitted
// main-process wrapper, before creating any trusted transports. No P2 edits.
import {isFlagImagePath,parsePublicCatalogueTarget} from "../server/erafieldPublicCatalogueContract.js";
const community="api.erafield.net",auth="dojiwnpjggufhpimpzmz.supabase.co";
const authRoutes=new Set(["/auth/v1/token?grant_type=password","/auth/v1/token?grant_type=refresh_token","/auth/v1/logout?scope=local"]);
const optionKeys=new Set(["method","agent","family","autoSelectFamily","servername","rejectUnauthorized","minVersion","maxHeaderSize","lookup","signal","headers"]);
const bearer=s=>typeof s==="string"&&s.length<=8199&&/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(s);
const keyShape=s=>typeof s==="string"&&s.length<=256&&/^sb_publishable_[A-Za-z0-9_-]+$/.test(s);
function headerMap(value){
 if(!value||typeof value!=="object"||Array.isArray(value))throw Error();
 const map=new Map();
 for(const [k,v] of Object.entries(value)){
  const name=k.toLowerCase();if(map.has(name)||typeof v!=="string"||/[\r\n\0]/.test(v))throw Error();map.set(name,v);
 }
 return map;
}
const exact=(h,keys)=>h.size===keys.length&&keys.every(k=>h.has(k));
// Match the pinned SDK's Node/Electron main-process metadata exactly.
// Do not accept plain Node metadata from an Electron runtime or arbitrary suffixes.
const authClientInfo=()=>"supabase-js/2.120.0; runtime=node; runtime-version="+process.versions.node+
 (process.versions.electron?"; framework=electron; framework-version="+process.versions.electron:"");
export function classifyAccountOnlyRequest(url,options,{publishableKey,https,productionAccounts=false,recoveryEnabled=false,socialEnabled=false,accountManagement=false,passwordAuthenticator=false,authenticatorSetup=null}={}){
 try{
  // Preserve ordinary configured-provider semantics for NON-Community targets.
  // This classification is not sufficient to authorize an AI request.
  if(!(url instanceof URL)||!["http:","https:"].includes(url.protocol)||url.username||url.password||url.hash||url.port==="4180"||!["GET","POST","PUT"].includes(options?.method)||typeof options.lookup!=="function"||options.rejectUnauthorized===false||https!==(url.protocol==="https:"))return "deny";
  const host=url.hostname.toLowerCase().replace(/\.+$/,"");
  if(![community,auth].includes(host)){
   if(!["GET","POST"].includes(options.method))return "deny";
   // Request options must not replace the independently validated authority.
   if(["hostname","host","port","protocol","path","socketPath","servername","createConnection"].some(k=>Object.hasOwn(options,k)))return "deny";
   return "ordinary-provider";
  }
  if(url.origin!=="https://"+host||Object.keys(options).some(k=>!optionKeys.has(k))||options.agent!==false||options.family!==4||options.autoSelectFamily!==false||options.servername!==host||options.rejectUnauthorized!==true||options.minVersion!=="TLSv1.2"||options.maxHeaderSize!==16384||!(options.signal instanceof AbortSignal)||options.signal.aborted)return "deny";
  const h=headerMap(options.headers),route=url.pathname+url.search;
  const accept=host===community&&isFlagImagePath(url.pathname)?"image/png":"application/json";
  if(h.get("accept")!==accept||h.get("accept-encoding")!=="identity"||h.get("cache-control")!=="no-store")return "deny";
  const common=["accept","accept-encoding","cache-control"];
  if(host===community){
   if(productionAccounts===true&&(route==="/v1/me/profile"||accountManagement===true&&route==="/v1/me/account")){
    const write=options.method==="POST",n=h.get("content-length");
    if(!["GET","POST"].includes(options.method)||!bearer(h.get("authorization"))||!exact(h,[...common,"authorization",...(write?["content-type","content-length"]:[])])||write&&(h.get("content-type")!=="application/json"||!/^[1-9][0-9]{0,3}$/.test(n)||Number(n)>4096))return "deny";
    return route==="/v1/me/account"?"community-account":"community-profile";
   }
   if(options.method!=="GET")return "deny";
   if(route==="/v1/me/session")return exact(h,[...common,"authorization"])&&bearer(h.get("authorization"))?"community-session":"deny";
   const target=parsePublicCatalogueTarget(route);
   return target&&exact(h,common)?"community-catalogue":"deny";
  }
  // The trusted SDK transport separately consumes a single-use permit for the
  // exact bearer, factor and body. Enrollment requires its own setup ticket.
  const begin=authenticatorSetup==="beginAuthenticatorSetup"||socialEnabled===true&&authenticatorSetup==="beginSocialAuthenticatorSetup",confirm=authenticatorSetup==="verifyAuthenticatorSetup";
  if((passwordAuthenticator===true||begin||confirm)&&productionAccounts===true&&accountManagement===true){
   const read=route==="/auth/v1/user"&&options.method==="GET";
   const factor=options.method==="POST"&&/^\/auth\/v1\/factors\/(?!00000000-0000-0000-0000-000000000000\/)[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/(challenge|verify)$/.test(route);
   const enroll=begin&&options.method==="POST"&&route==="/auth/v1/factors";
   if(read||enroll||factor&&(passwordAuthenticator===true||begin&&route.endsWith("/challenge")||confirm&&route.endsWith("/verify"))){
    const keys=[...common,"apikey","authorization","x-supabase-api-version","x-client-info","content-length"];
    if(!read)keys.push("content-type");
    if(url.href!=="https://"+auth+url.pathname||!exact(h,keys)||!keyShape(publishableKey)||h.get("apikey")!==publishableKey||
       !bearer(h.get("authorization"))||h.get("x-supabase-api-version")!=="2024-01-01"||h.get("x-client-info")!==authClientInfo())return "deny";
    const n=h.get("content-length");
    const valid=read?n==="0":h.get("content-type")==="application/json;charset=UTF-8"&&/^[1-9][0-9]{0,4}$/.test(n)&&Number(n)<=16384;
    return valid?"community-auth":"deny";
   }
  }
  const accountRoute=productionAccounts===true&&["/auth/v1/signup","/auth/v1/verify"].includes(route);
  const recoveryRoute=productionAccounts===true&&recoveryEnabled===true&&["/auth/v1/recover","/auth/v1/user","/auth/v1/verify"].includes(route);
  const oauthRoute=productionAccounts===true&&socialEnabled===true&&route==="/auth/v1/token?grant_type=pkce";
  const update=recoveryRoute&&route==="/auth/v1/user";
  if(options.method!==(update?"PUT":"POST")||!(authRoutes.has(route)||accountRoute||recoveryRoute||oauthRoute)||!keyShape(publishableKey)||!exact(h,[...common,"apikey","authorization","content-type","x-supabase-api-version","x-client-info","content-length"])||h.get("apikey")!==publishableKey||h.get("content-type")!=="application/json;charset=UTF-8"||h.get("x-supabase-api-version")!=="2024-01-01"||h.get("x-client-info")!==authClientInfo())return "deny";
  const n=h.get("content-length"),logout=route.endsWith("logout?scope=local");
  if(logout)return n==="0"&&bearer(h.get("authorization"))?"community-auth":"deny";
  return /^[1-9][0-9]{0,4}$/.test(n)&&Number(n)<=16384&&(update?bearer(h.get("authorization")):h.get("authorization")==="Bearer "+publishableKey)?"community-auth":"deny";
 }catch{return "deny";}
}
