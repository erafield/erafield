// No private signing credentials or installed application on the build runner.
import fs from "node:fs";
import path from "node:path";
import {execFileSync as exec} from "node:child_process";
import assert from "node:assert/strict";
import {verify,createPublicKey} from "node:crypto";
import {privateRepository} from "../erafield-private-repository.mjs";
import {foundation,basePlan,game as clientRepository,hash,encode,gate,read,review,checkProduct} from "./policy.mjs";
import {authority,installerName,formats,blockSize,verifyIndex} from "../../electron/erafieldDesktopIndex.mjs";
import {releaseTag,describeGeography,verifySignedReleaseManifest,selectBeta} from "../../electron/erafieldReleaseVerification.mjs";
import {versionOrder,parseGameVersion} from "../../src/runtime/erafieldVersion.js";
import {publishVerified} from "./publish.mjs";
import {signMetadata} from "./sign.mjs";
const env=process.env,mode=process.argv[2],temp=env.RUNNER_TEMP,build=env.GITHUB_RUN_ID;
const game=privateRepository(env);
const file=(...args)=>path.join(temp,...args);
const put=(dst,b)=>{fs.mkdirSync(path.dirname(dst),{recursive:true});fs.writeFileSync(dst,b,{flag:"wx"});};
const gh=(args,token=env.GH_TOKEN)=>exec("gh",args,{encoding:"utf8",timeout:1800000,maxBuffer:32*1024*1024,
 env:{PATH:env.PATH,HOME:env.HOME,USERPROFILE:env.USERPROFILE,SystemRoot:env.SystemRoot,GH_HOST:"github.com",GH_PROMPT_DISABLED:"1",GH_TOKEN:token}});
const api=route=>JSON.parse(gh(["api","repos/"+game+route]));
const download=(repo,tag,name,dest,token)=>gh(["release","download",tag,"-R",repo,"-p",name,"-D",dest],token);
const inputs="beta-build-inputs-v1";
const keyHash=hash(createPublicKey(authority).export({format:"der",type:"spki"}));
const oldKey="aefa3d05b1fccf91930ad1d16178009ac355c5983dcd4dcc4b232e37dd2ddca5";
if(mode==="resolve")assert.notEqual(keyHash,oldKey,"Provision a dedicated beta key and review the public pin first");
if(mode==="base"||mode==="resolve"){
 download(game,inputs,"base.tar.gz",temp);
 const archive=file("base.tar.gz");
 assert.equal(hash(read(archive,512*1024**2)),foundation);
 exec("tar",["-xzf",archive,"-C",temp]);
 if(mode==="base")process.exit(0);
 for(const name of ["plan.json","manifest.json"])put(file("prior",name),read(file("base",name)));
}
const historic=read(file("prior/plan.json"));
assert.equal(hash(historic),basePlan);
const geoBytes=read(file("prior/manifest.json"));
assert.equal(hash(geoBytes),"53c705d07be9de6a15263d9da2a65b4238070d9cda7110a5af0da145eb29a480");
const geography=JSON.parse(geoBytes).desktop.geography;
const baseline=JSON.parse(historic);
function currentState(){
 const data=read(file("prior/state.json")),state=JSON.parse(data);
 const previous=state.windows[0].identity;
 if(previous.gameVersion==="0.1.3"){
  assert.equal(hash(data),"05448001a1e746c4fccae22ecb663dd85638a4d6cb4a45447be2e550777094b4");
 }else{
  const m=verifySignedReleaseManifest({manifestBytes:read(file("prior/previous.json")),signature:read(file("prior/previous.sig"),64),
   publicKey:authority,expectedKeySha256:keyHash,expected:previous});
  assert.equal(hash(data),m.evidence.packagingSha256);
  assert.deepEqual(previous,m.desktop.identity);
 }
 return state;
}
const ref=()=>api("/branches/beta").commit;
const guard=()=>{const head=ref();gate(env,api(""),head.sha);return head;};
const history=()=>selectBeta(JSON.parse(gh(["api","--paginate","--slurp","repos/"+game+"/releases?per_page=100"])).flat(),"fresh");
const expected={commit:env.GITHUB_SHA,tree:env.GAME_TREE,version:env.VERSION,build};
const {commit,version}=expected;
const releaseExpected={channel:"beta",sourceCommit:commit,gameVersion:version};
const planFile=file("proposal/plan.json");
const checkPlan=()=>{
 const b=read(planFile);assert(verify(null,b,authority,read(file("approved/plan.sig"),64)));
 return review(b,baseline,currentState(),expected);
};
function product(target,dir,plan){
 const name=installerName(version,target),source=path.join(dir,name);
 const bytes=read(source,2**31-1),receipt=JSON.parse(read(path.join(dir,"receipt.json")));
 const archive=plan.image.find(r=>r.path==="resources/app.asar").sha256;
 checkProduct(receipt,bytes,{...expected,plan:hash(read(planFile)),target,name,archive});
 return {name,source,bytes,receipt};
}
async function maps(dir){
 fs.mkdirSync(dir);
 // The signed immediate predecessor is already required for upgrade tests.
 // Never reach back to a hard-coded historical release for fresh installs.
 const previous=currentState().windows[0].identity.gameVersion;
 assert.equal(history(),previous);
 if(previous!=="0.1.3")assert.deepEqual(JSON.parse(read(file("prior/previous.json"))).desktop.geography,geography);
 for(const part of geography.parts)download(game,releaseTag("beta",previous),part.path,dir);
 assert.deepEqual(await describeGeography(read("scripts/map-assets.json"),dir),geography);
}
if(mode==="resolve"){
 const head=guard(),sha=head.sha;
 assert.equal(env.GITHUB_TRIGGERING_ACTOR,env.GITHUB_ACTOR);
 const source=name=>Buffer.from(api("/contents/"+name+"?ref="+sha).content,"base64");
 assert(source("electron/erafieldDesktopIndex.mjs").equals(read("electron/erafieldDesktopIndex.mjs")),"Updater pin or contract changed");
 const pkg=JSON.parse(source("package.json")),v=pkg.version;
 assert(pkg.name==="erafield"&&pkg.erafieldChannel==="beta"&&parseGameVersion(v,"beta")?.stage==="beta"&&/^\d+\.\d+\.\d+$/.test(v));
 const previous=history();
 assert(previous&&versionOrder(v,previous)>0,"Advance the beta version before releasing");
 const tree=head.commit.tree.sha;assert.match(tree,/^[a-f0-9]{40}$/);
 if(previous==="0.1.3"){
  assert.equal(v,"0.1.4");put(file("prior/state.json"),read(file("base/state.json")));
 }else{
  const tag=releaseTag("beta",previous);
  for(const ext of ["json","sig"])download(game,tag,"release-manifest."+ext,temp);
  const bytes=read(file("release-manifest.json"));
  const m=verifySignedReleaseManifest({manifestBytes:bytes,signature:read(file("release-manifest.sig")),publicKey:authority,
   expectedKeySha256:keyHash,expected:{channel:"beta",sourceCommit:JSON.parse(bytes).sourceCommit,gameVersion:previous}});
  const name=m.evidence.packagingSha256+".json";
  download(game,inputs,name,temp);
  put(file("prior/state.json"),read(file(name)));
  put(file("prior/previous.json"),bytes);
  put(file("prior/previous.sig"),read(file("release-manifest.sig")));
  assert.deepEqual(currentState().windows[0].identity,m.desktop.identity);
 }
 assert.equal(currentState().windows[0].identity.gameVersion,previous);
 const include=[{os:"windows-2022",target:"win32-x64",start:"fresh"},{os:"windows-2022",target:"win32-x64",start:previous},
  {os:"macos-15",target:"darwin-arm64",start:"fresh"},{os:"ubuntu-22.04",target:"linux-x64",start:"fresh"}];
 if(v==="0.1.4")include.push({os:"windows-2022",target:"win32-x64",start:"0.1.0-beta.2"});
 fs.appendFileSync(env.GITHUB_OUTPUT,"matrix="+JSON.stringify({include})+"\n");
 fs.appendFileSync(env.GITHUB_OUTPUT,"commit="+sha+"\ntree="+tree+"\nversion="+v+"\n");
 }else if(mode==="approve"){
 guard();
 const b=read(planFile);
 const state=currentState();
 assert.equal(history(),state.windows[0].identity.gameVersion);
 review(b,baseline,state,expected);
 put(file("approved/plan.sig"),await signMetadata(b,authority));
}else if(mode==="maps"){
 guard();await maps(file("maps"));
 const old=env.UPGRADE_FROM;
 if(old&&old!=="fresh"){
  const state=currentState(),prior=state.windows.find(r=>r.identity.gameVersion===old);
  assert(prior);
  const name=installerName(old,"win32-x64");
  download(game,releaseTag("beta",old),name,temp);
  const digest=old==="0.1.3"?"4dac6eed79fd218c1dd21f59689ada8e075d54fa94f784f934d1bb15a6e58a8c":
   old==="0.1.0-beta.2"?"81808574767249b4687117be6da3324812e4966024a60b6444675df0e5a9448c":state.installer;
  assert.equal(hash(read(file(name),2**31-1)),digest);
 }
}else if(mode==="finish"){
 guard();
 const plan=checkPlan(),state=currentState(),installers={},rows=[],tests=[];
 const previous=state.windows[0].identity.gameVersion;
 assert.equal(history(),previous);
 const add=(p,b)=>{rows.push({path:path.basename(p),bytes:b.length,sha256:hash(b)});};
 for(const target of Object.keys(formats)){
  const {name,source,bytes,receipt}=product(target,file(target),plan);
  const blocks=[];
  for(let n=0;n<bytes.length;n+=blockSize)blocks.push(hash(bytes.subarray(n,n+blockSize)));
  const from=target==="win32-x64"?state.windows.map(p=>p.identity.gameVersion):Object.keys(state.posix);
  installers[target]={name,bytes:bytes.length,sha256:hash(bytes),blocks,from};add(source,bytes);
  const paths=target==="win32-x64"?["fresh",previous,...(version==="0.1.4"?["0.1.0-beta.2"]:[])]:["fresh"];
  for(const start of paths){
   const test=JSON.parse(read(file("verified-"+target+"-"+start,"smoke.json")));
   assert.deepEqual(test.receipt,receipt);assert.equal(test.start,start);assert.equal(test.passed,true);
   tests.push(test);
  }
 }
 const win=JSON.parse(read(file("win32-x64/windows.json")));
 assert.deepEqual(win.identity,plan.identity);
 assert.equal(win.installer.sha256,installers["win32-x64"].sha256);
 assert.equal(win.status,"unsigned-installer-compiled");
 assert.equal(win.planSha256,hash(read(planFile)));
 const installed=tests.find(t=>t.receipt.target==="win32-x64").installed;
 for(const t of tests.filter(t=>t.receipt.target==="win32-x64"))assert.deepEqual(t.installed,installed);
 assert.deepEqual(installed.filter(r=>r.path!=="uninstall.exe"),win.image);
 const archive=plan.image.find(r=>r.path==="resources/app.asar").sha256;
 const next={windows:[{identity:plan.identity,rows:installed},...state.windows.slice(0,7)],
  posix:Object.fromEntries([...Object.entries(state.posix),[version,archive]].slice(-8)),installer:installers["win32-x64"].sha256};
 put(file("metadata/next.json"),encode(next));
 const index={schema:"erafield-desktop/1",channel:"beta",repository:clientRepository,commit,version,installers,geography};
 const indexSignature=await signMetadata(encode(index),authority);
 const evidence={runtimeSha256:hash(encode(tests)),packagingSha256:hash(encode(next)),geographyRightsSha256:plan.evidence.geographyRightsSha256,
  installerSignatureSha256:hash(indexSignature),webAcceptanceSha256:null};
 const manifest={schema:"erafield-release-delivery/2",channel:"beta",gameVersion:version,sourceCommit:commit,
  desktop:{identity:plan.identity,installer:rows.find(r=>r.path===installers["win32-x64"].name),geography},web:null,evidence};
 for(const [name,obj] of [["desktop-index",index],["release-manifest",manifest]]){
  const b=encode(obj),s=name==="desktop-index"?indexSignature:await signMetadata(b,authority);
  if(name==="desktop-index")verifyIndex(b,s,releaseTag("beta",version));
  else verifySignedReleaseManifest({manifestBytes:b,signature:s,publicKey:authority,expectedKeySha256:keyHash,expected:releaseExpected});
  for(const [ext,data] of [["json",b],["sig",s]]){
   const f=file("metadata",name+"."+ext);put(f,data);add(f,data);
  }
 }
 console.log("Verified installers and signed update metadata. No release written.");
}else if(mode==="publish"){
 assert.equal(env.PUBLISH,"true");
 guard();
 assert.equal(history(),currentState().windows[0].identity.gameVersion);
 const rows=[],files=[];
 const add=(p,b)=>{files.push(p);rows.push({path:path.basename(p),bytes:b.length,sha256:hash(b)});return b;};
 const metadata=name=>{const p=file("metadata",name);return add(p,read(p));};
 const index=verifyIndex(metadata("desktop-index.json"),metadata("desktop-index.sig"),releaseTag("beta",version));
 const m=verifySignedReleaseManifest({manifestBytes:metadata("release-manifest.json"),signature:metadata("release-manifest.sig"),
  publicKey:authority,expectedKeySha256:keyHash,expected:releaseExpected});
 assert.equal(index.commit,commit);
 assert.equal(m.desktop.identity.build,build);
 assert.deepEqual(index.geography,geography);
 assert.deepEqual(m.desktop.geography,geography);
 assert.equal(m.evidence.installerSignatureSha256,hash(read(file("metadata/desktop-index.sig"))));
 for(const target of Object.keys(formats)){
  const item=index.installers[target],p=file(target,item.name);
  add(p,read(p,2**31-1));
  assert.deepEqual(rows.at(-1),{path:item.name,bytes:item.bytes,sha256:item.sha256});
  if(target==="win32-x64")assert.deepEqual(rows.at(-1),m.desktop.installer);
 }
 await maps(file("maps"));
 for(const r of geography.parts){files.push(file("maps",r.path));rows.push(r);}
 const next=read(file("metadata/next.json")),stateName=hash(next)+".json";
 assert.equal(hash(next),m.evidence.packagingSha256);
 assert.deepEqual(JSON.parse(next).windows[0].identity,m.desktop.identity);
 guard();
 const stateFile=file(stateName);
 put(stateFile,next);
 const existing=api("/releases/tags/"+inputs);
 assert.equal(existing.prerelease,true);
 if(!existing.assets.some(a=>a.name===stateName))gh(["release","upload",inputs,stateFile,"-R",game]);
 fs.mkdirSync(file("check"));
 download(game,inputs,stateName,file("check"));
 assert.equal(hash(read(file("check",stateName))),m.evidence.packagingSha256);
 console.log(publishVerified({commit,version,privateCertificate:false,visibility:env.ERAFIELD_BETA_VISIBILITY},{rows,files}));
}else throw Error("Unknown release operation");
