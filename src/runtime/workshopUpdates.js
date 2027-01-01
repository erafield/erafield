import {CATALOGUE_DESKTOP_ORIGIN,isPublicCatalogueId as validId,parsePublicCatalogueTarget,readPublicCatalogueResponse} from "../../server/erafieldPublicCatalogueContract.js";
import {installWorkshopFile} from "./erafieldWorkshopCompatibility.js";

export function workshopListing(scenario){
 return scenario?.id?.startsWith("workshop-")&&validId(scenario.workshopScenarioId)&&validId(scenario.workshopVersionId)
  ?scenario.workshopScenarioId:null;
}

// One credential-free metadata read per batch. Do not retry in the background.
// Older services reject this query and the installed copy stays playable.
export async function readWorkshopRevisions(ids,{origin=globalThis.location?.origin,request=fetch}={}){
 if(origin!==CATALOGUE_DESKTOP_ORIGIN)throw Error("INVALID_PUBLIC_CATALOGUE_CONFIGURATION");
 const target=parsePublicCatalogueTarget("/v1/workshop?revisions="+ids.join(","));
 const url=origin+target.path+target.search;
 const response=await request(new Request(url,{method:"GET",credentials:"omit",redirect:"error",cache:"no-store",
  headers:{Accept:"application/json"},signal:AbortSignal.timeout(8000)}));
 return (await readPublicCatalogueResponse(response,url,target)).items;
}

// Public heads only. Survives switching tabs or remounting the library, with
// no timers or focus listeners. A newly installed listing misses independently.
export function createWorkshopChecks(read=readWorkshopRevisions,now=Date.now){
 let state=new Map(),queue=Promise.resolve();
 const listeners=new Set();
 function publish(next){
  state=next;
  for(const listener of listeners)listener();
 }
 function check(scenarios,{manual=false}={}){
  const next=new Map(state),ids=[];
  for(const scenario of scenarios){
   const id=workshopListing(scenario);
   if(!id)continue;
   const old=next.get(id);
   if(old?.pending){
    if(manual&&!old.manual)next.set(id,{...old,manual:true});
    continue;
   }
   if(!manual&&old?.until>now())continue;
   ids.push(id);
   next.set(id,{pending:true,manual,head:old?.head});
  }
  if(ids.length||manual)publish(next);
  // Serialize batches so large libraries cannot occupy every catalogue slot.
  for(let i=0;i<ids.length;i+=48){
   const batch=ids.slice(i,i+48);
   queue=queue.then(async()=>{
    let heads;
    try{heads=new Map((await read(batch)).map(row=>[row.scenarioId,row]));}
    catch{/* Offline or unavailable. Never turn a failed check into "up to date". */}
    const done=new Map(state);
    for(const id of batch)done.set(id,{head:heads?.get(id),failed:!heads,manual:state.get(id).manual,
     until:now()+(heads?15*60_000:60_000)});
    publish(done);
   });
  }
  return queue;
 }
 return {check,snapshot:()=>state,subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn);}};
}
export const workshopChecks=createWorkshopChecks();

// Published heads can only advance (scenario_versions enforces increasing
// ordinals). Historical installs store full version UUIDs but no ordinal.
// Compare identity, never sort UUIDs or infer a link from a title or a date.
export function workshopCards(scenarios,checks){
 const installed=new Map(),cards=new Map();
 for(const scenario of scenarios){
  const id=workshopListing(scenario);
  if(id&&scenario.workshopVersionId===checks.get(id)?.head?.versionId)installed.set(id,scenario.id);
 }
 for(const scenario of scenarios){
  const id=workshopListing(scenario);
  if(!id)continue;
  const {head,pending,manual,failed}=checks.get(id)??{};
  const current=head?.versionId===scenario.workshopVersionId;
  const newer=head&&!current&&head.ordinal>1;
  const latestId=installed.get(id);
  const update=newer&&!latestId?head:null;
  const label=scenario.workshopEdited?"Edited copy":"Workshop";
  let source=label+" · "+scenario.workshopRevision;
  if(current)source=label+" · v"+head.ordinal;
  else if(update)source=label+" · v"+head.ordinal+" available";
  else if(newer&&latestId)source=(scenario.workshopEdited?label:"Older copy")+" · v"+head.ordinal+" installed";
  let note="";
  if(manual){
   if(pending)note="Checking for updates...";
   else if(failed)note="Could not check for updates. Try again later.";
   else if(current)note="Up to date.";
   else if(!newer)note="No public update information for this world.";
   else if(update)note="Your existing world and campaigns will be kept.";
   else note="The latest version is already in Worlds.";
  }
  cards.set(scenario.id,{source,update,latestId:newer?latestId:null,note,pending:!!pending});
 }
 return cards;
}

export async function installWorldUpdate({world:scenario,head,api,transfer,refresh,current}){
 if(!api||!head||head.scenarioId!==workshopListing(scenario)||head.versionId===scenario.workshopVersionId||head.ordinal<=1||!current())return {phase:"selection_changed"};
 const {scenarioId,versionId,packageBytes,sha256,mediaType}=head;
 const start=()=>installWorkshopFile(api,{scenarioId,versionId,packageBytes,sha256,mediaType});
 const result=await (transfer?transfer.withTransfer(start,current):start());
 if(result?.phase!=="installed")return result;
 // Native imports are keyed by listing AND version. Do not replace the old
 // directory or retarget games. Only navigate to the verified new library row.
 try{
  const catalog=await refresh({force:true});
  if(catalog.scenarios.some(s=>s.id===result.localScenarioId&&workshopListing(s)===scenarioId&&s.workshopVersionId===versionId))return result;
 }catch{/* The transfer already finished. Don't tell the player to retry it. */}
 return {phase:"refresh_needed"};
}
