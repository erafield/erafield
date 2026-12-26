import {CATALOGUE_DESKTOP_ORIGIN,parsePublicCatalogueTarget,readPublicCatalogueResponse} from "../../server/erafieldPublicCatalogueContract.js";
// Public metadata only. The owned listing is established independently by the
// native owner-scoped page. Never identify an update target by title or username.
export function matchCreatorListing(rows,owned){
 return Array.isArray(rows)?rows.find(x=>x.scenarioId===owned.scenarioId&&x.versionId===owned.versionId&&x.ordinal===owned.ordinal&&x.title===owned.title&&typeof x.description==="string")??null:null;
}
export async function readCreatorListings(owned,{origin=globalThis.location?.origin,request=fetch,signal}={}){
 if(origin!==CATALOGUE_DESKTOP_ORIGIN||owned?.visibility!=="published")return [];
 const deadline=signal?AbortSignal.any([signal,AbortSignal.timeout(12000)]):AbortSignal.timeout(12000);
 const get=async raw=>{const target=parsePublicCatalogueTarget(raw),url=origin+target.path+target.search;const response=await request(new Request(url,{method:"GET",headers:{Accept:"application/json"},cache:"no-store",credentials:"omit",redirect:"error",signal:deadline}));return readPublicCatalogueResponse(response,url,target);};
 const result=await get("/v1/workshop/creator?"+new URLSearchParams({scenarioId:owned.scenarioId,versionId:owned.versionId}));
 if(matchCreatorListing(result.items,owned)||result.scenarioCount<=result.items.length)return result.items;
 // Creator profile is capped at 24. A bounded public search may recover an
 // older exact listing; title is only a search hint, never a binding.
 const q=[...owned.title].slice(0,128).join("");
 const searched=await get("/v1/workshop?"+new URLSearchParams({q,limit:"50"}));
 const exact=matchCreatorListing(searched.items,owned);
 return exact&&exact.creatorId===result.items[0]?.creatorId?[...result.items,exact]:result.items;
}
export function updateListingFields(owned,details){
 const row=matchCreatorListing([details].filter(Boolean),owned);
 return row?{title:row.title,description:row.description,categories:[...row.categories],tags:row.tags.join(", ")}:null;
}
