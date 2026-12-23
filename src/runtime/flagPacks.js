// Portable packs contain only named PNG snapshots and attribution. Importing
// a pack never writes to the scenario, library or a public account.
import {flagDisplayName,validateFlagDataUrl} from "../../server/flagValidation.js";
import {verifyFlagBytes} from "../../server/erafieldPublicCatalogueContract.js";
import {fileToFlagDataUrl} from "../Editor/flagImage.js";

export const packLimit=128,packBytes=24*1024*1024;
const schema="erafield-flag-pack/1";
const fields=["name","dataUrl","author","flagId","attribution","sourceReference","licenseReference"];
const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const invalid=()=>new Error("Invalid flag pack. Choose an exported .flagpack.json file.");
function text(value,limit){
 if(typeof value!=="string"||value.length>limit||/[\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(value))throw invalid();
 return value.trim();
}
export function packMember(row){
 const source=row.source||{};
 return {name:flagDisplayName(row.name),dataUrl:row.dataUrl,author:text(row.author||"",80),
  flagId:text(source.flagId||"",36),attribution:text(source.attribution||"",1000),
  sourceReference:text(source.sourceReference||"",1000),licenseReference:text(source.licenseReference||"",200)};
}
export function libraryCopy(member){
 const {name,dataUrl,author,...credit}=member;
 return {name,dataUrl,author,source:{community:true,...credit}};
}
function checkSize(pack){
 if(new Blob([JSON.stringify(pack)]).size>packBytes)throw Error("Keep the flag pack under 24 MB.");
}
export async function makePack(title,members,decode=fileToFlagDataUrl){
 if(!Array.isArray(members)||members.length<1||members.length>packLimit)throw Error("Choose 1 to 128 flags.");
 const pack={schema,title:flagDisplayName(title),flags:[]};
 checkSize(members);
 const seen=new Set();
 for(const entry of members){
  if(!exact(entry,fields)||typeof entry.dataUrl!=="string"||!entry.dataUrl.startsWith("data:image/png;base64,")||
    !fields.every(k=>typeof entry[k]==="string"))throw invalid();
  const flag=packMember(libraryCopy(entry));
  if(flag.flagId&&!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(flag.flagId))throw invalid();
  validateFlagDataUrl(flag.dataUrl);
  const bytes=Uint8Array.from(atob(flag.dataUrl.split(",")[1]),c=>c.charCodeAt(0));
  await verifyFlagBytes(bytes,null);
  const view=new DataView(bytes.buffer);
  if(view.getUint32(16)>256||view.getUint32(20)>256)throw invalid();
  // Decode and flatten every imported image before it can reach a picker.
  flag.dataUrl=await decode(new Blob([bytes],{type:"image/png"}));
  const key=flag.name+"\n"+flag.dataUrl;
  if(seen.has(key))throw Error("Remove duplicate flags with the same name and image.");
  seen.add(key);
  pack.flags.push(flag);
 }
 checkSize(pack);
 return pack;
}
export async function importPack(file){
 if(!file?.size||file.size>packBytes)throw Error("Choose a flag pack under 24 MB.");
 let value;
 try{value=JSON.parse(await file.text());}catch{throw invalid();}
 if(!exact(value,["schema","title","flags"])||value.schema!==schema)throw invalid();
 return makePack(value.title,value.flags);
}

// Keep only gallery summaries in the index. Save or delete both records in
// one transaction. Edits use a revision check across windows.
function transaction(mode,work){
 return new Promise((resolve,reject)=>{
  const open=indexedDB.open("erafield-local-flag-packs",1);
  let blocked=false;
  open.onblocked=()=>{blocked=true;reject(Error("Close other flag editors and try again."));};
  open.onupgradeneeded=()=>{
   for(const name of ["summaries","packs"])open.result.createObjectStore(name);
  };
  open.onerror=()=>reject(Error("Could not open your flag packs on this device."));
  open.onsuccess=()=>{
   const db=open.result;
   if(blocked){db.close();return;}
   try{
    const tx=db.transaction(["summaries","packs"],mode);
    const result=work(tx,tx.objectStore("summaries"),tx.objectStore("packs"));
    tx.oncomplete=()=>resolve(result());
    tx.onabort=()=>reject(Error(tx.error?"Could not save this pack. Check device storage.":"This pack changed in another window. Reopen it and try again."));
   }catch(error){reject(error);}finally{db.close();}
  };
 });
}
export function listPacks(){
 return transaction("readonly",(_,index)=>{
  const result=index.getAll();
  return ()=>result.result.sort((a,b)=>b.updated-a.updated);
 });
}
export async function openPack(summary){
 const record=await transaction("readonly",(_,index,packs)=>{
  const result=packs.get(summary.id);
  return ()=>result.result;
 });
 if(!record||record.revision!==summary.revision)throw Error("This pack changed. Reopen the Packs tab.");
 return record.pack;
}
export function writePack(pack,previous=null){
 const id=previous?.id??crypto.randomUUID();
 const summary=pack&&{id,title:pack.title,count:pack.flags.length,preview:pack.flags.slice(0,4).map(f=>f.dataUrl),
  revision:crypto.randomUUID(),updated:Date.now()};
 return transaction("readwrite",(tx,index,packs)=>{
  const request=index.get(id);
  request.onsuccess=()=>{
   if(request.result?.revision!==previous?.revision){tx.abort();return;}
   if(pack){
    index.put(summary,id);
    packs.put({revision:summary.revision,pack},id);
   }else{index.delete(id);packs.delete(id);}
  };
  return ()=>summary;
 });
}
