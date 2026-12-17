// Only Node built-ins and the desktop verification contract run with release write access.
import {execFileSync} from "node:child_process";
import {installerName,requireUpdate as check} from "../../electron/erafieldDesktopIndex.mjs";
import {exactAssets,betaVersion,releaseTag} from "../../electron/erafieldReleaseVerification.mjs";
import {versionOrder} from "../../src/runtime/erafieldVersion.js";
import {game as repo} from "./policy.mjs";
const api="repos/"+repo;
const gh=args=>execFileSync("gh",args,{encoding:"utf8",timeout:1800000,maxBuffer:32*1024*1024,
 env:{...process.env,GH_HOST:"github.com",GH_PROMPT_DISABLED:"1"}});
export function publishVerified({commit,version,privateCertificate=true},{rows,files},run=gh){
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
 const notes="Private beta "+version+". Windows Setup SHA-256 "+windows.sha256+". "+(privateCertificate?"The Windows build uses the private test certificate.":"Windows Setup is unsigned. The macOS application has an ad-hoc signature and is not notarized.")+" Close erafield first. "+(privateCertificate?"For a fresh installation download all matching .part files beside Setup.":"Windows x64 needs just Setup. Choose a folder and sign in to GitHub if prompted. Setup downloads missing maps and keeps verified maps. On macOS arm64 or Linux x64, place all matching .part files beside the installer for a fresh installation and run the matching .command or .run with bash.")+" Source "+commit+".";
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
