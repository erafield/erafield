import fs from "node:fs";
import path from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {sha,blockSize,requireUpdate as check} from "./erafieldDesktopIndex.mjs";

export function privatePath(file,dir=false){
 const stat=fs.lstatSync(file);
 check(!stat.isSymbolicLink()&&(dir?stat.isDirectory():stat.isFile()&&stat.nlink===1)&&
  path.relative(fs.realpathSync.native(file),file)===""&&
  (process.platform==="win32"||(stat.uid===process.getuid()&&!(stat.mode&0o077))));
 return stat;
}
export function localDirectory(root,name){
 const dir=path.join(root,name);
 if(!fs.existsSync(dir))fs.mkdirSync(dir,{mode:0o700});
 privatePath(dir,true);
 return dir;
}
function replace(file,data){
 const temp=file+"."+randomUUID();
 fs.writeFileSync(temp,data,{flag:"wx",mode:0o600});
 fs.renameSync(temp,file);
}
export function vault(dir,safeStorage,useAsync=process.platform==="darwin"){
 const file=path.join(dir,"github.bin");
 // Keychain prompts must not block Electron's main thread while it is
 // answering account ownership checks. Keep the existing Linux keyring gate.
 const keyring=()=>process.platform!=="linux"||
  ["gnome_libsecret","kwallet","kwallet5","kwallet6"].includes(safeStorage.getSelectedStorageBackend());
 const available=()=>safeStorage.isEncryptionAvailable()&&keyring();
 const unchanged=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&
  a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
 async function readAsync(before){
  check(keyring()&&await safeStorage.isAsyncEncryptionAvailable());
  check(unchanged(before,privatePath(file)));
  const bytes=fs.readFileSync(file);
  let decoded=await safeStorage.decryptStringAsync(bytes);
  if(decoded?.shouldReEncrypt===true&&unchanged(before,privatePath(file))){
   decoded=await safeStorage.decryptStringAsync(bytes);
  }
  check(unchanged(before,privatePath(file))&&typeof decoded?.result==="string");
  return JSON.parse(decoded.result);
 }
 async function saveAsync(value,current){
  const folder=privatePath(dir,true);
  const old=fs.existsSync(file)?privatePath(file):null;
  if(!keyring()||typeof safeStorage.isAsyncEncryptionAvailable!=="function"||!await safeStorage.isAsyncEncryptionAvailable())return;
  check(current());
  const encrypted=await safeStorage.encryptStringAsync(JSON.stringify(value));
  check(Buffer.isBuffer(encrypted)&&encrypted.length>0&&encrypted.length<=16384&&current());
  const now=privatePath(dir,true);
  check(now.dev===folder.dev&&now.ino===folder.ino);
  check(old?unchanged(old,privatePath(file)):!fs.existsSync(file));
  replace(file,encrypted);
 }
 return {
  read(){
   if(!fs.existsSync(file))return null;
   const before=privatePath(file);
   check(before.size<=16384);
   if(useAsync)return readAsync(before);
   if(!available())return null;
   try{return JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));}catch{return null;}
  },
  save(value,current=()=>true){
   if(fs.existsSync(file))privatePath(file);
   if(value===null){fs.rmSync(file,{force:true});return;}
   if(useAsync)return saveAsync(value,current);
   if(available())replace(file,safeStorage.encryptString(JSON.stringify(value)));
  }
 };
}
export function verifyFile(file,item){
 check(privatePath(file).size===item.bytes);
 const hash=createHash("sha256"),buf=Buffer.alloc(blockSize);
 const fd=fs.openSync(file,"r");
 try{
  let n;
  while((n=fs.readSync(fd,buf,0,buf.length,null))>0)hash.update(buf.subarray(0,n));
 }finally{fs.closeSync(fd);}
 check(hash.digest("hex")===item.sha256);
}
export async function downloadInstaller({dir,item,fetchRange,progress}){
 const cache=localDirectory(dir,"blocks");
 const block=i=>path.join(cache,item.blocks[i]);
 const length=i=>Math.min(blockSize,item.bytes-i*blockSize);
 function read(i){
  const file=block(i);
  if(!fs.existsSync(file)||privatePath(file).size!==length(i))return null;
  const data=fs.readFileSync(file);
  return sha(data)===item.blocks[i]?data:null;
 }
 const start=Date.now();
 let transferred=0;
 const ready=item.blocks.map((_,i)=>Boolean(read(i)));
 let total=ready.reduce((n,ok,i)=>ok?n+length(i):n,0);
 const report=()=>progress({bytes:total,size:item.bytes,speed:Math.round(transferred*1000/Math.max(1,Date.now()-start))});
 report();
 for(let i=0;i<ready.length;){
  if(ready[i]){i++;continue;}
  let end=i+1;
  while(end<ready.length&&!ready[end])end++;
  let first=i*blockSize,last=Math.min(end*blockSize,item.bytes)-1;
  const response=await fetchRange("bytes="+first+"-"+last);
  if(response.status===200){i=0;end=ready.length;}
  else check(response.status===206&&response.headers.get("content-range")==="bytes "+first+"-"+last+"/"+item.bytes);
  const buffer=Buffer.alloc(blockSize);
  let offset=0;
  for await(const part of response.body){
   let pos=0;
   while(pos<part.length){
    check(i<end);
    const n=Math.min(length(i)-offset,part.length-pos);
    buffer.set(part.subarray(pos,pos+n),offset);
    offset+=n;pos+=n;transferred+=n;
    if(offset===length(i)){
     const bytes=buffer.subarray(0,offset);
     check(sha(bytes)===item.blocks[i],"Invalid update block");
     if(!ready[i]){replace(block(i),bytes);ready[i]=true;total+=offset;}
     offset=0;i++;report();
    }
   }
  }
  check(i===end&&offset===0,"Update interrupted");
 }
 const target=path.join(dir,item.name),temp=target+"."+randomUUID();
 const fd=fs.openSync(temp,"wx",0o700);
 try{
  for(let i=0;i<ready.length;i++){
   const data=read(i);check(data);fs.writeFileSync(fd,data);
  }
  fs.fsyncSync(fd);
 }finally{fs.closeSync(fd);}
 verifyFile(temp,item);
 fs.renameSync(temp,target);
 for(const name of fs.readdirSync(cache)){
  if(/^[a-f0-9]{64}$/.test(name)&&!item.blocks.includes(name)){
   const f=path.join(cache,name);privatePath(f);fs.unlinkSync(f);
  }
 }
 return target;
}

// Names and full-content digests come from the verified geography descriptor.
// Complete parts survive interruption. Never repair a player's map cache here.
export async function downloadMaps({dir,maps,asset,progress}){
 const start=Date.now();
 let bytes=0,transferred=0;
 for(const part of maps){
  check(/^erafield-geo-[a-f0-9]{64}-\d{4}\.part$/.test(part.path));
  const file=path.join(dir,part.path);
  if(fs.existsSync(file)){verifyFile(file,part);bytes+=part.bytes;continue;}
  const temp=file+".partial";
  if(fs.existsSync(temp)){privatePath(temp);fs.unlinkSync(temp);}
  const response=await asset(part.id);
  check(response.status===200);
  const fd=fs.openSync(temp,"wx",0o600),hash=createHash("sha256");
  let length=0,last=0;
  try{
   for await(const chunk of response.body){
    length+=chunk.length;
    check(length<=part.bytes);
    hash.update(chunk);fs.writeFileSync(fd,chunk);
    transferred+=chunk.length;
    if(Date.now()-last>=250){
     last=Date.now();
     progress({bytes:bytes+length,speed:Math.round(transferred*1000/Math.max(1,last-start))});
    }
   }
   check(length===part.bytes&&hash.digest("hex")===part.sha256);
   fs.fsyncSync(fd);
  }finally{fs.closeSync(fd);}
  fs.renameSync(temp,file);bytes+=length;
 }
}
