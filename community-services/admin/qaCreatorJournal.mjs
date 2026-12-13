// CP68E/69B: disposable local transfer journals. No native profile, provider or admission authority.
import {createHash,randomUUID} from 'node:crypto';
import {open,lstat,realpath,mkdir,rmdir,rename,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {strictJson} from '../validation/scenarioManifest.mjs';
const metaLimit=2_000_000,byteLimit=50_000_000;
const hash=b=>createHash('sha256').update(b).digest('hex');
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const check=(v,code='QA_CREATOR_JOURNAL_INVALID')=>{if(!v)throw Object.assign(Error(code),{code});};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const stat=async p=>{try{return await lstat(p);}catch(e){if(e.code==='ENOENT')return null;throw e;}};
async function safeRoot(root,prefix){
 const s=await lstat(root),resolved=await realpath(root),base=await realpath(tmpdir());
 check(s.isDirectory()&&!s.isSymbolicLink()&&path.dirname(resolved)===base&&/^erafield-qa-sync-[A-Za-z0-9]+$/.test(path.basename(resolved)),prefix+'_ROOT');
 return resolved;
}
export const openQaCreatorJournal=(registry,scope,validate)=>openJournal(registry,scope,validate,'creator','EFCRJ001');
export const openQaCloudJournal=(registry,scope,validate)=>openJournal(registry,scope,validate,'cloud','EFCLJ001');
async function openJournal(registry,scope,validate,kind,magicText){
 const schema='erafield-qa-'+kind+'-journal/1',magic=Buffer.from(magicText),prefix='QA_'+kind.toUpperCase()+'_JOURNAL';
 const check=(v,code=prefix+'_INVALID')=>{if(!v)throw Object.assign(Error(code),{code});};
 check(exact(scope,['accountId','profileId'])&&uuid(scope.accountId)&&uuid(scope.profileId)&&typeof validate==='function',prefix+'_SCOPE');
 const expected={...scope},root=await safeRoot(registry.root,prefix),dest=path.join(root,'qa-'+kind+'-journal.bin'),lock=path.join(root,'.'+kind+'-writer');
 const empty=()=>({pending:null,records:[]});
 async function load(){
  const initial=await stat(dest);if(!initial)return {state:empty(),bytes:Buffer.alloc(0)};
  check(initial.isFile()&&!initial.isSymbolicLink()&&await realpath(dest)===dest&&initial.size>=13&&initial.size<=12+metaLimit+byteLimit);
  const h=await open(dest,'r');let raw;
  try{
   const before=await h.stat();check(before.isFile()&&before.size===initial.size&&before.ino===initial.ino&&before.dev===initial.dev);
   raw=Buffer.alloc(before.size);let at=0;
   while(at<raw.length){const {bytesRead}=await h.read(raw,at,raw.length-at,at);check(bytesRead>0);at+=bytesRead;}
   const after=await h.stat();check(after.size===before.size&&after.mtimeMs===before.mtimeMs&&after.ctimeMs===before.ctimeMs);
  }finally{await h.close();}
  check(raw.subarray(0,8).equals(magic));const n=raw.readUInt32LE(8);check(n>=1&&n<=metaLimit&&12+n<=raw.length);
  const bytes=raw.subarray(12+n);check(bytes.length<=byteLimit);
  let e;try{e=strictJson(raw.subarray(12,12+n),metaLimit,prefix+'_INVALID');}catch{check(false);}
  check(exact(e,['body','checksum'])&&exact(e.body,['schema','scope','state','payloadSha256','payloadBytes'])&&e.body.schema===schema&&same(e.body.scope,expected)&&e.checksum===hash(JSON.stringify(e.body))&&e.body.payloadBytes===bytes.length&&e.body.payloadSha256===hash(bytes));
  validate(e.body.state,bytes);return {state:e.body.state,bytes};
 }
 async function save(state,bytes){
  check(Buffer.isBuffer(bytes)&&bytes.length<=byteLimit);validate(state,bytes);
  const body={schema,scope:expected,state,payloadSha256:hash(bytes),payloadBytes:bytes.length},meta=Buffer.from(JSON.stringify({body,checksum:hash(JSON.stringify(body))}));
  check(meta.length<=metaLimit,prefix+'_LIMIT');
  const header=Buffer.alloc(12);magic.copy(header);header.writeUInt32LE(meta.length,8);
  const tmp=path.join(root,'.'+kind+'-pending-'+randomUUID());let h,created=false;
  try{
   h=await open(tmp,'wx',0o600);created=true;
   await h.writeFile(Buffer.concat([header,meta,bytes]));await h.sync();await h.close();h=null;
   await rename(tmp,dest);created=false;
   // Best effort directory flush (not supported on every Windows filesystem).
   try{const dir=await open(root,'r');try{await dir.sync();}finally{await dir.close();}}catch{}
  }finally{if(h)await h.close();if(created)await unlink(tmp);}
 }
 async function locked(fn){
  check(await safeRoot(root,prefix)===root&&same((await registry.snapshot()).scope,expected),prefix+'_SCOPE');
  try{await mkdir(lock);}catch(e){if(e.code==='EEXIST')throw Object.assign(Error('QA_TRANSFER_BUSY'),{code:'QA_TRANSFER_BUSY'});throw e;}
  try{const {state,bytes}=await load();return await fn(state,bytes,save);}finally{await rmdir(lock);}
 }
 return Object.freeze({locked});
}
