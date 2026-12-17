import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import {isDeepStrictEqual} from "node:util";
import {context,attest,reviewed,fingerprint} from "./erafield-release-custody.mjs";
import {authority,formats,installerName,requireUpdate as check,sha,verifyIndex} from "../electron/erafieldDesktopIndex.mjs";
import {identity,small,describeGeography,verifySignedReleaseManifest,exactAssets,betaVersion,releaseTag} from "../electron/erafieldReleaseVerification.mjs";
import {versionOrder} from "../src/runtime/erafieldVersion.js";
import {describeInstaller} from "./erafield-native-beta.mjs";

const repo="erafield/erafield",api="repos/"+repo;
const row=(name,data)=>({path:name,bytes:data.length,sha256:sha(data)});
const installerRow=item=>({path:item.name,bytes:item.bytes,sha256:item.sha256});
const gh=args=>execFileSync("gh",args,{encoding:"utf8",timeout:1800000,maxBuffer:32*1024*1024,
 env:{...process.env,GH_HOST:"github.com",GH_PROMPT_DISABLED:"1"}});
export async function matrix(ctx,read=reviewed){
 const installers={},files=new Map();
 let windows;
 for(const target of Object.keys(formats)){
  const dir=path.join(ctx.temp,"erafield-matrix","erafield-beta-"+target+"-"+ctx.run);
  const name=installerName(ctx.version,target);
  check(isDeepStrictEqual(fs.readdirSync(dir).sort(),[name,"receipt.json","receipt.json.sig"].sort()),"Unexpected matrix contents");
  const receipt=read(path.join(dir,"receipt.json"));
  check(receipt.schema==="erafield-native/1"&&receipt.target===target&&receipt.run===ctx.run,"Cross-run artifact");
  const id=identity(receipt.identity,ctx.expected,"desktop");
  if(target==="win32-x64")windows=id;
  const file=path.join(dir,name);
  const actual=await describeInstaller(file,receipt.installer.from);
  check(isDeepStrictEqual(actual,receipt.installer),"Installer does not match signed builder receipt");
  files.set(name,file);installers[target]=actual;
 }
 return {windows,files,index:{schema:"erafield-desktop/1",channel:"beta",repository:repo,commit:ctx.commit,version:ctx.version,installers}};
}
export async function bundle(ctx,prepare){
 const {root,expected,temp,version}=ctx;
 const {index,windows,files}=await matrix(ctx);
 const geo=path.join(root,"parts");
 const geography=await describeGeography(fs.readFileSync("scripts/map-assets.json"),geo);
 index.geography=geography;
 for(const part of geography.parts)files.set(part.path,path.join(geo,part.path));
 const review=reviewed(path.join(root,"acceptance.json"));
 check(review.schema==="erafield-beta-acceptance/1"&&review.commit===ctx.commit&&review.version===version&&
  review.geography===geography.manifestSha256&&Object.keys(formats).every(k=>review.installers[k]===index.installers[k].sha256),
  "Missing independent platform and geography acceptance");
 const manifest={schema:"erafield-release-delivery/2",channel:"beta",gameVersion:version,sourceCommit:ctx.commit,
  desktop:{identity:windows,installer:installerRow(index.installers["win32-x64"]),geography},web:null,evidence:review.evidence};
 const rows=[...Object.values(index.installers).map(installerRow),...geography.parts];
 const dir=path.join(temp,"ef-metadata");
 if(prepare)fs.mkdirSync(dir);
 for(const [name,obj,kind] of [["desktop-index",index,"index"],["release-manifest",manifest,"delivery"]]){
  const json=path.join(dir,name+".json"),sig=path.join(dir,name+".sig");
  const data=Buffer.from(JSON.stringify(obj)+"\n");
  if(prepare){
   fs.writeFileSync(json,data,{flag:"wx"});
   attest(kind,json);
   fs.renameSync(json+".sig",sig);
  }
  check(small(json,1024*1024).equals(data));
  const signature=small(sig,64);
  if(kind==="index")verifyIndex(data,signature,releaseTag("beta",version));
  else verifySignedReleaseManifest({manifestBytes:data,signature,publicKey:authority,expectedKeySha256:fingerprint,expected});
  files.set(name+".json",json);files.set(name+".sig",sig);
  rows.push(row(name+".json",data),row(name+".sig",signature));
 }
 return {rows,files:[...files.values()]};
}
export function publishVerified({commit,version},{rows,files},run=gh){
 const tag=releaseTag("beta",version);
 const get=route=>JSON.parse(run(["api",api+route]));
 const guard=()=>{
  const info=get("");
  check(info.private===true&&info.full_name===repo&&!info.archived&&get("/branches/beta").commit.sha===commit,"Private beta head changed");
 };
 const releases=()=>JSON.parse(run(["api","--paginate","--slurp",api+"/releases?per_page=100"])).flat();
 const fresh=all=>all.every(r=>!betaVersion(r)||versionOrder(version,betaVersion(r))>0);
 guard();
 const all=releases();
 check(fresh(all)&&!all.some(r=>r.tag_name===tag),"Existing or stale release");
 const refs=get("/git/matching-refs/tags/"+tag);
 check(Array.isArray(refs)&&!refs.some(r=>r.ref==="refs/tags/"+tag),"Tag already exists");
 const windows=rows.find(r=>r.path===installerName(version,"win32-x64"));
 check(windows,"Missing Windows verification");
 const notes="Private beta "+version+". Windows Setup SHA-256 "+windows.sha256+". The Windows build uses the private test certificate. Close erafield first. For a fresh install, download the installer for your platform and all matching .part files into one directory. For an upgrade with verified maps, only the installer is needed. Windows x64 uses Setup. On macOS arm64 or Linux x64, run the matching .command or .run with bash. Source "+commit+".";
 run(["release","create",tag,"--repo",repo,"--target",commit,"--draft","--prerelease","--title","erafield Beta "+version,"--notes",notes,...files]);
 const after=releases(),draft=after.find(r=>r.tag_name===tag);
 const valid=r=>r?.prerelease===true&&r.tag_name===tag&&r.target_commitish===commit&&exactAssets(r.assets,rows);
 check(fresh(after)&&valid(draft)&&draft.draft===true&&Number.isSafeInteger(draft.id),"Draft mismatch. Inspect the unpublished draft.");
 guard();
 const route="/releases/"+draft.id;
 const verified=get(route);
 check(verified.draft===true&&valid(verified));
 const result=JSON.parse(run(["api","--method","PATCH",api+route,"-F","draft=false","-F","prerelease=true","-f","make_latest=false"]));
 check(result.draft===false&&valid(result),"Check release state before retrying");
 const published=get(route);
 check(valid(published)&&published.draft===false,"Post-publication check failed");
 return published.html_url;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const mode=process.argv[2],ctx=context();
 check(["prepare","publish"].includes(mode));
 const verified=await bundle(ctx,mode==="prepare");
 if(mode==="publish")console.log(publishVerified(ctx,verified));
}
