// Native desktop vault. The caller must own the admitted
// profile lock, verify directory/ACL custody and pass Electron safeStorage.
// No plaintext disk fallback, generic paths, credential exposure or network.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
const fail=()=>Error('REMEMBERED_SESSION_STORAGE_UNAVAILABLE');
const check=v=>{if(!v)throw fail();};
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
const recordLimit=16384,cipherLimit=65536,filename='remembered-session.bin';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
export function createRememberedSessionVault({directory,profileId,safeStorage,assertCustody,assertPrivateFile,asyncCrypto=false}={}){
 check(['win32','darwin','linux'].includes(process.platform)&&typeof directory==='string'&&path.isAbsolute(directory)&&path.normalize(directory)===directory&&uuid(profileId)&&typeof assertCustody==='function'&&typeof assertPrivateFile==='function'&&typeof asyncCrypto==='boolean'&&(asyncCrypto?['beginVaultOperation','finishVaultOperation','isAsyncEncryptionAvailable','encryptStringAsync','decryptStringAsync']:['isEncryptionAvailable','encryptString','decryptString']).every(k=>typeof safeStorage?.[k]==='function'));
 const initial=fs.lstatSync(directory),file=path.join(directory,filename);
 let busy=false;
 function custody(){
  const s=fs.lstatSync(directory);check(s.isDirectory()&&!s.isSymbolicLink()&&same(s,initial)&&path.relative(fs.realpathSync.native(directory),directory)===''&&assertCustody()===true);
 }
 function* encrypted(){custody();check((yield {op:'available'})===true);}
 function inspect(name){
  custody();let s;try{s=fs.lstatSync(name);}catch(e){if(e.code==='ENOENT')return null;throw e;}
  check(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&s.size<=cipherLimit&&path.relative(fs.realpathSync.native(name),name)===''&&assertPrivateFile(name)===true);
  return s;
 }
 function unchanged(name,old){const cur=inspect(name);check(old===null?cur===null:cur!==null&&same(cur,old)&&cur.size===old.size&&cur.mtimeMs===old.mtimeMs&&cur.ctimeMs===old.ctimeMs);}
 // Both execution modes use the same exact file/ACL/consume algorithm.
 // Async mode is worker-only in production: filesystem/ACL remain synchronous
 // there, and only OS crypto is brokered to Electron's main process.
 function syncCrypto(q){return q.op==='available'?safeStorage.isEncryptionAvailable():q.op==='encrypt'?safeStorage.encryptString(q.value):safeStorage.decryptString(q.value);}
 async function asyncCall(q){
  if(q.op==='available')return await safeStorage.isAsyncEncryptionAvailable();
  if(q.op==='encrypt')return await safeStorage.encryptStringAsync(q.value);
  const x=await safeStorage.decryptStringAsync(q.value);check(x?.shouldReEncrypt===false);return x.result;
 }
 function run(fn,kind){
  check(!busy);busy=true;const g=fn();
  if(asyncCrypto)return (async()=>{let begun=false;try{check(await safeStorage.beginVaultOperation(kind)===true);begun=true;custody();let step=g.next();while(!step.done){const v=await asyncCall(step.value);custody();step=g.next(v);}return step.value;}catch{try{g.return();}catch{}throw fail();}finally{try{if(begun){check(await safeStorage.finishVaultOperation()===true);custody();}}catch{throw fail();}finally{busy=false;}}})();
  try{let step=g.next();while(!step.done)step=g.next(syncCrypto(step.value));return step.value;}catch{try{g.return();}catch{}throw fail();}finally{busy=false;}
 }
 function take(){return run(function*(){
  // An absent record needs no Keychain prompt. Recheck the file after any OS wait.
  const old=inspect(file);if(old===null)return null;check(old.size>0);
  yield* encrypted();unchanged(file,old);
  let ciphertext;const fd=fs.openSync(file,'r');
  try{const before=fs.fstatSync(fd);check(same(before,old)&&before.size===old.size&&before.nlink===1);ciphertext=Buffer.alloc(before.size);let at=0;while(at<ciphertext.length){const n=fs.readSync(fd,ciphertext,at,ciphertext.length-at,at);check(n>0);at+=n;}const after=fs.fstatSync(fd);check(same(before,after)&&after.size===before.size&&after.mtimeMs===before.mtimeMs&&after.ctimeMs===before.ctimeMs);}finally{fs.closeSync(fd);}
  const plain=yield {op:'decrypt',value:ciphertext};check(typeof plain==='string'&&Buffer.byteLength(plain)<=recordLimit*2);
  const x=JSON.parse(plain);check(x&&Object.keys(x).sort().join(',')==='profileId,record,schema'&&x.schema==='erafield-native-session-vault/1'&&x.profileId===profileId&&typeof x.record==='string'&&Buffer.byteLength(x.record)<=recordLimit);
  // Consume the old encrypted credential before any provider refresh. A crash
  // after consumption requires a fresh login, never replay of the old token.
  unchanged(file,old);fs.unlinkSync(file);check(inspect(file)===null);custody();return x.record;
 },'take');}
 function replace(record){return run(function*(){
  yield* encrypted();check(typeof record==='string'&&Buffer.byteLength(record)>0&&Buffer.byteLength(record)<=recordLimit);
  const old=inspect(file),cipher=yield {op:'encrypt',value:JSON.stringify({schema:'erafield-native-session-vault/1',profileId,record})};check(Buffer.isBuffer(cipher)&&cipher.length>0&&cipher.length<=cipherLimit);
  const temp=path.join(directory,'.remembered-session-'+randomUUID()+'.tmp');let created=null,fd=null,renamed=false;
  try{
   custody();fd=fs.openSync(temp,'wx',0o600);created=fs.fstatSync(fd);check(created.isFile()&&created.nlink===1&&assertPrivateFile(temp)===true);
   let at=0;while(at<cipher.length){const n=fs.writeSync(fd,cipher,at,cipher.length-at,at);check(n>0);at+=n;}fs.fsyncSync(fd);
   const wrote=fs.fstatSync(fd);check(same(wrote,created)&&wrote.size===cipher.length);fs.closeSync(fd);fd=null;
   unchanged(temp,wrote);unchanged(file,old);fs.renameSync(temp,file);renamed=true;
   const final=inspect(file);check(final!==null&&same(final,wrote)&&final.size===cipher.length);custody();return true;
  }finally{if(fd!==null)try{fs.closeSync(fd);}catch{}if(!renamed&&created)try{const cur=inspect(temp);if(cur&&same(cur,created))fs.unlinkSync(temp);}catch{}}
 },'replace');}
 function clear(){return run(function*(){custody();const old=inspect(file);if(old!==null){unchanged(file,old);fs.unlinkSync(file);}check(inspect(file)===null);custody();return true;},'clear');}
 custody();return Object.freeze({take,replace,clear});
}
