import {verifiedSeedGeometry,MODERN_DAY_STAMP} from "../server/modernDaySeed.js";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {verify,createPublicKey} from "node:crypto";
import {authority,sha,requireUpdate as check} from "../electron/erafieldDesktopIndex.mjs";
import {small,directory} from "../electron/erafieldReleaseVerification.mjs";
import {readReleaseExpectation} from "./erafield-release-delivery.mjs";

import {approvedName,repositoryId} from "./erafield-private-repository.mjs";
export const fingerprint=sha(createPublicKey(authority).export({format:"der",type:"spki"}));
export function context(){
 const {GITHUB_REF,GITHUB_SHA,GITHUB_EVENT_NAME,GITHUB_REPOSITORY,RUNNER_TEMP,ERAFIELD_INPUTS,GITHUB_RUN_ID}=process.env;
 check(GITHUB_REF==="refs/heads/beta"&&approvedName(GITHUB_REPOSITORY)&&process.env.GITHUB_REPOSITORY_ID===String(repositoryId)&&GITHUB_EVENT_NAME==="workflow_dispatch"&&/^\d+$/.test(GITHUB_RUN_ID),"Expected beta dispatch");
 check(ERAFIELD_INPUTS&&path.isAbsolute(ERAFIELD_INPUTS)&&RUNNER_TEMP&&path.isAbsolute(RUNNER_TEMP),"Missing protected runner inputs");
 const expected=readReleaseExpectation({channel:"beta",reviewedCommit:GITHUB_SHA});
 const root=path.join(ERAFIELD_INPUTS,GITHUB_SHA);
 directory(root);directory(RUNNER_TEMP);
 return {root,temp:RUNNER_TEMP,run:GITHUB_RUN_ID,expected,version:expected.gameVersion,commit:GITHUB_SHA};
}
export function reviewed(file){
 const bytes=small(file,16*1024*1024);
 check(verify(null,bytes,authority,small(file+".sig",64)),"Invalid independent review");
 return JSON.parse(bytes);
}
// Runner-owned service must independently authorize the exact input digest.
// Its private key and policy never enter this repository or an Actions secret.
export function attest(kind,file){
 const {ERAFIELD_SIGNER,ERAFIELD_SIGNER_SHA256}=process.env;
 check(ERAFIELD_SIGNER&&path.isAbsolute(ERAFIELD_SIGNER)&&sha(small(ERAFIELD_SIGNER,64*1024*1024))===ERAFIELD_SIGNER_SHA256,"Missing pinned signing service");
 check(["windows","receipt","index","delivery"].includes(kind)&&path.isAbsolute(file));
 execFileSync(ERAFIELD_SIGNER,[kind,process.env.GITHUB_SHA,file],{stdio:"ignore",windowsHide:true,timeout:180000});
 if(kind!=="windows")check(verify(null,small(file,1024*1024),authority,small(file+".sig",64)),"Signer returned invalid signature");
}
export function prepareSeeds(source){
 verifiedSeedGeometry(path.resolve("server/seed/default"),MODERN_DAY_STAMP);
 execFileSync(process.execPath,["scripts/stage-modern-day-map.mjs",path.join(source,"default"),"--foundation"],{stdio:"inherit"});
 for(const [name,digest] of Object.entries({
  "fault-lines-2014-v1.geojson":"42169491044907c2a23240324ee48961bf0c75dca52a25ad31c214fe063efa32",
  "modern-day-world-2026-10-v1.geojson":"34ce5561b5a9a8de69619b98ce8ada89c39457cf3ae7a65b8a28121e19a27c4a"
 })){
  const bytes=small(path.join(source,"earlier",name),512*1024*1024);
  check(sha(bytes)===digest,"Historical geography differs from approved source");
  const dest=path.resolve("server/seed/earlier",name);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  if(!fs.existsSync(dest))fs.writeFileSync(dest,bytes,{flag:"wx"});
  check(sha(small(dest,bytes.length))===digest);
  if(name.startsWith("modern-day")){
   const file=path.resolve("public/assets/regions-seed.geojson");
   if(!fs.existsSync(file))fs.writeFileSync(file,bytes,{flag:"wx"});
   check(sha(small(file,bytes.length))===digest);
  }
 }
}
