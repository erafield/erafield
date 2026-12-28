// The hosted job uses Node built-ins and the pinned public authority only.
// Installer bytes, raw signing inputs and signing tools stay out of this job.
import fs from "node:fs";
import path from "node:path";
import {createPublicKey} from "node:crypto";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual as same} from "node:util";
import {authority,verifyIndex,requireUpdate as check,sha} from "../electron/erafieldDesktopIndex.mjs";
import {betaVersion,exactAssets,releaseTag,small,verifySignedReleaseManifest} from "../electron/erafieldReleaseVerification.mjs";
import {versionOrder} from "../src/runtime/erafieldVersion.js";
import {inspectGameSource,readGameVersion} from "./erafield-version.mjs";

import {privateRepository,approvedName,clientRepository,repositoryId} from "./erafield-private-repository.mjs";
const repo=privateRepository(),api="repos/"+repo,platform="win32-x64";
const limits={"release-manifest.json":8*1024*1024,"release-manifest.sig":64,"desktop-index.json":256*1024,"desktop-index.sig":64};
const trust=publicKey=>({publicKey,expectedKeySha256:sha(createPublicKey(publicKey).export({format:"der",type:"spki"}))});
const metadata=(data,expected,key)=>verifySignedReleaseManifest({...trust(key),expected,
 manifestBytes:data["release-manifest.json"],signature:data["release-manifest.sig"]});

function verifyMaps(m,map){
 const g=m.desktop.geography;
 const files=JSON.parse(map).assets.map(({path,bytes,sha256})=>({path,bytes,sha256})).sort((a,b)=>a.path<b.path?-1:1);
 check(m.schema==="erafield-release-delivery/2"&&g?.manifestSha256===sha(map)&&same(g.files,files),"Wrong geography for this checkout");
}

function requirePaths(version,from){
 if(version==="0.1.4")check(["0.1.0-beta.2","0.1.3"].every(v=>from.includes(v)),"Both existing Windows betas must be supported");
}

export function verifyWindowsMetadata(data,expected,map,key=authority){
 const m=metadata(data,expected,key);
 verifyMaps(m,map);
 const index=verifyIndex(data["desktop-index.json"],data["desktop-index.sig"],releaseTag("beta",expected.gameVersion),key);
 const win=index.installers[platform],i=m.desktop.installer;
 check(index.schema==="erafield-windows/1"&&index.commit===m.sourceCommit&&same(index.geography,m.desktop.geography)&&
  win.name===i.path&&win.bytes===i.bytes&&win.sha256===i.sha256,"Desktop index and signed Windows delivery disagree");
 requirePaths(index.version,win.from);
 const rows=Object.keys(limits).map(name=>({path:name,bytes:data[name].length,sha256:sha(data[name])}));
 return {win,rows:[i,...m.desktop.geography.parts,...rows]};
}

function gh(args){
 return execFileSync("gh",args,{windowsHide:true,timeout:1800000,maxBuffer:32*1024*1024,
  env:{...process.env,GH_HOST:"github.com",GH_PROMPT_DISABLED:"1"}});
}

// No user-supplied URLs or release IDs. Re-read all mutable release state
// immediately before the single optional publication operation.
export function windowsDraft({expected,map,mode,files,setupHash},run=gh,key=authority){
 check(["verify","publish","upload"].includes(mode)&&expected.channel==="beta","Invalid draft operation");
 check(run!==gh||key===authority,"Unexpected release authority");
 const {sourceCommit:commit,gameVersion:version}=expected,tag=releaseTag("beta",version);
 const get=route=>JSON.parse(run(["api",api+route]));
 const guard=()=>{
  const info=get("");
  check(info.id===repositoryId&&info.private===true&&info.full_name===repo&&info.archived===false&&get("/branches/beta").commit.sha===commit,
   "Private beta head or repository changed");
  const refs=get("/git/matching-refs/tags/"+tag);
  check(Array.isArray(refs)&&!refs.some(r=>r.ref==="refs/tags/"+tag),"Tag already exists");
  const releases=JSON.parse(run(["api","--paginate","--slurp",api+"/releases?per_page=100"])).flat();
  check(releases.every(r=>!betaVersion(r)||versionOrder(version,betaVersion(r))>0),"Version already shipped or stale");
  return releases.filter(r=>r.tag_name===tag);
 };
 let drafts=guard();
 if(mode==="upload"){
  check(!drafts.length&&files?.length,"Draft already exists or no verified assets");
  check(/^[0-9a-f]{64}$/.test(setupHash),"Expected verified Windows Setup digest");
  run(["release","create",tag,"--repo",repo,"--draft","--prerelease","--target",commit,
   "--title","erafield Beta "+version,"--notes","Private Windows x64 beta. Setup SHA-256 "+setupHash+". Signed with the private test certificate. Close erafield before installing. Fresh installs need Setup and all matching .part files. Source "+commit+".",...files]);
  drafts=guard();
 }
 check(drafts.length===1&&Number.isSafeInteger(drafts[0].id)&&drafts[0].id>0,"Expected one private draft for "+tag);
 const id=drafts[0].id,route="/releases/"+id;
 const valid=(r,draft)=>r?.id===id&&r.draft===draft&&r.prerelease===true&&r.tag_name===tag&&r.target_commitish===commit;
 const draft=get(route);
 check(valid(draft,true)&&Array.isArray(draft.assets),"Wrong draft, target commit or release type");
 const data={};
 for(const [name,max] of Object.entries(limits)){
  const matches=draft.assets.filter(a=>a.name===name);
  const a=matches[0];
  check(matches.length===1&&a.state==="uploaded"&&Number.isSafeInteger(a.id)&&a.id>0&&Number.isSafeInteger(a.size)&&a.size>0&&a.size<=max,"Missing or invalid "+name);
  const bytes=run(["api",api+"/releases/assets/"+a.id,"-H","Accept: application/octet-stream"]);
  check(Buffer.isBuffer(bytes)&&bytes.length===a.size&&a.digest==="sha256:"+sha(bytes),"Metadata download differs from GitHub digest");
  data[name]=bytes;
 }
 const {win,rows}=verifyWindowsMetadata(data,expected,map,key);
 const complete=(r,isDraft)=>valid(r,isDraft)&&exactAssets(r.assets,rows);
 check(complete(draft,true),"Draft inventory differs from signed delivery");
 const latest=guard();
 check(latest.length===1&&latest[0].id===id&&complete(get(route),true),"Draft changed during verification");
 if(mode==="publish"){
  const result=JSON.parse(run(["api","--method","PATCH",api+route,"-F","draft=false","-F","prerelease=true","-f","make_latest=false"]));
  check(complete(result,false)&&complete(get(route),false),"Publication readback failed. Inspect GitHub before retrying.");
 }
 return {tag,commit,assets:rows.length,installerSha256:win.sha256,published:mode==="publish",verified:true};
}

// The owner signs desktop-index.json outside this process after review.
// Keep both sets of signed metadata outside the working tree.
async function local(mode,args,expected,map){
 const [dir,out,planFile,planSignature,archive,admission]=args;
 check(["index","upload"].includes(mode)&&args.length===(mode==="index"?6:2)&&args.every(p=>path.isAbsolute(p)&&!p.includes("#")),
  "Use index ASSETS INDEX_DIR PLAN PLAN_SIG APP_ASAR ADMISSION_DIR or upload ASSETS INDEX_DIR with absolute paths");
 const {verifyAssets}=await import("./erafield-team-beta.mjs");
 const {describeInstaller,verifyUpdater}=await import("./erafield-native-beta.mjs");
 const verified=await verifyAssets(dir,expected.gameVersion,trust(authority));
 const data={};
 for(const name of ["release-manifest.json","release-manifest.sig"])data[name]=small(path.join(dir,name),limits[name]);
 const delivery=metadata(data,expected,authority);
 verifyMaps(delivery,map);
 const item=delivery.desktop.installer;
 if(mode==="index"){
  const {verifyWindowsBuildPlan}=await import("./erafield-windows-install-plan.mjs");
  const {verifyPayloadArchive}=await import("./erafield-payload-archive.mjs");
  const {createRequire}=await import("node:module");
  const plan=verifyWindowsBuildPlan({bytes:small(planFile,16*1024*1024),signature:small(planSignature,64),...trust(authority),expected,
   expectedTree:execFileSync("git",["rev-parse","HEAD^{tree}"],{encoding:"utf8"}).trim()});
  check(same(plan.identity,delivery.desktop.identity),"Different reviewed Windows build");
  const from=[plan.predecessor,...(plan.additionalPredecessors??[])].filter(Boolean).map(p=>p.identity.gameVersion);
  check(from.length>0,"No approved upgrade path");
  requirePaths(expected.gameVersion,from);
  check(/^[A-Za-z0-9._-]{8,64}$/.test(process.env.ERAFIELD_UPDATE_CLIENT_ID??""),"Set the approved updater client ID");
  const image=plan.image.find(r=>r.path==="resources/app.asar");
  const digest=await describeInstaller(archive,[]);
  check(image?.sha256===digest.sha256&&image.bytes===digest.bytes,"Unreviewed app archive");
  verifyPayloadArchive(createRequire(import.meta.url)("@electron/asar"),archive,plan.archiveInventory);
  const {readConnectedAdmission}=await import("../electron/erafieldConnectedDesktopEntry.mjs");
  const {verifyWorkshopEvidence}=await import("./erafield-build-windows-release.mjs");
  const ad=readConnectedAdmission({file:path.join(admission,"admission.json"),expectedSha256:plan.admissionSha256});
  check(ad.schema==="erafield-connected-desktop-admission/12","Updater requires ordinary desktop admission");
  verifyWorkshopEvidence(admission,ad);
  const read=verifyUpdater(archive);
  check(same(read("dist/assets/erafield-build.json"),plan.identity),"Different packaged renderer identity");
  check(read("electron/erafield-connected-launch.json").admissionSha256===plan.admissionSha256,"Admission mismatch");
  const win=await describeInstaller(verified.installer,from);
  check(win.name===item.path&&win.bytes===item.bytes&&win.sha256===item.sha256,"Installer changed");
  const index={schema:"erafield-windows/1",channel:"beta",repository:clientRepository,commit:expected.sourceCommit,version:expected.gameVersion,
   geography:delivery.desktop.geography,installers:{[platform]:win}};
  const bytes=Buffer.from(JSON.stringify(index)+"\n");
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out,"desktop-index.json"),bytes,{flag:"wx"});
  return {indexSha256:sha(bytes),signed:false,uploaded:false};
 }
 const indexes=["desktop-index.json","desktop-index.sig"];
 for(const name of indexes)data[name]=small(path.join(out,name),limits[name]);
 const {win}=verifyWindowsMetadata(data,expected,map);
 check(same(win,await describeInstaller(verified.installer,win.from)),"Installer block table mismatch");
 const files=[...verified.assets.map(a=>path.join(dir,a.path)),...indexes.map(n=>path.join(out,n))];
 return windowsDraft({expected,map,mode,files,setupHash:win.sha256});
}

export function dispatchMode(env,event,commit){
 check(env.GITHUB_ACTIONS==="true"&&env.GITHUB_SHA===commit&&approvedName(env.GITHUB_REPOSITORY)&&env.GITHUB_REPOSITORY_ID===String(repositoryId)&&
  env.GITHUB_REF==="refs/heads/beta"&&env.GITHUB_EVENT_NAME==="workflow_dispatch"&&env.GH_TOKEN,"Invalid dispatch");
 check(event.repository?.private===true&&event.repository.id===repositoryId&&event.repository.full_name===env.GITHUB_REPOSITORY&&event.inputs?.route==="windows-draft"&&
  ["true","false"].includes(env.ERAFIELD_PUBLISH)&&event.inputs.publish===env.ERAFIELD_PUBLISH,"Inconsistent dispatch inputs");
 return env.ERAFIELD_PUBLISH==="true"?"publish":"verify";
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [mode,...args]=process.argv.slice(2);
 const root=fileURLToPath(new URL("../",import.meta.url));
 check(path.relative(process.cwd(),root)==="","Run from the repository root");
 const source=inspectGameSource(root),version=readGameVersion();
 check(source.sourceState==="clean"&&version.channel==="beta"&&/^\d+\.\d+\.\d+$/.test(version.gameVersion),"Use a clean beta checkout");
 const expected={sourceCommit:source.sourceCommit,gameVersion:version.gameVersion,channel:"beta"};
 const map=fs.readFileSync(new URL("./map-assets.json",import.meta.url));
 if(mode==="actions"){
  check(!args.length&&process.env.GITHUB_EVENT_PATH,"Expected manual GitHub Actions dispatch");
  const event=JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH,"utf8"));
  console.log(windowsDraft({expected,map,mode:dispatchMode(process.env,event,source.sourceCommit)}));
 }else console.log(await local(mode,args,expected,map));
}
