// Public Workshop artwork, scoped to version identity and listing freshness.
// Keep the existing validated same-origin route, batch size and serial request budget.
import {openCoverCache,coverLifetime} from "./erafieldPublicCoverCache.js";
import {CATALOGUE_DESKTOP_ORIGIN,CATALOGUE_WEB_ORIGINS,verifyPublicCover} from "../../server/erafieldPublicCatalogueContract.js";
import {readCatalogueWithRetry} from "./erafieldPublicCatalogue.js";

const allowed=origin=>origin===CATALOGUE_DESKTOP_ORIGIN||CATALOGUE_WEB_ORIGINS.includes(origin);
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const keyOf=row=>row?.distributable!==false&&uuid(row?.scenarioId)&&uuid(row?.versionId)?row.scenarioId+"."+row.versionId:null;
const maxEntries=64,batchSize=8,ttlMs=120000;
const stamp=row=>typeof row?.updatedAt==="string"&&Number.isFinite(Date.parse(row.updatedAt))?Date.parse(row.updatedAt):null;
const fresh=(entry,row)=>stamp(row)===null||entry.stamp!==null&&entry.stamp>=stamp(row);
export function createPublishedCoverStore({origin,request,now=Date.now,warmMs=2000,disk=null}={}){
 if(!allowed(origin)||typeof request!=="function"||typeof now!=="function"||!Number.isSafeInteger(warmMs)||warmMs<0||warmMs>2000)throw Error("INVALID_PUBLIC_COVER_STORE");
 const cache=new Map(),pending=new Map();let scheduled=false,running=false;
 const active=x=>[...x.signals].some(signal=>!signal?.aborted);
 function peek(row){const key=keyOf(row);if(!key)return undefined;const found=cache.get(key);return found&&found.until>now()&&fresh(found,row)?found.value:undefined;}
 function retain(key,value,stamp){cache.delete(key);cache.set(key,{value,stamp,until:now()+ttlMs});while(cache.size>maxEntries)cache.delete(cache.keys().next().value);}
 function finish(x,value){if(pending.get(x.key)!==x)return;pending.delete(x.key);if(value!==undefined&&active(x))retain(x.key,value,x.stamp);x.resolve(value);}
 // Storage failures and blocked upgrades must never disable online reads.
 async function persist(method,...args){
  try{await disk?.[method](...args);}catch{/* Best effort, including quota exhaustion. */}
 }
 async function restore(group){
  const wanted=group.filter(x=>x.stamp!==null);
  if(!wanted.length)return new Map();
  let timer;
  try{
   const records=await Promise.race([disk.read(wanted.map(x=>x.key)),
    new Promise(resolve=>{timer=setTimeout(resolve,80);})]);
   const hits=new Map();
   if(records)await Promise.all(wanted.map(async(x,i)=>{
    const entry=records[i],age=now()-entry?.savedAt;
    if(entry?.key!==x.key||entry.stamp!==x.stamp||!Number.isSafeInteger(entry.savedAt)||age<0||age>=coverLifetime)return;
    try{
     await verifyPublicCover(entry.cover);
     hits.set(x.key,Object.freeze(entry.cover));
    }catch{/* Corrupt records are individual misses. */}
   }));
   return hits;
  }catch{return new Map();}finally{clearTimeout(timer);}
 }
 function invalidate(row){const key=keyOf(row);if(!key)return;cache.delete(key);void persist("remove",key);const x=pending.get(key);if(x){pending.delete(key);x.resolve(undefined);}}
 function schedule(){if(!running&&!scheduled){scheduled=true;queueMicrotask(flush);}}
 async function flush(){
  scheduled=false;if(running)return;running=true;
  try{
   while(pending.size){
    let group=[];
    for(const x of pending.values()){if(!active(x)){finish(x,undefined);continue;}group.push(x);if(group.length===batchSize)break;}
    if(!group.length)break;
    if(disk){
     const hits=await restore(group);
     group=group.filter(x=>{
      if(pending.get(x.key)!==x)return false;
      if(!active(x)){finish(x,undefined);return false;}
      if(!hits.has(x.key))return true;
      finish(x,hits.get(x.key));return false;
     });
     if(!group.length)continue;
    }
    try{
     const raw="/v1/workshop/covers?"+new URLSearchParams({targets:group.map(x=>x.key).join(",")});
     const result=await readCatalogueWithRetry({origin,request,raw,signal:AbortSignal.timeout(10000),timeoutMs:10000});
     const byKey=new Map(result.items.map(x=>[x.scenarioId+"."+x.versionId,x.cover]));
     // Omitted target is not a confirmed absent cover (it may no longer be public).
     const writes=[],savedAt=now();
     for(const x of group){
      const value=byKey.get(x.key);
      if(disk&&pending.get(x.key)===x&&active(x)&&x.stamp!==null){
       if(value)writes.push({key:x.key,stamp:x.stamp,cover:value,savedAt});
       else void persist("remove",x.key);
      }
      finish(x,value);
     }
     if(writes.length)void persist("save",writes,savedAt);
    }catch{for(const x of group)finish(x,undefined);}
   }
  }finally{running=false;if(pending.size)schedule();}
 }
 function read(row,signal=null){
  const key=keyOf(row);if(!key||signal?.aborted)return Promise.resolve(undefined);
  const known=peek(row);if(known!==undefined)return Promise.resolve(known);
  const prev=pending.get(key);if(prev){if(fresh(prev,row)){prev.signals.add(signal);return prev.promise;}invalidate(row);}
  if(pending.size>=maxEntries)return Promise.resolve(undefined);
  let resolve;const promise=new Promise(r=>{resolve=r;});pending.set(key,{key,stamp:stamp(row),signals:new Set([signal]),promise,resolve});schedule();return promise;
 }
 // Give the first visible batch a head start. Discover already displays
 // the listings while this runs. Slow artwork continues after the deadline.
 async function prime(rows,signal=null){
  if(signal?.aborted)return;const seen=new Set(),first=[];
  for(const row of rows){const key=keyOf(row);if(!key||seen.has(key))continue;seen.add(key);first.push(row);if(first.length===batchSize)break;}
  if(!first.length)return;
  let timer,abort;try{
   const wait=new Promise(resolve=>{abort=resolve;timer=setTimeout(resolve,warmMs);signal?.addEventListener("abort",abort,{once:true});});
   await Promise.race([Promise.all(first.map(row=>read(row,signal))),wait]);
  }finally{clearTimeout(timer);signal?.removeEventListener("abort",abort);}
 }
 return Object.freeze({peek,read,prime,invalidate});
}
const browserStores=new Map();
export function browserPublishedCoverStore(origin=globalThis.location?.origin){
 if(!allowed(origin))return null;
 if(!browserStores.has(origin))browserStores.set(origin,createPublishedCoverStore({origin,request:r=>fetch(r),disk:openCoverCache(origin)}));
 return browserStores.get(origin);
}
