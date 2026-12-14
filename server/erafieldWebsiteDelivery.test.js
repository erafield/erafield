import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
import {execFileSync} from "node:child_process";
import {stampPrivateRendererHtml} from "../electron/erafieldRendererIdentity.mjs";
import {selectWebRelease,verifyReleaseMetadata,packStableWebsite,stageWebsiteDeployment,checkWebsiteDeployment,verifyLiveWebsite} from "../scripts/erafield-website-delivery.mjs";
const sha=b=>createHash("sha256").update(b).digest("hex"),enc=x=>Buffer.from(JSON.stringify(x));
const {publicKey,privateKey}=generateKeyPairSync("ed25519"); // Ephemeral test key only.
const old="a".repeat(40),next="b".repeat(40),version="0.1.0",identity={schemaVersion:1,gameVersion:version,channel:"stable",stage:"stable",platform:"web",build:"123",sourceState:"clean",sourceCommit:old,baseCommit:old};
const expected={channel:"stable",gameVersion:version,sourceCommit:old};
function fixture(t){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"ef-web-delivery-")));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const site=path.join(root,"site"),archives=path.join(root,"archives"),output=path.join(root,"out");
 const landing=Buffer.from("<!doctype html><html><head></head><body>Old landing</body></html>"),newLanding=Buffer.from("<!doctype html><html><head></head><body>New landing</body></html>");
 function file(p,b){const f=path.join(site,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b);return {path:p,bytes:b.length,sha256:sha(b)};}
 const cover=Buffer.from("artwork"),files=[file("index.html",landing),file("logo.png",cover),file("play/assets/erafield-build.json",enc(identity)),file("play/assets/game.js",Buffer.from("export const game=1;")),file("play/index.html",Buffer.from(stampPrivateRendererHtml("<html><head></head><body>Stable game</body></html>","web",version))),file("play/logo.png",cover)];
 const m={schema:"erafield-release-delivery/1",...expected,desktop:{identity:{...identity,platform:"desktop"},installer:{path:"erafield-stable-0.1.0-setup.exe",bytes:64,sha256:"c".repeat(64)}},web:{identity:{...identity},files},evidence:{runtimeSha256:"b".repeat(64),packagingSha256:"c".repeat(64),geographyRightsSha256:"d".repeat(64),installerSignatureSha256:"e".repeat(64),webAcceptanceSha256:"f".repeat(64)}};
 const options=()=>{const manifestBytes=enc(m);return {manifestBytes,signature:sign(null,manifestBytes,privateKey),publicKey:publicKey.export({format:"pem",type:"spki"}),expectedKeySha256:sha(publicKey.export({format:"der",type:"spki"})),expected};};
 const pack=()=>packStableWebsite({site,assets:archives,manifestOptions:options(),landingBytes:landing});
 const stage=(extra={})=>stageWebsiteDeployment({mode:"website-update",archives,output,manifestOptions:options(),releaseLanding:landing,reviewedLanding:newLanding,reviewedCommit:next,liveIdentity:identity,...extra});
 return {root,site,archives,output,landing,newLanding,m,pack,stage,options};
}
test("website-only update derives its exact game from the live stable compiler identity",()=>{
 const picked=selectWebRelease({mode:"website-update",reviewedCommit:next,liveIdentity:identity});
 assert.equal(picked.sourceCommit,old);assert.equal(picked.gameVersion,version);assert.deepEqual(picked.liveIdentity,identity);
 assert.throws(()=>selectWebRelease({mode:"website-update",reviewedCommit:next,liveIdentity:null}),/stable web identity/);
 assert.throws(()=>selectWebRelease({mode:"website-update",reviewedCommit:next,liveIdentity:identity,releaseCommit:old}),/not an arbitrary tag/);
 assert.throws(()=>selectWebRelease({mode:"website-update",reviewedCommit:next,liveIdentity:{...identity,platform:"desktop"}}),/stable web identity/);
});
test("stable release selection and GitHub release metadata require exact normal release tag/commit",()=>{
 const e=selectWebRelease({mode:"stable-release",reviewedCommit:next,releaseCommit:old,releaseVersion:version});
 assert.deepEqual(e,expected);
 assert.throws(()=>selectWebRelease({mode:"stable-release",reviewedCommit:next,releaseCommit:old,releaseVersion:"0.1.0-beta.1"}),/Invalid stable release/);
 const release={tagName:"v0.1.0",isDraft:false,isPrerelease:false};
 verifyReleaseMetadata({release,tagCommit:old,expected:e});
 for(const r of [{...release,isDraft:true},{...release,isPrerelease:true},{...release,tagName:"v0.2.0"}])assert.throws(()=>verifyReleaseMetadata({release:r,tagCommit:old,expected:e}),/identity mismatch/);
 assert.throws(()=>verifyReleaseMetadata({release,tagCommit:next,expected:e}),/identity mismatch/);
});
test("actual ZIP roundtrip retains every released game and alias byte while replacing only landing",async t=>{
 const f=fixture(t);
 assert.deepEqual(await f.pack(),["erafield-web-site-0001.zip"]);
 const r=await f.stage();
 assert.equal(r.gameCommit,old);assert.equal(r.reviewedCommit,next);assert.equal(r.deployed,false);
 assert.deepEqual(fs.readFileSync(path.join(f.output,"site/index.html")),f.newLanding);
 for(const row of f.m.web.files.filter(r=>r.path!=="index.html"))assert.equal(sha(fs.readFileSync(path.join(f.output,"site",row.path))),row.sha256);
 await checkWebsiteDeployment(f.output,"website-update",identity);
 assert.equal(verifyLiveWebsite(f.output,identity,f.newLanding).gameVersion,version);
 assert.throws(()=>verifyLiveWebsite(f.output,identity,f.landing),/Live landing page mismatch/);
 await assert.rejects(checkWebsiteDeployment(f.output,"website-update",{...identity,build:"456"}),/Live game changed/);
 fs.writeFileSync(path.join(f.output,"site/play/assets/game.js"),"tampered");
 await assert.rejects(checkWebsiteDeployment(f.output,"website-update",identity),/Size mismatch|Hash mismatch/);
});
test("stable delivery uses exact release landing and revision and cannot overwrite existing output",async t=>{
 const f=fixture(t);await f.pack();
 const r=await f.stage({mode:"stable-release",reviewedCommit:old,reviewedLanding:f.landing,liveIdentity:null});
 assert.equal(r.gameCommit,r.reviewedCommit);assert.equal(r.landingSha256,sha(f.landing));await checkWebsiteDeployment(f.output,"stable-release",null);
 await assert.rejects(f.stage({mode:"stable-release",reviewedCommit:old,reviewedLanding:f.landing}),/Fresh deployment/);
 const g=fixture(t);await g.pack();
 await assert.rejects(g.stage({mode:"stable-release"}),/exact released landing revision/);
});
test("website update rejects missing or mismatched live identity before extraction",async t=>{
 const f=fixture(t);await f.pack();
 await assert.rejects(f.stage({liveIdentity:{...identity,build:"456"}}),/Live game does not match/);
 assert.equal(fs.existsSync(f.output),false);
});
test("site archive rejects unexpected asset, traversal, missing member and corrupt bytes",async t=>{
 const python=process.platform==="win32"?"python":"python3";
 const f=fixture(t);await f.pack();fs.writeFileSync(path.join(f.archives,"extra.zip"),"bad");
 await assert.rejects(f.stage(),/Unexpected\/missing archive assets/);
 const g=fixture(t);await g.pack();const zip=path.join(g.archives,"erafield-web-site-0001.zip");
 execFileSync(python,["-c","import sys,zipfile; z=zipfile.ZipFile(sys.argv[1],'a'); z.writestr('../outside','bad'); z.close()",zip]);
 await assert.rejects(g.stage(),/Archive member inventory mismatch/);assert.equal(fs.existsSync(path.join(g.output,"outside")),false);
 const k=fixture(t);await k.pack();fs.writeFileSync(path.join(k.archives,"erafield-web-site-0001.zip"),"not a zip");
 await assert.rejects(k.stage(),/Web archive unpack refused/);
});
test("bad signed bytes and case-colliding directory inventory refuse archive packing",async t=>{
 const f=fixture(t);
 await assert.rejects(packStableWebsite({site:f.site,assets:f.archives,manifestOptions:{...f.options(),signature:Buffer.alloc(64)},landingBytes:f.landing}),/Invalid release signature/);
 assert.equal(fs.existsSync(f.archives),false);
 f.m.web.files.push({path:"play/Assets/extra.js",bytes:1,sha256:"a".repeat(64)});f.m.web.files.sort((a,b)=>a.path<b.path?-1:1);
 await assert.rejects(f.pack(),/Case-colliding directory/);
});
test("archive worker independently refuses same-name corrupt content and symbolic ZIP entries",async t=>{
 const python=process.platform==="win32"?"python":"python3";
 for(const variant of ["wrong","link"]){
  const f=fixture(t);await f.pack();const zip=path.join(f.archives,"erafield-web-site-0001.zip");
  const code="import sys,zipfile,stat; p=sys.argv[1]; z=zipfile.ZipFile(p); items=[(i,z.read(i)) for i in z.infolist()]; z.close(); z=zipfile.ZipFile(p,'w');\nfor i,b in items:\n if i.filename=='play/assets/game.js':\n  if sys.argv[2]=='link': i.external_attr=(stat.S_IFLNK|0o777)<<16\n  else: b=b'X'*len(b)\n z.writestr(i,b)\nz.close()";
  execFileSync(python,["-c",code,zip,variant]);
  await assert.rejects(f.stage(),/Signed web file mismatch|Invalid ZIP member/);
 }
});

test("archive partitioning stays deterministic and below the normal release asset limit",()=>{
 const python=process.platform==="win32"?"python":"python3";
 const worker=new URL("../scripts/erafield-web-release-archives.py",import.meta.url);
 const code="import runpy,sys,json; m=runpy.run_path(sys.argv[1]); rows=[{'path':f'play/assets/{i:04}.bin','bytes':25*1024**2,'sha256':'a'*64} for i in range(83)]; rows=m['inventory'](rows); print(json.dumps([(n,len(p),sum(r['bytes'] for r in p)) for n,p in m['parts'](rows)]))";
 const workerPath=process.platform==="win32"?decodeURIComponent(worker.pathname.slice(1)):decodeURIComponent(worker.pathname);
 const result=JSON.parse(execFileSync(python,["-B","-c",code,workerPath],{encoding:"utf8"}));
 assert.deepEqual(result.map(([n,count])=>[n,count]),[["erafield-web-site-0001.zip",40],["erafield-web-site-0002.zip",40],["erafield-web-site-0003.zip",3]]);
 assert.ok(result.every(x=>x[2]<=1024**3));
});
