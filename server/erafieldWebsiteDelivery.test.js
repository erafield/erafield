import {stableTestRoot} from "../scripts/stable/release-test-root.mjs";
import {readGameVersion} from "../scripts/erafield-version.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
import {execFileSync} from "node:child_process";
import {stampPrivateRendererHtml} from "../electron/erafieldRendererIdentity.mjs";
import {checkSourceOffer,sourceOffer} from "../scripts/erafield-web-release.mjs";
import {prepareWebCandidate,selectWebRelease,verifyReleaseMetadata,packStableWebsite,stageWebsiteDeployment,checkWebsiteDeployment,verifyLiveWebsite} from "../scripts/erafield-website-delivery.mjs";
const sha=b=>createHash("sha256").update(b).digest("hex"),enc=x=>Buffer.from(JSON.stringify(x));
const {publicKey,privateKey}=generateKeyPairSync("ed25519"); // Ephemeral test key only.

const source=p=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");

test("the homepage offers the installer picker with a release fallback, play and community links",()=>{
 const page=source("erafield-site/index.html");
 const links=html=>[...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map(m=>m[1]);
 const header=links(page.match(/<header\b[^>]*>([\s\S]+?)<\/header>/)?.[1]??"");
 const community=links(page.match(/<section\b[^>]*id="community"[^>]*>([\s\S]+?)<\/section>/)?.[1]??"");
 const all=links(page);
 for(const href of ["/play","https://github.com/erafield/erafield/releases"]){
  assert.ok(header.includes(href),href);
  assert.equal(all.filter(link=>link===href).length,3,href);
 }
 for(const href of ["https://discord.com/invite/fwAy3sdKQy","https://old.reddit.com/r/erafield/"]){
  assert.ok(header.includes(href)&&community.includes(href),href);
 }
 checkSourceOffer(page,sourceOffer(old),old);
});

test("the separate desktop picker exposes all stable and beta installers and the exact map set",t=>{
 const {gameVersion:version,channel:erafieldChannel}=readGameVersion(stableTestRoot(t));
 assert.equal(erafieldChannel,"stable");
 const page=source("erafield-site/index.html");
 const dialog=page.match(/<dialog [^>]*id="downloads"[^>]*>([\s\S]+?)<\/dialog>/)?.[1];
 assert.ok(dialog);
 assert.equal((page.match(/<a [^>]*aria-controls="downloads"/g)??[]).length,3);
 assert.equal((dialog.match(/Windows installer<span>x64 &middot; \.exe/g)??[]).length,2);
 assert.equal((dialog.match(/macOS installer<span>Apple silicon &middot; \.command/g)??[]).length,2);
 assert.equal((dialog.match(/Linux installer<span>x64 &middot; \.run/g)??[]).length,2);
 assert.ok(dialog.includes('<section id="beta-install">'));
 assert.ok(!page.includes("/releases/latest"));
 const parts=new Set();
 for(const {bytes,sha256} of JSON.parse(source("scripts/map-assets.json")).assets){
  for(let i=0;i*1073741824<bytes;i++)parts.add("erafield-geo-"+sha256+"-"+String(i).padStart(4,"0")+".part");
 }
 assert.equal(parts.size,9);
 const base="https://github.com/erafield/erafield/releases";
 const beta=dialog.match(/<h3>Beta (\d+\.\d+\.\d+)<\/h3>/)?.[1];
 assert.ok(beta,"Expected the published beta version in the download heading");
 const expected=[
  ...["exe","command","run"].map(ext=>base+"/download/v"+version+"/erafield-stable-"+version+"-setup."+ext),
  ...[...parts].map(p=>base+"/download/beta-v0.2.3/"+p),
  ...["exe","command","run"].map(ext=>base+"/download/beta-v"+beta+"/erafield-beta-"+beta+"-setup."+ext),
  base+"/tag/v"+version,base+"/tag/beta-v"+beta
 ];
 assert.deepEqual([...dialog.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map(m=>m[1]).sort(),expected.sort());
});
const old="a".repeat(40),next="b".repeat(40),version="0.1.0",identity={schemaVersion:1,gameVersion:version,channel:"stable",stage:"stable",platform:"web",build:"123",sourceState:"clean",sourceCommit:old,baseCommit:old};
const expected={channel:"stable",gameVersion:version,sourceCommit:old};
function fixture(t){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"ef-web-delivery-")));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const site=path.join(root,"site"),archives=path.join(root,"archives"),output=path.join(root,"out");
 const page=name=>Buffer.from('<!doctype html><html><head></head><body>'+name+' landing<a href="https://github.com/erafield/erafield">Source code</a></body></html>');
 const landing=page("Old"),newLanding=page("New");
 function file(p,b){const f=path.join(site,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b);return {path:p,bytes:b.length,sha256:sha(b)};}
 const cover=Buffer.from("artwork"),files=[file("index.html",landing),file("logo.png",cover),file("play/assets/erafield-build.json",enc(identity)),file("play/assets/game.js",Buffer.from("export const game=1;")),file("play/index.html",Buffer.from(stampPrivateRendererHtml("<html><head>"+sourceOffer(old)+"</head><body>Stable game</body></html>","web",version))),file("play/logo.png",cover)];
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
test("the release inventory and later landing edits retain the matching source offer",async t=>{
 const f=fixture(t);
 assert.throws(()=>checkSourceOffer(f.landing,sourceOffer(next),old),/reviewed release/);
 assert.throws(()=>checkSourceOffer(f.landing,"",old),/source link/);
 assert.throws(()=>sourceOffer("main"),/source revision/);
 await f.pack();
 await assert.rejects(f.stage({reviewedLanding:Buffer.from("<html>no links</html>")}),/Landing page/);
});
test("a website update stages the current homepage and preserves every archived game and alias byte",async t=>{
 const f=fixture(t);
 assert.deepEqual(await f.pack(),["erafield-web-site-0001.zip"]);
 const reviewedLanding=fs.readFileSync(new URL("../erafield-site/index.html",import.meta.url));
 const r=await f.stage({reviewedLanding});
 assert.equal(r.gameCommit,old);assert.equal(r.reviewedCommit,next);assert.equal(r.deployed,false);
 assert.deepEqual(fs.readFileSync(path.join(f.output,"site/index.html")),reviewedLanding);
 for(const row of f.m.web.files.filter(r=>r.path!=="index.html"))assert.equal(sha(fs.readFileSync(path.join(f.output,"site",row.path))),row.sha256);
 await checkWebsiteDeployment(f.output,"website-update",identity);
 assert.equal(verifyLiveWebsite(f.output,identity,reviewedLanding).gameVersion,version);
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

test("unsigned web candidate binds the two compiler outputs and survives signed packaging",async t=>{
 const {site,m,landing,pack,stage}=fixture(t);
 const args={site,expected,desktopIdentity:m.desktop.identity,landingBytes:landing};
 const candidate=await prepareWebCandidate(args);
 assert.deepEqual(candidate.web,m.web);
 assert.deepEqual(candidate.desktopIdentity,m.desktop.identity);
 assert.equal(candidate.schema,"erafield-web-candidate/1");
 m.web=candidate.web;
 await pack();
 await stage();
});
test("web candidate rejects the wrong channel, desktop, landing, aliases and unexpected routes",async t=>{
 const {site,m,landing}=fixture(t);
 const args={site,expected,desktopIdentity:m.desktop.identity,landingBytes:landing};
 const check=patch=>prepareWebCandidate({...args,...patch});
 await assert.rejects(check({expected:{...expected,channel:"beta"}}),/stable/);
 await assert.rejects(check({desktopIdentity:identity}),/identity/);
 await assert.rejects(check({desktopIdentity:{...m.desktop.identity,sourceCommit:next,baseCommit:next}}),/identity/);
 await assert.rejects(check({landingBytes:Buffer.from("other")}),/Landing/);
 fs.writeFileSync(path.join(site,"logo.png"),"wrong");
 await assert.rejects(check({}),/alias/);
 fs.writeFileSync(path.join(site,"logo.png"),"artwork");
 fs.writeFileSync(path.join(site,"play/_worker.js"),"unexpected");
 await assert.rejects(check({}),/Unexpected/);
});
test("the web identity must be clean and match the exact desktop source",async t=>{
 const {site,m,landing}=fixture(t);
 for(const wrong of [{sourceCommit:next,baseCommit:next},{gameVersion:"0.2.0"},{sourceCommit:null,sourceState:"modified"}]){
  fs.writeFileSync(path.join(site,"play/assets/erafield-build.json"),enc({...identity,...wrong}));
  await assert.rejects(prepareWebCandidate({site,expected,desktopIdentity:m.desktop.identity,landingBytes:landing}),/identity/);
 }
});

import {assertDispatch,packStableAssets,reviewDraft} from "../scripts/erafield-stable-release.mjs";

async function draftFixture(t,fault) {
 const {root,site,m,landing,options}=fixture(t);
 const map=Buffer.alloc(fault==="short"?16:16384);
 if(fault!=="missing"){
   fs.writeFileSync(path.join(site,"play/assets/regions.pmtiles"),map);
   m.web.files.push({path:"play/assets/regions.pmtiles",bytes:map.length,sha256:sha(map)});
   m.web.files.sort((a,b)=>a.path<b.path?-1:1);
 }
 const shell=path.join(site,"play/index.html");
 const html=Buffer.from(fs.readFileSync(shell,"utf8").replace("</body>",'<script type="module" crossorigin src="/play/assets/'+(fault==="module"?"missing":"game")+'.js"></script></body>'));
 fs.writeFileSync(shell,html);
 Object.assign(m.web.files.find(r=>r.path==="play/index.html"),{bytes:html.length,sha256:sha(html)});
 const installer=path.join(root,m.desktop.installer.path);
 const setup=Buffer.concat([Buffer.from("MZ"),Buffer.alloc(62)]);
 fs.writeFileSync(installer,setup);
 m.desktop.installer.sha256=sha(setup);
 m.schema="erafield-release-delivery/3";
 m.desktop.platforms={};
 for(const [target,ext] of [["darwin-arm64","command"],["linux-x64","run"]]){
   const bytes=Buffer.from("#!/bin/bash\n# "+target+" ".repeat(80));
   const name="erafield-stable-"+version+"-setup."+ext;
   fs.writeFileSync(path.join(root,name),bytes);
   m.desktop.platforms[target]={installer:{path:name,bytes:bytes.length,sha256:sha(bytes)},receiptSha256:sha(target)};
 }
 const output=path.join(root,"upload");
 const manifestOptions=options();
 const packArgs={site,installer,output,manifestOptions,landingBytes:landing};
 const pack=await packStableAssets(packArgs);
 const draft={id:123,draft:true,prerelease:false,target_commitish:old,tag_name:"v"+version,
  name:"test",body:"test",updated_at:"v1",assets:pack.assets.map((a,i)=>({
    id:10+i,name:a.path,state:"uploaded",size:a.bytes,digest:"sha256:"+a.sha256
  }))};
 const state={id:1481630439,private:true,archived:false,main:old,tag:null,releases:[]};
 const writes=[];
 const api={
   state:async()=>structuredClone(state),
   release:async()=>structuredClone(draft),
   download:async(id,to)=>{
     const name=draft.assets.find(a=>a.id===id).name;
     fs.copyFileSync(path.join(output,name),to,fs.constants.COPYFILE_EXCL);
   },
   publish:async(id,e)=>{writes.push(id);draft.draft=false;state.tag=e.sourceCommit;}
 };
 const args={expected,id:draft.id,pin:pack.manifestSha256,publicKey:manifestOptions.publicKey,
  expectedKeySha256:manifestOptions.expectedKeySha256,landingBytes:landing,work:path.join(root,"audit"),api};
 return {draft,state,writes,args,api,output,packArgs};
}

test("a signed inventory must include the referenced module and a usable map range",async t=>{
 for(const fault of ["missing","short","module"])await assert.rejects(draftFixture(t,fault),/region map|entry module/);
});

test("stable dispatch binds the repository, exact reviewed main, draft and release authority inputs",()=>{
 const env={GITHUB_REPOSITORY:"erafield/erafield",GITHUB_REPOSITORY_ID:"1481630439",GITHUB_REF:"refs/heads/main",GITHUB_EVENT_NAME:"workflow_dispatch",
  GITHUB_SHA:old,GITHUB_WORKFLOW_REF:"erafield/erafield/.github/workflows/erafield-stable-release.yml@refs/heads/main",
  DRAFT_ID:"123",MANIFEST_SHA256:"f".repeat(64)};
 assertDispatch(env,expected);
 const renamed={...env,GITHUB_REPOSITORY:"erafield/erafield-internal",
   GITHUB_WORKFLOW_REF:env.GITHUB_WORKFLOW_REF.replace("erafield/erafield/","erafield/erafield-internal/")};
 assert.throws(()=>assertDispatch(renamed,expected));
 assert.throws(()=>assertDispatch({...renamed,GITHUB_REPOSITORY_ID:"1"},expected));
 assert.throws(()=>assertDispatch({...env,GITHUB_WORKFLOW_REF:renamed.GITHUB_WORKFLOW_REF},expected));
 assert.throws(()=>assertDispatch({...renamed,GITHUB_WORKFLOW_REF:env.GITHUB_WORKFLOW_REF},expected));
 for(const key of Object.keys(env))assert.throws(()=>assertDispatch({...env,[key]:"wrong"},expected));
 assert.throws(()=>assertDispatch(env,{...expected,channel:"beta"}));
});

test("public main verifies the staged assets before changing a staging tag to the stable tag",async t=>{
 const {args,draft,state,api,writes}=await draftFixture(t);
 state.private=false;
 const tag=draft.tag_name;
 const stagingTag="stable-staging-456";
 draft.tag_name=stagingTag;
 const publish=api.publish;
 api.publish=async(id,e)=>{draft.tag_name=tag;await publish(id,e);};
 const result=await reviewDraft({...args,expectedPrivate:false,stagingTag,publish:true});
 assert.equal(result.published,true);
 assert.deepEqual(writes,[draft.id]);
 assert.equal(state.tag,old);
});

test("hosted releases cannot bypass signed upgrade evidence",async t=>{
 const {args,writes}=await draftFixture(t);
 await assert.rejects(reviewDraft({...args,requireReview:true,publish:true}),/Missing signed native review/);
 assert.deepEqual(writes,[]);
});

test("stable pack, private draft download, signed site restoration and explicit publication readback",async t=>{
 const {args,writes,packArgs}=await draftFixture(t);
 await assert.rejects(packStableAssets(packArgs),/Fresh/);
 const first=await reviewDraft(args);
 assert.equal(first.published,false);
 assert.deepEqual(writes,[]);
 assert.equal(fs.readFileSync(path.join(args.work,"staged/site/play/assets/game.js"),"utf8"),"export const game=1;");
 const live=await reviewDraft({...args,publish:true,work:args.work+"2"});
 assert.equal(live.published,true);
 assert.deepEqual(writes,[123]);
 await assert.rejects(reviewDraft({...args,publish:true,work:args.work+"3"}),/tag/);
 assert.deepEqual(writes,[123]);
});

test("stale main, downgrade, changed draft, invalid signatures and incomplete uploads cannot publish",async t=>{
 const {args,api,draft,state,writes}=await draftFixture(t);
 let trial=0;
 const attempt=(patch={},client={})=>reviewDraft({...args,...patch,work:args.work+(++trial),publish:true,api:{...api,...client}});
 for(const change of [{main:next},{tag:old},{private:false},{id:1},{archived:true},{releases:[{tag_name:"v9.0.0",draft:false,prerelease:false}]}]){
   await assert.rejects(attempt({}, {state:async()=>({...state,...change})}));
 }
 for(const change of [{draft:false},{prerelease:true},{target_commitish:"main"},{id:321},{tag_name:"beta-v"+version},
  {assets:draft.assets.slice(1)},{assets:[...draft.assets,draft.assets[1]]},
  {assets:draft.assets.map(a=>({...a,state:"new"}))}]){
   await assert.rejects(attempt({},{release:async()=>({...draft,...change})}));
 }
 await assert.rejects(attempt({pin:"a".repeat(64)}),/Unreviewed/);
 await assert.rejects(attempt({expectedKeySha256:"b".repeat(64)}),/authority/);
 let reads=0;
 await assert.rejects(attempt({}, {release:async()=>({...draft,body:String(++reads)})}),/changed/);
 let checks=0;
 await assert.rejects(attempt({}, {state:async()=>({...state,main:++checks===1?old:next})}),/main/);
 for(const suffix of [".exe",".command",".run",".sig",".zip"]){
   await assert.rejects(attempt({},{release:async()=>({...draft,assets:draft.assets.filter(a=>!a.name.endsWith(suffix))})}));
   await assert.rejects(attempt({}, {download:async(id,to)=>{
     await api.download(id,to);
     if(to.endsWith(suffix))fs.appendFileSync(to,"modified");
   }}),/mismatch/);
 }
 assert.deepEqual(writes,[]);
});

test("readback detects a tag pointing to a different source after the publish request",async t=>{
 const {args,api,state}=await draftFixture(t);
 await assert.rejects(reviewDraft({...args,publish:true,api:{...api,publish:async(id,e)=>{
   await api.publish(id,e);state.tag=next;
 }}}),/target mismatch/);
});
