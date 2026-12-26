// Application-owned public artwork only. No HTTP responses, accounts, API
// credentials, scenario packages or lists. IndexedDB is scoped to the origin.
const limit=128;
export const coverLifetime=7*24*60*60*1000;

export const openCoverCache=origin=>openArtworkCache(origin,"erafield-public-artwork","covers");
export const openFlagCache=origin=>openArtworkCache(origin,"erafield-public-flags","flags");

function openArtworkCache(origin,name,table){
 if(globalThis.location?.origin!==origin)return null;
 let factory;
 try{factory=globalThis.indexedDB;}catch{return null;}
 if(!factory)return null;
 const ready=new Promise((resolve,reject)=>{
  const open=factory.open(name,1);
  open.onupgradeneeded=()=>{
   const store=open.result.createObjectStore(table,{keyPath:"key"});
   store.createIndex("savedAt","savedAt");
  };
  let blocked=false;
  open.onblocked=()=>{blocked=true;resolve(null);};
  open.onerror=()=>reject(open.error);
  open.onsuccess=()=>{
   const db=open.result;
   if(blocked){db.close();return;}
   db.onversionchange=()=>db.close();
   resolve(db);
  };
 }).catch(()=>null);
 async function transaction(mode,work){
  const db=await ready;
  if(!db)return;
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(table,mode);
   tx.onabort=()=>reject(tx.error);
   const result=work(tx.objectStore(table));
   tx.oncomplete=()=>resolve(result?.());
  });
 }
 function read(keys){
  return transaction("readonly",store=>{
   const requests=keys.map(key=>store.get(key));
   return ()=>requests.map(r=>r.result);
  });
 }
 function save(entries,now){
  return transaction("readwrite",store=>{
   for(const entry of entries)store.put(entry);
   // Trim in this transaction without copying every image back into JS.
   const cursor=store.index("savedAt").openKeyCursor(null,"prev");
   let kept=0;
   cursor.onsuccess=()=>{
    const c=cursor.result;if(!c)return;
    if(c.key>now||now-c.key>=coverLifetime||++kept>limit)store.delete(c.primaryKey);
    c.continue();
   };
  });
 }
 function remove(key){return transaction("readwrite",store=>{store.delete(key);});}
 return Object.freeze({read,save,remove});
}
