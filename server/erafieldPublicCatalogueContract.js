// Public metadata contract shared by the independent native gateway and renderer.
// No simulated receipts, private account data, delivery URL or capability grant.
export const PUBLIC_CATALOGUE_PATHS=Object.freeze(["/v1/workshop","/v1/workshop/featured","/v1/workshop/creator","/v1/workshop/cover","/v1/workshop/covers"]);
export const CATALOGUE_SERVICE_ORIGIN="https://api.erafield.net";
export const CATALOGUE_WEB_ORIGINS=Object.freeze(["https://erafield.net","https://staging.erafield.net"]);
export const CATALOGUE_DESKTOP_ORIGIN="http://127.0.0.1:4180";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const int=(v,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v.length===36&&v!=="00000000-0000-0000-0000-000000000000";
const text=(v,max,empty=false)=>typeof v==="string"&&[...v].length<=max&&(empty||v.trim().length>0)&&!/[\x00-\x1f\x7f-\x9f\ud800-\udfff\ufffd\u202a-\u202e\u2066-\u2069]/u.test(v);
const iso=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const username=v=>typeof v==="string"&&v.length>=3&&v.length<=24&&/^[A-Za-z0-9][A-Za-z0-9_]*[A-Za-z0-9]$/.test(v)&&!/[^A-Za-z0-9_]/.test(v);
const rating=v=>typeof v==="number"&&Number.isFinite(v)&&v>=1&&v<=5;
const categories=["historical","alternate-history","fictional","modern-day"];
const sorts=["new","updated","top_rated","trending","most_downloaded"];
const tag=v=>typeof v==="string"&&v.length>=2&&v.length<=32&&/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v)&&!/[^a-z0-9-]/.test(v);
const invalid=()=>Error("PUBLIC_CATALOGUE_INVALID");
const fields=["scenarioId","versionId","creatorId","creatorUsername","ordinal","title","packageBytes","firstPublishedAt","updatedAt","ratingCount","averageRating","weightedRating","verifiedDownloadAccounts","trendingDownloadAccounts","categories","tags"];
const ordinaryFields=["description","sha256","mediaType"];
const featureFields=["featuredSlot","featuredStartsAt","featuredEndsAt"];
function row(v,featured=false){
 const ordinary=ordinaryFields.some(k=>Object.hasOwn(v??{},k)),expected=[...fields,...(featured?featureFields:[]),...(ordinary?ordinaryFields:[])];
 if(!exact(v,expected)||ordinary&&(typeof v.description!=="string"||[...v.description].length>4000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff\ufffd\u202a-\u202e\u2066-\u2069]/u.test(v.description)||typeof v.sha256!=="string"||!/^[a-f0-9]{64}$/.test(v.sha256)||!["application/json","application/zip"].includes(v.mediaType))||![v.scenarioId,v.versionId,v.creatorId].every(uuid)||!username(v.creatorUsername)||
 !int(v.ordinal,1)||!int(v.packageBytes,1,50_000_000)||!text(v.title,512)||!iso(v.firstPublishedAt)||!iso(v.updatedAt)||
 !int(v.ratingCount)||!int(v.verifiedDownloadAccounts)||!int(v.trendingDownloadAccounts)||
 !(v.ratingCount===0?v.averageRating===null:rating(v.averageRating))||!rating(v.weightedRating)||
 !Array.isArray(v.categories)||v.categories.length>4||!v.categories.every(x=>categories.includes(x))||new Set(v.categories).size!==v.categories.length||
 !Array.isArray(v.tags)||v.tags.length>10||!v.tags.every(tag)||new Set(v.tags).size!==v.tags.length||
 (featured&&(!int(v.featuredSlot,1,5)||!iso(v.featuredStartsAt)||!iso(v.featuredEndsAt)||v.featuredEndsAt<=v.featuredStartsAt)))throw invalid();
 return Object.freeze({...v,categories:Object.freeze([...v.categories]),tags:Object.freeze([...v.tags])});
}
function list(items,max,featured=false){
 if(!Array.isArray(items)||items.length>max)throw invalid();
 const rows=items.map(x=>row(x,featured));
 if(new Set(rows.map(x=>x.scenarioId)).size!==rows.length||
 (featured&&rows.some((x,i)=>i>0&&x.featuredSlot<=rows[i-1].featuredSlot)))throw invalid();
 return Object.freeze(rows);
}
export function parsePublicCatalogueTarget(raw){
 if(typeof raw!=="string"||raw.length>3900||!raw.startsWith("/")||raw.startsWith("//")||/[^\x21-\x7e]|[\\#]/.test(raw))throw invalid();
 const u=new URL(CATALOGUE_SERVICE_ORIGIN+raw);
 if(u.origin!==CATALOGUE_SERVICE_ORIGIN||u.pathname!==raw.split("?")[0]||!PUBLIC_CATALOGUE_PATHS.includes(u.pathname))throw invalid();
 const entries=[...u.searchParams],p=Object.fromEntries(entries);
 if(entries.length!==Object.keys(p).length)throw invalid();
 for(const part of u.search.slice(1).split("&"))if(part)decodeURIComponent(part.replace(/\+/g," "));
 if(u.pathname==="/v1/workshop"){
  if(entries.some(([k,v])=>!["q","sort","category","tag","limit"].includes(k)||!text(v,128,true))||
   (p.sort!==undefined&&!sorts.includes(p.sort))||(p.category!==undefined&&!categories.includes(p.category))||
   (p.tag!==undefined&&!tag(p.tag))||(p.limit!==undefined&&(!/^[1-9][0-9]?$/.test(p.limit)||Number(p.limit)>50)))throw invalid();
 }else if(u.pathname==="/v1/workshop/featured"){
  if(raw.includes("?"))throw invalid();
 }else if(u.pathname==="/v1/workshop/covers"){if(!exact(p,["targets"]))throw invalid();const pairs=p.targets.split(",");if(pairs.length>8||new Set(pairs).size!==pairs.length||pairs.some(x=>{const [s,v,...rest]=x.split(".");return rest.length||!uuid(s)||!uuid(v);}))throw invalid();
 }else if(!exact(p,["scenarioId","versionId"])||!uuid(p.scenarioId)||!uuid(p.versionId))throw invalid();
 return Object.freeze({path:u.pathname,search:u.search,query:Object.freeze(p)});
}
export function validPublicCover(v){
 if(v===null)return true;
 return exact(v,["mediaType","sha256","width","height","base64"])&&v.mediaType==="image/jpeg"&&/^[a-f0-9]{64}$/.test(v.sha256)&&int(v.width,1,640)&&int(v.height,1,480)&&typeof v.base64==="string"&&v.base64.length>0&&v.base64.length<=85336&&v.base64.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(v.base64);
}
// The same byte and digest checks apply to network and local artwork.
export async function verifyPublicCover(c){
 if(!c||!validPublicCover(c))throw invalid();
 const decoded=atob(c.base64),b=Uint8Array.from(decoded,x=>x.charCodeAt(0));
 if(btoa(decoded)!==c.base64||b.length>64000||b.length<4||b[0]!==255||b[1]!==216||b.at(-2)!==255||b.at(-1)!==217)throw invalid();
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join("");
 if(digest!==c.sha256)throw invalid();
}
export function projectPublicCatalogue(value,target){
 if(!value||value.schemaVersion!==1)throw invalid();
 if(target.path==="/v1/workshop/covers"){
  if(!exact(value,["schemaVersion","items"])||!Array.isArray(value.items))throw invalid();
  const keys=new Set(target.query.targets.split(",")),seen=new Set();const items=value.items.map(x=>{if(!exact(x,["scenarioId","versionId","cover"])||!validPublicCover(x.cover))throw invalid();const key=x.scenarioId+"."+x.versionId;if(!keys.has(key)||seen.has(key))throw invalid();seen.add(key);return Object.freeze({...x,cover:x.cover===null?null:Object.freeze({...x.cover})});});return Object.freeze({schemaVersion:1,items:Object.freeze(items)});
 }
 if(target.path==="/v1/workshop/cover"){if(!exact(value,["schemaVersion","scenarioId","versionId","cover"])||value.scenarioId!==target.query.scenarioId||value.versionId!==target.query.versionId||!validPublicCover(value.cover))throw invalid();return Object.freeze({...value,cover:value.cover===null?null:Object.freeze({...value.cover})});}
 if(target.path==="/v1/workshop"||target.path==="/v1/workshop/featured"){
  if(!exact(value,["schemaVersion","items"]))throw invalid();
  const featured=target.path.endsWith("/featured");
  return Object.freeze({schemaVersion:1,items:list(value.items,featured?5:Number(target.query.limit??24),featured)});
 }
 if(target.path!=="/v1/workshop/creator"||!exact(value,["schemaVersion","scenarioId","versionId","creatorUsername","scenarioCount","ratingCount","scenarioDownloadSignals","items"])||
 value.scenarioId!==target.query.scenarioId||value.versionId!==target.query.versionId||!username(value.creatorUsername)||!int(value.scenarioCount,1)||!int(value.ratingCount)||!int(value.scenarioDownloadSignals))throw invalid();
 const items=list(value.items,24);
 if(items.length!==Math.min(value.scenarioCount,24)||items.some(x=>x.creatorUsername!==value.creatorUsername||x.creatorId!==items[0].creatorId||(x.scenarioId===value.scenarioId&&x.versionId!==value.versionId)))throw invalid();
 const ratings=items.reduce((n,x)=>n+x.ratingCount,0),signals=items.reduce((n,x)=>n+x.verifiedDownloadAccounts,0);
 if(!int(ratings)||!int(signals)||ratings>value.ratingCount||signals>value.scenarioDownloadSignals||
 (value.scenarioCount<=24&&(!items.some(x=>x.scenarioId===value.scenarioId)||ratings!==value.ratingCount||signals!==value.scenarioDownloadSignals)))throw invalid();
 return Object.freeze({...value,items});
}
export async function readPublicCatalogueResponse(response,url,target){
 if(!(response instanceof Response)||response.redirected||(response.url&&response.url!==url)||response.headers.get("cache-control")!=="no-store"||
 response.headers.get("content-type")?.split(";")[0]!=="application/json"||!response.body)throw invalid();
 const reader=response.body.getReader(),chunks=[];let total=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;
   if(!(value instanceof Uint8Array)||total+value.byteLength>(response.status===200?(target.path==="/v1/workshop/cover"?90_000:target.path==="/v1/workshop/covers"?720_000:2_000_000):4096)){void reader.cancel().catch(()=>{});throw invalid();}
   chunks.push(value);total+=value.byteLength;
  }
 }finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.byteLength;}
 const value=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
 if(response.status===200){const projected=projectPublicCatalogue(value,target);const covers=target.path==="/v1/workshop/covers"?projected.items.map(x=>x.cover):target.path==="/v1/workshop/cover"?[projected.cover]:[];for(const c of covers.filter(Boolean))await verifyPublicCover(c);return projected;}
 if(response.status===503&&exact(value,["error"])&&exact(value.error,["code"])&&value.error.code==="COMMUNITY_UNAVAILABLE")throw Object.assign(Error("COMMUNITY_UNAVAILABLE"),{code:"COMMUNITY_UNAVAILABLE"});
 if(response.status===404&&["/v1/workshop/creator","/v1/workshop/cover"].includes(target.path)&&exact(value,["error"])&&exact(value.error,["code"])&&value.error.code==="SCENARIO_VERSION_NOT_PUBLIC")throw Object.assign(Error("SCENARIO_VERSION_NOT_PUBLIC"),{code:"SCENARIO_VERSION_NOT_PUBLIC"});
 throw invalid();
}
