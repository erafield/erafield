// Per-renderer, public metadata only. Never persist search terms, credentials,
// private activity, Staff decisions or any authority to install a publication.
export function createCommunityBrowseCache({now=Date.now,lifetime=60000}={}){
 const entries=new Map();
 function clear(){entries.clear();}
 function read(key,signal,load,{refresh=false}={}){
  signal.throwIfAborted();
  const time=now();
  let entry=entries.get(key);
  if(entry?.done&&(refresh||time<entry.at||time-entry.at>=lifetime)){
   entries.delete(key);entry=null;
  }
  if(!entry){
   const controller=new AbortController();
   entry={controller,count:0,done:false};
   entries.set(key,entry);
   while(entries.size>16)entries.delete(entries.keys().next().value);
   entry.promise=Promise.resolve().then(()=>load(controller.signal)).then(value=>{
    // A write or invalidation may have detached this flight. Never reinsert it.
    controller.signal.throwIfAborted();
    entry.done=true;entry.at=now();
    return value;
   }).catch(error=>{
    if(entries.get(key)===entry)entries.delete(key);
    throw error;
   });
  }
  // An individual unmount must not cancel another view's request. Give the
  // next view a short window to claim an identical read during navigation.
  clearTimeout(entry.grace);
  entry.count++;
  return new Promise((resolve,reject)=>{
   function release(){
    signal.removeEventListener("abort",abort);
    if(!--entry.count&&!entry.done)entry.grace=setTimeout(()=>{
     if(entries.get(key)===entry)entries.delete(key);
     entry.controller.abort();
    },350);
   }
   function abort(){release();reject(signal.reason);}
   signal.addEventListener("abort",abort,{once:true});
   entry.promise.then(value=>{
    if(signal.aborted)return;
    release();resolve(value);
   },error=>{
    if(signal.aborted)return;
    release();reject(error);
   });
  });
 }
 return Object.freeze({read,clear});
}
export const communityBrowseCache=createCommunityBrowseCache();
