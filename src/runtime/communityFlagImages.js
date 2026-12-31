import {isFlagImagePath,readFlagImage,verifyFlagBytes} from "../../server/erafieldPublicCatalogueContract.js";
import {fileToFlagDataUrl} from "../Editor/flagImage.js";
import {openFlagCache,coverLifetime} from "./erafieldPublicCoverCache.js";

const pathOf=row=>"/v1/flags/"+row.flagId+"/image";
const keyOf=row=>[row.flagId,row.assetSha256,row.imageBytes,row.widthPx,row.heightPx].join(".");
const decode=bytes=>fileToFlagDataUrl(new Blob([bytes],{type:"image/png"}));

// alphaNodeReadIngress admits one binary transfer, shared with Workshop and
// saves. Never queue cache reads or image decoding behind that transfer.
export function createFlagImages({origin,request,disk=null,convert=decode,now=Date.now,timeout=10000,retryMs=800}){
 const memory=new Map(),pending=new Map(),queue=[];
 let running=0;
 function peek(row){
  const found=memory.get(keyOf(row));
  return found?.until>now()?found.value:undefined;
 }
 function pump(){
  while(!running&&queue.length){
   const job=queue.shift();
   if(job.signal.aborted){job.reject(job.signal.reason);continue;}
   running++;
   job.work().then(job.resolve,job.reject).finally(()=>{running--;pump();});
  }
 }
 function enqueue(work,signal){
  return new Promise((resolve,reject)=>{queue.push({work,signal,resolve,reject});pump();});
 }
 // Read the visible set in a single IndexedDB transaction. Verify each
 // digest separately so a corrupt row cannot evict other good previews.
 let group;
 function diskRead(key){
  if(!group){
   group=[];
   queueMicrotask(async()=>{
    const batch=group;group=null;
    try{
     const entries=await disk.read(batch.map(item=>item.key));
     const byKey=new Map((entries||[]).filter(Boolean).map(entry=>[entry.key,entry]));
     batch.forEach(item=>item.resolve(byKey.get(item.key)));
    }catch{batch.forEach(item=>item.resolve());}
   });
  }
  return new Promise(resolve=>group.push({key,resolve}));
 }
 async function restore(key,row,signal){
  if(!disk)return;
  let timer;
  try{
   const entry=await Promise.race([diskRead(key),new Promise(resolve=>{timer=setTimeout(resolve,200);})]);
   if(!entry||signal.aborted||entry.key!==key||!Number.isSafeInteger(entry.savedAt)||entry.savedAt>now()||now()-entry.savedAt>=coverLifetime)return;
   return await verifyFlagBytes(entry.bytes,row);
  }catch{return undefined;}finally{clearTimeout(timer);}
 }
 async function download(row,signal){
  const path=pathOf(row);
  for(let attempt=0;attempt<3;attempt++){
   signal.throwIfAborted();
   const bytes=await enqueue(async()=>{
    signal.throwIfAborted();
    let response;
    try{
     response=await request(path,{method:"GET",credentials:"omit",cache:"no-store",redirect:"error",
      headers:{Accept:"image/png"},signal:AbortSignal.any([signal,AbortSignal.timeout(timeout)])});
    }catch(error){if(attempt||signal.aborted)throw error;return null;}
    if([502,503,504].includes(response.status)){
     await response.body?.cancel();
     return null;
    }
    return readFlagImage(response,origin+path,row);
   },signal);
   if(bytes)return bytes;
   // Back off outside the single transfer slot. Other visible flags get a turn.
   if(attempt<2)await new Promise(resolve=>setTimeout(resolve,retryMs*(attempt+1)));
  }
  throw Error("Flag service busy");
 }
 async function load(row,key,signal){
  const hit=await restore(key,row,signal);
  signal.throwIfAborted();
  const bytes=hit||await download(row,signal);
  signal.throwIfAborted();
  let timer;
  try{
   const value=await Promise.race([convert(bytes),new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Error("Flag decode timed out")),5000);
   })]);
   signal.throwIfAborted();
   memory.set(key,{value,until:now()+120000});
   while(memory.size>64)memory.delete(memory.keys().next().value);
   if(!hit&&disk){
    const savedAt=now();
    void Promise.resolve().then(()=>disk.save([{key,savedAt,bytes}],savedAt)).catch(()=>{});
   }
   return value;
  }finally{clearTimeout(timer);}
 }
 function read(row,signal){
  if(signal.aborted||!isFlagImagePath(pathOf(row)))return Promise.resolve(undefined);
  const known=peek(row);
  if(known)return Promise.resolve(known);
  const key=keyOf(row);
  let job=pending.get(key);
  if(!job){
   job={controller:new AbortController(),count:0};
   pending.set(key,job);
   job.promise=load(row,key,job.controller.signal).catch(()=>undefined).finally(()=>{
    if(pending.get(key)===job)pending.delete(key);
   });
  }
  job.count++;
  const release=()=>{
   if(--job.count===0&&pending.get(key)===job){
    pending.delete(key);job.controller.abort();
   }
  };
  signal.addEventListener("abort",release,{once:true});
  return job.promise.then(value=>{
   signal.removeEventListener("abort",release);
   return signal.aborted?undefined:value;
  });
 }
 async function originalBase64(row,signal=AbortSignal.timeout(30000)){
  // Metadata edits must preserve the published PNG, not re-encode a thumbnail.
  // A cached preview cannot establish current visibility for a new copy.
  if(!isFlagImagePath(pathOf(row)))throw Error('Invalid public flag');
  const bytes=await download(row,signal);
  let raw="";
  for(let offset=0;offset<bytes.length;offset+=8192)raw+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
  return btoa(raw);
 }
 return {peek,read,originalBase64};
}
let shared;
export function communityFlagImages(){
 return shared??=createFlagImages({origin:location.origin,request:fetch,disk:openFlagCache(location.origin)});
}
