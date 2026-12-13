// Closed-alpha social operations. No listener or activation.
import {strictJson} from '../validation/scenarioManifest.mjs';
import {reportData} from './authenticatedCommunityService.mjs';
import {projectCommunityReadRows} from './communityReadService.mjs';
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const json=(data,status=200,extra={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
const error=(status,code,extra)=>json({error:{code}},status,extra);
const invalid=()=>error(401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
const tokenShape=v=>typeof v==='string'&&v.length<=8199&&/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)&&!/[^\x21-\x7e ]/.test(v);
const limit=16384;
async function body(r){
 if(r.headers.get('content-type')!=='application/json')throw Error('UNSUPPORTED_MEDIA_TYPE');
 const length=r.headers.get('content-length');
 if(length!==null&&(!/^(0|[1-9][0-9]*)$/.test(length)||Number(length)>limit))throw Error('BODY_LIMIT');
 if(!r.body)throw Error('INVALID_BODY');
 const reader=r.body.getReader(),chunks=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>limit){await reader.cancel();throw Error('BODY_LIMIT');}chunks.push(value);}}finally{reader.releaseLock();}
 if(length!==null&&Number(length)!==total)throw Error('INVALID_BODY');
 return strictJson(Buffer.concat(chunks,total),limit,'BODY_LIMIT');
}
const routes=Object.freeze({'/v1/workshop/rating':'rate','/v1/workshop/bookmark':'bookmark','/v1/me/bookmarks':'bookmarks','/v1/reports':'report'});
export function createAlphaSocialService({readService,sessionAuthority,repository}={}){
 if(typeof readService!=='function'||typeof sessionAuthority?.resolve!=='function'||typeof sessionAuthority?.currentWriteContext!=='function'||!['rate','bookmark','bookmarks','report'].every(k=>typeof repository?.[k]==='function'))throw Error('INVALID_SOCIAL_ADAPTER');
 return async function handle(request){
  if(!(request instanceof Request))return error(400,'INVALID_REQUEST');
  if(request.url.length>4096)return error(414,'REQUEST_TOO_LONG');
  const url=new URL(request.url);
  if(!Object.hasOwn(routes,url.pathname))return readService(request);
  const route=routes[url.pathname],method=route==='bookmarks'?'GET':route==='report'?'POST':'PUT';
  if(request.method!==method)return error(405,'METHOD_NOT_ALLOWED',{Allow:method});
  if(request.headers.has('cookie'))return error(400,'COOKIE_AUTH_NOT_SUPPORTED');
  const auth=request.headers.get('authorization');
  if(!tokenShape(auth))return invalid();
  let v,pageLimit=24;
  try{
   if(route==='bookmarks'){
    const entries=[...url.searchParams];if(entries.length>1||entries.some(([k,x])=>k!=='limit'||!(/^[1-9][0-9]?$/.test(x))||Number(x)>50))throw Error('INVALID_QUERY');
    for(const piece of url.search.slice(1).split('&'))if(piece)try{decodeURIComponent(piece.replace(/\+/g,' '));}catch{throw Error('INVALID_QUERY');}
    if(entries.length)pageLimit=Number(entries[0][1]);
    if(request.body)throw Error('INVALID_BODY');
   }else{
    if(url.search)throw Error('INVALID_QUERY');
    v=await body(request);
    if(route==='report')v=reportData(v);
    else if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==2||!Object.hasOwn(v,'scenarioId')||!uuid(v.scenarioId)||
    (route==='rate'?(!Object.hasOwn(v,'stars')||!Number.isInteger(v.stars)||v.stars<1||v.stars>5):(!Object.hasOwn(v,'enabled')||typeof v.enabled!=='boolean')))throw Error('INVALID_BODY');
   }
  }catch(e){return error(e.message==='BODY_LIMIT'?413:e.message==='UNSUPPORTED_MEDIA_TYPE'?415:400,['BODY_LIMIT','UNSUPPORTED_MEDIA_TYPE','INVALID_QUERY'].includes(e.message)?e.message:'INVALID_BODY');}
  try{
   const token=auth.slice(7),snapshot=await sessionAuthority.resolve(token);
   if(!snapshot)return invalid();
   const context=await sessionAuthority.currentWriteContext(token,snapshot);
   if(!context)return invalid();
   // Only server-derived session context, checked again under SQL account lock.
   if(route==='rate')return json({schemaVersion:1,stars:await repository.rate(context,v.scenarioId,v.stars)});
   if(route==='bookmark')return json({schemaVersion:1,enabled:await repository.bookmark(context,v.scenarioId,v.enabled)});
   if(route==='bookmarks')return json({schemaVersion:1,items:projectCommunityReadRows(await repository.bookmarks(context,pageLimit),'workshop',pageLimit)});
   return json({schemaVersion:1,reportId:await repository.report(context,v)});
  }catch(e){
   if(e?.code==='23514'){
    if(e.message==='SESSION_INVALID')return invalid();
    if(e.message==='SELF_RATING_DENIED')return error(403,e.message);
    if(['SCENARIO_NOT_PUBLIC','REPORT_TARGET_NOT_PUBLIC'].includes(e.message))return error(404,e.message);
    if(e.message==='IDEMPOTENCY_CONFLICT')return error(409,e.message);
    if(e.message==='REPORT_RATE_LIMIT')return error(429,e.message);
    if(['INVALID_RATING','INVALID_BOOKMARK_STATE','INVALID_REPORT_TARGET','INVALID_CATALOGUE_QUERY'].includes(e.message))return error(400,e.message);
   }
   return error(503,'COMMUNITY_UNAVAILABLE');
  }
 };
}
