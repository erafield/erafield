import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {publishVerified} from "./desktop/publish.mjs";
export {publishVerified};
import {isDeepStrictEqual} from "node:util";
import {context,attest,reviewed,fingerprint} from "./erafield-release-custody.mjs";
import {authority,formats,installerName,requireUpdate as check,sha,verifyIndex} from "../electron/erafieldDesktopIndex.mjs";
import {identity,small,describeGeography,verifySignedReleaseManifest,releaseTag} from "../electron/erafieldReleaseVerification.mjs";
import {describeInstaller} from "./erafield-native-beta.mjs";

const repo="erafield/erafield";
const row=(name,data)=>({path:name,bytes:data.length,sha256:sha(data)});
const installerRow=item=>({path:item.name,bytes:item.bytes,sha256:item.sha256});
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
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const mode=process.argv[2],ctx=context();
 check(["prepare","publish"].includes(mode));
 const verified=await bundle(ctx,mode==="prepare");
 if(mode==="publish")console.log(publishVerified(ctx,verified));
}
