// Only reproduce an independently authorized inventory. Never approve a launch
// record, sign an admission or import code from the external payload directory.
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {execFileSync} from "node:child_process";
import {identity,small} from "../electron/erafieldReleaseVerification.mjs";
import {requireUpdate as check,sha} from "../electron/erafieldDesktopIndex.mjs";
import {validateInventory,requiredPayloadSourcePaths,verifyPayloadTree} from "./erafield-payload-stage.mjs";
import {verifyPayloadArchive} from "./erafield-payload-archive.mjs";
import {runtimePlan} from "./erafield-runtime-manifest.mjs";

export function compilerMatches(receipt,plan,expected){
 const build=identity(plan.identity,expected,"desktop");
 check(receipt.source.head===build.sourceCommit&&receipt.source.status===""&&receipt.status==="unreviewed-compiler-inputs","Compiler source changed");
 validateInventory(plan.archiveInventory);validateInventory(receipt.entries);
 const approved=new Map(plan.archiveInventory.map(r=>[r.path,r]));
 const compiled=new Set();
 for(const row of receipt.entries){
  const wanted=approved.get(row.path);
  check(wanted&&wanted.sha256===row.sha256&&wanted.bytes===row.bytes,"Compiled file differs from reviewed inventory: "+row.path);
  compiled.add(row.path);
 }
 for(const name of ["dist/index.html","dist/assets/erafield-build.json","server/scenarioDiplomacyReview.generated.mjs"])
  check(compiled.has(name),"Incomplete compiler output");
 return compiled;
}
export async function rebuild({expected,input,temp,target},plan){
 const id=identity(plan.identity,expected,"desktop");
 const compiler=fs.mkdtempSync(path.join(temp,"ef-compile-"));
 const log=execFileSync(process.execPath,["scripts/erafield-compiler-inputs.mjs",compiler],{
  env:{...process.env,ERAFIELD_DESKTOP_BUILD_ID:id.build},encoding:"utf8",stdio:["ignore","pipe","inherit"],maxBuffer:32*1024*1024});
 const {workspace}=JSON.parse(log.trim().split("\n").at(-1));
 check(path.dirname(workspace)===compiler);
 const receipt=JSON.parse(small(path.join(workspace,"compiler-receipt.json"),4*1024*1024));
 const compiled=compilerMatches(receipt,plan,expected);
 const required=requiredPayloadSourcePaths(process.cwd(),"connected-quarantined");
 const admitted=new Set(["electron/erafield-connected-launch.json","electron/erafield-desktop-geography.json"]);
 const inventory=new Map(plan.archiveInventory.map(r=>[r.path,r]));
 for(const file of required){
  const row=inventory.get(file);
  check(row&& (admitted.has(file)||compiled.has(file)||sha(fs.readFileSync(file))===row.sha256),"Unreviewed source: "+file);
 }
 // macOS code signing seals the archive. Check its complete reviewed inventory
 // against this build and never rewrite that signed bundle.
 if(target!=="win32-x64")return;
 const app=path.join(workspace,"payload"),archive=path.join(workspace,"app.asar");
 const {manifest}=runtimePlan(JSON.parse(fs.readFileSync("package.json")),JSON.parse(fs.readFileSync("package-lock.json")));
 const pkg={...manifest,main:"electron/erafieldConnectedMain.mjs",erafieldUpdateClientId:process.env.ERAFIELD_UPDATE_CLIENT_ID};
 for(const row of plan.archiveInventory){
  const name=row.path;
  let bytes;
  if(name==="package.json")bytes=Buffer.from(JSON.stringify(pkg,null,2)+"\n");
  else{
   const root=compiled.has(name)?path.join(workspace,"input"):required.has(name)&&!admitted.has(name)?process.cwd():path.join(input,"payload");
   const file=path.join(root,name),stat=fs.lstatSync(file);
   check(stat.isFile()&&stat.nlink===1&&stat.size===row.bytes&&path.relative(fs.realpathSync.native(file),file)==="");
   bytes=fs.readFileSync(file);
  }
  check(bytes.length===row.bytes&&sha(bytes)===row.sha256,"Payload mismatch: "+name);
  const dest=path.join(app,name);
  fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,bytes,{flag:"wx"});
 }
 verifyPayloadTree(app,plan.archiveInventory);
 const asar=createRequire(import.meta.url)("@electron/asar");
 await asar.createPackage(app,archive);
 verifyPayloadArchive(asar,archive,plan.archiveInventory);
 return archive;
}
