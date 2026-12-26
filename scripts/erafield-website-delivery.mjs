// Normal stable-release web assets. No hosting or GitHub writes here.
import fs from "node:fs";
import path from "node:path";
import {spawnSync,execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {checkSourceOffer} from "./erafield-web-release.mjs";
import {describeStableWeb,identity} from "../electron/erafieldReleaseVerification.mjs";
import {normalizeGameBuildIdentity,parseGameVersion} from "../src/runtime/erafieldVersion.js";
import {verifySignedReleaseManifest,verifyStableSite,checkTree,readReleaseExpectation} from "./erafield-release-delivery.mjs";
const ROOT=fileURLToPath(new URL("../",import.meta.url));
const py=fileURLToPath(new URL("./erafield-web-release-archives.py",import.meta.url));
const sha=b=>createHash("sha256").update(b).digest("hex");
const need=(ok,msg)=>{if(!ok)throw Error(msg);};
const hex=(s,n)=>typeof s==="string"&&new RegExp("^[a-f0-9]{"+n+"}$").test(s);
const regular=(f,limit)=>{const s=fs.lstatSync(f);need(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&s.size>0&&s.size<=limit,"Invalid file: "+f);return fs.readFileSync(f);};
const stable=(id)=>{const n=normalizeGameBuildIdentity(id);need(n&&n.channel==="stable"&&n.sourceState==="clean"&&n.platform==="web","Expected accepted stable web identity");return n;};
function exactIdentity(a,b){return JSON.stringify(stable(a))===JSON.stringify(stable(b));}
function runArchive(mode,inventory,source,dest){
 const r=spawnSync(process.platform==="win32"?"python":"python3",[py,mode,source,dest],{input:JSON.stringify(inventory),encoding:"utf8",maxBuffer:1024*1024,windowsHide:true});
 need(r.status===0,"Web archive "+mode+" refused: "+(r.stderr||r.error?.message||"unknown failure"));return JSON.parse(r.stdout);
}
export function verifyDeploymentPin(mode,manifestBytes,pin){
 if(mode==="website-update")need(!pin,"Website updates preserve the installed game");
 else need(mode==="stable-release"&&hex(pin,64)&&sha(manifestBytes)===pin,"Published manifest differs from approved stable pack");
 return manifestBytes;
}
export function selectWebRelease({mode,reviewedCommit,releaseCommit,releaseVersion,liveIdentity}){
 need(hex(reviewedCommit,40),"Invalid reviewed main revision");
 if(mode==="website-update"){
  const live=stable(liveIdentity);
  need(!releaseCommit&&!releaseVersion,"Website updates derive the game from live identity, not an arbitrary tag");
  return {channel:"stable",gameVersion:live.gameVersion,sourceCommit:live.sourceCommit,liveIdentity:live};
 }
 need(mode==="stable-release"&&hex(releaseCommit,40)&&parseGameVersion(releaseVersion)?.channel==="stable","Invalid stable release selection");
 return {channel:"stable",sourceCommit:releaseCommit,gameVersion:releaseVersion};
}
export function verifyReleaseMetadata({release,tagCommit,expected}){
 need(release&&release.tagName==="v"+expected.gameVersion&&release.isDraft===false&&release.isPrerelease===false&&tagCommit===expected.sourceCommit,"Published stable release or tag identity mismatch");
}
export async function packStableWebsite({site,assets,manifestOptions,landingBytes}){
 const m=verifySignedReleaseManifest(manifestOptions);
 need(m.channel==="stable","Only stable may supply this site");
 await verifyStableSite({site,m,expected:manifestOptions.expected,landingBytes});
 need(path.isAbsolute(assets)&&!fs.existsSync(assets),"Fresh archive output required");
 return runArchive("pack",m.web.files,site,assets);
}
export async function stageWebsiteDeployment({mode,archives,output,manifestOptions,releaseLanding,reviewedLanding,reviewedCommit,liveIdentity}){
 const m=verifySignedReleaseManifest(manifestOptions);
 need(m.channel==="stable","Only stable web may be deployed");
 need(hex(reviewedCommit,40)&&Buffer.isBuffer(reviewedLanding)&&reviewedLanding.length>0&&reviewedLanding.length<=25*1024*1024,"Invalid reviewed landing");
 need(mode==="website-update"||mode==="stable-release","Invalid deployment mode");
 if(mode==="website-update")need(exactIdentity(liveIdentity,m.web.identity),"Live game does not match signed stable release");
 need(path.isAbsolute(output)&&!fs.existsSync(output),"Fresh deployment directory required");
 const parent=path.dirname(output);need(fs.realpathSync.native(parent)===parent,"Redirected deployment parent");
 fs.mkdirSync(output);
 const site=path.join(output,"site");
 runArchive("unpack",m.web.files,archives,site);
 await verifyStableSite({site,m,expected:manifestOptions.expected,landingBytes:releaseLanding});
 if(mode==="stable-release")need(reviewedCommit===m.sourceCommit&&reviewedLanding.equals(releaseLanding),"Stable deploy must use exact released landing revision");
 checkSourceOffer(reviewedLanding,fs.readFileSync(path.join(site,"play/index.html"),"utf8"),m.sourceCommit);
 if(mode==="website-update")fs.writeFileSync(path.join(site,"index.html"),reviewedLanding);
 const finalRows=m.web.files.map(r=>r.path==="index.html"?{path:r.path,bytes:reviewedLanding.length,sha256:sha(reviewedLanding)}:r);
 await checkTree(site,finalRows);
 const receipt={schema:"erafield-web-deployment/1",status:"verified-complete-site",mode,reviewedCommit,gameCommit:m.sourceCommit,gameVersion:m.gameVersion,webIdentity:m.web.identity,manifestSha256:sha(manifestOptions.manifestBytes),landingSha256:sha(reviewedLanding),files:finalRows,deployed:false};
 fs.writeFileSync(path.join(output,"website-receipt.json"),JSON.stringify(receipt,null,2)+"\n",{flag:"wx"});
 return receipt;
}
export async function checkWebsiteDeployment(output,mode,liveIdentity){
 const receipt=JSON.parse(regular(path.join(output,"website-receipt.json"),8*1024*1024));
 need(receipt.schema==="erafield-web-deployment/1"&&receipt.status==="verified-complete-site"&&receipt.deployed===false&&receipt.mode===mode,"Invalid website receipt");
 if(mode==="website-update")need(exactIdentity(liveIdentity,receipt.webIdentity),"Live game changed before upload");
 await checkTree(path.join(output,"site"),receipt.files);
 return receipt;
}
export function verifyLiveWebsite(output,liveIdentity,landingBytes){
 const receipt=JSON.parse(regular(path.join(output,"website-receipt.json"),8*1024*1024));
 need(receipt.status==="verified-complete-site"&&exactIdentity(liveIdentity,receipt.webIdentity),"Live stable game identity mismatch");
 need(Buffer.isBuffer(landingBytes)&&sha(landingBytes)===receipt.landingSha256,"Live landing page mismatch");
 return {gameCommit:receipt.gameCommit,gameVersion:receipt.gameVersion,landingSha256:receipt.landingSha256};
}
const git=(...args)=>execFileSync("git",["-C",ROOT,...args],{maxBuffer:32*1024*1024});
// This unsigned handoff cannot authorize a deployment or replace a signature.
export async function prepareWebCandidate({site,expected,desktopIdentity,landingBytes}){
 need(expected?.channel==="stable"&&hex(expected.sourceCommit,40),"Expected reviewed stable release");
 const desktop=identity(desktopIdentity,expected,"desktop");
 const web=await describeStableWeb(site,expected);
 await verifyStableSite({site,m:{...expected,web},expected,landingBytes});
 checkSourceOffer(landingBytes,fs.readFileSync(path.join(site,"play/index.html"),"utf8"),expected.sourceCommit);
 return {schema:"erafield-web-candidate/1",...expected,desktopIdentity:desktop,web};
}
async function main(){
 const [command,...args]=process.argv.slice(2);
 if(command==="candidate"){
  const [reviewedCommit,desktopFile,output]=args;
  need(args.length===3&&hex(reviewedCommit,40)&&git("rev-parse","HEAD").toString().trim()===reviewedCommit,"Checkout mismatch");
  const expected=readReleaseExpectation({root:ROOT,channel:"stable",reviewedCommit});
  const site=path.join(ROOT,"dist-erafield-stable-site");
  const dest=path.resolve(output);
  const rel=path.relative(ROOT,fs.realpathSync.native(path.dirname(dest)));
  need(rel===".."||rel.startsWith(".."+path.sep)||path.isAbsolute(rel),"Keep candidate outside the source and site");
  const review=await prepareWebCandidate({site,expected,desktopIdentity:JSON.parse(regular(desktopFile,65536)),landingBytes:git("show",reviewedCommit+":erafield-site/index.html")});
  readReleaseExpectation({root:ROOT,channel:"stable",reviewedCommit});
  fs.writeFileSync(dest,JSON.stringify(review)+"\n",{flag:"wx"});
  console.log(JSON.stringify({status:"unsigned",files:review.web.files.length,gameVersion:review.gameVersion}));return;
 }
 if(command==="pack"){
  const [reviewedCommit,manifestFile,signatureFile,keyFile,site,assets]=args;
  need(args.length===6&&hex(reviewedCommit,40)&&git("rev-parse","HEAD").toString().trim()===reviewedCommit,"Checkout mismatch");
  const raw=regular(manifestFile,8*1024*1024);
  const expected=readReleaseExpectation({root:ROOT,channel:"stable",reviewedCommit});
  const result=await packStableWebsite({site,assets,manifestOptions:{manifestBytes:raw,signature:regular(signatureFile,64),publicKey:regular(keyFile,16384),expectedKeySha256:process.env.ERAFIELD_RELEASE_KEY_SHA256,expected},landingBytes:git("show",reviewedCommit+":erafield-site/index.html")});
  console.log(JSON.stringify(result));return;
 }
 if(command==="check"){
  const [output,mode,liveFile]=args;
  need(args.length===3&&["stable-release","website-update"].includes(mode),"Invalid check arguments");
  const receipt=await checkWebsiteDeployment(output,mode,liveFile?JSON.parse(regular(liveFile,65536)):null);
  console.log(JSON.stringify({status:receipt.status,gameVersion:receipt.gameVersion}));return;
 }
 if(command==="live"){
  const [output,liveFile,landingFile]=args;
  need(args.length===3,"Invalid live verification arguments");
  console.log(JSON.stringify(verifyLiveWebsite(output,JSON.parse(regular(liveFile,65536)),regular(landingFile,25*1024*1024))));return;
 }
 if(command==="select"){
  need(args.length===5,"Invalid select arguments");
  const [mode,reviewedCommit,releaseCommit,releaseVersion,liveFile]=args;
  const liveIdentity=liveFile?JSON.parse(regular(liveFile,65536)):null;
  const expected=selectWebRelease({mode,reviewedCommit,releaseCommit,releaseVersion,liveIdentity});
  console.log(JSON.stringify(expected));return;
 }
 if(command==="stage"){
  const [mode,reviewedCommit,selectionFile,metadataFile,manifestFile,signatureFile,keyFile,archives,output]=args;
  need(args.length===9&&hex(reviewedCommit,40)&&git("rev-parse","HEAD").toString().trim()===reviewedCommit,"Checkout mismatch");
  const expected=JSON.parse(regular(selectionFile,65536)),release=JSON.parse(regular(metadataFile,1024*1024));
  need(expected.channel==="stable"&&hex(expected.sourceCommit,40)&&/^\d+\.\d+\.\d+$/.test(expected.gameVersion),"Invalid stable selection");
  const tagCommit=git("rev-parse","refs/tags/v"+expected.gameVersion+"^{commit}").toString().trim();
  verifyReleaseMetadata({release,tagCommit,expected});
  git("merge-base","--is-ancestor",expected.sourceCommit,reviewedCommit);
  const pkg=JSON.parse(git("show",expected.sourceCommit+":package.json")),lock=JSON.parse(git("show",expected.sourceCommit+":package-lock.json"));
  need(pkg.name==="erafield"&&pkg.private===true&&pkg.erafieldChannel==="stable"&&pkg.version===expected.gameVersion&&lock.name===pkg.name&&lock.version===pkg.version&&lock.packages?.[""]?.name===pkg.name&&lock.packages[""].version===pkg.version,"Stable release version and Git package metadata differ.");
  const releaseLanding=git("show",expected.sourceCommit+":erafield-site/index.html");
  const reviewedLanding=mode==="stable-release"?releaseLanding:git("show",reviewedCommit+":erafield-site/index.html");
  const receipt=await stageWebsiteDeployment({mode,archives,output,manifestOptions:{manifestBytes:verifyDeploymentPin(mode,regular(manifestFile,8*1024*1024),process.env.MANIFEST_SHA256),signature:regular(signatureFile,64),publicKey:regular(keyFile,16384),expectedKeySha256:process.env.ERAFIELD_RELEASE_KEY_SHA256,expected},releaseLanding,reviewedLanding,reviewedCommit:mode==="stable-release"?expected.sourceCommit:reviewedCommit,liveIdentity:expected.liveIdentity});
  console.log(JSON.stringify({status:receipt.status,gameVersion:receipt.gameVersion,gameCommit:receipt.gameCommit,files:receipt.files.length}));return;
 }
 throw Error("Use select, pack, stage, check or live.");
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
