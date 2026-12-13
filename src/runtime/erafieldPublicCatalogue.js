// Real public catalogue presentation owner; no account or write entitlement.
// Both private renderers use exactly the same same-origin API contract.
import {CATALOGUE_DESKTOP_ORIGIN,CATALOGUE_WEB_ORIGINS,parsePublicCatalogueTarget,readPublicCatalogueResponse} from "../../server/erafieldPublicCatalogueContract.js";
export const publicCatalogueOriginAllowed=({origin,desktop=false,web=false}={})=>
 desktop!==web&&(desktop?origin===CATALOGUE_DESKTOP_ORIGIN:web&&CATALOGUE_WEB_ORIGINS.includes(origin));
const defaults=Object.freeze({q:"",sort:"new",category:""});
const initial=()=>Object.freeze({phase:"idle",busy:null,workshop:null,featured:Object.freeze([]),workshopQuery:defaults,workshopError:null,creatorProfile:null,socialError:null,featuredError:false,privateBlocked:false,socialEnabled:false,cloud:null,cloudError:null,intent:null});
const unavailable="COMMUNITY_UNAVAILABLE";
export function createPublicCatalogueController({origin,desktop=false,web=false,request}={}){
 if(!publicCatalogueOriginAllowed({origin,desktop,web})||typeof request!=="function")throw Error("INVALID_PUBLIC_CATALOGUE_CONFIGURATION");
 let state=initial(),generation=0,abort=null,disposed=false;
 const listeners=new Set();
 const emit=patch=>{state=Object.freeze({...state,...patch});for(const l of [...listeners])try{l();}catch{}return state;};
 const begin=()=>{generation++;abort?.abort();abort=new AbortController();return {mine:generation,signal:abort.signal};};
 const current=mine=>!disposed&&mine===generation;
 async function call(raw,signal){
  const target=parsePublicCatalogueTarget(raw),url=origin+target.path+target.search;
  const r=await request(new Request(url,{method:"GET",headers:{Accept:"application/json"},cache:"no-store",credentials:"omit",redirect:"error",signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])}));
  return readPublicCatalogueResponse(r,url,target);
 }
 async function search(input=defaults){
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
  emit({phase:"loading",busy:"workshop",workshop:null,featured:Object.freeze([]),workshopQuery:q,workshopError:null,featuredError:false,creatorProfile:null,socialError:null});
  const [results,featured]=await Promise.allSettled([call(raw,signal),!q.q&&!q.category?call("/v1/workshop/featured",signal):Promise.resolve({items:Object.freeze([])})]);
  if(!current(mine))return state;
  if(results.status!=="fulfilled")return emit({phase:"unavailable",busy:null,workshopError:unavailable,featured:Object.freeze([])});
  return emit({phase:"ready",busy:null,workshop:results.value.items,featured:featured.status==="fulfilled"?featured.value.items:Object.freeze([]),featuredError:featured.status!=="fulfilled"});
 }
 async function loadCreator(scenarioId,versionId){
  if(disposed)return state;
  const selected=[...(state.workshop??[]),...state.featured,...(state.creatorProfile?.items??[])].find(x=>x.scenarioId===scenarioId&&x.versionId===versionId);
  if(!selected)return emit({creatorProfile:null,socialError:unavailable});
  const {mine,signal}=begin();emit({busy:"creator-profile",creatorProfile:null,socialError:null});
  try{
   const result=await call("/v1/workshop/creator?"+new URLSearchParams({scenarioId,versionId}),signal);
   if(!current(mine))return state;
   if(result.items.some(x=>x.creatorId!==selected.creatorId)||result.creatorUsername!==selected.creatorUsername)throw Error();
   return emit({busy:null,creatorProfile:result});
  }catch(e){return current(mine)?emit({busy:null,socialError:e.code==="SCENARIO_VERSION_NOT_PUBLIC"?e.code:unavailable}):state;}
 }
 return Object.freeze({getSnapshot:()=>state,subscribe(listener){if(disposed||typeof listener!=="function")return ()=>{};listeners.add(listener);return ()=>listeners.delete(listener);},
  search,loadCreator,dispose(){if(disposed)return;disposed=true;generation++;abort?.abort();listeners.clear();state=initial();}});
}
