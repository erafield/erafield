// Offline preparation from an independently approved stable desktop plan.
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {checkFile,checkAdmissionTree,directory,identity,small} from "../electron/erafieldReleaseVerification.mjs";
import {parseGameVersion,versionOrder} from "../src/runtime/erafieldVersion.js";
import {packageUnix} from "./desktop/unix.mjs";
import {DESKTOP_ASSET_PATHS} from "./erafield-desktop-assets.mjs";
import {verifyPayloadArchive} from "./erafield-payload-archive.mjs";
import {readReleaseExpectation} from "./erafield-release-delivery.mjs";
import {fileRow} from "./erafield-stable-release.mjs";
import {deriveReviewedImageRows,verifyWindowsBuildPlan} from "./erafield-windows-install-plan.mjs";

const ROOT=fileURLToPath(new URL("../",import.meta.url));
const require=createRequire(import.meta.url);
const geographyTag="beta-v0.2.3";
const geographyPin="c3f4905a49eba2ae6cf17683e7e3c56064d55233477df2d22541bfaace8876c4";
const partSize=1024**3;
const targets={"darwin-arm64":{machine:"Darwin-arm64",extension:"command",resources:"Contents/Resources"},
  "linux-x64":{machine:"Linux-x86_64",extension:"run",resources:"resources"}};
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const digest=value=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
const need=(ok,message)=>{if(!ok)throw Error(message);};
const git=(...args)=>execFileSync("git",["-C",ROOT,...args],{maxBuffer:32*1024*1024});

export function stableUnixInstallerName(target,version){
  need(Object.hasOwn(targets,target)&&parseGameVersion(version,"stable"),"Invalid stable POSIX release identity");
  return `erafield-stable-${version}-setup.${targets[target].extension}`;
}

export function renderStablePosix({target,version,review,map}){
  stableUnixInstallerName(target,version);
  need(digest(review.payload)&&digest(review.archive),"Invalid installer payload pins");
  const {predecessors={}}=review;
  need(predecessors&&typeof predecessors==="object"&&!Array.isArray(predecessors)&&
    Object.keys(predecessors).length<=1,"Invalid stable predecessor set");
  const [previous]=Object.entries(predecessors);
  if(previous)need(parseGameVersion(previous[0],"stable")&&versionOrder(version,previous[0])>0&&
    digest(previous[1])&&previous[1]!==review.archive,"Invalid stable predecessor");
  const {machine,resources}=targets[target];
  const required=new Set(DESKTOP_ASSET_PATHS),dirs=new Set(),sizes=new Map(),parts=new Map(),verify=[],assemble=[];
  const entries=JSON.parse(map)?.assets;
  need(Array.isArray(entries),"Invalid stable geography manifest");
  for(const entry of entries){
    const {path:file,bytes,sha256}=entry;
    need(required.delete(file)&&Number.isSafeInteger(bytes)&&bytes>0&&bytes<=8*partSize&&digest(sha256),"Invalid stable geography input");
    need(!sizes.has(sha256)||sizes.get(sha256)===bytes,"Inconsistent shared geography size");
    sizes.set(sha256,bytes);
    for(let subdir=path.posix.dirname(file);subdir!==".";subdir=path.posix.dirname(subdir))dirs.add(subdir);
    const sources=[];
    for(let index=0,offset=0;offset<bytes;index++,offset+=partSize){
      const name=`erafield-geo-${sha256}-${String(index).padStart(4,"0")}.part`;
      const size=Math.min(partSize,bytes-offset);
      parts.set(name,size);
      sources.push(`"$parts/${name}"`);
    }
    verify.push(`verify_file ${file} ${bytes} ${sha256}`);
    assemble.push(`cat ${sources.join(" ")} > "$geo/${file}"`);
  }
  need(!required.size,"Incomplete stable geography manifest");
  const orderedDirs=[...dirs].sort();
  const values={MACHINE:machine,VERSION:version,ASAR:`${resources}/app.asar`,ARCHIVE:review.archive,PAYLOAD:review.payload,
    PREVIOUS:previous?.[1]??"",
    GEO:sha(map),TAG:geographyTag,GEOCOUNT:orderedDirs.length+entries.length,
    VERIFYDIRS:orderedDirs.map(dir=>`owned_dir "$geo/${dir}"`).join("\n  "),
    VERIFYFILES:verify.join("\n  "),MAKEDIRS:orderedDirs.map(dir=>`mkdir "$geo/${dir}"`).join("\n  "),
    PREFLIGHT:[...parts].map(([name,size])=>`check_part ${name} ${size}`).join("\n  "),PARTS:assemble.join("\n  ")};
  const template=fs.readFileSync(new URL("../build-erafield/install-stable.sh",import.meta.url),"utf8").replaceAll("\r","").trimEnd()+"\n";
  const script=template.replace(/__([A-Z]+)__/g,(tag,key)=>{
    if(key==="START")return tag;
    need(Object.hasOwn(values,key),`Unknown stable installer placeholder: ${tag}`);
    return values[key];
  });
  return script.replace("__START__",String(script.split("\n").length));
}

async function main(){
  const [target,reviewedCommit,inputs,publicKeyFile,electronZip,output,...extra]=process.argv.slice(2);
  need(!extra.length&&[inputs,publicKeyFile,electronZip,output].every(p=>typeof p==="string"&&path.isAbsolute(p)&&path.normalize(p)===p),
    "Supply TARGET REVIEWED_SHA INPUTS PUBLIC_PEM ELECTRON_ZIP OUTPUT (absolute paths)");
  need(Object.hasOwn(targets,target)&&`${process.platform}-${process.arch}`===target,"Run on the matching stable macOS ARM64 or Linux x64 build host");
  const expected=readReleaseExpectation({root:ROOT,channel:"stable",reviewedCommit});
  const expectedTree=git("rev-parse","HEAD^{tree}").toString().trim();
  const name=stableUnixInstallerName(target,expected.gameVersion);
  directory(inputs);
  directory(path.dirname(output));
  const inside=(parent,child)=>{
    const rel=path.relative(parent,child);
    return !rel||(!path.isAbsolute(rel)&&rel!==".."&&!rel.startsWith(".."+path.sep));
  };
  need(!fs.existsSync(output)&&!inside(ROOT,output)&&!inside(inputs,output),"Use a fresh output directory outside source and approved inputs");
  const bytes=small(path.join(inputs,"plan.json"),16*1024*1024);
  const plan=verifyWindowsBuildPlan({bytes,signature:small(path.join(inputs,"plan.sig"),64),publicKey:small(publicKeyFile,16384),
    expectedKeySha256:process.env.ERAFIELD_RELEASE_KEY_SHA256,expected,expectedTree});
  // The signed predecessor inventory includes the same app.asar on all platforms.
  const prior=plan.predecessor;
  const predecessors=prior?{[prior.identity.gameVersion]:prior.rows.find(r=>r.path==="resources/app.asar").sha256}:{};
  const reviewed=deriveReviewedImageRows(plan),archive=path.join(inputs,"app.asar"),adm=path.join(inputs,"admission");
  const verifyResources=async (appPath,admissionPath)=>{
    await checkFile(appPath,reviewed.archive);
    await checkAdmissionTree(admissionPath,reviewed.admission);
  };
  await verifyResources(archive,adm);
  const asar=require("@electron/asar");
  verifyPayloadArchive(asar,archive,plan.archiveInventory);
  const member=name=>asar.extractFile(archive,name,false);
  const embedded=identity(JSON.parse(member("dist/assets/erafield-build.json")),expected,"desktop");
  need(isDeepStrictEqual(embedded,plan.identity),"Embedded desktop identity differs from the stable plan");
  const pkg=JSON.parse(member("package.json"));
  need(pkg.name==="erafield"&&pkg.version===expected.gameVersion&&pkg.erafieldChannel==="stable"&&
    pkg.main==="electron/erafieldConnectedMain.mjs","Unexpected stable desktop entrypoint");
  const launch=JSON.parse(member("electron/erafield-connected-launch.json"));
  need(isDeepStrictEqual(launch,{schema:"erafield-connected-launch/1",status:"approved",admissionSha256:plan.admissionSha256}),
    "Stable desktop launch admission remains blocked");
  const map=member("scripts/map-assets.json");
  need(sha(map)===geographyPin&&map.equals(git("show",`${reviewedCommit}:scripts/map-assets.json`)),
    `Map manifest must match reviewed source and the pinned geography at ${geographyTag}`);
  const temp=fs.mkdtempSync(path.join(path.dirname(output),".erafield-unix-"));
  try{
    const file=path.join(temp,name);
    await packageUnix({target,version:expected.gameVersion,temp,archive,digest:reviewed.archive.sha256,adm,map,
      renderPosix:renderStablePosix,file,channel:"stable",electronZip,verifyResources,predecessors});
    const installer=await fileRow(file);
    readReleaseExpectation({root:ROOT,channel:"stable",reviewedCommit});
    fs.mkdirSync(output,{mode:0o700});
    fs.renameSync(file,path.join(output,name));
    const receipt={schema:"erafield-stable-unix/1",target,sourceCommit:reviewedCommit,gameVersion:expected.gameVersion,
      planSha256:sha(bytes),archiveSha256:reviewed.archive.sha256,installer};
    fs.writeFileSync(path.join(output,`${target}.json`),JSON.stringify(receipt,null,2)+"\n",{flag:"wx"});
  }catch(error){
    throw Error(`${error.message}. Build workspace preserved at ${temp}.`,{cause:error});
  }
  fs.rmSync(temp,{recursive:true});
  console.log(path.join(output,name));
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))
  main().catch(error=>{console.error(error.message);process.exitCode=1;});
