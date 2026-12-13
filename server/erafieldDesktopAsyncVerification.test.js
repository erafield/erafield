import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {createHash} from "node:crypto";
import {DESKTOP_ASSET_PATHS,verifyDesktopAssets,verifyDesktopAssetsAsync} from "../scripts/erafield-desktop-assets.mjs";
const hash=b=>createHash("sha256").update(b).digest("hex");
function fixture(t) {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"ef-async-verify-"));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const assets=DESKTOP_ASSET_PATHS.map((rel,i)=>{
  const file=path.join(root,rel);fs.mkdirSync(path.dirname(file),{recursive:true});
  const b=i===3?Buffer.alloc(17*1024*1024,73):Buffer.from(rel);
  fs.writeFileSync(file,b);return {path:rel,bytes:b.length,sha256:hash(b)};
 });
 return {root,manifest:{assets}};
}
test("asynchronous desktop verification yields and has exact synchronous parity",async t=>{
 const f=fixture(t);let ticks=0;const timer=setInterval(()=>ticks++,0);
 try{assert.deepEqual(await verifyDesktopAssetsAsync(f),verifyDesktopAssets(f));assert.ok(ticks>0);}finally{clearInterval(timer);}
});
test("asynchronous verification rejects invalid input, changed bytes and size",async t=>{
 const f=fixture(t);const first=f.manifest.assets[0];const file=path.join(f.root,first.path);
 await assert.rejects(verifyDesktopAssetsAsync({...f,manifest:{assets:f.manifest.assets.slice(1)}}),/manifest/);
 fs.writeFileSync(file,Buffer.alloc(first.bytes,80));
 await assert.rejects(verifyDesktopAssetsAsync(f),/hash mismatch/);
 fs.appendFileSync(file,"x");
 await assert.rejects(verifyDesktopAssetsAsync(f),/size mismatch/);
});
