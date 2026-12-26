// Read-only closed-alpha Fetch transport. Trusted composition only.
// No deployment, public CORS, mutation routes, or client-owned dependencies.
import {createAlphaAccountReadService} from './alphaAccountReadService.mjs';
const paths=new Set(['/v1/workshop','/v1/workshop/featured','/v1/workshop/creator','/v1/workshop/cover','/v1/workshop/covers','/v1/flags','/v1/me/session']);
const statuses=new Set([200,400,401,404,405,414,503]);
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const error=(status,code,extra={})=>Response.json({error:{code}},{status,headers:{...headers,...extra}});
const unavailable=()=>error(503,'COMMUNITY_UNAVAILABLE');
const invalid=()=>error(401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
const tokenShape=v=>typeof v==='string'&&v.length<=8199&&/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)&&!/[^\x21-\x7e ]/.test(v);
async function materialize(response,limit){
 if(!(response instanceof Response)||!statuses.has(response.status)||response.redirected||
 response.headers.get('cache-control')!=='no-store'||response.headers.get('content-type')?.split(';')[0]!=='application/json'||!response.body)throw Error('INVALID_ALPHA_RESPONSE');
 const reader=response.body.getReader(),chunks=[];let total=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;
   if(!(value instanceof Uint8Array)||total+value.byteLength>limit){await reader.cancel();throw Error('ALPHA_RESPONSE_LIMIT');}
   chunks.push(value);total+=value.byteLength;
  }
 }finally{reader.releaseLock();}
 const body=new Uint8Array(total);let at=0;
 for(const chunk of chunks){body.set(chunk,at);at+=chunk.byteLength;}
 return new Response(body,{status:response.status,headers:{...headers,'Content-Type':'application/json; charset=utf-8',...(response.status===401?{'WWW-Authenticate':'Bearer'}:{}),...(response.status===405?{Allow:'GET'}:{})}});
}
export function createAlphaFetchHandler({origin,openScope}={}){
 let u;try{u=new URL(origin);}catch{throw Error('INVALID_ALPHA_TRANSPORT');}
 if(u.protocol!=='https:'||u.origin!==origin||typeof openScope!=='function')throw Error('INVALID_ALPHA_TRANSPORT');
 return async function handle(request){
  if(!(request instanceof Request))return error(400,'INVALID_REQUEST');
  if(request.url.length>4096)return error(414,'REQUEST_TOO_LONG');
  const url=new URL(request.url);
  if(url.origin!==origin||url.hash)return error(403,'ORIGIN_NOT_ALLOWED');
  if(!paths.has(url.pathname))return error(404,'NOT_FOUND');
  if(request.method!=='GET')return error(405,'METHOD_NOT_ALLOWED',{Allow:'GET'});
  if(request.headers.has('cookie')||request.body||request.headers.has('transfer-encoding')||
     (request.headers.has('content-length')&&request.headers.get('content-length')!=='0'))return error(400,'INVALID_REQUEST');
  if(request.headers.has('origin')&&request.headers.get('origin')!==origin)return error(403,'ORIGIN_NOT_ALLOWED');
  const account=url.pathname==='/v1/me/session';
  if(account&&url.search)return error(400,'INVALID_QUERY');
  const authorization=request.headers.get('authorization');
  if(account&&!tokenShape(authorization))return invalid();
  // Public routes do not forward caller identity. No cross-request pool reuse.
  const input=new Request(url,{method:'GET',headers:account?{Authorization:authorization}:{},signal:request.signal,cache:'no-store',redirect:'error',credentials:'omit'});
  let scope,result;
  try{
   scope=await openScope();
   if(typeof scope?.close!=='function')throw Error('INVALID_ALPHA_SCOPE');
   const handle=createAlphaAccountReadService(scope);
   result=await materialize(await handle(input),account?4096:2_000_000);
  }catch{result=unavailable();}
  finally{
   if(typeof scope?.close==='function')try{await scope.close();}catch{result=unavailable();}
  }
  return result;
 };
}
