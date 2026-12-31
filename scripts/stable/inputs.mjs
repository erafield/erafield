// Read-only inputs from the original repository. No network credentials are
// passed to a compiler, extracted application or installed game.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import {Readable} from "node:stream";
import {pipeline} from "node:stream/promises";
import {foundation,hash,encode} from "../desktop/policy.mjs";
import {readReleaseExpectation} from "../erafield-release-delivery.mjs";
import {clientRepository as repo,repositoryId} from "../erafield-private-repository.mjs";
import {verifyHead,github,fileRow} from "../erafield-stable-release.mjs";
import {versionOrder} from "../../src/runtime/erafieldVersion.js";
import {identity,small,checkFile,verifySignedReleaseManifest,describeGeography,windowsUnsignedWarning} from "../../electron/erafieldReleaseVerification.mjs";

const env=process.env;
export function dispatch(env,expected){
  assert.equal(env.GITHUB_REPOSITORY,repo);
  assert.equal(env.GITHUB_REPOSITORY_ID,String(repositoryId));
  assert.equal(env.GITHUB_WORKFLOW_REF,repo+"/.github/workflows/erafield-stable-release.yml@refs/heads/main");
  assert.equal(env.GITHUB_EVENT_NAME,"workflow_dispatch");
  assert.equal(env.GITHUB_RUN_ATTEMPT,"1");
  assert.equal(env.GITHUB_SHA,expected.sourceCommit);
  assert.equal(env.GITHUB_REF,"refs/heads/main");
  assert.equal(env.RUNNER_ENVIRONMENT,"github-hosted");
  assert(["public","private"].includes(env.ERAFIELD_REPOSITORY_VISIBILITY));
  return env.ERAFIELD_REPOSITORY_VISIBILITY==="private";
}

// This workflow deliberately ships the original compiler output until SignPath is integrated.
// A missing setting, failed signature or signed predecessor must never select this mode.
export function requireUnsignedWindows(config, previous=null){
  assert.equal(config.ERAFIELD_WINDOWS_PUBLISHER,"unsigned","Expected an explicit Windows publisher policy");
  assert(!config.ERAFIELD_STABLE_CERT_SHA256,"Conflicting Windows certificate pin");
  if(previous)assert.equal(previous.evidence?.windowsPublisher,"unsigned","Refusing to downgrade a publisher-signed release");
}

export function checkLanding(html,version){
  const origin="https://github.com/"+repo+"/releases/";
  for(const ext of ["exe","run","command"]){
    assert(html.includes('href="'+origin+"download/v"+version+"/erafield-stable-"+version+'-setup.'+ext+'"'),"Update stable installer links before release");
  }
  assert(html.includes('href="'+origin+'tag/v'+version+'"'),"Update release notes link");
  assert.deepEqual(html.match(/The Windows [0-9.]+ installer is unsigned\.[^<]*/g),[windowsUnsignedWarning(version)],"Incorrect Windows publisher disclosure");
}

export function latest(releases,version){
  const candidates=releases.filter(r=>!r.draft&&!r.prerelease&&/^v\d+\.\d+\.\d+$/.test(r.tag_name));
  candidates.sort((a,b)=>versionOrder(b.tag_name.slice(1),a.tag_name.slice(1)));
  assert.equal(!candidates.length,version==="1.0.0","Only 1.0.0 may ship without a predecessor");
  return candidates[0];
}

export function priorState(manifest,reviewBytes){
  const {desktop,evidence}=manifest;
  assert.equal(manifest.schema,"erafield-release-delivery/3");
  assert.equal(hash(reviewBytes),evidence.webAcceptanceSha256,"Unsigned upgrade inventory");
  const {installed,archiveSha256,installerSha256}=JSON.parse(reviewBytes);
  assert.equal(installerSha256,desktop.installer.sha256);
  assert.match(archiveSha256,/^[a-f0-9]{64}$/);
  assert.equal(installed.find(r=>r.path==="resources/app.asar")?.sha256,archiveSha256);
  return {predecessor:{identity:desktop.identity,rows:installed},archiveSha256,
    installers:{"win32-x64":desktop.installer,"darwin-arm64":desktop.platforms["darwin-arm64"].installer,
      "linux-x64":desktop.platforms["linux-x64"].installer}};
}

function download(tag,pattern,out){
  execFileSync("gh",["release","download",tag,"-R",repo,"-p",pattern,"-D",out],
    {stdio:"inherit",timeout:1800000,env:{...env,GH_HOST:"github.com",GH_PROMPT_DISABLED:"1"}});
}

async function restoreMaps(temp,web){
  const dir=path.join(temp,"maps");
  download("beta-v0.2.3","erafield-geo-*.part",dir);
  const geography=await describeGeography(fs.readFileSync("scripts/map-assets.json"),dir);
  assert.deepEqual(fs.readdirSync(dir).sort(),geography.parts.map(p=>p.path));
  if(web)await assembleWebMaps(temp,geography);
}

export async function assembleWebMaps(temp,geography){
  const dir=path.join(temp,"maps");
  // Reassemble the checked parts a file at a time. Some game paths share bytes.
  const uses=new Map();
  for(const row of geography.files)uses.set(row.sha256,(uses.get(row.sha256)||0)+1);
  for(const row of geography.files){
    const dest=path.join(temp,"cache",row.path);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    const chunks=geography.parts.filter(r=>r.path.startsWith("erafield-geo-"+row.sha256+"-"));
    await pipeline(Readable.from((async function*(){
      for(const part of chunks)yield* fs.createReadStream(path.join(dir,part.path));
    })()),fs.createWriteStream(dest,{flags:"wx"}));
    // A reassembled archive exceeds GitHub's 2 GiB per-release-asset limit.
    // Check the full stream against the desktop inventory without the upload cap.
    await checkFile(dest,row);
    uses.set(row.sha256,uses.get(row.sha256)-1);
    if(!uses.get(row.sha256))for(const part of chunks)fs.unlinkSync(path.join(dir,part.path));
  }
}

async function main(mode){
  const expected=readReleaseExpectation({root:process.cwd(),channel:"stable",reviewedCommit:env.GITHUB_SHA});
  const isPrivate=dispatch(env,expected);
  const temp=fs.realpathSync.native(env.RUNNER_TEMP);
  const file=(...args)=>path.join(temp,...args);
  const output=(key,value)=>fs.appendFileSync(env.GITHUB_OUTPUT,key+"="+value+"\n");
  if(mode==="base"){
    download("beta-build-inputs-v1","base.tar.gz",temp);
    const archive=file("base.tar.gz");
    assert.equal((await fileRow(archive)).sha256,foundation);
    execFileSync("tar",["-xzf",archive,"-C",temp]);
    fs.unlinkSync(archive);
  }else if(mode==="resolve"){
    const {verifyAuthority}=await import("./sign.mjs");
    verifyAuthority(env.ERAFIELD_RELEASE_PUBLIC_KEY,env.ERAFIELD_RELEASE_KEY_SHA256);
    requireUnsignedWindows(env);
    checkLanding(fs.readFileSync("erafield-site/index.html","utf8"),expected.gameVersion);
    const api=github(repo,isPrivate);
    const state=api.state("v"+expected.gameVersion);
    verifyHead(state,expected,isPrivate);
    const prev=latest(state.releases,expected.gameVersion);
    let prior={predecessor:null,archiveSha256:null,installers:{}};
    fs.mkdirSync(file("prior"));
    if(prev){
      const tag=prev.tag_name;
      const previous={channel:"stable",gameVersion:tag.slice(1),sourceCommit:prev.target_commitish};
      assert.equal(api.state(tag).tag,previous.sourceCommit,"Previous tag changed");
      const get=(name,limit)=>{
        const asset=prev.assets.find(a=>a.name===name);
        assert(asset&&asset.size<=limit);
        const dest=file(name);
        api.download(asset.id,dest);
        return small(dest,limit);
      };
      const manifest=verifySignedReleaseManifest({expected:previous,publicKey:env.ERAFIELD_RELEASE_PUBLIC_KEY,
        expectedKeySha256:env.ERAFIELD_RELEASE_KEY_SHA256,manifestBytes:get("release-manifest.json",8*1024**2),
        signature:get("release-manifest.sig",64)});
      prior=priorState(manifest,get("stable-review.json",1024**2));
      requireUnsignedWindows(env,manifest);
    }
    fs.writeFileSync(file("prior/state.json"),encode(prior),{flag:"wx"});
    output("version",expected.gameVersion);
    output("fingerprint",env.ERAFIELD_RELEASE_KEY_SHA256);
  }else if(mode==="smoke"){
    const state=JSON.parse(small(file("prior/state.json"),1024**2));
    if(state.predecessor){
      const row=state.installers[process.platform+"-"+process.arch];
      download("v"+state.predecessor.identity.gameVersion,row.path,file("prior"));
      assert.deepEqual(await fileRow(file("prior",row.path)),row);
    }
    await restoreMaps(temp,false);
  }else if(mode==="maps"){
    await restoreMaps(temp,true);
  }else if(mode==="web"){
    assert(!env.GH_TOKEN);
    const {prepareSeeds}=await import("../erafield-release-custody.mjs");
    prepareSeeds(file("base/payload/server/seed"));
    execFileSync(process.execPath,["scripts/erafield-web-preview.mjs","--stable",expected.sourceCommit],
      {env:{...env,ERAFIELD_WEB_MAP_CACHE:file("cache"),ERAFIELD_WEB_SEED_ROOT:process.cwd()},stdio:"inherit"});
    const site=path.resolve("dist-erafield-stable-site");
    const id=identity(JSON.parse(small(path.join(site,"play/assets/erafield-build.json"),65536)),expected,"web");
    assert.match(id.build,/^[1-9]\d{12}$/);
    output("build",id.build);
  }else throw Error("Unknown stable input");
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main(process.argv[2]);
