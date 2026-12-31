// Real public catalogue presentation owner; no account or write entitlement.
// Both private renderers use exactly the same same-origin API contract.
import {CATALOGUE_DESKTOP_ORIGIN,CATALOGUE_WEB_ORIGINS,parsePublicCatalogueTarget,readPublicCatalogueResponse} from "../../server/erafieldPublicCatalogueContract.js";
export const publicCatalogueOriginAllowed=({origin,desktop=false,web=false}={})=>
 desktop!==web&&(desktop?origin===CATALOGUE_DESKTOP_ORIGIN:web&&CATALOGUE_WEB_ORIGINS.includes(origin));
const defaults=Object.freeze({q:"",sort:"new",category:""});
const initial=()=>Object.freeze({phase:"idle",busy:null,workshop:null,featured:Object.freeze([]),workshopQuery:defaults,workshopError:null,creatorProfile:null,socialError:null,featuredError:false,privateBlocked:false,socialEnabled:false,cloud:null,cloudError:null,intent:null});
const unavailable="COMMUNITY_UNAVAILABLE";
// At most one bounded retry of an exact, validated transient public-read
// error. No replay of mutations, malformed responses, 429s or stale reads.
function retryDelay(signal){return new Promise((resolve,reject)=>{
 if(signal.aborted){reject(signal.reason);return;}
 const abort=()=>{clearTimeout(timer);signal.removeEventListener("abort",abort);reject(signal.reason);};
 const timer=setTimeout(()=>{signal.removeEventListener("abort",abort);resolve();},250);
 signal.addEventListener("abort",abort,{once:true});
});}
export async function readCatalogueWithRetry({origin,request,raw,signal,timeoutMs=12000}){
 if(origin!==CATALOGUE_DESKTOP_ORIGIN&&!CATALOGUE_WEB_ORIGINS.includes(origin))throw Error("INVALID_PUBLIC_CATALOGUE_CONFIGURATION");
 const target=parsePublicCatalogueTarget(raw),url=origin+target.path+target.search,deadline=AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]);
 const once=async()=>{if(deadline.aborted)throw deadline.reason;const response=await request(new Request(url,{method:"GET",headers:{Accept:"application/json"},cache:"no-store",credentials:"omit",redirect:"error",signal:deadline}));return readPublicCatalogueResponse(response,url,target);};
 try{return await once();}catch(e){if(e?.code!==unavailable||deadline.aborted)throw e;await retryDelay(deadline);return once();}
}
export function createPublicCatalogueController({origin,desktop=false,web=false,request,coverStore=null,editorial=false,showFeatured=true,browseCache=null}={}){
 if(!publicCatalogueOriginAllowed({origin,desktop,web})||typeof request!=="function"||coverStore!==null&&typeof coverStore?.prime!=="function")throw Error("INVALID_PUBLIC_CATALOGUE_CONFIGURATION");
 let state=initial(),generation=0,abort=null,disposed=false;
 const listeners=new Set();
 const emit=patch=>{state=Object.freeze({...state,...patch});for(const l of [...listeners])try{l();}catch{/* Isolate a failing subscriber from catalogue state. */}return state;};
 const begin=()=>{generation++;abort?.abort();abort=new AbortController();return {mine:generation,signal:abort.signal};};
 const current=mine=>!disposed&&mine===generation;
 async function call(raw,signal,refresh=true){
  // Only the three fixed public landing requests may outlive their views.
  const read=path=>{
   const load=s=>readCatalogueWithRetry({origin,request,raw:path,signal:s});
   const landing=raw==="/v1/workshop?q=&sort=new&limit=24"||raw==="/v1/workshop/featured";
   return browseCache&&landing?browseCache.read(origin+path,signal,load,{refresh}):load(signal);
  };
  // Only a validated unsupported-query response can negotiate an older gateway.
  if(editorial){
   const path=raw+(raw.includes("?")?"&":"?")+"editorial=1";
   try{return await read(path);}
   catch(e){if(signal.aborted||e.code!=="INVALID_QUERY")throw e;editorial=false;}
  }
  return read(raw);
 }
 async function search(input=defaults,{refresh=true}={}){
  if(disposed)return state;
  const {mine,signal}=begin();
  let q,raw;
  try{
   if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).some(k=>!["q","sort","category"].includes(k)))throw Error();
   q=Object.freeze({...defaults,...input});
   if(![q.q,q.sort,q.category].every(v=>typeof v==="string"))throw Error();
   raw="/v1/workshop?"+new URLSearchParams({q:q.q,sort:q.sort,...(q.category?{category:q.category}:{}),limit:"24"});
   parsePublicCatalogueTarget(raw);
  }catch{return emit({phase:"unavailable",busy:null,workshop:null,featured:Object.freeze([]),creatorProfile:null,workshopError:"INVALID_CATALOGUE_QUERY"});}
  emit({phase:"loading",busy:"workshop",workshop:null,featured:Object.freeze([]),workshopQuery:q,workshopError:null,featuredError:false,featuredPending:showFeatured&&!q.q&&!q.category,creatorProfile:null,socialError:null});
  let results;
  try{results=await call(raw,signal,refresh);}catch{if(!current(mine))return state;return emit({phase:"unavailable",busy:null,workshopError:unavailable,featuredPending:false,featured:Object.freeze([])});}
  if(!current(mine))return state;
  // Only validated listings gate interaction. Visible covers join the first
  // batch in the shared store. Keep the optional shelf off the critical path.
  emit({phase:"ready",busy:null,workshop:results.items});
  if(!current(mine))return state;
  if(!showFeatured||q.q||q.category||!editorial){
   if(coverStore)try{await coverStore.prime(results.items,signal);}catch{/* Best effort. */}
  }
  if(!showFeatured||!current(mine)||q.q||q.category)return state;
  // Prioritize the curated covers over the gallery without blocking search results.
  try{
   const {items}=await call("/v1/workshop/featured",signal,refresh);
   if(!current(mine))return state;
   emit({featured:items,featuredPending:false});
  }catch{if(current(mine))emit({featuredError:true,featuredPending:false});}
  if(editorial&&coverStore&&current(mine))try{await coverStore.prime([...state.featured,...results.items],signal);}catch{/* Cards remain usable without artwork. */}
  return state;
 }
 async function loadCreator(scenarioId,versionId){
  if(disposed)return state;
  const selected=[...(state.workshop??[]),...state.featured,...(state.creatorProfile?.items??[])].find(x=>x.scenarioId===scenarioId&&x.versionId===versionId);
  if(!selected)return emit({creatorProfile:null,socialError:unavailable});
  const {mine,signal}=begin();emit({busy:"creator-profile",creatorProfile:null,socialError:null,featuredPending:false});
  try{
   const result=await call("/v1/workshop/creator?"+new URLSearchParams({scenarioId,versionId}),signal);
   if(!current(mine))return state;
   if(result.items.some(x=>x.creatorId!==selected.creatorId)||result.creatorUsername!==selected.creatorUsername)throw Error();
   if(coverStore)try{await coverStore.prime(result.items,signal);}catch{/* Artwork failure must not block creator metadata. */}
   if(!current(mine))return state;
   return emit({busy:null,creatorProfile:result});
  }catch(e){return current(mine)?emit({busy:null,socialError:e.code==="SCENARIO_VERSION_NOT_PUBLIC"?e.code:unavailable}):state;}
 }
 return Object.freeze({getSnapshot:()=>state,subscribe(listener){if(disposed||typeof listener!=="function")return ()=>{};listeners.add(listener);return ()=>listeners.delete(listener);},
  search,loadCreator,dispose(){if(disposed)return;disposed=true;generation++;abort?.abort();listeners.clear();state=initial();}});
}
