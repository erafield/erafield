import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {createHash} from "node:crypto";
import profile from "../electron/erafieldDesktopProfile.cjs";
import {DESKTOP_ASSET_PATHS,REQUIRED_SEEDS,desktopGeographyCacheRoot,findVerifiedGeographyCache,provisionDesktopGeographyCache} from "../scripts/erafield-desktop-assets.mjs";
import {geographyPartNames,packGeographyParts,restoreGeographyParts} from "../scripts/erafield-geography-transfer.mjs";
import {selectDesktopGeography} from "../electron/erafieldDesktopGeography.mjs";
const sha=b=>createHash("sha256").update(b).digest("hex");
function fixture(t){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"ef-geography-cache-")));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const file=(base,p,b)=>{const f=path.join(base,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b);return {path:p,bytes:b.length,sha256:sha(b)};};
 const beta=profile.connectedAppDataForChannel(root,"beta"),stable=profile.connectedAppDataForChannel(root,"stable");
 fs.mkdirSync(beta);fs.mkdirSync(stable);
 const bp=profile.ensureOwnedProfile(beta),sp=profile.ensureOwnedProfile(stable),cacheRoot=desktopGeographyCacheRoot(root),appRoot=path.join(root,"app");
 const rows=DESKTOP_ASSET_PATHS.map(p=>file(bp.root,p,Buffer.from("synthetic geography "+p)));
 const manifestBytes=Buffer.from(JSON.stringify({assets:rows}));
 const seeds=Object.fromEntries(REQUIRED_SEEDS.map(p=>[p,file(appRoot,p,Buffer.from("synthetic seed "+p)).sha256]));
 file(appRoot,"scripts/map-assets.json",manifestBytes);
 file(appRoot,"electron/erafield-desktop-geography.json",Buffer.from(JSON.stringify({status:"approved-private-desktop",reviewedBy:"synthetic fixture only",geographyEvidence:"synthetic fixture only",manifestSha256:sha(manifestBytes),seedSha256:seeds})));
 const provision=extra=>provisionDesktopGeographyCache({sourceRoot:bp.root,cacheRoot,manifestBytes,...extra});
 return {root,bp,sp,cacheRoot,appRoot,rows,manifestBytes,file,provision};
}
test("beta keeps historic connected profile; stable has distinct saves, session and assets",t=>{
 const f=fixture(t);
 assert.equal(f.bp.root,path.join(f.root,"erafield-connected-alpha-data","erafield-private-desktop"));
 assert.equal(f.sp.root,path.join(f.root,"erafield-connected-stable-data","erafield-private-desktop"));
 f.file(f.bp.data,"games/synthetic-save",Buffer.from("beta save"));
 assert.equal(fs.existsSync(path.join(f.sp.data,"games","synthetic-save")),false);
 assert.notEqual(f.bp.session,f.sp.session);
 assert.throws(()=>profile.connectedAppDataForChannel(f.root,"unknown"),/Invalid connected profile channel/);
});
test("local provisioning copies only pinned geography, reuses exact cache without source, preserves profile",async t=>{
 const f=fixture(t);const sentinel=f.file(f.bp.data,"games/synthetic-save",Buffer.from("keep campaign"));
 const first=await f.provision();assert.equal(first.reused,false);assert.equal(first.assets.length,8);
 assert.equal(first.root,path.join(f.cacheRoot,sha(f.manifestBytes)));
 assert.equal(fs.existsSync(path.join(first.root,"server/data/games/synthetic-save")),false);
 const second=await f.provision({sourceRoot:path.join(f.root,"missing-source")});assert.equal(second.reused,true);assert.equal(second.root,first.root);
 for(const r of f.rows)assert.equal(sha(fs.readFileSync(path.join(f.bp.root,r.path))),r.sha256);
 assert.equal(sha(fs.readFileSync(path.join(f.bp.data,sentinel.path))),sentinel.sha256);
 assert.equal(fs.readdirSync(f.cacheRoot).filter(n=>n.startsWith("pending-")).length,0);
});
test("both channels select exact cache only after existing geography admission checks",async t=>{
 const f=fixture(t);const fallback=await selectDesktopGeography({appRoot:f.appRoot,profileRoot:f.bp.root,cacheRoot:f.cacheRoot});
 assert.equal(fallback.root,f.bp.root);assert.equal(fallback.shared,false);
 await assert.rejects(selectDesktopGeography({appRoot:f.appRoot,profileRoot:f.sp.root,cacheRoot:f.cacheRoot}));
 const cache=await f.provision();
 for(const p of [f.bp,f.sp]){
  const selected=await selectDesktopGeography({appRoot:f.appRoot,profileRoot:p.root,cacheRoot:f.cacheRoot});
  assert.equal(selected.root,cache.root);assert.equal(selected.shared,true);
 }
 fs.writeFileSync(path.join(f.appRoot,REQUIRED_SEEDS[0]),"modified seed");
 await assert.rejects(selectDesktopGeography({appRoot:f.appRoot,profileRoot:f.bp.root,cacheRoot:f.cacheRoot}),/seed hash mismatch/);
});
test("corrupt existing cache refuses fallback even when legacy geography remains valid",async t=>{
 const f=fixture(t),cache=await f.provision();fs.writeFileSync(path.join(cache.root,f.rows[0].path),"bad");
 await assert.rejects(f.provision(),/asset size mismatch|asset hash mismatch/);
 await assert.rejects(selectDesktopGeography({appRoot:f.appRoot,profileRoot:f.bp.root,cacheRoot:f.cacheRoot}),/asset size mismatch|asset hash mismatch/);
});
test("extra leaves and directory links cannot become public cache content",async t=>{
 const f=fixture(t),cache=await f.provision();const bad=path.join(cache.root,"public","assets","extra.txt");
 fs.writeFileSync(bad,"not permitted");await assert.rejects(findVerifiedGeographyCache({cacheRoot:f.cacheRoot,manifestBytes:f.manifestBytes}),/Unexpected cache leaf/);
 fs.unlinkSync(bad);const external=path.join(f.root,"external");fs.mkdirSync(external);
 fs.symlinkSync(external,path.join(cache.root,"public","assets","linked"),process.platform==="win32"?"junction":"dir");
 await assert.rejects(findVerifiedGeographyCache({cacheRoot:f.cacheRoot,manifestBytes:f.manifestBytes}),/Linked cached geography/);
});
test("changed manifest gets independent version while earlier cache remains byte-identical",async t=>{
 const f=fixture(t),old=await f.provision(),changed=Buffer.from("updated geography");
 const rows=f.rows.map(r=>r.path===DESKTOP_ASSET_PATHS[0]?f.file(f.bp.root,r.path,changed):r);
 const bytes=Buffer.from(JSON.stringify({assets:rows}));
 const next=await f.provision({manifestBytes:bytes});assert.notEqual(old.root,next.root);
 assert.equal(sha(fs.readFileSync(path.join(old.root,rows[0].path))),f.rows[0].sha256);
 assert.equal(sha(fs.readFileSync(path.join(next.root,rows[0].path))),sha(changed));
});
test("invalid source and unowned cache are rejected without overwriting existing bytes",async t=>{
 const f=fixture(t);fs.writeFileSync(path.join(f.bp.root,f.rows[0].path),"bad");
 await assert.rejects(f.provision(),/asset size mismatch|asset hash mismatch/);assert.equal(fs.existsSync(f.cacheRoot),false);
 fs.mkdirSync(f.cacheRoot);fs.writeFileSync(path.join(f.cacheRoot,"sentinel"),"foreign");
 await assert.rejects(f.provision());assert.equal(fs.readFileSync(path.join(f.cacheRoot,"sentinel"),"utf8"),"foreign");
});
test("profile startup clears inherited stock override before server imports",t=>{
 const f=fixture(t),env={OH_ERAFIELD_STOCK_REGIONS_PATH:"foreign"};
 const app={isReady:()=>false,getPath:()=>path.dirname(f.bp.root),setName(){},setPath(){},setAppUserModelId(){}};
 profile.prepareDesktopProfile(app,{env,platform:"win32"});
 assert.equal(Object.hasOwn(env,"OH_ERAFIELD_STOCK_REGIONS_PATH"),false);
 assert.equal(env.OH_ASSETS_DIR,f.bp.assets);
});

test("release-sized transfer deduplicates equal content and restores into a shared cache",async t=>{
 const f=fixture(t);
 const same=fs.readFileSync(path.join(f.bp.root,f.rows[0].path));
 const rows=f.rows.map((r,i)=>i===1?f.file(f.bp.root,r.path,same):r),manifestBytes=Buffer.from(JSON.stringify({assets:rows}));
 const partsRoot=path.join(f.root,"parts"),partBytes=16;
 const index=await packGeographyParts({sourceRoot:f.bp.root,manifestBytes,outputRoot:partsRoot,partBytes});
 assert.equal(index.objects.length,7);
 assert.deepEqual(index.objects.flatMap(o=>o.parts.map(p=>p.name)),geographyPartNames(manifestBytes,partBytes));
 assert.ok(index.objects.every(o=>o.parts.every(p=>p.bytes<=partBytes)));
 const restored=await restoreGeographyParts({cacheRoot:f.cacheRoot,partsRoot,manifestBytes,partBytes});
 assert.equal(restored.reused,false);assert.equal(restored.assets.length,8);
 for(const r of rows)assert.equal(sha(fs.readFileSync(path.join(restored.root,r.path))),r.sha256);
 assert.equal((await restoreGeographyParts({cacheRoot:f.cacheRoot,partsRoot:path.join(f.root,"missing"),manifestBytes,partBytes})).reused,true);
});
test("transfer rejects missing, additional, tampered and mislabeled parts",async t=>{
 const f=fixture(t),partsRoot=path.join(f.root,"parts"),partBytes=16;
 const index=await packGeographyParts({sourceRoot:f.bp.root,manifestBytes:f.manifestBytes,outputRoot:partsRoot,partBytes});
 const restore=()=>restoreGeographyParts({cacheRoot:f.cacheRoot,partsRoot,manifestBytes:f.manifestBytes,partBytes});
 const part=index.objects[0].parts[0],file=path.join(partsRoot,part.name),original=fs.readFileSync(file);
 fs.writeFileSync(path.join(partsRoot,"unexpected"),"foreign");
 await assert.rejects(restore(),/Unexpected or missing/);fs.unlinkSync(path.join(partsRoot,"unexpected"));
 fs.unlinkSync(file);await assert.rejects(restore());fs.writeFileSync(file,original);
 const indexFile=path.join(partsRoot,"geography-parts.json");
 const bad=structuredClone(index);bad.objects[0].parts[0].name="../foreign";
 fs.writeFileSync(indexFile,JSON.stringify(bad));await assert.rejects(restore(),/Invalid geography part pin/);
 fs.writeFileSync(indexFile,JSON.stringify(index));const corrupt=Buffer.from(original);corrupt[0]^=1;fs.writeFileSync(file,corrupt);
 await assert.rejects(restore(),/Geography provisioning failed/);assert.equal(await findVerifiedGeographyCache({cacheRoot:f.cacheRoot,manifestBytes:f.manifestBytes}),null);
 // Even a forged chunk digest cannot alter the accepted whole-file pin.
 const forged=structuredClone(index);forged.objects[0].parts[0].sha256=sha(corrupt);fs.writeFileSync(indexFile,JSON.stringify(forged));
 await assert.rejects(restore(),/Geography provisioning failed/);assert.equal(await findVerifiedGeographyCache({cacheRoot:f.cacheRoot,manifestBytes:f.manifestBytes}),null);
 assert.ok(fs.readdirSync(f.cacheRoot).some(n=>n.startsWith("pending-")));
 fs.writeFileSync(file,original);fs.writeFileSync(indexFile,JSON.stringify(index));
 assert.equal((await restore()).assets.length,8);
});
test("fixed 1 GiB part identity handles the actual >2 GiB geography case without allocating it",()=>{
 const rows=DESKTOP_ASSET_PATHS.map((p,i)=>({path:p,bytes:i===0?2959601700:100,sha256:sha(Buffer.from(p))}));
 const names=geographyPartNames(Buffer.from(JSON.stringify({assets:rows})));
 assert.equal(names.length,10);
 assert.equal(names.filter(n=>n.includes(rows[0].sha256)).length,3);
 assert.throws(()=>geographyPartNames(Buffer.from(JSON.stringify({assets:rows})),1),/part count exceeds bound/);
});
