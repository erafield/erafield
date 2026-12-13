import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {mkdtemp,mkdir,readFile,writeFile,rm,rename,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createAdmissionEvidenceStore,admissionEvidenceRecord,admissionReceiptDigest,isAdmissionEvidenceStore,isDurableAdmissionEvidenceStore} from '../contracts/admissionEvidenceStore.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex'),h='a'.repeat(64);
const signed=(role='cloud-privacy',evidence=Buffer.from('bounded synthetic evidence'))=>{
 const {publicKey,privateKey}=generateKeyPairSync('ed25519'),keySpki=publicKey.export({type:'spki',format:'der'});
 const statement=Buffer.from(JSON.stringify({schema:'erafield-independent-admission/1',role,subjectSha256:h,validatorSha256:h,evidenceSha256:hash(evidence),issuedEpoch:1700000000,expiresEpoch:1700000300,predicates:{credentialExclusionVerified:true}}));
 const signature=sign(null,statement,privateKey),receiptSha256=admissionReceiptDigest({role,keySha256:hash(keySpki),statement,signature,evidenceSha256:hash(evidence)});
 return admissionEvidenceRecord({receiptSha256,keySpki,statement,signature,evidence});
};
async function fixture(t,opts={}){
 const root=await mkdtemp(path.join(tmpdir(),'erafield-evidence-'));
 let store=await createAdmissionEvidenceStore({root,...opts});
 t.after(async()=>{await store?.close().catch(()=>{});await rm(root,{recursive:true,force:true});});
 return {root,get store(){return store;},async reopen(o=opts){await store.close();store=await createAdmissionEvidenceStore({root,...o});return store;}};
}
test('exact signed evidence retained under receipt digest, replay and restart',async t=>{
 const f=await fixture(t),r=signed();
 assert.equal(isAdmissionEvidenceStore(f.store),true);assert.equal(isAdmissionEvidenceStore({...f.store}),false);
 assert.equal(isDurableAdmissionEvidenceStore(f.store),process.platform==='linux');
 assert.equal(await f.store.retain(r),r.receiptSha256);
 assert.deepEqual(await f.store.read(r.receiptSha256),r);
 const filename=path.join(f.root,r.receiptSha256+'.json'),bytes=await readFile(filename);
 assert.deepEqual(bytes,Buffer.from(JSON.stringify(r)));assert.equal(await f.store.retain(r),r.receiptSha256);
 assert.equal(f.store.stats().records,1);
 await f.reopen();assert.deepEqual(await f.store.read(r.receiptSha256),r);assert.equal(f.store.stats().bytes,bytes.length);
});
test('tampered statement, evidence, signer, digest and unexpected fields rejected without writes',async t=>{
 const f=await fixture(t),r=signed(),other=signed('cloud-privacy',Buffer.from('different evidence'));
 for(const x of [{...r,statement:other.statement},{...r,evidence:Buffer.from('changed').toString('base64')},{...r,keySpki:other.keySpki},{...r,receiptSha256:h},{...r,rawArchive:'forbidden'},{...r,signature:r.signature+'='}]){
  await assert.rejects(async()=>f.store.retain(x));
 }
 assert.equal(f.store.stats().records,0);
});
test('capacity bounds, simultaneous root exclusion and exact replay at capacity',async t=>{
 const f=await fixture(t,{maxRecords:1}),r=signed();
 await f.store.retain(r);await assert.rejects(f.store.retain(signed()),/ADMISSION_EVIDENCE_CUSTODY_FAILED/);
 await assert.rejects(createAdmissionEvidenceStore({root:f.root}),/ADMISSION_EVIDENCE_CUSTODY_FAILED/);
 assert.equal(await f.store.retain(r),r.receiptSha256);assert.equal(f.store.stats().records,1);
 await assert.rejects(f.reopen({maxBytes:1}),/ADMISSION_EVIDENCE_CUSTODY_FAILED/);
});
test('tampered persisted file and crash staging remnant block restart; no auto repair',async t=>{
 const f=await fixture(t),r=signed();await f.store.retain(r);
 const file=path.join(f.root,r.receiptSha256+'.json'),original=await readFile(file);
 await writeFile(file,JSON.stringify({...r,evidence:Buffer.from('changed').toString('base64')}));
 await assert.rejects(f.store.read(r.receiptSha256));
 await assert.rejects(f.reopen());
 await writeFile(file,original);await writeFile(path.join(f.root,'.stage-interrupted'),'fixture');
 await assert.rejects(createAdmissionEvidenceStore({root:f.root}));
 assert.equal((await readFile(path.join(f.root,'.stage-interrupted'))).toString(),'fixture');
});
test('root replacement is refused before receipt write',async t=>{
 const f=await fixture(t),moved=f.root+'-moved';
 t.after(async()=>rm(moved,{recursive:true,force:true}));
 await rename(f.root,moved);await mkdir(f.root);
 await assert.rejects(f.store.retain(signed()),/ADMISSION_EVIDENCE_CUSTODY_FAILED/);
});
