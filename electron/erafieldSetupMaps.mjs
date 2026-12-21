// Mac and Linux bootstrap. Runs in the verified image, before app launch.
// No Electron profile, credential store, shell commands or arbitrary URLs.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {setTimeout as delay} from "node:timers/promises";
import {githubUpdates,bounded,deviceURL} from "./erafieldGithubUpdates.mjs";
import {verifyIndex,findAsset,requireUpdate as check,sha,authority} from "./erafieldDesktopIndex.mjs";
import {betaVersion,releaseTag} from "./erafieldReleaseVerification.mjs";
import {localDirectory,privatePath,verifyFile} from "./erafieldUpdateCache.mjs";

const exists=file=>fs.lstatSync(file,{throwIfNoEntry:false})!==undefined;
async function matchesLocal(file,part){
 const stat=fs.lstatSync(file,{throwIfNoEntry:false});
 if(!stat?.isFile()||stat.size!==part.bytes)return false;
 const hash=createHash("sha256");
 try{
  for await(const chunk of fs.createReadStream(file,{flags:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW}))hash.update(chunk);
 }catch{return false;}
 return hash.digest("hex")===part.sha256;
}

// Only the setup-owned partial is writable. Never append to an adjacent
// browser download. Verify the complete file even when the prefix was saved.
async function receive(github,part,file,report){
 const temp=file+".partial";
 let offset=exists(temp)?privatePath(temp).size:0;
 if(offset>=part.bytes){
  if(offset===part.bytes){
   try{verifyFile(temp,part);fs.renameSync(temp,file);return;}catch{}
  }
  fs.unlinkSync(temp);
  offset=0;
 }
 const response=await github.asset(part.id,offset?"bytes="+offset+"-"+(part.bytes-1):undefined);
 if(response.status===200)offset=0;
 else check(offset>0&&response.status===206&&
  response.headers.get("content-range")==="bytes "+offset+"-"+(part.bytes-1)+"/"+part.bytes);
 const flags=fs.constants;
 const fd=fs.openSync(temp,flags.O_WRONLY|flags.O_NOFOLLOW|(exists(temp)?0:flags.O_CREAT|flags.O_EXCL),0o600);
 try{
  const stat=fs.fstatSync(fd);
  check(stat.isFile()&&stat.nlink===1&&(!offset||stat.size===offset));
  if(!offset)fs.ftruncateSync(fd,0);
  for await(const chunk of response.body){
   check(offset+chunk.length<=part.bytes);
   let pos=0;
   while(pos<chunk.length){
    const n=fs.writeSync(fd,chunk,pos,chunk.length-pos,offset);
    check(n>0);
    offset+=n;pos+=n;
   }
   report(offset);
  }
  check(offset===part.bytes);
  fs.fsyncSync(fd);
 }finally{fs.closeSync(fd);}
 verifyFile(temp,part);
 fs.renameSync(temp,file);
}

export async function fetchSetupParts({github,version,platform,manifest,parts,cache,log,key=authority,sleep=delay}){
 const tag=releaseTag("beta",version);
 const releases=(await github.list(null)).filter(row=>betaVersion(row)===version);
 check(releases.length===1);
 const release=releases[0];
 const read=async(name,max)=>bounded(await github.asset(findAsset(release,name,max).id),max);
 const index=verifyIndex(await read("desktop-index.json",256*1024),await read("desktop-index.sig",64),tag,key);
 check(index.installers[platform]&&index.geography.manifestSha256===sha(manifest));
 const files=JSON.parse(manifest).assets.map(({path,sha256,bytes})=>({path,sha256,bytes}));
 check(files.length===index.geography.files.length&&index.geography.files.every(row=>
  files.some(f=>f.path===row.path&&f.bytes===row.bytes&&f.sha256===row.sha256)));
 const maps=index.geography.parts.map(p=>({...p,id:findAsset(release,p.path,p.bytes,p.sha256).id}));
 const dir=localDirectory(cache,"setup-"+sha(manifest));
 for(const [i,part] of maps.entries()){
  const file=path.join(dir,part.path);
  if(exists(file)){
   privatePath(file);
   try{verifyFile(file,part);continue;}catch{fs.unlinkSync(file);}
  }
  if(await matchesLocal(path.join(parts,part.path),part))continue;
  const label="Map file "+(i+1)+" of "+maps.length;
  log(label+" ("+Math.ceil(part.bytes/1e6)+" MB)");
  let last=0,previous=0,stalls=0;
  for(let attempt=0;;attempt++){
   try{
    await receive(github,part,file,n=>{
     if(Date.now()-last>=2500){
      last=Date.now();
      log(label+" - "+Math.floor(n/part.bytes*100)+"%");
     }
    });
    break;
   }catch(error){
    // A slow but advancing transfer can hit the transport deadline.
    // Retry from its prefix, with separate bounds for stalls and total tries.
    const temp=file+".partial";
    const bytes=exists(temp)?privatePath(temp).size:0;
    stalls=bytes>previous&&bytes<part.bytes?0:stalls+1;
    previous=bytes;
    if(stalls>=3||attempt>=11||["ENOSPC","EACCES","EPERM","ELOOP"].includes(error.code))throw error;
    log("Transfer interrupted. Retrying...");
    await sleep(1000*Math.min(3,attempt+1));
   }
  }
 }
 log("All map files are ready. Verifying the assembled maps...");
}

export function setupDescriptor(version,manifestHash){
 const pkg=JSON.parse(fs.readFileSync(new URL("../package.json",import.meta.url)));
 const manifest=fs.readFileSync(new URL("../scripts/map-assets.json",import.meta.url));
 check(pkg.erafieldChannel==="beta"&&pkg.version===version&&sha(manifest)===manifestHash);
 const platform=process.platform+"-"+process.arch;
 check(platform==="darwin-arm64"||platform==="linux-x64");
 check(typeof pkg.erafieldUpdateClientId==="string"&&/^[A-Za-z0-9._-]{8,64}$/.test(pkg.erafieldUpdateClientId));
 return {manifest,platform,client:pkg.erafieldUpdateClientId};
}

export async function installMaps({cache,parts,version,manifestHash}){
 const {manifest,platform,client}=setupDescriptor(version,manifestHash);
 const log=line=>console.log(line);
 const github=githubUpdates({client,save:()=>{},ask:code=>{
  log("Sign in with a GitHub account that can access the private beta.");
  log("Open "+deviceURL+" and enter "+code+". Waiting for approval...");
 }});
 await fetchSetupParts({github,version,platform,manifest,cache,parts,log});
}
