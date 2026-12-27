// Disposable hosted machine only. No signing or publishing token in this job.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {waitForDesktop} from "./launch.mjs";
import profiles from "../../electron/erafieldDesktopProfile.cjs";
import acl from "../../electron/erafieldWindowsProfileAcl.cjs";
import {privateRepository} from "../erafield-private-repository.mjs";
import {hash,read,encode,checkProduct} from "./policy.mjs";
import {installerName,authority} from "../../electron/erafieldDesktopIndex.mjs";
import {verify} from "node:crypto";
const env=process.env,join=path.join,temp=env.RUNNER_TEMP,target=process.platform+"-"+process.arch;
assert.equal(env.RUNNER_ENVIRONMENT,"github-hosted");assert.equal(env.GITHUB_REPOSITORY,privateRepository(env));
assert(!env.GH_TOKEN&&!env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
const version=env.VERSION,start=env.UPGRADE_FROM,dir=join(temp,target),maps=join(temp,"maps");
const name=installerName(version,target),source=join(dir,name);
const receipt=JSON.parse(read(join(dir,"receipt.json")));
const plan=read(join(temp,"proposal/plan.json"));
assert(verify(null,plan,authority,read(join(temp,"approved/plan.sig"),64)));
const archive=JSON.parse(plan).image.find(r=>r.path==="resources/app.asar").sha256;
checkProduct(receipt,read(source,2**31-1),{target,commit:env.GITHUB_SHA,build:env.GITHUB_RUN_ID,version,plan:hash(plan),archive,name});
const setup=join(maps,name);
fs.copyFileSync(source,setup,fs.constants.COPYFILE_EXCL);
const result={start,receipt,passed:true};
const windows=process.platform==="win32";
let exited,diagnose,checkProfile;
if(windows){
 const root=join(env.LOCALAPPDATA,"Programs","erafield-beta");
 assert(!fs.existsSync(root));
 // The installed game can pass its working directory to Setup on relaunch.
 const install=f=>{
  const label=f===setup?(start==="fresh"?"fresh":"upgrade"):"predecessor";
  const began=Date.now();
  console.log("Windows setup started",label);
  execFileSync(f,["/S"],{cwd:f===setup&&start!=="fresh"?root:undefined,timeout:600000,
   env:{...env,ERAFIELD_SETUP_TRACE:"1"},stdio:["ignore","ignore","inherit"]});
  console.log("Windows setup completed",label,Date.now()-began,"ms");
 };
 const checkRows=rows=>{
  for(const r of rows){
   const f=join(root,r.path);assert(path.relative(root,f).split(path.sep)[0]!=="..");
   const b=read(f,2**31-1);assert.equal(b.length,r.bytes);assert.equal(hash(b),r.sha256,r.path);
  }
 };
 if(start!=="fresh"){
  const old=installerName(start,target);
  fs.renameSync(join(temp,old),join(maps,old));install(join(maps,old));
  const state=JSON.parse(read(join(temp,"prior/state.json")));
  checkRows(state.windows.find(r=>r.identity.gameVersion===start).rows);
 }
 install(setup);
 const rows=JSON.parse(read(join(dir,"windows.json"))).image;
 checkRows(rows);
 const uninstall=read(join(root,"uninstall.exe"));
 result.installed=[...rows,{path:"uninstall.exe",bytes:uninstall.length,sha256:hash(uninstall)}]
  .sort((a,b)=>a.path<b.path?-1:1);
 const appData=profiles.connectedAppDataForChannel(env.APPDATA,"beta");
 const profile=profiles.profilePaths(appData);
 const verifier=acl.createWindowsProfileAclVerifier({appData,rememberedSession:true,
  helperFile:join(root,"resources/erafield-connected-admission/verify-profile-acl.exe")});
 const preflight=verifier.preflightReport();
 console.log("Windows profile preflight",preflight.reason,"attempt",preflight.attempt);
 assert(preflight.ok,"Setup did not leave an admissible Windows profile: "+preflight.reason);
 checkProfile=()=>assert(fs.existsSync(profile.marker)&&verifier.preflight(),"Launched Windows profile failed ownership checks");
 diagnose=()=>{
  if(!verifier.preflight())return "Windows profile ACL rejected";
  if(!fs.existsSync(profile.marker))return "before profile creation";
  if(!fs.existsSync(join(profile.data,"logs/app.log")))return "before desktop logging";
  if(!fs.existsSync(join(profile.root,"community/profile.json")))return "before community startup";
  return "after community profile creation";
 };
 const child=spawn(join(root,"erafield.exe"),[],{stdio:"ignore",detached:true});
 let failed=false;
 child.once("error",()=>{failed=true;});
 exited=()=>failed?"spawn error":child.exitCode!==null?"exit "+child.exitCode:child.signalCode?"terminated":null;
 child.unref();
}else{
 assert.equal(start,"fresh");
 execFileSync("/bin/bash",[setup],{timeout:600000,stdio:"ignore"});
 const mac=process.platform==="darwin";
 const roots=mac?["/Applications",join(env.HOME,"Applications")]:[join(env.HOME,".local/opt")];
 const installs=roots.map(root=>join(root,mac?"erafield Beta.app":"erafield-beta")).filter(p=>fs.existsSync(p));
 assert.equal(installs.length,1,"Expected exactly one installed app");
 const asar=join(installs[0],mac?"Contents/Resources/app.asar":"resources/app.asar");
 assert.equal(hash(read(asar,2**31-1)),archive);
 // The runner supplies all parts offline. Also exercise the exact bundled
 // runtime and ASAR loader needed when a tester downloads just Setup.
 const binary=join(installs[0],mac?"Contents/MacOS/erafield":"erafield");
 const checked=execFileSync(binary,["--input-type=module","-",asar,version,hash(read("scripts/map-assets.json"))],{
  env:{HOME:env.HOME,PATH:"/usr/bin:/bin:/usr/sbin:/sbin",ELECTRON_RUN_AS_NODE:"1"},
  timeout:30000,encoding:"utf8",input:`
   import {pathToFileURL} from "node:url";
   const [archive,version,manifestHash]=process.argv.slice(2);
   const helper=await import(pathToFileURL(archive+"/electron/erafieldSetupMaps.mjs"));
   console.log(helper.setupDescriptor(version,manifestHash).platform);
  `});
 assert.equal(checked.trim(),target);
}
await waitForDesktop({version,exited,diagnose});
checkProfile?.();
fs.writeFileSync(join(temp,"smoke.json"),encode(result),{flag:"wx"});
