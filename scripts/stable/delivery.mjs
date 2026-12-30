// Join independently tested outputs. Only the final publish command needs write access.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import {small,verifySignedReleaseManifest,windowsUnsignedWarning} from "../../electron/erafieldReleaseVerification.mjs";
import {readReleaseExpectation} from "../erafield-release-delivery.mjs";
import {verifyWindowsBuildPlan} from "../erafield-windows-install-plan.mjs";
import {prepareWebCandidate} from "../erafield-website-delivery.mjs";
import {makeStableManifest} from "../erafield-prepare-stable.mjs";
import {packStableAssets,fileRow,github,reviewDraft,verifyHead} from "../erafield-stable-release.mjs";
import {hash,encode} from "../desktop/policy.mjs";
import {dispatch,priorState,checkLanding,requireUnsignedWindows} from "./inputs.mjs";
import {requireStableAccess} from "./site-access.mjs";

import {installerLinks} from "../desktop/installer-links.mjs";

const env=process.env;
const targets={"win32-x64":"exe","darwin-arm64":"command","linux-x64":"run"};
const installer=(version,target)=>"erafield-stable-"+version+"-setup."+targets[target];
const reviewName="stable-review.json";

export function checkSmoke(result,{target,plan,planSha256,row,certificate}){
  assert.equal(result.target,target);
  assert.equal(result.sourceCommit,plan.identity.sourceCommit);
  assert.equal(result.build,plan.identity.build);
  assert.equal(result.planSha256,planSha256);
  assert.equal(result.signerCertificateSha256,target==="win32-x64"?certificate:null);
  assert.deepEqual(result.installer,row);
  assert.equal(result.upgrade,!!plan.predecessor);
  for(const key of ["freshInstall","geographyProvisioned","campaignReopened","betaProfilePreserved"])
    assert.equal(result[key],true,"Missing native check: "+key);
  assert.equal(row.path,installer(plan.identity.gameVersion,target));
  return {installerSha256:row.sha256,freshInstall:true,geographyProvisioned:true,
    campaignReopened:true,betaProfilePreserved:true,upgrade:result.upgrade};
}

export async function assemble({at,site,expected,landingBytes,expectedKeySha256}){
  const read=(name,limit=1024**2)=>small(at(name),limit);
  const bytes=read("proposal/plan.json",16*1024**2);
  const planOptions={expected,bytes,signature:read("approved/plan.sig",64),publicKey:read("approved/public.pem",16384),
    expectedTree:execFileSync("git",["rev-parse","HEAD^{tree}"],{encoding:"utf8"}).trim(),expectedKeySha256};
  const plan=verifyWindowsBuildPlan(planOptions);
  assert.equal(plan.identity.build,env.ERAFIELD_STABLE_BUILD);
  const {web}=await prepareWebCandidate({site,expected,desktopIdentity:plan.identity,landingBytes});
  assert.equal(web.identity.build,plan.identity.build,"Different desktop and web builds");
  const receiptBytes=read("products/win32-x64/windows-builder-receipt.json",16*1024**2);
  requireUnsignedWindows(env);
  const certificate=null;
  const review={schema:"erafield-stable-review/1",status:"approved",reviewedBy:"GitHub Actions run "+env.GITHUB_RUN_ID,
    receiptSha256:hash(receiptBytes),webAccepted:true,webSha256:hash(encode(web)),signerCertificateSha256:certificate,
    planSha256:hash(bytes),predecessor:plan.predecessor?.identity.gameVersion??null,platforms:{},
    archiveSha256:plan.image.find(r=>r.path==="resources/app.asar").sha256};
  Object.assign(review,{windowsPublisher:"unsigned",unsignedWarning:windowsUnsignedWarning(expected.gameVersion)});
  const platformDir=at("products");
  for(const [target,ext] of Object.entries(targets)){
    const name=installer(expected.gameVersion,target);
    const proof=JSON.parse(read("tests/"+target+"/smoke.json"));
    const row=await fileRow(at("products",target,name));
    const checks=checkSmoke(proof,{target,plan,planSha256:hash(bytes),row,certificate});
    if(ext==="exe"){
      assert.deepEqual(proof.installed.filter(r=>r.path!=="uninstall.exe"),JSON.parse(receiptBytes).image);
      Object.assign(review,checks,{installed:proof.installed});
    }else{
      const receipt=target+".json";
      review.platforms[target]={...checks,receiptSha256:hash(read("products/"+target+"/"+receipt))};
      fs.renameSync(at("products",target,receipt),at("products",receipt));
    }
    fs.renameSync(at("products",target,name),at("products",name));
  }
  const exe=installer(expected.gameVersion,"win32-x64"),signedInstaller=at("products",exe);
  const reviewBytes=encode(review);
  const manifest=await makeStableManifest({planOptions,receiptBytes,site,landingBytes,platformDir,certificate,
    reviewBytes,signedInstaller,unsignedInstaller:signedInstaller});
  priorState(manifest,reviewBytes);
  fs.mkdirSync(at("metadata"));
  fs.writeFileSync(at("metadata",reviewName),reviewBytes,{flag:"wx"});
  fs.writeFileSync(at("metadata/release-manifest.json"),encode(manifest),{flag:"wx"});
}

export function stableInstallNotes(m,files,landing){
  const {table,terminal}=installerLinks("stable",m.gameVersion,files);
  const maps=[...landing.matchAll(/href="(https:\/\/github\.com\/erafield\/erafield\/releases\/download\/beta-v0\.2\.3\/erafield-geo-[a-f0-9]{64}-\d{4}\.part)"/g)];
  assert.equal(maps.length,9,"Missing stable map files");
  assert.equal(new Set(maps.map(m=>m[1])).size,9,"Missing stable map files");
  return [table,"Download just the installer for your system. Setup downloads missing maps (up to 3.4 GB) and reuses verified maps. Reopen Setup to resume an interrupted download.",
    "<details>\n<summary>Optional offline installation and map files</summary>\n\nSave all nine files beside the installer with their original names. Use `/OFFLINE` on Windows or add `--offline` to the command on macOS and Linux.\n\n"+maps.map(([,url],i)=>"- [Map file "+(i+1)+" of 9]("+url+")").join("\n")+"\n\n</details>",
    "**Windows** - Close erafield and open the `.exe`. "+windowsUnsignedWarning(m.gameVersion),
    "The macOS app is not notarized.",terminal,"[Play in browser](https://erafield.net/play/)",
    "Desktop and browser build "+m.web.identity.build+". Source "+m.web.identity.sourceCommit
  ].join("\n\n");
}

export function checkLegacyDraft(releases,version){
  const old=releases.filter(r=>r.draft&&r.tag_name==="v"+version);
  if(!old.length)return null;
  assert.equal(old.length,1,"Review conflicting stable drafts");
  const [r]=old;
  assert(version==="1.0.0"&&r.id===500172907&&r.target_commitish==="b201c290f8aecf699ff7bd40204a12457d0d0efb"&&
    r.assets.find(a=>a.name==="release-manifest.json")?.digest==="sha256:79770ab5e6491516b19eb6975b2845a3cc7b0478270f47180524b50e4c8ad410",
    "Unrecognized draft already owns this version");
  return r.id;
}

async function publish({at,expected,expectedPrivate,landingBytes,expectedKeySha256,publicKey}){
  assert.equal(env.PUBLISH,"true");
  assert.equal(env.SITE_KEY,expectedKeySha256);
  requireStableAccess(expectedPrivate?"private":"public",env.SITE_PLAY_ACCESS);
  const api=github(env.GITHUB_REPOSITORY,expectedPrivate);
  const tag="v"+expected.gameVersion;
  const state=api.state(tag);
  verifyHead(state,expected,expectedPrivate);
  const old=checkLegacyDraft(state.releases,expected.gameVersion);
  const bundle=at("bundle"),pin=env.MANIFEST_SHA256;
  const manifestBytes=small(path.join(bundle,"release-manifest.json"),8*1024**2);
  assert.equal(hash(manifestBytes),pin);
  const m=verifySignedReleaseManifest({manifestBytes,signature:small(path.join(bundle,"release-manifest.sig"),64),
    publicKey,expectedKeySha256,expected});
  requireUnsignedWindows(env);
  assert.equal(m.evidence.windowsPublisher,"unsigned");
  priorState(m,small(path.join(bundle,reviewName),1024**2));
  assert.match(env.GITHUB_RUN_ID,/^[1-9]\d+$/);
  const stagingTag="stable-staging-"+env.GITHUB_RUN_ID;
  const notes=stableInstallNotes(m,fs.readdirSync(bundle),landingBytes.toString("utf8"));
  const draft=api.create(stagingTag,expected,notes);
  assert(draft.draft&&draft.tag_name===stagingTag&&draft.target_commitish===expected.sourceCommit&&draft.assets.length===0);
  console.log("Created staging draft",draft.id);
  for(const name of fs.readdirSync(bundle)){
    const file=path.join(bundle,name);
    assert([reviewName,"release-manifest.json","release-manifest.sig",...Object.keys(targets)
      .map(t=>installer(expected.gameVersion,t))].includes(name)||/^erafield-web-site-\d{4}\.zip$/.test(name));
    api.upload(draft.id,file);
    fs.unlinkSync(file); // Only this disposable runner's copy. Read every uploaded byte back below.
  }
  const result=await reviewDraft({expected,expectedPrivate,publicKey,expectedKeySha256,landingBytes,id:draft.id,
    pin,stagingTag,requireReview:true,work:at("review"),publish:true,api:{...api,publish(id,revision){
      const current=api.state(tag);
      verifyHead(current,expected,expectedPrivate);
      assert.equal(checkLegacyDraft(current.releases,expected.gameVersion),old);
      if(old)api.preserveDraft(old);
      api.publish(id,revision);
    }}});
  assert(result.published);
  fs.appendFileSync(env.GITHUB_OUTPUT,"version="+result.version+"\nmanifest_sha256="+pin+"\n");
}

async function main(mode){
  const expected=readReleaseExpectation({root:process.cwd(),channel:"stable",reviewedCommit:env.GITHUB_SHA});
  const expectedPrivate=dispatch(env,expected);
  const temp=fs.realpathSync.native(env.RUNNER_TEMP),at=(...args)=>path.join(temp,...args);
  const landingBytes=fs.readFileSync("erafield-site/index.html");
  checkLanding(landingBytes.toString("utf8"),expected.gameVersion);
  const options={expected,expectedPrivate,landingBytes,at,site:at("site"),
    expectedKeySha256:env.ERAFIELD_RELEASE_KEY_SHA256,publicKey:env.ERAFIELD_RELEASE_PUBLIC_KEY};
  if(mode==="assemble")return assemble(options);
  if(mode==="publish")return publish(options);
  assert.equal(mode,"pack");
  const {site,expectedKeySha256}=options;
  const manifestOptions={expected,expectedKeySha256,publicKey:small(at("approved/public.pem"),16384),
    manifestBytes:small(at("metadata/release-manifest.json"),8*1024**2),signature:small(at("metadata/release-manifest.sig"),64)};
  const manifest=verifySignedReleaseManifest(manifestOptions);
  const reviewBytes=small(at("metadata",reviewName),1024**2);
  priorState(manifest,reviewBytes);
  const pack=await packStableAssets({site,installer:at("installers",manifest.desktop.installer.path),
    landingBytes,manifestOptions,output:at("bundle")});
  fs.writeFileSync(at("bundle",reviewName),reviewBytes,{flag:"wx"});
  fs.appendFileSync(env.GITHUB_OUTPUT,"manifest_sha256="+pack.manifestSha256+"\n");
  fs.appendFileSync(env.GITHUB_STEP_SUMMARY,"Verified "+pack.tag+" at "+pack.target+" with three desktop installers and the matching browser game. Manifest SHA-256 "+pack.manifestSha256+".\n");
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main(process.argv[2]);
