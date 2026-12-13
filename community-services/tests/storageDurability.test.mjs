import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,lstat,chmod,rename,readdir,readFile,writeFile,symlink,open} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createFilesystemObjectStore} from '../contracts/filesystemObjectStore.mjs';
import {openDurableObjectDirectory} from '../contracts/durableObjectDirectory.mjs';
import {fixturePng} from './publicContentFixture.mjs';
const png=fixturePng(),sha256=createHash('sha256').update(png).digest('hex'),meta={sha256,bytes:png.length,widthPx:2,heightPx:1,mediaType:'image/png'};
async function root(fn){
 const d=await mkdtemp(join(tmpdir(),'erafield-storage-durable-qa-')),p=join(d,'objects');await mkdir(p,{mode:0o700});
 try{return await fn(p,d);}finally{await rm(d,{recursive:true,force:true});}
}
test('real immutable object storage, replay and restart; strict production permission option cannot silently fall back',()=>root(async p=>{
 const linux=process.platform==='linux';
 if(!linux)await assert.rejects(createFilesystemObjectStore({root:p,kind:'public',requirePrivateRoot:true}),{code:'INVALID_OBJECT_STORE_CONFIG'});
 let s=await createFilesystemObjectStore({root:p,kind:'public',requirePrivateRoot:linux});
 try{
  const v=await s.stageFlag(meta,png);assert.equal(v.receipt.admissionVerified,false);assert.equal(v.receipt.sha256,sha256);
  assert.deepEqual(await s.stageFlag(meta,png),v);assert.equal(s.stats().objects,1);assert.deepEqual(await readdir(p),['flag-'+sha256+'.png']);
  assert.deepEqual((await s.readFlag(meta)).bytes,png);
  if(linux){const st=await lstat(join(p,'flag-'+sha256+'.png'));assert.equal(st.mode&0o077,0);assert.equal(st.nlink,1);assert.equal(st.uid,process.getuid());}
 }finally{await s.close();}
 s=await createFilesystemObjectStore({root:p,kind:'public',requirePrivateRoot:linux});
 try{assert.deepEqual((await s.readFlag(meta)).bytes,png);assert.equal(s.stats().bytes,png.length);}
 finally{await s.close();}
}));
test('production private root and object permissions fail closed; directory identity pinned', {skip:process.platform!=='linux'},()=>root(async(p,d)=>{
 await chmod(p,0o755);await assert.rejects(createFilesystemObjectStore({root:p,kind:'public',requirePrivateRoot:true}),{code:'OBJECT_STORE_PERMISSIONS'});
 await chmod(p,0o700);let s=await createFilesystemObjectStore({root:p,kind:'public',requirePrivateRoot:true});
 try{
  await s.stageFlag(meta,png);const file=join(p,'flag-'+sha256+'.png');await chmod(file,0o644);
  await assert.rejects(s.readFlag(meta),{code:'OBJECT_BINDING_MISMATCH'});await chmod(file,0o600);
  await chmod(p,0o755);await assert.rejects(s.readFlag(meta),{code:'OBJECT_STORE_PERMISSIONS'});await chmod(p,0o700);
  await rename(p,join(d,'old'));await mkdir(p,{mode:0o700});await assert.rejects(s.readFlag(meta),{code:'OBJECT_STORE_ROOT_CHANGED'});
 }finally{await s.close();}
 await rm(p,{recursive:true});await rename(join(d,'old'),p);
 const file=join(p,'flag-'+sha256+'.png');await chmod(file,0o644);await assert.rejects(createFilesystemObjectStore({root:p,kind:'public',requirePrivateRoot:true}),{code:'OBJECT_STORE_RECONCILIATION_REQUIRED'});
 await chmod(file,0o600);
 await writeFile(join(p,'flag-'+sha256+'.png\n'),png,{mode:0o600});await assert.rejects(createFilesystemObjectStore({root:p,kind:'public',requirePrivateRoot:true}),{code:'OBJECT_STORE_RECONCILIATION_REQUIRED'});
}));
test('directory helper performs actual Linux sync, refuses root replacement, close and permission drift',{skip:process.platform!=='linux'},()=>root(async(p,d)=>{
 const dir=await openDurableObjectDirectory({root:p,rootStat:await lstat(p),requirePrivateRoot:true});
 try{
  const file=await open(join(p,'fixture'),'wx',0o600);try{await file.writeFile('fixture');await file.sync();}finally{await file.close();}
  await dir.sync();assert.equal(await readFile(join(p,'fixture'),'utf8'),'fixture');
  await chmod(p,0o755);await assert.rejects(dir.sync(),{code:'OBJECT_STORE_PERMISSIONS'});await chmod(p,0o700);
  await rename(p,join(d,'old'));await symlink(join(d,'old'),p);await assert.rejects(dir.sync(),{code:'OBJECT_STORE_ROOT_CHANGED'});
 }finally{await dir.close();}
 await assert.rejects(dir.sync(),{code:'OBJECT_STORE_CLOSED'});
}));
