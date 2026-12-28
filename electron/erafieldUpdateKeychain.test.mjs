import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {vault} from "./erafieldUpdateCache.mjs";

function fixture(t,overrides={}){
 const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"ef-update-test-")));
 const file=path.join(dir,"github.bin");
 const storage=vault(dir,{
  getSelectedStorageBackend:()=>"gnome_libsecret",
  isAsyncEncryptionAvailable:async()=>true,
  encryptStringAsync:async()=>Buffer.from("synthetic"),
  decryptStringAsync:async()=>({result:JSON.stringify({fixture:1}),shouldReEncrypt:true}),
  ...overrides
 },true);
 t.after(()=>{if(fs.existsSync(file))fs.unlinkSync(file);fs.rmdirSync(dir);});
 return {storage,file};
}
test("a saved update grant can be read without blocking the main loop",async t=>{
 let release,probes=0,reads=0;
 const held=new Promise(resolve=>{release=resolve;});
 const {storage,file}=fixture(t,{isAsyncEncryptionAvailable:async()=>{probes++;await held;return true;},
  decryptStringAsync:async()=>++reads===1?{shouldReEncrypt:true,result:"ignore"}:{shouldReEncrypt:false,result:JSON.stringify({fixture:1})}});
 assert.equal(await storage.read(),null);
 assert.equal(probes,0);
 fs.writeFileSync(file,"legacy",{mode:0o600});
 const reading=storage.read();
 assert.equal(probes,1);
 await new Promise(resolve=>setImmediate(resolve));
 release();
 assert.deepEqual(await reading,{fixture:1});
 assert.equal(reads,2);
 assert.equal(fs.readFileSync(file,"utf8"),"legacy");
 storage.save(null);
 assert.equal(fs.existsSync(file),false);
});
test("a stale update grant cannot be returned after disconnect",async t=>{
 let release,entered;
 const started=new Promise(resolve=>{entered=resolve;});
 const {storage}=fixture(t,{decryptStringAsync:()=>new Promise(resolve=>{release=resolve;entered();})});
 await storage.save({fixture:1});
 const reading=storage.read();
 await started;
 storage.save(null);
 release({result:"{}"});
 await assert.rejects(reading);
});
test("an update grant cannot be saved after ownership is lost",async t=>{
 let current=true;
 const {storage,file}=fixture(t,{encryptStringAsync:async()=>{current=false;return Buffer.from("late");}});
 await assert.rejects(storage.save({fixture:1},()=>current));
 assert.equal(fs.existsSync(file),false);
});
test("unavailable OS storage never falls back to plaintext",async t=>{
 const {storage,file}=fixture(t,{isAsyncEncryptionAvailable:async()=>false});
 await storage.save({fixture:1});
 assert.equal(fs.existsSync(file),false);
});
