import {parentPort,workerData} from "node:worker_threads";
import {once} from "node:events";
import {cachedGeography,betaVersion} from "./erafieldReleaseVerification.mjs";
import {versionOrder} from "../src/runtime/erafieldVersion.js";
import {githubUpdates,bounded} from "./erafieldGithubUpdates.mjs";
import {verifyIndex,findAsset,requireUpdate as check} from "./erafieldDesktopIndex.mjs";
import {downloadInstaller,verifyFile,downloadMaps} from "./erafieldUpdateCache.mjs";

async function confirm(type,value){
 parentPort.postMessage({type,value});
 const [answer]=await once(parentPort,"message");
 check(answer===true);
}
export async function nextRelease(github,saved,current,platform,key){
 const rows=await github.list(saved);
 const releases=rows.filter(r=>betaVersion(r)&&versionOrder(betaVersion(r),current)>0)
  .sort((a,b)=>versionOrder(betaVersion(b),betaVersion(a)));
 let applicable=false;
 for(const release of releases){
  const read=async(name,max)=>bounded(await github.asset(findAsset(release,name,max).id),max);
  const bytes=await read("desktop-index.json",256*1024);
  const signature=await read("desktop-index.sig",64);
  const index=verifyIndex(bytes,signature,release.tag_name,key);
  const item=index.installers[platform];
  if(index.schema==="erafield-windows/1"&&platform!=="win32-x64")continue;
  check(item);
  applicable=true;
  if(!item.from.includes(current))continue;
  const {id}=findAsset(release,item.name,item.bytes,item.sha256);
  const maps=index.geography.parts.map(part=>({...part,id:findAsset(release,part.path,part.bytes,part.sha256).id}));
  return {version:index.version,id,item,geography:index.geography,maps};
 }
 if(!applicable)return null;
 throw Error("No compatible upgrade");
}
async function run({client,saved,current,platform,dir,osAppData}){
 const github=githubUpdates({client,ask:code=>confirm("device",code),save:value=>confirm("session",value)});
 const next=await nextRelease(github,saved,current,platform);
 if(!next){parentPort.postMessage({type:"current"});return;}
 const {version,id,item}=next;
 // Windows Setup verifies the authoritative inventory again, preserves
 // a damaged cache and fetches only the replacements it needs.
 const windows=platform==="win32-x64";
 let cached=false;
 try{cached=await cachedGeography(next.geography,osAppData);}
 catch(error){if(!windows)throw error;}
 const maps=windows||cached?[]:next.maps;
 const mapSize=maps.reduce((n,x)=>n+x.bytes,0),size=mapSize+item.bytes;
 await confirm("offer",{version,size,maps:maps.length,repair:windows&&!cached});
 const report=value=>parentPort.postMessage({type:"progress",value:{...value,size}});
 await downloadMaps({dir,maps,asset:id=>github.asset(id),progress:report});
 const file=await downloadInstaller({dir,item,fetchRange:range=>github.asset(id,range),
  progress:value=>report({...value,bytes:value.bytes+mapSize})});
 await confirm("install",version);
 verifyFile(file,item);
 parentPort.postMessage({type:"ready",value:{version,item}});
}
if(parentPort&&workerData?.task==="beta-updates"){
 run(workerData).catch(()=>parentPort.postMessage({type:"unavailable"}));
}
