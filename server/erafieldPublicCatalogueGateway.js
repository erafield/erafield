// Separate public metadata gateway; the existing authenticated/QA namespace
// remains closed. Exact reviewed HTTPS upstream only; no credential forwarding.
import fs from "node:fs";
import path from "node:path";
import {CATALOGUE_SERVICE_ORIGIN,parsePublicCatalogueTarget,isFlagImagePath,readFlagImage,readPublicCatalogueResponse} from "./erafieldPublicCatalogueContract.js";
export const PUBLIC_CATALOGUE_RECORD="erafield-public-catalogue.json";
const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
const invalid=()=>Error("INVALID_PUBLIC_CATALOGUE_REVIEW");
function approved(record){
 if(record===null)return false;
 if(!record||typeof record!=="object"||Array.isArray(record)||Object.keys(record).length!==4||
 record.schema!=="erafield-public-catalogue-review/1"||record.origin!==CATALOGUE_SERVICE_ORIGIN||
 typeof record.reviewedBy!=="string"||!record.reviewedBy.trim()||record.reviewedBy.length>128||
 typeof record.evidence!=="string"||!record.evidence.trim()||record.evidence.length>512)throw invalid();
 return true;
}
export function loadPublicCatalogueReview(dataDir){
 if(!path.isAbsolute(dataDir))throw invalid();
 const file=path.join(dataDir,PUBLIC_CATALOGUE_RECORD);
 let stat;try{stat=fs.lstatSync(file);}catch(e){if(e.code==="ENOENT")return null;throw invalid();}
 if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>4096)throw invalid();
 try{const r=JSON.parse(fs.readFileSync(file,"utf8"));if(!approved(r))throw invalid();return Object.freeze(r);}catch{throw invalid();}
}
const err=(res,status,code)=>res.status(status).json({error:{code}});
export function createPublicCatalogueGateway({record=null,request=null}={}){
 const enabled=approved(record)&&request!==null;
 if(request!==null&&typeof request!=="function")throw invalid();
 let active=0;
 return async function publicCatalogueGateway(req,res){
  for(const [k,v] of Object.entries(headers))res.setHeader(k,v);
  if(req.method!=="GET"){res.setHeader("Allow","GET");return err(res,405,"METHOD_NOT_ALLOWED");}
  let target;try{target=parsePublicCatalogueTarget(req.originalUrl);}catch{return err(res,400,"INVALID_QUERY");}
  if(req.headers?.["content-length"]!==undefined&&req.headers["content-length"]!=="0"||req.headers?.["transfer-encoding"]!==undefined||req.headers?.["content-encoding"]!==undefined)return err(res,400,"INVALID_REQUEST");
  if(!enabled||active>=2)return err(res,503,"COMMUNITY_UNAVAILABLE");
  active++;
  const abort=new AbortController(),disconnect=()=>{if(!res.writableEnded)abort.abort();};
  res.once("close",disconnect);
  try{
   const url=CATALOGUE_SERVICE_ORIGIN+target.path+target.search;
   const response=await request(new Request(url,{method:"GET",headers:{Accept:isFlagImagePath(target.path)?"image/png":"application/json"},credentials:"omit",cache:"no-store",redirect:"error",signal:AbortSignal.any([abort.signal,AbortSignal.timeout(10000)])}));
   if(isFlagImagePath(target.path)){
    const bytes=await readFlagImage(response,url);
    if(!abort.signal.aborted&&!res.destroyed)return res.status(200).type("image/png").send(Buffer.from(bytes));
    return;
   }
   const value=await readPublicCatalogueResponse(response,url,target);
   if(!abort.signal.aborted&&!res.destroyed)return res.status(200).json(value);
  }catch(e){
   if(!abort.signal.aborted&&!res.destroyed)return e.code==="INVALID_QUERY"&&target.query.editorial==="1"?err(res,400,"INVALID_QUERY"):e.code==="SCENARIO_VERSION_NOT_PUBLIC"?err(res,404,e.code):err(res,503,"COMMUNITY_UNAVAILABLE");
  }finally{active--;res.removeListener("close",disconnect);}
 };
}
