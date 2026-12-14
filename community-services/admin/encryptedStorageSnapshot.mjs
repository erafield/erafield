// Offline, independently pinned object/evidence backup and quarantined restore.
// Never opens a database, production runtime, network or live credential store.
import {open,lstat,realpath,opendir,mkdir,link,unlink} from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomBytes,randomUUID,hkdfSync,createCipheriv,createDecipheriv} from 'node:crypto';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {exact,uuid,digest,check} from '../api/contentWriterContracts.mjs';
import {openDurableObjectDirectory} from '../contracts/durableObjectDirectory.mjs';

const schema='erafield-storage-snapshot-inventory/1',receiptSchema='erafield-encrypted-storage-snapshot/1',magic=Buffer.from('ERAFIELD-SNAPSHOT-1\0','ascii');
const fail='STORAGE_SNAPSHOT_UNVERIFIED',verify=(v,code=fail)=>check(v,code),hash=b=>createHash('sha256').update(b).digest('hex');
const lanes=['public','private','evidence'],maxManifest=8_000_000,maxObjects=30000,maxTotal=30_000_000_000;
const maxFrame=50_000_000,linux=process.platform==='linux';
const id='([a-f0-9-]{36})',scenarioRE=new RegExp('^scenario-'+id+'-'+id+'\\.zip$'),saveRE=new RegExp('^save-'+id+'-'+id+'-'+id+'\\.zip$');
const abs=v=>typeof v==='string'&&path.isAbsolute(v)&&path.normalize(v)===v&&!v.includes('\0');
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
const privateMode=s=>!linux||s.uid===process.getuid()&&(s.mode&0o077)===0;
const regular=s=>s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&privateMode(s);
const sortKey=r=>String(lanes.indexOf(r.lane))+':'+r.name;
const nested=(a,b)=>{const r=path.relative(a,b);return r===''||!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep);};
const overlap=(a,b)=>nested(a,b)||nested(b,a);
function validRow(r){
 if(!exact(r,['lane','name','bytes','sha256'])||!lanes.includes(r.lane)||typeof r.name!=='string'||/[^a-z0-9.-]/.test(r.name)||!Number.isSafeInteger(r.bytes)||r.bytes<1||!digest(r.sha256))return false;
 if(r.lane==='public'){
  const scenario=scenarioRE.exec(r.name);if(scenario)return scenario.slice(1).every(uuid)&&r.bytes<=maxFrame;
  return r.name==='flag-'+r.sha256+'.png'&&r.bytes<=2_000_000;
 }
 if(r.lane==='private'){const save=saveRE.exec(r.name);return !!save&&save.slice(1).every(uuid)&&r.bytes<=maxFrame;}
 return /^[a-f0-9]{64}\.json$/.test(r.name)&&r.bytes<=1_400_000;
}
function inventory(input,expectedSha256){
 verify(input instanceof Uint8Array&&input.byteLength>0&&input.byteLength<=maxManifest&&digest(expectedSha256));
 const raw=Buffer.from(input);verify(hash(raw)===expectedSha256);
 const v=strictJson(raw,maxManifest,fail);
 verify(exact(v,['schema','snapshotId','databaseSnapshotSha256','rows'])&&v.schema===schema&&uuid(v.snapshotId)&&digest(v.databaseSnapshotSha256)&&Array.isArray(v.rows)&&v.rows.length<=maxObjects);
 let last='',total=0;const counts={public:0,private:0,evidence:0},sizes={public:0,private:0,evidence:0};
 for(const r of v.rows){verify(validRow(r)&&sortKey(r)>last);last=sortKey(r);total+=r.bytes;sizes[r.lane]+=r.bytes;verify(total<=maxTotal&&sizes[r.lane]<=10_000_000_000&&++counts[r.lane]<=10000);}
 verify(raw.equals(Buffer.from(JSON.stringify(v))));
 return {raw,v,total,sha256:expectedSha256};
}
async function root(p){
 verify(abs(p));const st=await lstat(p);verify(st.isDirectory()&&!st.isSymbolicLink()&&privateMode(st)&&path.relative(p,await realpath(p))==='');
 const current=async()=>{const s=await lstat(p);verify(s.isDirectory()&&!s.isSymbolicLink()&&privateMode(s)&&same(s,st)&&path.relative(p,await realpath(p))==='');};
 return {p,st,current};
}
async function syncRoot(r){
 await r.current();
 if(linux){const d=await openDurableObjectDirectory({root:r.p,rootStat:r.st,requirePrivateRoot:true});try{await d.sync();}finally{await d.close();}}
 await r.current();
}
async function members(r,rows){
 await r.current();const names=new Set(rows.map(x=>x.name)),d=await opendir(r.p);let n=0;
 for await(const e of d){verify(++n<=rows.length&&names.delete(e.name));}
 verify(names.size===0);await r.current();
}
async function readExact(h,length,pos){
 const b=Buffer.alloc(length);let at=0;
 while(at<length){const {bytesRead}=await h.read(b,at,length-at,pos+at);verify(bytesRead>0);at+=bytesRead;}
 return b;
}
async function readObject(r,row,verifyDigest=true){
 await r.current();const p=path.join(r.p,row.name),st=await lstat(p);verify(regular(st)&&st.size===row.bytes);
 const h=await open(p,'r');try{
  const a=await h.stat();verify(regular(a)&&same(st,a)&&a.size===row.bytes);
  const bytes=await readExact(h,row.bytes,0),b=await h.stat(),c=await lstat(p);
  verify(regular(b)&&regular(c)&&same(a,b)&&same(b,c)&&a.size===b.size&&b.size===c.size&&a.mtimeMs===b.mtimeMs&&b.mtimeMs===c.mtimeMs&&a.ctimeMs===b.ctimeMs&&b.ctimeMs===c.ctimeMs&&(!verifyDigest||hash(bytes)===row.sha256));
  await r.current();return bytes;
 }finally{await h.close();}
}
function copyKey(key){verify(key instanceof Uint8Array&&key.byteLength===32);return Buffer.from(key);}
function derived(key,salt){
 verify(key instanceof Uint8Array&&key.byteLength===32);
 const copy=copyKey(key);try{return Buffer.from(hkdfSync('sha256',copy,salt,magic,32));}finally{copy.fill(0);}
}
function iv(index){const b=Buffer.alloc(12);b.writeBigUInt64BE(BigInt(index),4);return b;}
function associated(header,index,length){
 const b=Buffer.alloc(8);b.writeUInt32BE(index);b.writeUInt32BE(length,4);return Buffer.concat([header,b]);
}
function seal(key,header,index,raw){
 const c=createCipheriv('aes-256-gcm',key,iv(index));c.setAAD(associated(header,index,raw.length));const encrypted=Buffer.concat([c.update(raw),c.final()]),length=Buffer.alloc(4);
 length.writeUInt32BE(raw.length);return Buffer.concat([length,c.getAuthTag(),encrypted]);
}
function unseal(key,header,index,length,tag,ciphertext){
 const d=createDecipheriv('aes-256-gcm',key,iv(index));d.setAAD(associated(header,index,length));d.setAuthTag(tag);
 try{return Buffer.concat([d.update(ciphertext),d.final()]);}catch{throw Error(fail);}
}
function receipt(i,archiveSha256,archiveBytes,restored=false){
 return Object.freeze({schema:receiptSchema,snapshotId:i.v.snapshotId,inventorySha256:i.sha256,databaseSnapshotSha256:i.v.databaseSnapshotSha256,archiveSha256,archiveBytes,objects:i.v.rows.length,objectBytes:i.total,exactInventoryVerified:true,restored,sqlConsistencyVerified:false,admissionVerified:false,productionRestoreAuthorized:false});
}
async function scan({archive,key,expectedInventorySha256,expectedArchiveSha256,onObject=null}){
 verify(abs(archive)&&digest(expectedInventorySha256)&&digest(expectedArchiveSha256));
 const parent=await root(path.dirname(archive)),before=await lstat(archive);verify(regular(before)&&before.size>=magic.length+32+20&&before.size<=maxTotal+maxManifest+maxObjects*20+1024);
 const h=await open(archive,'r');let k=null;
 try{
  const first=await h.stat();verify(regular(first)&&same(before,first)&&first.size===before.size);
  let at=0;const archiveHash=createHash('sha256');
  const take=async n=>{verify(Number.isSafeInteger(n)&&n>=1&&at+n<=first.size);const b=await readExact(h,n,at);at+=n;archiveHash.update(b);return b;};
  const header=await take(magic.length+32);verify(header.subarray(0,magic.length).equals(magic));k=derived(key,header.subarray(magic.length));
  async function frame(index,limit,exactSize=null){
   const length=(await take(4)).readUInt32BE();verify(length>=1&&length<=limit&&(exactSize===null||length===exactSize));
   const tag=await take(16),ciphertext=await take(length);
   return unseal(k,header,index,length,tag,ciphertext);
  }
  const i=inventory(await frame(0,maxManifest),expectedInventorySha256);
  for(let n=0;n<i.v.rows.length;n++){const row=i.v.rows[n],bytes=await frame(n+1,maxFrame,row.bytes);try{verify(hash(bytes)===row.sha256);if(onObject)await onObject(row,bytes);}finally{bytes.fill(0);}}
  const end=await h.stat(),current=await lstat(archive),archiveSha256=archiveHash.digest('hex');
  verify(at===first.size&&archiveSha256===expectedArchiveSha256&&regular(end)&&regular(current)&&same(first,end)&&same(end,current)&&first.size===end.size&&end.size===current.size&&first.mtimeMs===end.mtimeMs&&end.mtimeMs===current.mtimeMs&&first.ctimeMs===end.ctimeMs&&end.ctimeMs===current.ctimeMs);
  await parent.current();return {i,receipt:receipt(i,archiveSha256,at)};
 }finally{k?.fill(0);await h.close();}
}
// Input manifest is independently prepared, reviewed and retained. The capture
// refuses unknown objects rather than silently dropping them from the backup.
function rootPaths(roots){
 verify(exact(roots,lanes)&&lanes.every(l=>abs(roots[l]))&&lanes.every((l,j)=>lanes.every((m,n)=>n<=j||!overlap(roots[l],roots[m]))));return Object.freeze({...roots});
}
// Read-only candidate inventory discovery. Review against an independently
// retained DB snapshot and evidence policy before approving its digest.
export async function inspectStorageSnapshotRoots({roots,snapshotId,databaseSnapshotSha256}={}){
 const paths=rootPaths(roots);verify(uuid(snapshotId)&&digest(databaseSnapshotSha256));const rs={},rows=[];let total=0;
 for(const lane of lanes){
  const r=rs[lane]=await root(paths[lane]);const dir=await opendir(r.p);let count=0,bytesTotal=0;
  for await(const e of dir){
   verify(++count<=10000&&rows.length<maxObjects&&typeof e.name==='string'&&!/[^a-z0-9.-]/.test(e.name));
   const st=await lstat(path.join(r.p,e.name));verify(regular(st));
   const row={lane,name:e.name,bytes:st.size,sha256:lane==='public'&&e.name.startsWith('flag-')?e.name.slice(5,-4):'0'.repeat(64)};
   verify(validRow(row));bytesTotal+=row.bytes;total+=row.bytes;verify(bytesTotal<=10_000_000_000&&total<=maxTotal);
   const b=await readObject(r,row,false);try{row.sha256=hash(b);verify(validRow(row));rows.push(row);}finally{b.fill(0);}
  }
 }
 rows.sort((a,b)=>sortKey(a)<sortKey(b)?-1:sortKey(a)>sortKey(b)?1:0);
 for(const lane of lanes)await members(rs[lane],rows.filter(r=>r.lane===lane));
 const raw=Buffer.from(JSON.stringify({schema,snapshotId,databaseSnapshotSha256,rows})),i=inventory(raw,hash(raw));
 return Object.freeze({inventoryBytes:raw,inventorySha256:i.sha256,objects:i.v.rows.length,objectBytes:i.total,requiresIndependentReview:true,sqlConsistencyVerified:false});
}
export async function createEncryptedStorageSnapshot({roots,archive,key,inventoryBytes,expectedInventorySha256}={}){
 const paths=rootPaths(roots);verify(abs(archive)&&lanes.every(l=>!overlap(paths[l],archive)));
 const i=inventory(inventoryBytes,expectedInventorySha256),keyCopy=copyKey(key);
 let k=null,h=null;const rs={};let stage=null;
 try{
  const parent=await root(path.dirname(archive));
  for(const l of lanes){rs[l]=await root(paths[l]);await members(rs[l],i.v.rows.filter(r=>r.lane===l));}
  // Never overwrite, even with identical content.
  try{await lstat(archive);throw Error('STORAGE_SNAPSHOT_DESTINATION_EXISTS');}catch(e){if(e.code!=='ENOENT')throw e;}
  const header=Buffer.concat([magic,randomBytes(32)]);k=derived(keyCopy,header.subarray(magic.length));
  stage=path.join(parent.p,'.snapshot-'+randomUUID()+'.partial');await parent.current();h=await open(stage,'wx',0o600);
  const archiveHash=createHash('sha256');let at=0;
  async function write(bytes){
   let n=0;while(n<bytes.length){const {bytesWritten}=await h.write(bytes,n,bytes.length-n,at+n);verify(bytesWritten>0);n+=bytesWritten;}
   archiveHash.update(bytes);at+=bytes.length;
  }
  await write(header);await write(seal(k,header,0,i.raw));
  for(let n=0;n<i.v.rows.length;n++){const row=i.v.rows[n],raw=await readObject(rs[row.lane],row);try{await write(seal(k,header,n+1,raw));}finally{raw.fill(0);}}
  for(const l of lanes)await members(rs[l],i.v.rows.filter(r=>r.lane===l));
  await h.sync();await h.close();h=null;
  const archiveSha256=archiveHash.digest('hex');
  await scan({archive:stage,key:keyCopy,expectedInventorySha256,expectedArchiveSha256:archiveSha256});
  await parent.current();await link(stage,archive);await unlink(stage);stage=null;await syncRoot(parent);
  return (await scan({archive,key:keyCopy,expectedInventorySha256,expectedArchiveSha256:archiveSha256})).receipt;
 }finally{if(h)await h.close();k?.fill(0);keyCopy.fill(0);}
}
// Full ciphertext authentication, inventory pin and byte hash verification.
export async function verifyEncryptedStorageSnapshot(options){
 verify(exact(options,['archive','key','expectedInventorySha256','expectedArchiveSha256']));const key=copyKey(options.key);
 try{return (await scan({...options,key})).receipt;}finally{key.fill(0);}
}
// Restore only into a NEW quarantine directory; never replace any existing
// root. First verify the complete archive, then authenticate again on write.
// On failure the new directory remains held for explicit operator review.
export async function restoreEncryptedStorageSnapshot({archive,key,expectedInventorySha256,expectedArchiveSha256,restoreRoot}={}){
 verify(abs(restoreRoot)&&abs(archive)&&!overlap(restoreRoot,archive));
 const keyCopy=copyKey(key);
 try{
  const options={archive,key:keyCopy,expectedInventorySha256,expectedArchiveSha256};
  const verified=await scan(options),parent=await root(path.dirname(restoreRoot));await parent.current();
  await mkdir(restoreRoot,{mode:0o700});const target=await root(restoreRoot),rs={};
  for(const l of lanes){await target.current();const p=path.join(restoreRoot,l);await mkdir(p,{mode:0o700});rs[l]=await root(p);}
  const x=await scan({...options,onObject:async(row,bytes)=>{
   const r=rs[row.lane];await r.current();const h=await open(path.join(r.p,row.name),'wx',0o600);
   try{await h.writeFile(bytes);await h.sync();}finally{await h.close();}
   const observed=await readObject(r,row);try{verify(observed.equals(bytes));}finally{observed.fill(0);}
  }});
  verify(x.receipt.archiveSha256===verified.receipt.archiveSha256);
  for(const row of x.i.v.rows){const bytes=await readObject(rs[row.lane],row);bytes.fill(0);}
  for(const l of lanes){await members(rs[l],x.i.v.rows.filter(r=>r.lane===l));await syncRoot(rs[l]);}
  await syncRoot(target);await syncRoot(parent);
  return receipt(x.i,x.receipt.archiveSha256,x.receipt.archiveBytes,true);
 }finally{keyCopy.fill(0);}
}
