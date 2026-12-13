import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomBytes,randomUUID,createCipheriv,createDecipheriv} from 'node:crypto';
import {createRememberedSessionVault} from './erafieldRememberedSessionVault.mjs';
function fixture(t){
 const directory=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'erafield-vault-'))),profileId=randomUUID(),key=randomBytes(32);
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 let custody=true,acl=true,available=true;
 // Synthetic authenticated cipher stands in for OS safeStorage; no real user credential.
 const safeStorage={isEncryptionAvailable:()=>available,encryptString(text){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);return Buffer.concat([iv,c.update(text,'utf8'),c.final(),c.getAuthTag()]);},decryptString(bytes){const d=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));d.setAuthTag(bytes.subarray(-16));return Buffer.concat([d.update(bytes.subarray(12,-16)),d.final()]).toString('utf8');}};
 const opts={directory,profileId,safeStorage,assertCustody:()=>custody,assertPrivateFile:()=>acl},file=path.join(directory,'remembered-session.bin');
 return {opts,file,vault:createRememberedSessionVault(opts),lose(){custody=false;},deny(){acl=false;},unavailable(){available=false;}};
}
test('Windows native vault writes only encrypted bytes, replaces atomically, one-use take and clear',t=>{
 const f=fixture(t),s='fixture refresh credential';assert.equal(f.vault.take(),null);assert.equal(f.vault.replace(s),true);assert.ok(!fs.readFileSync(f.file).includes(Buffer.from(s)));
 assert.equal(f.vault.replace('next fixture'),true);assert.equal(f.vault.take(),'next fixture');assert.equal(f.vault.take(),null);assert.equal(fs.existsSync(f.file),false);
 f.vault.replace(s);assert.equal(f.vault.clear(),true);assert.equal(f.vault.take(),null);
});
test('vault refuses copied profile ciphertext, tamper, bad ACL and unavailable OS encryption without plaintext fallback',t=>{
 const f=fixture(t);f.vault.replace('fixture');const wrong=createRememberedSessionVault({...f.opts,profileId:randomUUID()});assert.throws(()=>wrong.take(),/REMEMBERED_SESSION_STORAGE_UNAVAILABLE/);assert.ok(fs.existsSync(f.file));
 const b=fs.readFileSync(f.file);b[15]^=1;fs.writeFileSync(f.file,b);assert.throws(()=>f.vault.take());assert.ok(fs.existsSync(f.file));assert.equal(f.vault.clear(),true);
 f.unavailable();assert.throws(()=>f.vault.replace('fixture'));assert.equal(fs.existsSync(f.file),false);
});
test('vault refuses hard links and lost custody, never follows or overwrites invalid files',t=>{
 const f=fixture(t);f.vault.replace('fixture');const alias=f.file+'.alias';fs.linkSync(f.file,alias);const prior=fs.readFileSync(f.file);assert.throws(()=>f.vault.take());assert.throws(()=>f.vault.replace('other'));assert.throws(()=>f.vault.clear());assert.deepEqual(fs.readFileSync(alias),prior);
 fs.unlinkSync(alias);f.deny();assert.throws(()=>f.vault.take());assert.deepEqual(fs.readFileSync(f.file),prior);f.lose();assert.throws(()=>f.vault.clear());
});
