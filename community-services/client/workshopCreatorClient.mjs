// Public creator profile client, trusted transport only. No account session,
// database access, renderer mount, credentials, or ambient network requests.
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const int=(v,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const username=v=>typeof v==='string'&&v.length>=3&&v.length<=24&&/^[A-Za-z0-9][A-Za-z0-9_]*[A-Za-z0-9]$/.test(v)&&!/[^A-Za-z0-9_]/.test(v);
const clean=(v,max)=>typeof v==='string'&&[...v].length<=max&&v.trim().length>0&&!/[\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(v);
const iso=v=>typeof v==='string'&&v.length===24&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const rating=v=>typeof v==='number'&&Number.isFinite(v)&&v>=1&&v<=5;
const categories=new Set(['historical','alternate-history','fictional','modern-day']);
const fields=['scenarioId','versionId','creatorId','creatorUsername','ordinal','title','packageBytes','firstPublishedAt','updatedAt','ratingCount','averageRating','weightedRating','verifiedDownloadAccounts','trendingDownloadAccounts','categories','tags'];
const targetFields=['scenarioId','versionId','creatorId'];
const profileFields=['schemaVersion','scenarioId','versionId','creatorUsername','scenarioCount','ratingCount','scenarioDownloadSignals','items'];
const state=(phase,profile=null)=>Object.freeze({phase,profile});
function project(v,target){
 if(!exact(v,profileFields)||v.schemaVersion!==1||v.scenarioId!==target.scenarioId||v.versionId!==target.versionId||!username(v.creatorUsername)||
  !int(v.scenarioCount,1)||!int(v.ratingCount)||!int(v.scenarioDownloadSignals)||!Array.isArray(v.items)||v.items.length!==Math.min(v.scenarioCount,24))throw Error('INVALID_CREATOR_PROFILE');
 const seen=new Set();let pageRatings=0,pageSignals=0;
 const items=v.items.map(r=>{
  if(!exact(r,fields)||!uuid(r.scenarioId)||!uuid(r.versionId)||r.creatorId!==target.creatorId||r.creatorUsername!==v.creatorUsername||
   seen.has(r.scenarioId)||(r.scenarioId===target.scenarioId&&r.versionId!==target.versionId)||
   !int(r.ordinal,1)||!int(r.packageBytes,1,50_000_000)||!clean(r.title,512)||!iso(r.firstPublishedAt)||!iso(r.updatedAt)||
   !int(r.ratingCount)||!int(r.verifiedDownloadAccounts)||!int(r.trendingDownloadAccounts)||
   !(r.ratingCount===0?r.averageRating===null:rating(r.averageRating))||!rating(r.weightedRating)||
   !Array.isArray(r.categories)||r.categories.length>4||!r.categories.every(x=>categories.has(x))||new Set(r.categories).size!==r.categories.length||
   !Array.isArray(r.tags)||r.tags.length>10||!r.tags.every(x=>clean(x,32)&&/^[a-z0-9]+(-[a-z0-9]+)*$/.test(x))||new Set(r.tags).size!==r.tags.length)throw Error('INVALID_CREATOR_PROFILE');
  seen.add(r.scenarioId);pageRatings+=r.ratingCount;pageSignals+=r.verifiedDownloadAccounts;
  return Object.freeze({...r,categories:Object.freeze([...r.categories]),tags:Object.freeze([...r.tags])});
 });
 if(!int(pageRatings)||!int(pageSignals)||pageRatings>v.ratingCount||pageSignals>v.scenarioDownloadSignals||
  (v.scenarioCount<=24&&(!seen.has(target.scenarioId)||pageRatings!==v.ratingCount||pageSignals!==v.scenarioDownloadSignals)))throw Error('INVALID_CREATOR_PROFILE');
 return Object.freeze({...v,items:Object.freeze(items)});
}
async function read(r,url){
 if(!(r instanceof Response)||r.redirected||(r.url&&r.url!==url)||r.headers.get('cache-control')!=='no-store'||r.headers.get('content-type')?.split(';')[0]!=='application/json'||!r.body)throw Error('INVALID_CREATOR_RESPONSE');
 const reader=r.body.getReader(),chunks=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;if(!(value instanceof Uint8Array)||total+value.byteLength>2_000_000){await reader.cancel();throw Error('CREATOR_RESPONSE_LIMIT');}chunks.push(value);total+=value.byteLength;}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.byteLength;}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
export function createWorkshopCreatorClient({origin,request}={}){
 let u;try{u=new URL(origin);}catch{throw Error('INVALID_CREATOR_CLIENT_CONFIGURATION');}
 if(typeof origin!=='string'||u.origin!==origin||u.protocol!=='https:'||typeof request!=='function')throw Error('INVALID_CREATOR_CLIENT_CONFIGURATION');
 let generation=0,controller=null,currentState=state('idle');
 function invalidate(){generation++;controller?.abort();controller=null;currentState=state('idle');return currentState;}
 async function load(target){
  invalidate();
  if(!exact(target,targetFields)||!targetFields.every(k=>uuid(target[k]))){currentState=state('invalid_input');return currentState;}
  const wanted=Object.freeze({...target}),mine=generation,abort=new AbortController();controller=abort;currentState=state('loading');
  const current=()=>mine===generation;
  const finish=v=>{if(!current())return state('selection_changed');currentState=v;return v;};
  try{
   const url=origin+'/v1/workshop/creator?scenarioId='+wanted.scenarioId+'&versionId='+wanted.versionId;
   const response=await request(new Request(url,{method:'GET',headers:{Accept:'application/json'},cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(10000)])}));
   if(!current()){await response?.body?.cancel().catch(()=>{});return state('selection_changed');}
   const value=await read(response,url);
   if(!current())return state('selection_changed');
   if(response.status===404&&exact(value,['error'])&&exact(value.error,['code'])&&value.error.code==='SCENARIO_VERSION_NOT_PUBLIC')return finish(state('not_public'));
   if(response.status!==200)return finish(state('unavailable'));
   return finish(state('ready',project(value,wanted)));
  }catch{return finish(state('unavailable'));}
  finally{if(current())controller=null;}
 }
 return Object.freeze({getState:()=>currentState,load,invalidate});
}
