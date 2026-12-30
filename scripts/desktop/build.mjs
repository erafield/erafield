// Read-only game jobs. Never import this file on a runner holding signing or publishing credentials.
import fs from "node:fs";
import {addRuntimeDependencies,checkRuntimeLock,replacedDependency,reviewRuntimeDependencies} from "./runtime-dependencies.mjs";
import {basePlan} from "./policy.mjs";
import {prepareWorkshopRuntime} from "./workshop-runtime.mjs";
import {desktopPlan,provisionWindowsElectron} from "./electron.mjs";
import {hostedCscHash,provisionCompiler} from "./compiler.mjs";
import path from "node:path";
import {createRequire} from "node:module";
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
import {createPublicKey} from "node:crypto";
import {sha,authority,installerName} from "../../electron/erafieldDesktopIndex.mjs";
import {readReleaseExpectation} from "../erafield-release-delivery.mjs";
import {requiredPayloadSourcePaths,verifyPayloadTree} from "../erafield-payload-stage.mjs";
import {runtimePlan} from "../erafield-runtime-manifest.mjs";
import {verifyPayloadArchive} from "../erafield-payload-archive.mjs";
import {prepareSeeds} from "../erafield-release-custody.mjs";
import {verifyUpdater,renderPosix} from "../erafield-native-beta.mjs";
import {readConnectedAdmission} from "../../electron/erafieldConnectedDesktopEntry.mjs";
import {verifyTrustedRuntime} from "../../electron/erafieldConnectedRuntimeVerification.mjs";
import {packedRegions,packRegions} from "./packed-map.mjs";
import {MODERN_DAY_REGIONS} from "../../server/modernDaySeed.js";
import {deriveReviewedImageRows,verifyWindowsBuildPlan} from "../erafield-windows-install-plan.mjs";
import {assembleAndBuildReviewedWindows,verifyWorkshopEvidence} from "../erafield-build-windows-release.mjs";
const asar=createRequire(path.resolve("package.json"))("@electron/asar");
const {RUNNER_TEMP:temp,GITHUB_SHA:commit,GITHUB_RUN_ID:build,ERAFIELD_UPDATE_CLIENT_ID:client}=process.env;
const [mode]=process.argv.slice(2);
const join=path.join,read=fs.readFileSync,json=f=>JSON.parse(read(f));
const enc=o=>Buffer.from(JSON.stringify(o,null,2)+"\n");
const put=(file,b)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,b,{flag:"wx"});};
const row=(file,b)=>({path:file,bytes:b.length,sha256:sha(b)});
const git=(...args)=>execFileSync("git",args,{encoding:"utf8",maxBuffer:32*1024*1024}).trim();
const tree=git("rev-parse","HEAD^{tree}");
const base=join(temp,"base"),proposal=join(temp,"proposal"),out=join(temp,"product");
const seed=join(base,"payload/server/seed");
const expected=readReleaseExpectation({channel:"beta",reviewedCommit:commit});
const version=expected.gameVersion;
assert.match(client,/^[\w.-]{8,64}$/);
assert.match(build,/^[1-9]\d{0,19}$/);
const locked=json("package-lock.json"),pkg=json("package.json");
const {manifest}=runtimePlan(pkg,locked);
checkRuntimeLock(locked);
assert.equal(sha(read(join(base,"plan.json"))),basePlan);
const map=read("scripts/map-assets.json");
assert.equal(sha(map),"c3f4905a49eba2ae6cf17683e7e3c56064d55233477df2d22541bfaace8876c4");
const historic=json(join(base,"plan.json")),adm=join(temp,"workshop-admission");
const {launch}=prepareWorkshopRuntime({base,plan:historic,service:"community-services",output:adm});
const reviewed=desktopPlan(historic);
const admission=readConnectedAdmission({file:join(adm,"admission.json"),expectedSha256:reviewed.admissionSha256});
assert.equal(admission.schema,"erafield-connected-desktop-admission/12");
verifyWorkshopEvidence(adm,admission);
verifyTrustedRuntime({root:join(adm,"trusted-runtime-stage"),receiptPath:join(adm,"trusted-stage-receipt.json"),
 receiptSha256:admission.runtimeReceiptSha256,inventorySha256:admission.runtimeInventorySha256});
const state=json(join(temp,"prior/state.json"));
if(mode==="propose"){
 prepareSeeds(seed);
 const compiler=JSON.parse(execFileSync(process.execPath,["scripts/erafield-compiler-inputs.mjs",temp],{
  env:{...process.env,ERAFIELD_DESKTOP_BUILD_ID:build},encoding:"utf8",stdio:["ignore","pipe","inherit"],maxBuffer:32*1024*1024
 }).trim().split("\n").at(-1)).workspace;
 assert.equal(path.dirname(compiler),temp);
 const receipt=json(join(compiler,"compiler-receipt.json"));
 assert.equal(receipt.source.head,commit);assert.equal(receipt.source.status,"");
 const input=join(compiler,"input");
 const identity=json(join(input,"dist/assets/erafield-build.json"));
 assert.equal(identity.build,build);assert.equal(identity.sourceCommit,commit);assert.equal(identity.gameVersion,version);
 const required=requiredPayloadSourcePaths(process.cwd(),"connected-quarantined");
 const fixed=new Set(["electron/erafield-connected-launch.json","electron/erafield-desktop-geography.json"]);
 const tracked=new Set(git("ls-files","-z").split("\0"));
 const oldOutputs=new Set(json(join(base,"compiler.json")));
 const payload=join(temp,"payload"),archiveInventory=[];
 const add=(name,b)=>{
  if(name===MODERN_DAY_REGIONS){
   b=packRegions(b);
   name=packedRegions;
  }
  put(join(payload,name),b);
  archiveInventory.push(row(name,b));
 };
 for(const r of historic.archiveInventory){
  const n=r.path;
  if(oldOutputs.has(n)||replacedDependency(n))continue;
  let b=read(join(base,"payload",n));
  assert.equal(sha(b),r.sha256,n);
  if(n==="electron/erafield-connected-launch.json")b=launch;
  else if(n==="package.json")b=enc({...manifest,main:"electron/erafieldConnectedMain.mjs",erafieldUpdateClientId:client});
  else if(required.has(n)&&!fixed.has(n))b=read(n);
  else if(n.startsWith("dist/")&&tracked.has("public/"+n.slice(5)))b=read("public/"+n.slice(5));
  else if(tracked.has(n)&&!fixed.has(n))b=read(n);
  add(n,b);
 }
 addRuntimeDependencies(process.cwd(),add);
 const have=new Set(archiveInventory.map(r=>r.path));
 for(const n of required)if(!have.has(n===MODERN_DAY_REGIONS?packedRegions:n)){assert(tracked.has(n),n);add(n,read(n));}
 for(const r of receipt.entries){
  const b=read(join(input,r.path));assert.equal(sha(b),r.sha256);add(r.path,b);
 }
 archiveInventory.sort((a,b)=>a.path<b.path?-1:1);
 verifyPayloadTree(payload,archiveInventory);
 fs.mkdirSync(proposal);
 const archive=join(proposal,"app.asar");
 await asar.createPackage(payload,archive);
 verifyPayloadArchive(asar,archive,archiveInventory);
 verifyUpdater(archive);
 const image=reviewed.image.map(r=>r.path==="resources/app.asar"?row(r.path,read(archive)):r);
 const runtimeSha256=reviewRuntimeDependencies(archiveInventory,historic.archiveInventory);
 const evidence={...historic.evidence,runtimeSha256,packagingReviewSha256:sha(enc(archiveInventory)),
  profileCompatibilitySha256:sha(enc(state.windows)),toolchainReviewSha256:sha(read("scripts/erafield-build-windows-release.mjs"))};
 const plan={...reviewed,cscSha256:hostedCscHash,schema:"erafield-windows-build/2",identity,sourceTree:tree,image,archiveInventory,
  predecessor:state.windows[0],additionalPredecessors:state.windows.slice(1),evidence};
 assert.equal(git("status","--porcelain"),"");
 // Reject oversized or malformed install images before requesting a signature.
 deriveReviewedImageRows(plan);
 put(join(proposal,"plan.json"),enc(plan));
 console.log("Proposed",identity.gameVersion,archiveInventory.length,sha(enc(plan)));
}else if(mode==="build"){
 const bytes=read(join(proposal,"plan.json")),sig=read(join(temp,"approved/plan.sig"));
 const fingerprint=sha(createPublicKey(authority).export({format:"der",type:"spki"}));
 const plan=verifyWindowsBuildPlan({bytes,signature:sig,publicKey:authority,expectedKeySha256:fingerprint,expected,expectedTree:tree});
 assert.equal(plan.identity.build,build);
 assert.deepEqual([plan.predecessor,...plan.additionalPredecessors],state.windows);
 const archive=join(proposal,"app.asar"),digest=sha(read(archive));
 assert.equal(digest,plan.image.find(r=>r.path==="resources/app.asar").sha256);
 verifyPayloadArchive(asar,archive,plan.archiveInventory);
 verifyUpdater(archive);
 const target=process.platform+"-"+process.arch,file=join(out,installerName(version,target));
 fs.mkdirSync(out);
 if(target==="win32-x64"){
  assert.equal(plan.cscSha256,hostedCscHash);
  await provisionCompiler(temp);
  prepareSeeds(seed);
  const keyFile=join(temp,"public.pem");put(keyFile,authority);
  process.env.ERAFIELD_RELEASE_KEY_SHA256=fingerprint;
  const output=join(temp,"setup");
  const receipt=await assembleAndBuildReviewedWindows({channel:"beta",reviewedCommit:commit,planFile:join(proposal,"plan.json"),
   signatureFile:join(temp,"approved/plan.sig"),keyFile,electronRoot:provisionWindowsElectron(temp),approvedArchive:archive,
   admissionRoot:adm,nsisRoot:join(base,"nsis"),transport:read(join(base,"manifest.json")),output});
  fs.copyFileSync(join(output,"compiled",receipt.installer.path),file,fs.constants.COPYFILE_EXCL);
  put(join(out,"windows.json"),enc(receipt));
 }else{
  const {packageUnix}=await import("./unix.mjs");
  await packageUnix({target,version,temp,archive,digest,adm,map,renderPosix,file,predecessors:state.posix});
 }
 put(join(out,"receipt.json"),enc({target,commit,build,version,plan:sha(bytes),archive:digest,installer:row(path.basename(file),read(file))}));
}else throw Error("Unknown build operation");
