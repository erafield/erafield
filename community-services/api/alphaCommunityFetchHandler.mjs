// Trusted closed-alpha composition candidate. No listener or deployment.
// Existing read-only runtime is unchanged; social routes require explicit opt-in.
import {createAlphaFetchHandler} from './alphaFetchHandler.mjs';
import {createAlphaReadSurfaces} from './alphaReadSurfaces.mjs';
import {createAlphaSocialService} from './alphaSocialService.mjs';
import {createPostgresSocialWriteRepository} from './postgresSocialWriteRepository.mjs';
const methods=Object.freeze({'/v1/workshop/rating':'PUT','/v1/workshop/bookmark':'PUT','/v1/me/bookmarks':'GET','/v1/reports':'POST'});
const statuses=new Set([200,400,401,403,404,405,409,413,414,415,429,503]);
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const err=(status,code,extra={})=>Response.json({error:{code}},{status,headers:{...headers,...extra}});
const unavailable=()=>err(503,'COMMUNITY_UNAVAILABLE');
const invalid=()=>err(401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
const tokenShape=v=>typeof v==='string'&&v.length<=8199&&/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)&&!/[^\x21-\x7e ]/.test(v);
async function bounded(body,limit){
 if(!body)throw Error('INVALID_BODY');
 const reader=body.getReader(),chunks=[];let total=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;
   if(!(value instanceof Uint8Array)||total+value.byteLength>limit){await reader.cancel();throw Error('BODY_LIMIT');}
   chunks.push(value);total+=value.byteLength;
  }
 }finally{reader.releaseLock();}
 const result=new Uint8Array(total);let at=0;
 for(const chunk of chunks){result.set(chunk,at);at+=chunk.byteLength;}
 return result;
}
export function createAlphaCommunityFetchHandler({origin,openReadScope,enableSocial=false,openSocialScope}={}){
 const read=createAlphaFetchHandler({origin,openScope:openReadScope});
 if(typeof enableSocial!=='boolean'||(enableSocial?typeof openSocialScope!=='function':openSocialScope!==undefined))throw Error('INVALID_SOCIAL_TRANSPORT_CONFIGURATION');
 if(!enableSocial)return read;
 return async function handle(request){
  if(!(request instanceof Request))return err(400,'INVALID_REQUEST');
  if(request.url.length>4096)return err(414,'REQUEST_TOO_LONG');
  const url=new URL(request.url);
  if(!Object.hasOwn(methods,url.pathname))return read(request);
  if(url.origin!==origin||url.hash||(request.headers.has('origin')&&request.headers.get('origin')!==origin))return err(403,'ORIGIN_NOT_ALLOWED');
  const method=methods[url.pathname];
  if(request.method!==method)return err(405,'METHOD_NOT_ALLOWED',{Allow:method});
  if(request.headers.has('cookie')||request.headers.has('transfer-encoding'))return err(400,'INVALID_REQUEST');
  const authorization=request.headers.get('authorization');
  if(!tokenShape(authorization))return invalid();
  const length=request.headers.get('content-length');
  let payload;
  if(method==='GET'){
   if(request.body||(length!==null&&length!=='0'))return err(400,'INVALID_REQUEST');
  }else{
   if(url.search)return err(400,'INVALID_QUERY');
   if(request.headers.get('content-type')!=='application/json')return err(415,'UNSUPPORTED_MEDIA_TYPE');
   if(length!==null&&(!/^(0|[1-9][0-9]*)$/.test(length)||Number(length)>16384))return err(413,'BODY_LIMIT');
   try{
    payload=await bounded(request.body,16384);
    if(length!==null&&payload.byteLength!==Number(length))return err(400,'INVALID_BODY');
   }catch(e){return e.message==='BODY_LIMIT'?err(413,'BODY_LIMIT'):err(400,'INVALID_BODY');}
  }
  if(request.signal.aborted)return err(400,'INVALID_REQUEST');
  const input=new Request(url,{method,headers:{Authorization:authorization,...(method==='GET'?{}:{'Content-Type':'application/json'})},body:payload,signal:request.signal,cache:'no-store',redirect:'error',credentials:'omit'});
  let scope,result;
  try{
   scope=await openSocialScope();
   if(typeof scope?.close!=='function'||!scope.writerPool||scope.writerPool===scope.cataloguePool||scope.writerPool===scope.sessionPool)throw Error('SEPARATE_SOCIAL_SCOPE_REQUIRED');
   const surfaces=createAlphaReadSurfaces(scope);
   const handle=createAlphaSocialService({readService:async()=>err(404,'NOT_FOUND'),sessionAuthority:surfaces.sessionAuthority,repository:createPostgresSocialWriteRepository(scope.writerPool)});
   const response=await handle(input);
   if(!(response instanceof Response)||response.redirected||!statuses.has(response.status)||response.headers.get('cache-control')!=='no-store'||response.headers.get('content-type')?.split(';')[0]!=='application/json')throw Error('INVALID_SOCIAL_RESPONSE');
   const bytes=await bounded(response.body,method==='GET'?2_000_000:4096);
   result=new Response(bytes,{status:response.status,headers:{...headers,'Content-Type':'application/json; charset=utf-8',...(response.status===401?{'WWW-Authenticate':'Bearer'}:{}),...(response.status===405?{Allow:method}:{})}});
  }catch{result=unavailable();}
  finally{
   // A cleanup error must not report success. Mutation commit may be uncertain;
   // caller must not automatically retry (reports retain original request ID).
   if(typeof scope?.close==='function')try{await scope.close();}catch{result=unavailable();}
  }
  return result;
 };
}
