// Trusted client-runtime candidate, not a renderer mount or a live transport.
// Every operation verifies the same captured SDK token against the selected
// canonical account. The host must invalidate on auth/session changes.
import {createAccountSessionClient} from './accountSessionClient.mjs';
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const tokenShape=v=>typeof v==='string'&&v.length<=8192&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)&&!/[^\x21-\x7e]/.test(v);
const result=(phase,extra={})=>Object.freeze({phase,...extra});
const errors=Object.freeze({SESSION_INVALID:401,SELF_RATING_DENIED:403,SCENARIO_NOT_PUBLIC:404,REPORT_TARGET_NOT_PUBLIC:404,NOT_FOUND:404,IDEMPOTENCY_CONFLICT:409,REPORT_RATE_LIMIT:429,INVALID_RATING:400,INVALID_BOOKMARK_STATE:400,INVALID_REPORT_TARGET:400,INVALID_CATALOGUE_QUERY:400,INVALID_BODY:400,INVALID_QUERY:400});
const fields=['scenarioId','versionId','creatorId','creatorUsername','ordinal','title','packageBytes','firstPublishedAt','updatedAt','ratingCount','averageRating','weightedRating','verifiedDownloadAccounts','trendingDownloadAccounts','categories','tags'];
function rows(v,limit){
 if(!exact(v,['schemaVersion','items'])||v.schemaVersion!==1||!Array.isArray(v.items)||v.items.length>limit)throw Error('INVALID_SOCIAL_RESPONSE');
 const seen=new Set();
 return Object.freeze(v.items.map(r=>{
  if(!exact(r,fields)||![r.scenarioId,r.versionId,r.creatorId].every(uuid)||seen.has(r.scenarioId)||!int(r.ordinal,1,Number.MAX_SAFE_INTEGER)||!int(r.packageBytes,1,50_000_000)||
   ![r.creatorUsername,r.title,r.firstPublishedAt,r.updatedAt].every(x=>typeof x==='string'&&x.length>0&&x.length<=4096)||
   ![r.ratingCount,r.verifiedDownloadAccounts,r.trendingDownloadAccounts].every(x=>int(x,0,Number.MAX_SAFE_INTEGER))||
   ![r.averageRating,r.weightedRating].every(x=>x===null||(typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=5))||
   ![r.categories,r.tags].every(a=>Array.isArray(a)&&a.length<=128&&a.every(x=>typeof x==='string'&&x.length<=128)))throw Error('INVALID_SOCIAL_RESPONSE');
  seen.add(r.scenarioId);
  return Object.freeze({...r,categories:Object.freeze([...r.categories]),tags:Object.freeze([...r.tags])});
 }));
}
async function read(r,url,limit){
 if(!(r instanceof Response)||r.redirected||(r.url&&r.url!==url)||r.headers.get('cache-control')!=='no-store'||r.headers.get('content-type')?.split(';')[0]!=='application/json'||!r.body)throw Error('INVALID_SOCIAL_RESPONSE');
 const reader=r.body.getReader(),chunks=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;if(!(value instanceof Uint8Array)||total+value.byteLength>limit){await reader.cancel();throw Error('SOCIAL_RESPONSE_LIMIT');}chunks.push(value);total+=value.byteLength;}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.byteLength;}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
function report(v){
 const scenario=exact(v,['requestId','scenarioId','versionId','category','explanation']),flag=exact(v,['requestId','flagId','category','explanation']);
 if((!scenario&&!flag)||!uuid(v.requestId)||(scenario&&(!uuid(v.scenarioId)||!uuid(v.versionId)))||(flag&&!uuid(v.flagId))||!['rights','metadata','content','other'].includes(v.category)||typeof v.explanation!=='string'||[...v.explanation].length<1||[...v.explanation].length>2000||!v.explanation.trim()||/[\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(v.explanation))return null;
 return {...v};
}
export function createWorkshopSocialClient({origin,getSession,request,getAccountState}={}){
 let u;try{u=new URL(origin);}catch{throw Error('INVALID_SOCIAL_CLIENT_CONFIGURATION');}
 if(u.protocol!=='https:'||u.origin!==origin||![getSession,request,getAccountState].every(f=>typeof f==='function'))throw Error('INVALID_SOCIAL_CLIENT_CONFIGURATION');
 let generation=0,controller=null,busy=false;
 function invalidate(){generation++;controller?.abort();}
 async function run(path,method,payload,project){
  if(busy)return result('busy');
  let accountState;
  try{accountState=getAccountState();}catch{return result('unavailable');}
  if(accountState?.phase!=='verified'||!uuid(accountState.account?.accountId))return result('sign_in_required');
  if(accountState.account.emailVerified!==true||accountState.account.profileComplete!==true)return result('account_incomplete');
  busy=true;const mine=generation,abort=new AbortController();controller=abort;let dispatched=false;
  const current=()=>{try{return mine===generation&&getAccountState()===accountState&&!abort.signal.aborted;}catch{return false;}};
  const stale=()=>result(dispatched&&method!=='GET'?'outcome_unknown':'session_changed');
  const uncertain=()=>result(dispatched&&method!=='GET'?'outcome_unknown':'unavailable');
  try{
   const session=await getSession();
   if(!current())return stale();
   if(session?.error)return result('unavailable');
   if(session?.data?.session===null)return result('sign_in_required');
   const token=session?.data?.session?.access_token;
   if(!tokenShape(token))return result('unavailable');
   // Same token used for the identity check and the operation, never an actor ID
   // in the request. A refreshed or replaced session must resolve correctly.
   const verifier=createAccountSessionClient({origin,getSession:async()=>({data:{session:{access_token:token}}}),
    request:r=>request(new Request(r,{signal:AbortSignal.any([r.signal,abort.signal])}))});
   const checked=await verifier.verify();
   if(!current())return stale();
   if(checked.phase!=='verified')return result(checked.phase==='session_invalid'?'session_invalid':'unavailable');
   if(checked.account.accountId!==accountState.account.accountId)return result('session_changed');
   if(!checked.account.emailVerified||!checked.account.profileComplete)return result('account_incomplete');
   const url=origin+path;
   const body=payload===null?undefined:JSON.stringify(payload);
   if(body!==undefined&&new TextEncoder().encode(body).length>16384)return result('invalid_input');
   const r=new Request(url,{method,headers:{Authorization:'Bearer '+token,Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'})},body,cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(30000)])});
   dispatched=true;
   const response=await request(r);
   if(!current()){await response?.body?.cancel().catch(()=>{});return stale();}
   const v=await read(response,url,method==='GET'?2_000_000:4096);
   if(!current())return stale();
   if(response.status!==200){
    const c=exact(v,['error'])&&exact(v.error,['code'])?v.error.code:null;
    if(typeof c==='string'&&Object.hasOwn(errors,c)&&errors[c]===response.status)return result(c==='SESSION_INVALID'?'session_invalid':'rejected',{code:c});
    return uncertain();
   }
   return result('accepted',{value:project(v)});
  }catch{return current()?uncertain():stale();}
  finally{busy=false;controller=null;}
 }
 return Object.freeze({invalidate,
  rate(scenarioId,stars){
   if(!uuid(scenarioId)||!int(stars,1,5))return Promise.resolve(result('invalid_input'));
   return run('/v1/workshop/rating','PUT',{scenarioId,stars},v=>{if(!exact(v,['schemaVersion','stars'])||v.schemaVersion!==1||v.stars!==stars)throw Error('INVALID_SOCIAL_RESPONSE');return stars;});
  },
  bookmark(scenarioId,enabled){
   if(!uuid(scenarioId)||typeof enabled!=='boolean')return Promise.resolve(result('invalid_input'));
   return run('/v1/workshop/bookmark','PUT',{scenarioId,enabled},v=>{if(!exact(v,['schemaVersion','enabled'])||v.schemaVersion!==1||v.enabled!==enabled)throw Error('INVALID_SOCIAL_RESPONSE');return enabled;});
  },
  bookmarks(limit=24){
   if(!int(limit,1,50))return Promise.resolve(result('invalid_input'));
   return run('/v1/me/bookmarks?limit='+limit,'GET',null,v=>rows(v,limit));
  },
  report(input){
   const v=report(input);if(!v)return Promise.resolve(result('invalid_input'));
   return run('/v1/reports','POST',v,r=>{if(!exact(r,['schemaVersion','reportId'])||r.schemaVersion!==1||!uuid(r.reportId))throw Error('INVALID_SOCIAL_RESPONSE');return r.reportId;});
  }
 });
}
