// Worker-owned, nonsecret preference. Unknown is never false.
import fs from "node:fs";
import path from "node:path";
import {randomUUID} from "node:crypto";
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
const check=v=>{if(!v)throw Error("AUTH_PREFERENCE_UNAVAILABLE");};
export function createAuthPreference({directory,profileId,assertCustody}={}){
 const file=path.join(directory,"remember-preference.json");
 const custody=()=>check(assertCustody()===true);
 function stat(p){custody();let s;try{s=fs.lstatSync(p);}catch(e){if(e.code==="ENOENT")return null;throw e;}check(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&s.size<=4096&&path.relative(fs.realpathSync.native(p),p)==="");return s;}
 function read(){
  try{const before=stat(file);if(!before)return Object.freeze({phase:"missing",remember:true});
   const b=fs.readFileSync(file),after=stat(file);check(after&&same(before,after));const x=JSON.parse(b);
   check(Object.keys(x).sort().join(",")==="profileId,remember,schema"&&x.schema==="erafield-remember-preference/1"&&x.profileId===profileId&&typeof x.remember==="boolean");
   return Object.freeze({phase:"known",remember:x.remember});
  }catch{return Object.freeze({phase:"unavailable"});}
 }
 function write(remember){
  if(typeof remember!=="boolean")return false;
  let temp,created=null,fd=null,renamed=false;
  try{
   const before=read();check(before.phase!=="unavailable");if(before.phase==="known"&&before.remember===remember)return true;
   const old=stat(file),bytes=Buffer.from(JSON.stringify({schema:"erafield-remember-preference/1",profileId,remember})+"\n");
   temp=path.join(directory,".remember-preference-"+randomUUID()+".tmp");custody();fd=fs.openSync(temp,"wx",0o600);created=fs.fstatSync(fd);
   check(created.isFile()&&created.nlink===1);custody();fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);const wrote=fs.fstatSync(fd);fs.closeSync(fd);fd=null;
   const t=stat(temp),now=stat(file);check(t&&same(t,wrote)&&(old?now&&same(now,old):now===null));fs.renameSync(temp,file);renamed=true;
   const result=read();check(result.phase==="known"&&result.remember===remember);return true;
  }catch{return false;}finally{if(fd!==null)try{fs.closeSync(fd);}catch{}if(temp&&!renamed&&created)try{const s=stat(temp);if(s&&s.dev===created.dev&&s.ino===created.ino)fs.unlinkSync(temp);}catch{}}
 }
 return Object.freeze({read,write});
}
