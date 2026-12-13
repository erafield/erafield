// Optional loading-only assets. No provider or remote source access.
import {coverageDimensions,COVERAGE_CACHE_VERSION} from "./campaignCoveragePreview.js";
import {toCountryName} from "../../../runtime/ownerNames.js";
import {sha256Bytes} from "../../../runtime/nativeGeography.js";
import {CACHE_SOURCE,COVERAGE_ASSETS} from "./coverageCacheManifest.js";
export const ARTWORK_GEOMETRY_BYTES=CACHE_SOURCE.bytes;
const MAX_COMPRESSED=1024*1024,MAX_DECODED=4*1024*1024,WAIT_MS=1500;
const key=(owner,w,h)=>JSON.stringify([owner,w,h]);
const entries=new Map(COVERAGE_ASSETS.map(e=>[key(e.owner,e.width,e.height),e]));
async function boundedBytes(stream,limit){
 if(!stream)throw Error("Coverage asset has no body");
 const reader=stream.getReader(),chunks=[];let n=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>limit)throw Error("Coverage asset exceeds bound");chunks.push(value);}}
 finally{try{await reader.cancel();}catch{}reader.releaseLock();}
 const out=new Uint8Array(n);let i=0;for(const c of chunks){out.set(c,i);i+=c.byteLength;}return out;
}
export async function decodeCoverageAsset(entry,response){
 if(!response?.ok||!Number.isInteger(entry.bytes)||entry.bytes<1||entry.bytes>MAX_COMPRESSED||
    !Number.isInteger(entry.decodedBytes)||entry.decodedBytes<1||entry.decodedBytes>MAX_DECODED)throw Error("Invalid coverage asset receipt");
 const b=await boundedBytes(response.body,entry.bytes);
 if(b.byteLength!==entry.bytes||await sha256Bytes(b)!==entry.sha256)throw Error("Coverage asset integrity mismatch");
 const raw=await boundedBytes(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip")),entry.decodedBytes);
 if(raw.byteLength!==entry.decodedBytes)throw Error("Coverage decoded size mismatch");
 const start=performance.now(),cache=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)),decodeCpuMs=performance.now()-start;
 if(cache.version!==COVERAGE_CACHE_VERSION||cache.geometryHash!==CACHE_SOURCE.sha256||cache.selected!==entry.owner||cache.frame?.width!==entry.width||cache.frame?.height!==entry.height)throw Error("Coverage asset identity mismatch");
 return {cache,geometryHash:CACHE_SOURCE.sha256,decodeCpuMs};
}
export async function loadPinnedCampaignCoverage(options,identity,{shouldCancel=()=>false}={}){
 if(!identity||shouldCancel()||CACHE_SOURCE.version!==COVERAGE_CACHE_VERSION)return null;
 const {width,height}=coverageDimensions(options.aspect,options.pane),entry=entries.get(key(toCountryName(options.owner),width,height));
 if(!entry)return null;
 // Initial cartography is a synchronous worker task. Do not start the
 // bounded I/O timer until the worker has yielded that task; otherwise a
 // queued timer can abort a healthy local response before it is handled.
 // The caller starts its independent 12s artwork wall clock before this.
 await new Promise(resolve=>setTimeout(resolve,0));
 if(shouldCancel())return null;
 const controller=new AbortController();let timeout,poll;
 const stopped=new Promise(resolve=>{
   timeout=setTimeout(()=>{controller.abort();resolve(null);},WAIT_MS);
   poll=setInterval(()=>{if(shouldCancel()){controller.abort();resolve(null);}},50);
 });
 try{
   return await Promise.race([stopped,(async()=>{
     if(await identity!==CACHE_SOURCE.sha256||shouldCancel()||controller.signal.aborted)return null;
     const url=new URL(entry.url);
     if(!["http:","https:"].includes(url.protocol)||url.origin!==globalThis.location?.origin)return null;
     const response=await fetch(url,{credentials:"same-origin",signal:controller.signal,redirect:"error"});
     const result=await decodeCoverageAsset(entry,response);
     return shouldCancel()||controller.signal.aborted?null:result;
   })()]);
 }catch{return null;}finally{clearTimeout(timeout);clearInterval(poll);controller.abort();}
}
