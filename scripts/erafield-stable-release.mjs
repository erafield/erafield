// Stable desktop + /play. Input bytes and trust anchors come from different
// places. No private signing key, installer execution or Pages access here.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {small,directory,checkFile,checkTree,releaseTag,verifySignedReleaseManifest,windowsUnsignedWarning} from "../electron/erafieldReleaseVerification.mjs";
import {readReleaseExpectation} from "./erafield-release-delivery.mjs";
import {packStableWebsite,stageWebsiteDeployment,checkWebsiteDeployment} from "./erafield-website-delivery.mjs";
import {parseGameVersion,versionOrder} from "../src/runtime/erafieldVersion.js";

const ROOT=fileURLToPath(new URL("../",import.meta.url));
import {clientRepository,repositoryId} from "./erafield-private-repository.mjs";
const manifest="release-manifest.json", signature="release-manifest.sig";
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const need=(ok,msg)=>{if(!ok)throw Error(msg);};
const ordered=(a,b)=>a.path<b.path?-1:a.path>b.path?1:0;
const zip=/^erafield-web-site-[0-9]{4}\.zip$/;
const tagFor=e=>releaseTag("stable",e.gameVersion);
const safeId=n=>Number.isSafeInteger(n)&&n>0;
const commit=s=>typeof s==="string"&&/^[a-f0-9]{40}$/.test(s);
const digest=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
const git=(...args)=>execFileSync("git",["-C",ROOT,...args],{maxBuffer:32*1024*1024});
function stable(expected){
  need(expected?.channel==="stable"&&commit(expected.sourceCommit)&&parseGameVersion(expected.gameVersion,"stable"),"Expected exact stable source");
}
export async function fileRow(file){
  const stat=fs.lstatSync(file);
  need(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<2**31,"Invalid release asset");
  const h=createHash("sha256");
  for await(const chunk of fs.createReadStream(file))h.update(chunk);
  return {path:path.basename(file),bytes:stat.size,sha256:h.digest("hex")};
}
function requireGame(site,files){
  need(files.some(r=>r.path==="play/assets/regions.pmtiles"&&r.bytes>=16384),"Missing playable region map");
  const html=small(path.join(site,"play/index.html"),25*1024*1024).toString("utf8");
  const entry=html.match(/<script\b[^>]*\btype="module"[^>]*\bsrc="\/(play\/assets\/[A-Za-z0-9._-]+\.js)"/);
  need(entry&&files.some(r=>r.path===entry[1]&&r.bytes>0),"Missing game entry module");
}
function installerName(e){return "erafield-stable-"+e.gameVersion+"-setup.exe";}
function installerNames(e){return ["exe","command","run"].map(ext=>installerName(e).replace(/exe$/,ext));}
function desktopRows(m){
  need(m.schema==="erafield-release-delivery/3","Combined release requires all three stable installers");
  return [m.desktop.installer,...Object.values(m.desktop.platforms).map(p=>p.installer)];
}
async function verifyInstaller(file,row){
  await checkFile(file,row);
  const fd=fs.openSync(file,"r");
  try{
    const expected=row.path.endsWith(".exe")?"MZ":"#!/bin/bash\n";
    const magic=Buffer.alloc(expected.length);
    need(fs.readSync(fd,magic,0,magic.length,0)===magic.length&&magic.toString()===expected,"Invalid desktop installer");
  }finally{fs.closeSync(fd);}
}

// Build the exact upload set from an already signed stable delivery. A fresh
// directory and exclusive writes keep a partial or older build out of the set.
export async function packStableAssets({site,installer,manifestOptions,landingBytes,output}){
  const {expected,manifestBytes,signature:signatureBytes}=manifestOptions;
  stable(expected);
  const m=verifySignedReleaseManifest(manifestOptions);
  need(path.basename(installer)===m.desktop.installer.path,"Unexpected installer name");
  const installers=desktopRows(m);
  const source=row=>path.join(path.dirname(installer),row.path);
  for(const row of installers)await verifyInstaller(source(row),row);
  need(path.isAbsolute(output)&&!fs.existsSync(output),"Fresh release output required");
  directory(path.dirname(output));
  requireGame(site,m.web.files);
  const names=await packStableWebsite({site,assets:output,manifestOptions,landingBytes});
  fs.writeFileSync(path.join(output,manifest),manifestBytes,{flag:"wx"});
  fs.writeFileSync(path.join(output,signature),signatureBytes,{flag:"wx"});
  for(const row of installers){
    const dest=path.join(output,row.path);
    fs.copyFileSync(source(row),dest,fs.constants.COPYFILE_EXCL);
    await verifyInstaller(dest,row);
  }
  const rows=[];
  for(const name of [...names,manifest,signature,...installers.map(r=>r.path)])rows.push(await fileRow(path.join(output,name)));
  await checkTree(output,rows.sort(ordered));
  return {tag:tagFor(expected),target:expected.sourceCommit,manifestSha256:hash(manifestBytes),assets:rows,published:false};
}

export function assertDispatch(env,expected){
  stable(expected);
  const repo=env.GITHUB_REPOSITORY;
  need(repo===clientRepository&&env.GITHUB_REPOSITORY_ID===String(repositoryId)&&env.GITHUB_EVENT_NAME==="workflow_dispatch"&&env.GITHUB_REF==="refs/heads/main"&&
    env.GITHUB_SHA===expected.sourceCommit&&env.GITHUB_WORKFLOW_REF===repo+"/.github/workflows/erafield-stable-release.yml@refs/heads/main",
    "Expected reviewed main dispatch");
  need(/^[1-9]\d*$/.test(env.DRAFT_ID)&&safeId(Number(env.DRAFT_ID))&&digest(env.MANIFEST_SHA256),"Specify the approved draft ID and manifest SHA-256");
}

function inventory(release,id,expected,draft,tag=tagFor(expected)){
  need(release.id===id&&release.draft===draft&&release.prerelease===false&&release.tag_name===tag&&
    release.target_commitish===expected.sourceCommit,"Incorrect stable draft or target");
  const assets=release.assets;
  need(Array.isArray(assets)&&assets.length>=4&&assets.length<=100,"Invalid asset count");
  const names=new Set(),ids=new Set();
  for(const a of assets){
    need(safeId(a.id)&&!ids.has(a.id)&&typeof a.name==="string"&&!names.has(a.name)&&
      (a.name===manifest||a.name===signature||a.name==="stable-review.json"||installerNames(expected).includes(a.name)||zip.test(a.name))&&
      a.state==="uploaded"&&Number.isSafeInteger(a.size)&&a.size>0&&a.size<2**31&&
      typeof a.digest==="string"&&/^sha256:[0-9a-f]{64}$/.test(a.digest),"Unexpected or incomplete release asset");
    names.add(a.name);ids.add(a.id);
  }
  need([manifest,signature,...installerNames(expected)].every(n=>names.has(n)),"Missing release asset");
  const rows=assets.map(a=>({path:a.name,id:a.id,bytes:a.size,sha256:a.digest.slice(7)})).sort(ordered);
  need(rows.find(r=>r.path===signature).bytes===64&&rows.find(r=>r.path===manifest).bytes<=8*1024*1024,"Invalid metadata sizes");
  return rows;
}
function stateKey(release,rows){
  return JSON.stringify([release.name,release.body,release.updated_at,rows]);
}
export function verifyHead(state,expected,expectedPrivate=true){
  need(state.id===repositoryId&&typeof expectedPrivate==="boolean"&&state.private===expectedPrivate&&state.archived===false&&state.main===expected.sourceCommit,"Repository identity, privacy or main changed");
  need(state.tag===null,"Stable tag already exists");
  for(const item of state.releases){
    if(item.draft||item.prerelease)continue;
    const name=item.tag_name;
    if(/^v\d+\.\d+\.\d+$/.test(name))need(versionOrder(expected.gameVersion,name.slice(1))>0,"Stable downgrade or duplicate");
  }
}

// A readback of the uploaded draft, including every ZIP member, precedes the
// only publication operation. No release script from the draft is executed.
export async function reviewDraft({expected,id,pin,publicKey,expectedKeySha256,landingBytes,work,api,publish=false,expectedPrivate=true,stagingTag=tagFor(expected),requireReview=false}){
  stable(expected);
  need(safeId(id)&&digest(pin)&&typeof publish==="boolean","Invalid reviewed draft");
  need(path.isAbsolute(work)&&!fs.existsSync(work),"Fresh staging directory required");
  directory(path.dirname(work));
  const tag=tagFor(expected);
  verifyHead(await api.state(tag),expected,expectedPrivate);
  const draft=await api.release(id),rows=inventory(draft,id,expected,true,stagingTag);
  const row=name=>rows.find(r=>r.path===name);
  need(row(manifest).sha256===pin,"Unreviewed release manifest");
  const archives=path.join(work,"archives");
  fs.mkdirSync(work);fs.mkdirSync(archives);
  async function download(r){
    const file=path.join(zip.test(r.path)?archives:work,r.path);
    await api.download(r.id,file);
    await checkFile(file,r);
    return file;
  }
  const opts={expected,expectedKeySha256,publicKey,
    manifestBytes:small(await download(row(manifest)),8*1024*1024),
    signature:small(await download(row(signature)),64)};
  const m=verifySignedReleaseManifest(opts);
  if(requireReview||row("stable-review.json")){
    const evidence=row("stable-review.json");
    need(evidence&&evidence.bytes<=1024*1024&&evidence.sha256===m.evidence.webAcceptanceSha256,"Missing signed native review");
    await download(evidence);
  }
  if(m.evidence.windowsPublisher==="unsigned"){
    const warning=windowsUnsignedWarning(m.gameVersion);
    need(draft.body?.includes(warning)&&landingBytes.includes(warning),"Missing unsigned Windows publisher warning");
  }
  for(const entry of desktopRows(m)){
    const installer=row(entry.path);
    need(installer&&installer.bytes===entry.bytes&&installer.sha256===entry.sha256,"Installer differs from signed manifest");
    await verifyInstaller(await download(installer),entry);
  }
  const zips=rows.filter(r=>zip.test(r.path));
  let part=1,size=0;
  for(const asset of m.web.files){
    if(size+asset.bytes>2**30){part++;size=0;}
    size+=asset.bytes;
  }
  need(zips.length===part&&zips.every((r,i)=>r.path==="erafield-web-site-"+String(i+1).padStart(4,"0")+".zip"),"Wrong web archive set");
  for(const r of zips)await download(r);
  const output=path.join(work,"staged");
  await stageWebsiteDeployment({mode:"stable-release",archives,output,manifestOptions:opts,releaseLanding:landingBytes,
    reviewedLanding:landingBytes,reviewedCommit:expected.sourceCommit});
  await checkWebsiteDeployment(output,"stable-release");
  requireGame(path.join(output,"site"),m.web.files);
  const again=await api.release(id);
  need(stateKey(draft,rows)===stateKey(again,inventory(again,id,expected,true,stagingTag)),"Draft changed during review");
  verifyHead(await api.state(tag),expected,expectedPrivate);
  if(publish){
    await api.publish(id,expected);
    const live=await api.release(id);
    need(JSON.stringify(rows)===JSON.stringify(inventory(live,id,expected,false)),"Published asset readback differs");
    const after=await api.state(tag);
    need(after.id===repositoryId&&after.private===expectedPrivate&&after.archived===false&&
      after.main===expected.sourceCommit&&after.tag===expected.sourceCommit,"Published tag target mismatch or repository changed");
  }
  return {published:publish,version:expected.gameVersion,commit:expected.sourceCommit,tag,manifestSha256:pin};
}

export function github(repo,expectedPrivate=true){
  const gh=(args,opts={})=>execFileSync("gh",["api","--hostname","github.com",...args],
    {maxBuffer:32*1024*1024,windowsHide:true,...opts});
  const binaryFlags=gh(["--help"]).toString("utf8").includes("--allow-escape-sequences")?["--allow-escape-sequences"]:[];
  const base="repos/"+repo;
  const get=(route,...flags)=>JSON.parse(gh([base+route,...flags]));
  return {
    state(tag){
      const refs=get("/git/matching-refs/tags/"+tag);
      const ref=refs.find(r=>r.ref==="refs/tags/"+tag);
      const {id,archived,private:isPrivate,full_name}=get("");
      need(full_name===repo && id===repositoryId && repo===clientRepository && isPrivate===expectedPrivate && archived===false,"Repository changed");
      return {id,archived,private:isPrivate,main:get("/git/ref/heads/main").object.sha,
        tag:ref?ref.object.sha:null,releases:get("/releases?per_page=100","--paginate","--slurp").flat()};
    },
    create(tag,expected,body){
      return get("/releases","--method","POST","-f","tag_name="+tag,"-f","target_commitish="+expected.sourceCommit,
        "-F","draft=true","-F","prerelease=false","-f","name=erafield "+expected.gameVersion,"-f","body="+body);
    },
    upload(id,file){
      need(safeId(id),"Invalid upload destination");
      // Use the immutable ID, even when an older draft has the same version.
      const res=JSON.parse(gh(["https://uploads.github.com/"+base+"/releases/"+id+"/assets?name="+encodeURIComponent(path.basename(file)),
        "--method","POST","-H","Content-Type: application/octet-stream","--input",file]));
      need(res.name===path.basename(file)&&res.state==="uploaded","Asset upload failed");
    },
    release:id=>get("/releases/"+id),
    download(id,file){
      const fd=fs.openSync(file,"wx");
      // Binary releases can contain escape bytes. Only write them to the new file handle.
      try{gh([...binaryFlags,base+"/releases/assets/"+id,"-H","Accept: application/octet-stream"],{stdio:["ignore",fd,"pipe"]});}
      finally{fs.closeSync(fd);}
    },
    preserveDraft(id){
      need(id===500172907,"Unexpected previous draft");
      const tag="superseded-draft-"+id;
      const saved=get("/releases/"+id,"--method","PATCH","-F","draft=true","-f","tag_name="+tag);
      need(saved.draft&&saved.tag_name===tag&&saved.id===id,"Failed to retain old draft");
    },
    publish(id,expected){
      gh([base+"/releases/"+id,"--method","PATCH","-F","draft=false","-F","prerelease=false","-f","make_latest=true",
        "-f","target_commitish="+expected.sourceCommit,"-f","tag_name="+tagFor(expected)]);
    }
  };
}

async function main(){
  const [mode,reviewedCommit,...args]=process.argv.slice(2);
  const expected=readReleaseExpectation({root:ROOT,channel:"stable",reviewedCommit});
  const landingBytes=git("show",reviewedCommit+":erafield-site/index.html");
  const expectedKeySha256=process.env.ERAFIELD_RELEASE_KEY_SHA256;
  need(digest(expectedKeySha256),"Missing trusted key fingerprint");
  if(mode==="pack"){
    need(args.length===5&&args.every(p=>path.isAbsolute(p)),"Supply absolute signed setup, manifest, signature, public key and fresh output paths");
    const [installer,doc,sig,pem,output]=args;
    const manifestOptions={expected,expectedKeySha256,manifestBytes:small(doc,8*1024*1024),
      signature:small(sig,64),publicKey:small(pem,16384)};
    const result=await packStableAssets({site:path.join(ROOT,"dist-erafield-stable-site"),installer,manifestOptions,landingBytes,output});
    console.log(JSON.stringify(result));return;
  }
  need(args.length===0&&["check-draft","publish"].includes(mode),"Invalid stable command");
  const env=process.env;
  assertDispatch(env,expected);
  need(env.GH_TOKEN&&env.ERAFIELD_RELEASE_PUBLIC_KEY&&env.RUNNER_TEMP&&env.GITHUB_OUTPUT,"Missing release configuration");
  const result=await reviewDraft({expected,landingBytes,publicKey:env.ERAFIELD_RELEASE_PUBLIC_KEY,expectedKeySha256,
    id:Number(env.DRAFT_ID),pin:env.MANIFEST_SHA256,work:path.join(fs.realpathSync.native(env.RUNNER_TEMP),"stable-review"),
    api:github(env.GITHUB_REPOSITORY),publish:mode==="publish"});
  console.log(JSON.stringify(result));
  if(result.published)fs.appendFileSync(env.GITHUB_OUTPUT,"version="+result.version+"\nmanifest_sha256="+result.manifestSha256+"\n");
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
