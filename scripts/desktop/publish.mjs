// Only Node built-ins and the desktop verification contract run with release write access.
import {execFileSync} from "node:child_process";
import {installerName,requireUpdate as check} from "../../electron/erafieldDesktopIndex.mjs";
import {exactAssets,betaVersion,releaseTag} from "../../electron/erafieldReleaseVerification.mjs";
import {versionOrder} from "../../src/runtime/erafieldVersion.js";
import {privateRepository,betaRepositoryMatches} from "../erafield-private-repository.mjs";
import {installerLinks} from "./installer-links.mjs";
const repo=privateRepository();
const api="repos/"+repo;
const gh=args=>execFileSync("gh",args,{encoding:"utf8",timeout:1800000,maxBuffer:32*1024*1024,
 env:{...process.env,GH_HOST:"github.com",GH_PROMPT_DISABLED:"1"}});
// Release links come from the same verified rows as the uploaded assets.
export function manualInstallNotes(version,rows,visibility="private",privateCertificate=false,commit){
 const {base,table,terminal}=installerLinks("beta",version,rows.map(r=>r.path));
 const windows=rows.find(r=>r.path===installerName(version,"win32-x64"));
 const parts=rows.filter(r=>/^erafield-geo-[a-f0-9]{64}-[0-9]{4}\.part$/.test(r.path));
 const size=(parts.reduce((sum,r)=>sum+r.bytes,0)/1e9).toFixed(2);
 const lines=[table,"",visibility==="private"?"**Private beta "+version+"**":"**Beta "+version+"**","",
  privateCertificate?"For a fresh Windows install, save all matching map files beside Setup before opening it.":
  "Download just the installer for your system. Setup downloads missing maps"+(parts.length?" (up to "+size+" GB)":"")+" and reuses verified maps.","",
  "**Windows** - Close erafield, open the `.exe` and choose an install folder. "+
  (privateCertificate?"This build uses a private test certificate.":"Setup is unsigned. Windows may show an unknown publisher or SmartScreen warning."),""];
 if(visibility==="private")lines.push("Sign in to GitHub only if prompted by Setup at https://github.com/login/device.","");
 lines.push("The macOS app has an ad-hoc signature and is not notarized.","",terminal,"");
 if(parts.length){
  lines.push("<details>","<summary>Offline installation and map files</summary>","",
   "Save **all "+parts.length+" map files** beside the installer. Keep their original names. On macOS and Linux, add `--offline` to the command above.","");
  for(const [i,row] of parts.entries())
   lines.push("- [Map file "+(i+1)+" of "+parts.length+"]("+base+row.path+") ("+Math.ceil(row.bytes/1e6)+" MB)");
  lines.push("","</details>","");
 }
 lines.push("<details>","<summary>Verify this build</summary>","","Windows Setup SHA-256 `"+windows.sha256+"`","","Source "+commit,"","</details>");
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
 const notes=manualInstallNotes(version,rows,visibility,privateCertificate,commit);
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
