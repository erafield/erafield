import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
import {parseGameVersion} from "../src/runtime/erafieldVersion.js";
import {stampPrivateRendererHtml} from "../electron/erafieldRendererIdentity.mjs";
import {verifyReleaseDelivery,prepareReleaseDelivery,readReleaseExpectation} from "../scripts/erafield-release-delivery.mjs";
const sha=b=>createHash("sha256").update(b).digest("hex");
const enc=o=>Buffer.from(JSON.stringify(o));
const fixtureKeys=generateKeyPairSync("ed25519"); // Ephemeral test authority only.
const publicKey=fixtureKeys.publicKey.export({format:"pem",type:"spki"});
const expectedKeySha256=sha(fixtureKeys.publicKey.export({format:"der",type:"spki"}));
function fixture(t,channel="beta"){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"ef-delivery-"));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const bundleRoot=path.join(root,"bundle"),gameVersion=channel==="stable"?"0.1.0":"0.1.0-alpha.1",sourceCommit="a".repeat(40),expected={channel,gameVersion,sourceCommit};
 const identity=platform=>({schemaVersion:1,...parseGameVersion(gameVersion),platform,build:"123",sourceState:"clean",sourceCommit,baseCommit:sourceCommit});
 const put=(root,p,b)=>{const file=path.join(root,p);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,b);return {path:p,bytes:b.length,sha256:sha(b)};};
 const exe=Buffer.alloc(64);exe.write("MZ");
 const installer=put(path.join(bundleRoot,"desktop"),"erafield-"+channel+"-"+gameVersion+"-setup.exe",exe);
 const landingBytes=Buffer.from("<!doctype html><html><head></head><body>erafield</body></html>");
 const site=path.join(bundleRoot,"site");
 const web=channel==="stable"?{identity:identity("web"),files:[
  put(site,"index.html",landingBytes),
  put(site,"play/assets/erafield-build.json",enc(identity("web"))),
  put(site,"play/index.html",Buffer.from(stampPrivateRendererHtml("<html><head></head><body>Game fixture</body></html>","web",gameVersion)))
 ]}:null;
 const m={schema:"erafield-release-delivery/1",...expected,desktop:{identity:identity("desktop"),installer},web,evidence:{runtimeSha256:"b".repeat(64),packagingSha256:"c".repeat(64),geographyRightsSha256:"d".repeat(64),installerSignatureSha256:"e".repeat(64),webAcceptanceSha256:channel==="stable"?"f".repeat(64):null}};
 const options=()=>{const manifestBytes=enc(m);return {bundleRoot,manifestBytes,signature:sign(null,manifestBytes,fixtureKeys.privateKey),publicKey,expectedKeySha256,expected,landingBytes};};
 function webFile(p,b){m.web.files=m.web.files.filter(r=>r.path!==p).concat(put(site,p,b)).sort((a,b)=>a.path<b.path?-1:1);}
 return {root,m,options,site,webFile,exe,bundleRoot};
}
test("beta delivers ordinary GitHub prerelease assets, no stable web or publication",async t=>{
 const f=fixture(t),output=path.join(f.root,"delivery");
 const r=await prepareReleaseDelivery(f.options(),output);
 assert.equal(r.tag,"v0.1.0-alpha.1");assert.equal(r.prerelease,true);assert.equal(r.target,"a".repeat(40));assert.equal(r.site,null);assert.equal(r.published,false);assert.equal(r.deployed,false);
 assert.deepEqual(fs.readFileSync(path.join(output,"release-assets",f.m.desktop.installer.path)),f.exe);
 assert.deepEqual(fs.readdirSync(path.join(output,"release-assets")).sort(),r.assets.slice().sort());
 await assert.rejects(prepareReleaseDelivery(f.options(),output),/Fresh absolute/);
});
test("stable stages exact complete landing and /play tree, same source and version",async t=>{
 const f=fixture(t,"stable");f.webFile("logo.png",Buffer.from("logo"));f.webFile("play/logo.png",Buffer.from("logo"));
 const r=await prepareReleaseDelivery(f.options(),path.join(f.root,"delivery"));
 assert.equal(r.tag,"v0.1.0");assert.equal(r.prerelease,false);assert.equal(r.webRoute,"/play/");assert.equal(r.site,"site");assert.equal(r.deployed,false);
 assert.deepEqual(fs.readFileSync(path.join(f.root,"delivery/site/index.html")),f.options().landingBytes);
 assert.deepEqual(fs.readFileSync(path.join(f.root,"delivery/site/play/index.html")),fs.readFileSync(path.join(f.site,"play/index.html")));
});
test("rejects replaced key, altered signed bytes, and unsigned manifest",async t=>{
 const f=fixture(t);const opt=f.options(),other=generateKeyPairSync("ed25519");
 await assert.rejects(verifyReleaseDelivery({...opt,publicKey:other.publicKey.export({format:"pem",type:"spki"})}),/authority mismatch/);
 await assert.rejects(verifyReleaseDelivery({...opt,manifestBytes:Buffer.concat([opt.manifestBytes,Buffer.from(" ")])}),/Invalid release signature/);
 await assert.rejects(verifyReleaseDelivery({...opt,signature:Buffer.alloc(0)}),/Invalid release signature/);
});
test("rejects development versions and cross-channel or unclean identities",async t=>{
 const f=fixture(t);
 await assert.rejects(verifyReleaseDelivery({...f.options(),expected:{...f.options().expected,gameVersion:"0.1.0-alpha.0"}}),/Invalid release expectation/);
 await assert.rejects(verifyReleaseDelivery({...f.options(),expected:{...f.options().expected,channel:"stable"}}),/Invalid release expectation/);
 f.m.desktop.identity.sourceState="modified";f.m.desktop.identity.sourceCommit=null;
 await assert.rejects(verifyReleaseDelivery(f.options()),/Build identity mismatch/);
});
test("rejects wrong source and absent acceptance references even if signed",async t=>{
 const f=fixture(t);f.m.sourceCommit="b".repeat(40);
 await assert.rejects(verifyReleaseDelivery(f.options()),/manifest identity mismatch/);
 f.m.sourceCommit="a".repeat(40);f.m.evidence.geographyRightsSha256=null;
 await assert.rejects(verifyReleaseDelivery(f.options()),/Missing acceptance reference/);
});
test("rejects altered installer, extra files and wrong asset names",async t=>{
 const f=fixture(t),d=path.join(f.bundleRoot,"desktop"),p=path.join(d,f.m.desktop.installer.path);
 fs.writeFileSync(p,Buffer.alloc(64));
 await assert.rejects(verifyReleaseDelivery(f.options()),/Hash mismatch/);
 fs.writeFileSync(p,f.exe);fs.writeFileSync(path.join(d,"extra.exe"),f.exe);
 await assert.rejects(verifyReleaseDelivery(f.options()),/Unexpected or missing/);
 fs.unlinkSync(path.join(d,"extra.exe"));f.m.desktop.installer.path="other.exe";
 await assert.rejects(verifyReleaseDelivery(f.options()),/Invalid installer asset/);
});
test("beta refuses web delivery; stable requires web",async t=>{
 const f=fixture(t);f.m.web={};await assert.rejects(verifyReleaseDelivery(f.options()),/Beta must not/);
 const s=fixture(t,"stable");s.m.web=null;await assert.rejects(verifyReleaseDelivery(s.options()),/Missing stable web/);
});
test("stable refuses mismatched renderer version, commit, or landing",async t=>{
 const f=fixture(t,"stable");const raw={...f.m.web.identity,sourceCommit:"b".repeat(40),baseCommit:"b".repeat(40)};
 f.webFile("play/assets/erafield-build.json",enc(raw));
 await assert.rejects(verifyReleaseDelivery(f.options()),/Build identity mismatch/);
 f.webFile("play/assets/erafield-build.json",enc(f.m.web.identity));
 await assert.rejects(verifyReleaseDelivery({...f.options(),landingBytes:Buffer.from("different")}),/Landing page differs/);
 f.webFile("play/index.html",Buffer.from(stampPrivateRendererHtml("<html><head></head></html>","web","0.1.1")));
 await assert.rejects(verifyReleaseDelivery(f.options()),/Compiled game version/);
});
test("stable refuses local preview, deployment code, credentials and mismatched aliases",async t=>{
 const f=fixture(t,"stable");
 const original=fs.readFileSync(path.join(f.site,"play/index.html"));
 f.webFile("play/index.html",Buffer.from(original.toString().replace("<head>",'<head><meta name="robots" content="noindex,nofollow">')));
 await assert.rejects(verifyReleaseDelivery(f.options()),/Local preview/);
 f.webFile("play/index.html",original);
 for(const p of ["play/_worker.js","play/credentials/key.pem","play/functions/handler.js"]){
  f.webFile(p,Buffer.from("fixture"));await assert.rejects(verifyReleaseDelivery(f.options()),/Disallowed web delivery path/);
  fs.unlinkSync(path.join(f.site,p));f.m.web.files=f.m.web.files.filter(r=>r.path!==p);
 }
 f.webFile("logo.png",Buffer.from("one"));f.webFile("play/logo.png",Buffer.from("two"));
 await assert.rejects(verifyReleaseDelivery(f.options()),/Static alias mismatch/);
});
test("inventory rejects traversal, Windows aliases, duplicates, and oversized file claims",async t=>{
 const f=fixture(t,"stable");const original=f.m.web.files.slice();
 for(const [p,bytes] of [["play/../secret",1],["play/CON.txt",1],["play/huge.bin",26*1024*1024]]){
  f.m.web.files=original.concat({path:p,bytes,sha256:"a".repeat(64)}).sort((a,b)=>a.path<b.path?-1:1);
  await assert.rejects(verifyReleaseDelivery(f.options()),/Invalid inventory row|Disallowed web delivery path/);
 }
 f.m.web.files=original.concat(original[0]).sort((a,b)=>a.path<b.path?-1:1);
 await assert.rejects(verifyReleaseDelivery(f.options()),/Duplicate/);
});
test("native filesystem link and hidden preview marker are rejected",async t=>{
 const f=fixture(t,"stable");
 fs.writeFileSync(path.join(f.site,".local-preview-ready"),"local only");
 await assert.rejects(verifyReleaseDelivery(f.options()),/Unsafe input path/);
 fs.unlinkSync(path.join(f.site,".local-preview-ready"));
 const p=path.join(f.site,"play/index.html"),other=path.join(f.root,"outside.html");fs.renameSync(p,other);fs.linkSync(other,p);
 await assert.rejects(verifyReleaseDelivery(f.options()),/Non-regular input/);
});
test("release expectation cannot turn an ordinary checkout or non-repository into a release",t=>{
 const f=fixture(t);
 fs.writeFileSync(path.join(f.root,"package.json"),JSON.stringify({name:"erafield",private:true,version:"0.1.0-alpha.0"}));
 fs.writeFileSync(path.join(f.root,"package-lock.json"),JSON.stringify({name:"erafield",version:"0.1.0-alpha.0",packages:{"":{name:"erafield",version:"0.1.0-alpha.0"}}}));
 assert.throws(()=>readReleaseExpectation({root:f.root,channel:"beta",reviewedCommit:"a".repeat(40)}),/exact clean reviewed source/);
});
