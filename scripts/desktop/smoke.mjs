// Disposable hosted machine only. No signing or publishing token in this job.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {setTimeout as delay} from "node:timers/promises";
import {game,hash,read,encode,checkProduct} from "./policy.mjs";
import {installerName,authority} from "../../electron/erafieldDesktopIndex.mjs";
import {verify} from "node:crypto";
const env=process.env,join=path.join,temp=env.RUNNER_TEMP,target=process.platform+"-"+process.arch;
assert.equal(env.RUNNER_ENVIRONMENT,"github-hosted");assert.equal(env.GITHUB_REPOSITORY,game);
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
if(windows){
 const root=join(env.LOCALAPPDATA,"Programs","erafield-beta");
 assert(!fs.existsSync(root));
 const install=f=>execFileSync(f,["/S"],{timeout:600000,stdio:"ignore"});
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
 const child=spawn(join(root,"erafield.exe"),[],{stdio:"ignore",detached:true});
 child.unref();
}else{
 assert.equal(start,"fresh");
 execFileSync("/bin/bash",[setup],{timeout:600000,stdio:"ignore"});
 const asar=process.platform==="darwin"?"Applications/erafield Beta.app/Contents/Resources/app.asar":".local/opt/erafield-beta/resources/app.asar";
 assert.equal(hash(read(join(env.HOME,asar),2**31-1)),archive);
}
async function ready(){
 try{
  const response=await fetch("http://127.0.0.1:4180/",{redirect:"error",signal:AbortSignal.timeout(3000)});
  const html=await response.text();
  return response.ok&&html.includes('name="erafield-game-version" content="'+version+'"')&&html.includes('name="erafield-release-channel" content="beta"');
 }catch{return false;}
}
for(let n=0;n<100;n++){if(await ready())break;await delay(1500);}
await delay(4000);
assert(await ready(),"Packaged beta did not serve the expected desktop renderer");
fs.writeFileSync(join(temp,"smoke.json"),encode(result),{flag:"wx"});
