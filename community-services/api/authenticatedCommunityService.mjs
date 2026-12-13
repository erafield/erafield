// Authenticated metadata operations, no upload/download, staff actions or public
// login. Explicit server-only session authority; synthetic sessions remain QA.
import {authorize} from '../contracts/authorization.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {projectCommunityReadRows} from './communityReadService.mjs';
const uuid=v=>typeof v==='string'&&v.length===36&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const exact=(v,k)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const json=(data,status=200,extra={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
const error=(status,code,extra)=>json({error:{code}},status,extra);
const knownErrors={
 ACCOUNT_INACTIVE:403,SELF_RATING_DENIED:403,SCENARIO_NOT_PUBLIC:404,REPORT_TARGET_NOT_PUBLIC:404,
 REPORT_RATE_LIMIT:429,IDEMPOTENCY_CONFLICT:409,INVALID_REPORT_TARGET:400,INVALID_RATING:400,INVALID_BOOKMARK_STATE:400
};
const maxBody=16384;
async function body(request){
 if(request.headers.get('content-type')!=='application/json')throw Error('UNSUPPORTED_MEDIA_TYPE');
 const length=request.headers.get('content-length');
 if(length!==null&&(!/^(0|[1-9][0-9]*)$/.test(length)||Number(length)>maxBody))throw Error('BODY_LIMIT');
 if(!request.body)throw Error('INVALID_BODY');
 const reader=request.body.getReader(),chunks=[];let total=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>maxBody){await reader.cancel();throw Error('BODY_LIMIT');}chunks.push(value);}
 }finally{reader.releaseLock();}
 if(length!==null&&Number(length)!==total)throw Error('INVALID_BODY');
 return strictJson(Buffer.concat(chunks,total),maxBody,'BODY_LIMIT');
}
export function reportData(v){
 const scenario=exact(v,['requestId','scenarioId','versionId','category','explanation']);
 const flag=exact(v,['requestId','flagId','category','explanation']);
 if((!scenario&&!flag)||!uuid(v.requestId)||(scenario&&(!uuid(v.scenarioId)||!uuid(v.versionId)))||(flag&&!uuid(v.flagId))||!['rights','metadata','content','other'].includes(v.category)||typeof v.explanation!=='string'||[...v.explanation].length<1||[...v.explanation].length>2000||!v.explanation.trim()||/[\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(v.explanation))throw Error('INVALID_BODY');
 return {requestId:v.requestId,scenarioId:scenario?v.scenarioId:null,versionId:scenario?v.versionId:null,flagId:flag?v.flagId:null,category:v.category,explanation:v.explanation};
}
export function createAuthenticatedCommunityService({readService,repository,sessions,sessionAuthority}){
 if(typeof readService!=='function'||typeof repository?.withAccount!=='function'||(sessions===undefined)===(sessionAuthority===undefined)||(sessionAuthority!==undefined&&(typeof sessionAuthority?.resolve!=='function'||typeof sessionAuthority?.isCurrent!=='function'))||(sessions!==undefined&&typeof sessions?.resolve!=='function'))throw Error('INVALID_AUTHENTICATED_ADAPTER');
 const resolve=token=>sessionAuthority!==undefined?sessionAuthority.resolve(token):sessions.resolve(token);
 const current=async(token,snapshot)=>sessionAuthority!==undefined?(await sessionAuthority.isCurrent(token,snapshot))===true:sessions.resolve(token)===snapshot;
 return async function handle(request){
  if(!(request instanceof Request))return error(400,'INVALID_REQUEST');
  if(request.url.length>4096)return error(414,'REQUEST_TOO_LONG');
  const url=new URL(request.url);
  const routes={'/v1/workshop/rating':'rate','/v1/workshop/bookmark':'bookmark','/v1/me/bookmarks':'bookmarks','/v1/reports':'report'};
  if(!Object.hasOwn(routes,url.pathname))return readService(request);
  const route=routes[url.pathname],method=route==='bookmarks'?'GET':route==='report'?'POST':'PUT';
  if(request.method!==method)return error(405,'METHOD_NOT_ALLOWED',{Allow:method});
  if(request.headers.has('cookie'))return error(400,'COOKIE_AUTH_NOT_SUPPORTED');
  const auth=request.headers.get('authorization'),token=auth&&auth.startsWith('Bearer ')?auth.slice(7):null;
  let session;
  try{session=await resolve(token);}catch{return error(503,'COMMUNITY_UNAVAILABLE');}
  if(!session)return error(401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
  let v,limit=24;
  try{
   if(route==='bookmarks'){
    const entries=[...url.searchParams];if(entries.length>1||entries.some(([k,x])=>k!=='limit'||!(/^[1-9][0-9]?$/.test(x))||Number(x)>50))throw Error('INVALID_QUERY');
    if(entries.length)limit=Number(entries[0][1]);if(request.body)throw Error('INVALID_BODY');
   }else{
    if(url.search)throw Error('INVALID_QUERY');
    v=await body(request);
    if(route==='rate'&&(!exact(v,['scenarioId','stars'])||!uuid(v.scenarioId)||!Number.isInteger(v.stars)||v.stars<1||v.stars>5))throw Error('INVALID_BODY');
    if(route==='bookmark'&&(!exact(v,['scenarioId','enabled'])||!uuid(v.scenarioId)||typeof v.enabled!=='boolean'))throw Error('INVALID_BODY');
    if(route==='report')v=reportData(v);
   }
  }catch(e){return error(e.message==='BODY_LIMIT'?413:e.message==='UNSUPPORTED_MEDIA_TYPE'?415:400,['BODY_LIMIT','UNSUPPORTED_MEDIA_TYPE','INVALID_QUERY'].includes(e.message)?e.message:'INVALID_BODY');}
  try{
   return await repository.withAccount(session.accountId,async(account,ops)=>{
    if(!account||account.accountId!==session.accountId||account.governanceRevision!==session.governanceRevision||!await current(token,session))return error(401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
    const principal={accountId:account.accountId,role:account.role,status:account.status,publishingRestricted:account.publishingRestricted,discordMembershipCurrent:account.discordMembershipCurrent,emailVerified:session.emailVerified,profileComplete:session.profileComplete,mfaSatisfied:session.mfaSatisfied,sessionCurrent:true};
    const own={kind:'account',ownerId:account.accountId,accountId:account.accountId};
    let action,resource;
    if(route==='bookmarks'){action='workshop.bookmarks.list';resource=own;}
    else if(route==='bookmark'&&!v.enabled){action='workshop.bookmark.remove';resource=own;}
    else if(route==='report'&&await ops.hasOwnReport(v.requestId)){action='content.report.replay';resource=own;}
    else if(route==='report'&&v.flagId){action='flag.report';resource=await ops.flag(v.flagId);}
    else{action=route==='rate'?'workshop.rate':route==='bookmark'?'workshop.bookmark':'workshop.report';resource=await ops.scenario(v.scenarioId);}
    const decision=authorize(principal,action,resource);
    if(!decision.allowed)return error(decision.code==='NOT_PUBLIC'?404:403,decision.code);
    if(!await current(token,session))return error(401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
    // Stored functions recheck target visibility/ownership and active status.
    if(route==='rate')return json({schemaVersion:1,stars:await ops.rate(v.scenarioId,v.stars)});
    if(route==='bookmark')return json({schemaVersion:1,enabled:await ops.bookmark(v.scenarioId,v.enabled)});
    if(route==='bookmarks')return json({schemaVersion:1,items:projectCommunityReadRows(await ops.bookmarks(limit),'workshop',limit)});
    return json({schemaVersion:1,reportId:await ops.report(v)});
   });
  }catch(e){if(e?.code==='23514'&&Object.hasOwn(knownErrors,e.message))return error(knownErrors[e.message],e.message);return error(503,'COMMUNITY_UNAVAILABLE');}
 };
}
