// Public browser-only Workshop download. Same-origin only; no private account
// data, arbitrary URL, native import or browser bearer. Return bytes only to
// the user-initiated download action after length and digest verification.
import {CATALOGUE_WEB_ORIGINS} from "../../server/erafieldPublicCatalogueContract.js";
const uuid=v=>typeof v==="string"&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const valid=v=>v&&Object.keys(v).length===3&&uuid(v.scenarioId)&&uuid(v.versionId)&&Number.isSafeInteger(v.packageBytes)&&v.packageBytes>0&&v.packageBytes<=50_000_000;
const check=v=>{if(!v)throw Error("INVALID_PUBLIC_WEB_ARCHIVE");};
export function createWebWorkshopArchiveClient({origin,request}={}){
 if(!CATALOGUE_WEB_ORIGINS.includes(origin)||typeof request!=="function")throw Error("INVALID_WEB_ARCHIVE_CLIENT");
 let busy=false,closed=false,controller=null;
 return Object.freeze({
  async download(input){
   if(!valid(input))return {phase:"invalid_input"};
   if(closed)return {phase:"unavailable"};if(busy)return {phase:"busy"};
   const target=Object.freeze({...input}),url=origin+"/v1/workshop/"+target.scenarioId+"/versions/"+target.versionId+"/package";
   busy=true;controller=new AbortController();const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(30000)]);
   let response,reader,done=false;
   try{
    response=await request(new Request(url,{method:"GET",headers:{Accept:"application/zip"},cache:"no-store",credentials:"omit",redirect:"error",signal}));
    check(response instanceof Response&&!response.redirected&&(!response.url||response.url===url)&&response.headers.get("cache-control")==="no-store"&&!response.headers.has("content-encoding")&&!response.headers.has("set-cookie")&&!signal.aborted);
    if(response.status===404)return {phase:"not_available"};
    const expected=response.headers.get("x-content-sha256");
    check(response.status===200&&response.headers.get("content-type")==="application/zip"&&response.headers.get("content-length")===String(target.packageBytes)&&/^[a-f0-9]{64}$/.test(expected??"")&&response.body);
    const bytes=new Uint8Array(target.packageBytes);reader=response.body.getReader();let at=0;
    const abort=()=>{void reader.cancel().catch(()=>{});};signal.addEventListener("abort",abort,{once:true});
    try{
     for(;;){check(!signal.aborted);const next=await reader.read();check(!signal.aborted);if(next.done)break;check(next.value instanceof Uint8Array&&at+next.value.length<=bytes.length);bytes.set(next.value,at);at+=next.value.length;}
     check(at===bytes.length);
     const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
     check(hash===expected&&!signal.aborted&&!closed);done=true;
     return {phase:"verified_bytes",blob:new Blob([bytes],{type:"application/zip"}),filename:"erafield-workshop-"+target.scenarioId+"-"+target.versionId+".zip"};
    }finally{signal.removeEventListener("abort",abort);}
   }catch{return {phase:closed||signal.aborted?"selection_changed":"unavailable"};}
   finally{if(reader){if(!done)void reader.cancel().catch(()=>{});reader.releaseLock();}else if(response instanceof Response)void response.body?.cancel().catch(()=>{});busy=false;controller=null;}
  },
  dispose(){closed=true;controller?.abort();}
 });
}
