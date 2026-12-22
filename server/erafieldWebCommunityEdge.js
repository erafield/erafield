// Public same-origin web composition. No deployment, private browser session,
// arbitrary proxy or credentials. All /v1 paths are reserved before SPA fallback.
import {createPublicWebCatalogueRelay} from "./erafieldWebCatalogueRelay.js";
import {isFlagImagePath,PUBLIC_CATALOGUE_PATHS,CATALOGUE_WEB_ORIGINS,CATALOGUE_SERVICE_ORIGIN} from "./erafieldPublicCatalogueContract.js";
const uuid="[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}",zero="00000000-0000-0000-0000-000000000000";
const packagePath=new RegExp("^/v1/workshop/("+uuid+")/versions/("+uuid+")/package$");
const responseHeaders={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
const error=(status,code)=>Response.json({error:{code}},{status,headers:responseHeaders});
const check=v=>{if(!v)throw Error("INVALID_PUBLIC_WEB_PACKAGE");};
async function readPackage(r,url,signal){
 let reader,complete=false;
 try{
  check(r instanceof Response&&!r.redirected&&(!r.url||r.url===url)&&r.headers.get("cache-control")==="no-store"&&!r.headers.has("content-encoding")&&!r.headers.has("set-cookie"));
  if(r.status===404)return error(404,"SCENARIO_VERSION_NOT_PUBLIC");
  check(r.status===200&&r.headers.get("content-type")==="application/zip"&&r.body);
  const length=r.headers.get("content-length"),sha=r.headers.get("x-content-sha256");
  check(/^[1-9][0-9]{0,7}$/.test(length??"")&&Number(length)<=50_000_000&&typeof sha==="string"&&/^[a-f0-9]{64}$/.test(sha));
  const bytes=new Uint8Array(Number(length));reader=r.body.getReader();let at=0;
  const abort=()=>{void reader.cancel().catch(()=>{});};
  signal.addEventListener("abort",abort,{once:true});
  try{
   for(;;){check(!signal.aborted);const next=await reader.read();check(!signal.aborted);if(next.done)break;check(next.value instanceof Uint8Array&&at+next.value.length<=bytes.length);bytes.set(next.value,at);at+=next.value.length;}
   check(at===bytes.length);
   const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
   check(digest===sha&&!signal.aborted);
   complete=true;
   return new Response(bytes,{headers:{...responseHeaders,"Content-Type":"application/zip","Content-Length":length,"X-Content-SHA256":sha,"Content-Disposition":"attachment; filename=\"scenario.zip\""}});
  }finally{signal.removeEventListener("abort",abort);}
 }finally{
  if(reader){if(!complete)void reader.cancel().catch(()=>{});reader.releaseLock();}
  else if(r instanceof Response)void r.body?.cancel().catch(()=>{});
 }
}
export function createPublicWebCommunityEdge({origin,staticHandler,request=null,packageRequest=null}={}){
 if(!CATALOGUE_WEB_ORIGINS.includes(origin)||typeof staticHandler!=="function"||request!==null&&typeof request!=="function"||packageRequest!==null&&typeof packageRequest!=="function")throw Error("INVALID_PUBLIC_COMMUNITY_EDGE");
 const catalogue=request===null?null:createPublicWebCatalogueRelay({origin,request});
 let binaryActive=false;
 return async input=>{
  if(!(input instanceof Request))return error(400,"INVALID_REQUEST");
  const u=new URL(input.url);
  if(u.origin!==origin||u.username||u.password||u.hash)return error(403,"ORIGIN_NOT_ALLOWED");
  // Unknown private routes never enter static SPA fallback, even when closed.
  if(u.pathname!=="/v1"&&!u.pathname.startsWith("/v1/"))return staticHandler(input);
  if(input.headers.has("origin")&&input.headers.get("origin")!==origin||input.headers.has("sec-fetch-site")&&!["same-origin","none"].includes(input.headers.get("sec-fetch-site")))return error(403,"ORIGIN_NOT_ALLOWED");
  if(PUBLIC_CATALOGUE_PATHS.includes(u.pathname)||isFlagImagePath(u.pathname))return catalogue?catalogue(input):error(503,"COMMUNITY_UNAVAILABLE");
  const m=packagePath.exec(u.pathname);
  if(!m||m[0]!==u.pathname||m.slice(1).includes(zero))return error(404,"NOT_FOUND");
  if(input.method!=="GET")return error(405,"METHOD_NOT_ALLOWED");
  if(input.url.includes("?")||input.body||input.headers.has("range")||input.headers.has("content-encoding")||input.headers.has("transfer-encoding")||input.headers.has("content-length")&&input.headers.get("content-length")!=="0")return error(400,"INVALID_REQUEST");
  if(packageRequest===null||binaryActive||input.signal.aborted)return error(503,"COMMUNITY_UNAVAILABLE");
  binaryActive=true;
  const signal=AbortSignal.any([input.signal,AbortSignal.timeout(29000)]);
  try{
   const url=CATALOGUE_SERVICE_ORIGIN+u.pathname;
   const r=await packageRequest(new Request(url,{method:"GET",headers:{Accept:"application/zip"},cache:"no-store",credentials:"omit",redirect:"error",signal}));
   return await readPackage(r,url,signal);
  }catch{return error(503,"COMMUNITY_UNAVAILABLE");}
  finally{binaryActive=false;}
 };
}
