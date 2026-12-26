// The repository supplies bytes. Only the pinned release authority can approve them.
import {createHash,verify} from "node:crypto";
import {parseGameVersion,versionOrder} from "../src/runtime/erafieldVersion.js";
import {releaseTag,validateGeography} from "./erafieldReleaseVerification.mjs";

export const authority="-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAHVw9zIhKRjHKkTcph/5LP0u72HiWX6Xh2YLE8oFQJl0=\n-----END PUBLIC KEY-----";
export const blockSize=4*1024*1024;
export const sha=data=>createHash("sha256").update(data).digest("hex");
export const formats={"win32-x64":"exe","darwin-arm64":"command","linux-x64":"run"};
export function requireUpdate(ok,reason="Invalid desktop release"){
 if(!ok)throw Error(reason);
}
export function installerName(version,platform){
 requireUpdate(Object.hasOwn(formats,platform)&&parseGameVersion(version,"beta")?.stage==="beta");
 return "erafield-beta-"+version+"-setup."+formats[platform];
}
const digest=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
export function verifyIndex(bytes,signature,tag,key=authority){
 requireUpdate(Buffer.isBuffer(bytes)&&bytes.length<=256*1024&&signature.length===64&&verify(null,bytes,key,signature));
 const index=JSON.parse(bytes.toString("utf8"));
 const windowsOnly=index.schema==="erafield-windows/1";
 requireUpdate((windowsOnly||index.schema==="erafield-desktop/1")&&index.channel==="beta"&&index.repository==="erafield/erafield"&&
  typeof index.commit==="string"&&/^[a-f0-9]{40}$/.test(index.commit)&&releaseTag("beta",index.version)===tag);
 validateGeography(index.geography);
 const {installers}=index;
 const targets=windowsOnly?["win32-x64"]:Object.keys(formats);
 requireUpdate(Object.keys(installers).length===targets.length);
 for(const platform of targets){
  const item=installers[platform];
  requireUpdate(item?.name===installerName(index.version,platform)&&digest(item.sha256)&&Number.isSafeInteger(item.bytes)&&
   item.bytes>0&&item.bytes<2**31&&Array.isArray(item.blocks)&&item.blocks.length===Math.ceil(item.bytes/blockSize)&&item.blocks.every(digest));
  requireUpdate(Array.isArray(item.from)&&(platform!=="win32-x64"||item.from.length>0)&&item.from.length<=64&&new Set(item.from).size===item.from.length&&
   item.from.every(v=>parseGameVersion(v,"beta")?.stage==="beta"&&versionOrder(index.version,v)>0));
 }
 return index;
}
export function findAsset(release,name,size,digest){
 const rows=release.assets.filter(a=>a.name===name);
 const a=rows[0];
 requireUpdate(rows.length===1&&a.state==="uploaded"&&Number.isSafeInteger(a.id)&&a.id>0&&
  Number.isSafeInteger(a.size)&&a.size>0&&a.size<=size&&(!digest||(a.size===size&&a.digest==="sha256:"+digest)));
 return a;
}
