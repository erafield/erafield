// Only Node built-ins and the desktop verification contract run with release write access.
import {execFileSync} from "node:child_process";
import {installerName,requireUpdate as check} from "../../electron/erafieldDesktopIndex.mjs";
import {exactAssets,betaVersion,releaseTag} from "../../electron/erafieldReleaseVerification.mjs";
import {versionOrder} from "../../src/runtime/erafieldVersion.js";
import {privateRepository,clientRepository,betaRepositoryMatches} from "../erafield-private-repository.mjs";
const repo=privateRepository();
const api="repos/"+repo;
const gh=args=>execFileSync("gh",args,{encoding:"utf8",timeout:1800000,maxBuffer:32*1024*1024,
 env:{...process.env,GH_HOST:"github.com",GH_PROMPT_DISABLED:"1"}});
// Release links come from the same verified rows as the uploaded assets.
export function manualInstallNotes(version,rows,visibility="private"){
 const mac=installerName(version,"darwin-arm64"),linux=installerName(version,"linux-x64");
 const parts=rows.filter(r=>/^erafield-geo-[a-f0-9]{64}-[0-9]{4}\.part$/.test(r.path));
 const base="https://github.com/"+clientRepository+"/releases/download/"+releaseTag("beta",version)+"/";
 const signIn=visibility==="private"?" Sign in at https://github.com/login/device with the code shown by Setup if prompted.":"";
 const size=(parts.reduce((sum,r)=>sum+r.bytes,0)/1e9).toFixed(2);
 const lines=["","## Mac (Apple silicon) and Linux (x64)","",
  "Close erafield. Download just your installer to Downloads and run it in Terminal. Setup reuses verified maps and downloads missing files (up to "+size+" GB)."+signIn+" Reopen the installer to resume an interrupted transfer.",""];
 for(const [name,label] of [[mac,"Mac"],[linux,"Linux"]]){
  if(!rows.some(r=>r.path===name))continue;
  lines.push("["+label+" installer]("+base+name+")","",
   "Run in Terminal. No chmod needed.","",
   "```bash",'/bin/bash "$HOME/Downloads/'+name+'"',"```","");
  if(name===mac)lines.push("Setup prints the exact path to erafield Beta in /Applications or your home Applications folder.","");
 }
 lines.push("### Optional offline installation","","Place **all "+parts.length+" map files** below beside the installer with their original filenames. Add `--offline` to the command to prevent network access during setup.","");
 for(const [i,row] of parts.entries()){
  lines.push("- [Map file "+(i+1)+" of "+parts.length+"]("+base+row.path+") ("+Math.ceil(row.bytes/1e6)+" MB)");
 }
 return lines.join("\n");
}
export function publishVerified({commit,version,privateCertificate=true,visibility="private"},{rows,files},run=gh){
 check(visibility==="private"||visibility==="public","Invalid beta visibility");
 check(visibility==="private"||privateCertificate===false,"Private test certificates cannot be published publicly");
 const tag=releaseTag("beta",version);
 const get=route=>JSON.parse(run(["api",api+route]));
 const guard=()=>{
  const info=get("");
  check(betaRepositoryMatches(info,repo,visibility)&&get("/branches/beta").commit.sha===commit,"Beta repository, visibility or head changed");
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
 const signIn=visibility==="private"?" Sign in to GitHub if prompted.":"";
 const notes=(visibility==="private"?"Private beta ":"Beta ")+version+". Windows Setup SHA-256 "+windows.sha256+". "+
  (privateCertificate?"The Windows build uses the private test certificate.":"Windows Setup is unsigned. The macOS application has an ad-hoc signature and is not notarized.")+
  " Close erafield first. "+(privateCertificate?"For a fresh installation download all matching .part files beside Setup.":
  "Windows x64 needs just Setup. Choose a folder."+signIn+" Setup downloads missing maps and keeps verified maps.")+" Source "+commit+"."+
  (rows.some(r=>r.path===installerName(version,"darwin-arm64"))?"\n"+manualInstallNotes(version,rows,visibility):"");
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
