// Trusted host custody. Only UUIDs, exact revocation intent and terminal result.
// No credentials, account names, provider response, arbitrary path or auto replay.
import {open,lstat,realpath,opendir,link,unlink} from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {exact,uuid,check} from '../api/contentWriterContracts.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {sessionControlCommand,sessionControlProjection} from '../api/sessionControlContract.mjs';
import {openDurableObjectDirectory} from '../contracts/durableObjectDirectory.mjs';
const schema='erafield-session-recovery-intent/1',resultSchema='erafield-session-recovery-terminal/1',roots=new Set(),brands=new WeakSet();
const sha=b=>createHash('sha256').update(b).digest('hex'),encode=v=>Buffer.from(JSON.stringify(v));
const verify=(v,code='SESSION_JOURNAL_INTEGRITY')=>check(v,code);
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
const filePattern=/^([a-f0-9-]{36})\.([a-f0-9-]{36})\.(intent|terminal)$/;
const maxFile=4096,linux=process.platform==='linux';
function intent(v,accountId,requestId){
 verify(exact(v,['schema','accountId','command'])&&v.schema===schema&&v.accountId===accountId&&uuid(accountId)&&uuid(requestId));
 const c=sessionControlCommand(v.command);
 verify(['revokeSession','revokeOthers'].includes(c.operation)&&c.requestId===requestId);
 return Object.freeze({schema,accountId,command:Object.freeze({...c})});
}
function terminal(v,h,digest){
 verify(exact(v,['schema','intentSha256','result'])&&v.schema===resultSchema&&v.intentSha256===digest);
 const c=h.command,x=sessionControlProjection(v.result,h.accountId,{operation:'settle',requestId:c.requestId},{recovery:true});
 verify(x.outcome==='abandoned'||x.outcome==='application_revoked'&&x.action===c.operation&&x.targetSessionId===(c.targetSessionId??null));
 return Object.freeze({schema:resultSchema,intentSha256:digest,result:x});
}
export const isSessionRecoveryJournal=v=>brands.has(v);
export async function createSessionRecoveryJournal({root,maxIntents=512}={}){
 verify(typeof root==='string'&&path.isAbsolute(root)&&path.normalize(root)===root&&Number.isInteger(maxIntents)&&maxIntents>=1&&maxIntents<=4096,'INVALID_SESSION_JOURNAL_CONFIG');
 const rs=await lstat(root),canonical=await realpath(root);
 verify(rs.isDirectory()&&!rs.isSymbolicLink()&&path.relative(root,canonical)==='','INVALID_SESSION_JOURNAL_ROOT');
 const key=process.platform==='win32'?canonical.toLowerCase():canonical;
 verify(!roots.has(key),'SESSION_JOURNAL_ALREADY_OPEN');roots.add(key);
 const records=new Map(),pending=new Map();let directory=null,busy=false,closed=false,poisoned=false;
 const regular=s=>s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&(!linux||s.uid===process.getuid()&&(s.mode&0o077)===0);
 async function assertRoot(){
  if(directory)return directory.assertCurrent();
  const s=await lstat(root);verify(s.isDirectory()&&!s.isSymbolicLink()&&same(rs,s)&&path.relative(root,await realpath(root))==='');
 }
 async function read(name){
  const f=path.join(root,name),b=await lstat(f);verify(regular(b)&&b.size>0&&b.size<=maxFile);
  const h=await open(f,'r');
  try{
   const first=await h.stat();verify(regular(first)&&same(b,first)&&b.size===first.size);
   const raw=Buffer.alloc(first.size);let at=0;
   while(at<raw.length){const {bytesRead}=await h.read(raw,at,raw.length-at,at);verify(bytesRead>0);at+=bytesRead;}
   const end=await h.stat(),current=await lstat(f);
   verify(regular(end)&&regular(current)&&same(first,end)&&same(end,current)&&first.size===end.size&&end.size===current.size&&first.mtimeMs===end.mtimeMs&&end.mtimeMs===current.mtimeMs&&first.ctimeMs===end.ctimeMs&&end.ctimeMs===current.ctimeMs);
   return raw;
  }finally{await h.close();}
 }
 async function append(name,raw){
  verify(raw.length<=maxFile);await assertRoot();
  const tmp=path.join(root,'.stage-'+randomUUID()),dest=path.join(root,name);let h=null,created=false,linked=false;
  try{
   h=await open(tmp,'wx',0o600);created=true;await h.writeFile(raw);await h.sync();await h.close();h=null;
   await assertRoot();await link(tmp,dest);linked=true;await unlink(tmp);created=false;
   if(directory)await directory.sync();else await assertRoot();
   verify((await read(name)).equals(raw));
  }catch(e){if(linked||e.code==='EEXIST')poisoned=true;throw e;}
  finally{
   if(h)await h.close().catch(()=>{poisoned=true;});
   if(created)await unlink(tmp).catch(()=>{poisoned=true;});
  }
 }
 async function load(k,record){
  const raw=await read(k+'.intent');verify(sha(raw)===record.intentSha256);
  const h=intent(strictJson(raw,maxFile,'SESSION_JOURNAL_INTEGRITY'),record.accountId,record.requestId);
  verify(raw.equals(encode(h)));
  if(record.terminalSha256){
   const b=await read(k+'.terminal');verify(sha(b)===record.terminalSha256);
   const t=terminal(strictJson(b,maxFile,'SESSION_JOURNAL_INTEGRITY'),h,record.intentSha256);verify(b.equals(encode(t)));
   return {h,t};
  }
  return {h,t:null};
 }
 async function exclusive(run){
  verify(!closed&&!poisoned&&!busy,'SESSION_JOURNAL_UNAVAILABLE');busy=true;
  try{await assertRoot();return await run();}finally{busy=false;}
 }
 try{
  if(linux)directory=await openDurableObjectDirectory({root,rootStat:rs,requirePrivateRoot:true});
  const dir=await opendir(root);let count=0;
  for await(const entry of dir){
   verify(++count<=maxIntents*2,'SESSION_JOURNAL_CAPACITY');const m=filePattern.exec(entry.name);
   verify(m&&uuid(m[1])&&uuid(m[2]),'SESSION_JOURNAL_RECONCILIATION_REQUIRED');
   const k=m[1]+'.'+m[2],r=records.get(k)??{accountId:m[1],requestId:m[2],intentSha256:null,terminalSha256:null};
   const field=m[3]+'Sha256';verify(!r[field]);r[field]=sha(await read(entry.name));records.set(k,r);
   verify(records.size<=maxIntents,'SESSION_JOURNAL_CAPACITY');
  }
  for(const [k,r] of records){
   verify(r.intentSha256);const {t}=await load(k,r);
   if(!t){verify(!pending.has(r.accountId));pending.set(r.accountId,k);}
  }
  if(directory)await directory.sync();
 }catch(e){await directory?.close().catch(()=>{});roots.delete(key);throw e;}
 const api=Object.freeze({
  pending(accountId){verify(uuid(accountId));return exclusive(async()=>{
   const k=pending.get(accountId);if(!k)return null;return (await load(k,records.get(k))).h.command;
  });},
  begin(accountId,command){
   const h=intent({schema,accountId,command},accountId,command?.requestId),raw=encode(h),k=accountId+'.'+h.command.requestId;
   return exclusive(async()=>{
    verify(!pending.has(accountId)&&!records.has(k),'SESSION_JOURNAL_PENDING');
    verify(records.size<maxIntents,'SESSION_JOURNAL_CAPACITY');
    await append(k+'.intent',raw);records.set(k,{accountId,requestId:h.command.requestId,intentSha256:sha(raw),terminalSha256:null});pending.set(accountId,k);
    return h.command;
   });
  },
  complete(accountId,requestId,result){
   verify(uuid(accountId)&&uuid(requestId));const k=accountId+'.'+requestId;
   return exclusive(async()=>{
    const r=records.get(k);verify(r,'SESSION_JOURNAL_NOT_FOUND');const {h,t}=await load(k,r);
    const value=terminal({schema:resultSchema,intentSha256:r.intentSha256,result},h,r.intentSha256),raw=encode(value);
    if(t){verify(encode(t).equals(raw));return t.result;}
    verify(pending.get(accountId)===k);await append(k+'.terminal',raw);r.terminalSha256=sha(raw);pending.delete(accountId);return value.result;
   });
  },
  async close(){verify(!busy,'SESSION_JOURNAL_BUSY');if(!closed){closed=true;try{await directory?.close();}finally{roots.delete(key);}}},
  stats:()=>Object.freeze({intents:records.size,pending:pending.size,closed,poisoned})
 });brands.add(api);return api;
}
