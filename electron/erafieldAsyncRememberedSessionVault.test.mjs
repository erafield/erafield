import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {randomUUID,randomBytes,createCipheriv,createDecipheriv} from "node:crypto";
import {createRememberedSessionVault} from "./erafieldRememberedSessionVault.mjs";
function fixture(t){
 const directory=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"ef-async-vault-"))),profileId=randomUUID(),key=randomBytes(32),file=path.join(directory,"remembered-session.bin");let owned=true;
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const sync={isEncryptionAvailable:()=>true,encryptString(text){const iv=randomBytes(12),c=createCipheriv("aes-256-gcm",key,iv);return Buffer.concat([iv,c.update(text),c.final(),c.getAuthTag()]);},decryptString(bytes){const d=createDecipheriv("aes-256-gcm",key,bytes.subarray(0,12));d.setAuthTag(bytes.subarray(-16));return Buffer.concat([d.update(bytes.subarray(12,-16)),d.final()]).toString();}};
 const storage={beginVaultOperation:async()=>true,finishVaultOperation:async()=>true,isAsyncEncryptionAvailable:async()=>true,encryptStringAsync:async s=>sync.encryptString(s),decryptStringAsync:async b=>({result:sync.decryptString(b),shouldReEncrypt:false})};
 const opts={directory,profileId,assertCustody:()=>owned,assertPrivateFile:()=>true},legacy=createRememberedSessionVault({...opts,safeStorage:sync});
 const make=()=>createRememberedSessionVault({...opts,safeStorage:storage,asyncCrypto:true});
 return {file,legacy,storage,make,lose:()=>{owned=false;},restore:()=>{owned=true;}};
}
test("same envelope: legacy write async consume, async write legacy consume",t=>{const x=fixture(t);return (async()=>{x.legacy.replace("fixture old");const v=x.make();assert.equal(await v.take(),"fixture old");assert.equal(await v.take(),null);assert.equal(await v.replace("fixture new"),true);assert.equal(x.legacy.take(),"fixture new");assert.equal(await v.clear(),true);})();});
test("loss of custody during decrypt leaves original encrypted record untouched",async t=>{
 const x=fixture(t);x.legacy.replace("fixture");const old=fs.readFileSync(x.file),decrypt=x.storage.decryptStringAsync;
 x.storage.decryptStringAsync=async b=>{const r=await decrypt(b);x.lose();return r;};
 await assert.rejects(x.make().take(),/STORAGE_UNAVAILABLE/);assert.deepEqual(fs.readFileSync(x.file),old);
});
test("loss of custody during encrypt or asynchronous crypto failure never overwrites",async t=>{
 const x=fixture(t);x.legacy.replace("fixture");const old=fs.readFileSync(x.file),encrypt=x.storage.encryptStringAsync;
 x.storage.encryptStringAsync=async s=>{const b=await encrypt(s);x.lose();return b;};await assert.rejects(x.make().replace("new"));assert.deepEqual(fs.readFileSync(x.file),old);
 x.restore();x.storage.encryptStringAsync=async()=>{throw Error("fixture");};await assert.rejects(x.make().replace("new"));assert.deepEqual(fs.readFileSync(x.file),old);
});
test("concurrent vault operation refused, mutation during decrypt detected, no stale credential returned",async t=>{
 const x=fixture(t);x.legacy.replace("fixture");const decrypt=x.storage.decryptStringAsync;let start,release;const started=new Promise(r=>start=r),hold=new Promise(r=>release=r);
 x.storage.decryptStringAsync=async b=>{start();await hold;return decrypt(b);};const v=x.make(),p=v.take();await started;assert.throws(()=>v.clear());fs.appendFileSync(x.file,"tampered");release();await assert.rejects(p);assert.ok(fs.existsSync(x.file));
});
test("key rotation result without confirmed decrypt is rejected without consuming ciphertext",async t=>{
 const x=fixture(t);x.legacy.replace("fixture");const old=fs.readFileSync(x.file);x.storage.decryptStringAsync=async()=>({result:"bad",shouldReEncrypt:true});await assert.rejects(x.make().take());assert.deepEqual(fs.readFileSync(x.file),old);
});
