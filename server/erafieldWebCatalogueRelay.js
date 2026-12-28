// Deployment-neutral, same-origin web edge adapter for public metadata only.
// Not mounted in the website workflow. An approved staging edge must compose
// it for these exact paths; the legacy browser /api router remains untouched.
import {CATALOGUE_WEB_ORIGINS,CATALOGUE_SERVICE_ORIGIN,parsePublicCatalogueTarget,isFlagImagePath,readFlagImage,readPublicCatalogueResponse} from "./erafieldPublicCatalogueContract.js";
const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
const error=(status,code,extra={})=>Response.json({error:{code}},{status,headers:{...headers,...extra}});
export function createPublicWebCatalogueRelay({origin,request}={}){
 if(!CATALOGUE_WEB_ORIGINS.includes(origin)||typeof request!=="function")throw Error("INVALID_PUBLIC_WEB_RELAY");
 let active=0;
 return async function handle(input){
  if(!(input instanceof Request))return error(400,"INVALID_REQUEST");
  const url=new URL(input.url);
  if(url.origin!==origin||url.hash||input.headers.has("origin")&&input.headers.get("origin")!==origin||
   input.headers.has("sec-fetch-site")&&!["same-origin","none"].includes(input.headers.get("sec-fetch-site")))return error(403,"ORIGIN_NOT_ALLOWED");
  if(input.method!=="GET")return error(405,"METHOD_NOT_ALLOWED",{Allow:"GET"});
  if(input.body||input.headers.has("transfer-encoding")||input.headers.has("content-encoding")||
   input.headers.has("content-length")&&input.headers.get("content-length")!=="0")return error(400,"INVALID_REQUEST");
  let target;try{target=parsePublicCatalogueTarget(url.pathname+url.search);}catch{return error(400,"INVALID_QUERY");}
  if(active>=2||input.signal.aborted)return error(503,"COMMUNITY_UNAVAILABLE");
  active++;
  try{
   const destination=CATALOGUE_SERVICE_ORIGIN+target.path+target.search;
   const response=await request(new Request(destination,{method:"GET",headers:{Accept:isFlagImagePath(target.path)?"image/png":"application/json"},credentials:"omit",cache:"no-store",redirect:"error",signal:AbortSignal.any([input.signal,AbortSignal.timeout(10000)])}));
   if(isFlagImagePath(target.path))return new Response(await readFlagImage(response,destination),{headers:{"Content-Type":"image/png","X-Content-Type-Options":"nosniff","Cache-Control":"no-store"}});
   const value=await readPublicCatalogueResponse(response,destination,target);
   if(input.signal.aborted)return error(503,"COMMUNITY_UNAVAILABLE");
   return Response.json(value,{headers});
  }catch(e){return e.code==="SCENARIO_VERSION_NOT_PUBLIC"?error(404,e.code):error(503,"COMMUNITY_UNAVAILABLE");}
  finally{active--;}
 };
}
