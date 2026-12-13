// Linux directory durability boundary for immutable object storage.
// The caller owns an exclusively controlled root; this is not a multi-process lock.
import {open,lstat,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
const fail=code=>Object.assign(Error(code),{code});
const check=(v,code)=>{if(!v)throw fail(code);};
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
export async function openDurableObjectDirectory({root,rootStat,requirePrivateRoot=false}={}){
 check(process.platform==='linux'&&typeof root==='string'&&path.isAbsolute(root)&&path.normalize(root)===root&&rootStat?.isDirectory()&&!rootStat.isSymbolicLink()&&typeof requirePrivateRoot==='boolean','INVALID_OBJECT_DIRECTORY');
 const privateMode=s=>!requirePrivateRoot||s.uid===process.getuid()&&(s.mode&0o077)===0;
 let handle,closed=false;
 try{
  check(privateMode(rootStat),'OBJECT_STORE_PERMISSIONS');
  handle=await open(root,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  async function assertCurrent(){
   check(!closed,'OBJECT_STORE_CLOSED');
   const [atPath,opened,canonical]=await Promise.all([lstat(root),handle.stat(),realpath(root)]);
   check(atPath.isDirectory()&&!atPath.isSymbolicLink()&&opened.isDirectory()&&same(rootStat,atPath)&&same(atPath,opened)&&canonical===root,'OBJECT_STORE_ROOT_CHANGED');
   check(privateMode(atPath)&&privateMode(opened),'OBJECT_STORE_PERMISSIONS');
  }
  async function sync(){
   await assertCurrent();
   try{await handle.sync();}catch{throw fail('OBJECT_STORE_DIRECTORY_SYNC_FAILED');}
   await assertCurrent();
  }
  await sync(); // Refuse filesystems which cannot sync the directory.
  return Object.freeze({assertCurrent,sync,async close(){if(!closed){closed=true;await handle.close();}}});
 }catch(e){if(handle)await handle.close().catch(()=>{});throw e;}
}
