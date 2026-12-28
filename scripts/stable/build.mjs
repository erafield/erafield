// Read-only Actions jobs. The proposal and all three native builds run without
// a signing key, deployment credentials or permission to write to the repository.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {directory,small,checkFile} from "../../electron/erafieldReleaseVerification.mjs";
import {readConnectedAdmission} from "../../electron/erafieldConnectedDesktopEntry.mjs";
import {verifyTrustedRuntime} from "../../electron/erafieldConnectedRuntimeVerification.mjs";
import {desktopIdentity,previousStable} from "./build-identity.mjs";
import {basePlan} from "../desktop/policy.mjs";
import {prepareWorkshopRuntime} from "../desktop/workshop-runtime.mjs";
import {workshopPlan} from "../desktop/workshop-pins.mjs";
import {hostedCscHash,provisionCompiler} from "../desktop/compiler.mjs";
import {assembleAndBuildReviewedWindows,verifyWorkshopEvidence} from "../erafield-build-windows-release.mjs";
import {verifyPayloadArchive} from "../erafield-payload-archive.mjs";
import {digest,verifyPayloadTree} from "../erafield-payload-stage.mjs";
import {prepareSeeds} from "../erafield-release-custody.mjs";
import {readReleaseExpectation} from "../erafield-release-delivery.mjs";
import {deriveReviewedImageRows,verifyWindowsBuildPlan} from "../erafield-windows-install-plan.mjs";
import {stableEvidence} from "./build-evidence.mjs";
import {encode,row,stableManifest,stablePayload} from "./build-payload.mjs";

const root=fileURLToPath(new URL("../../",import.meta.url));
const join=path.join,copy=(from,to)=>fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL);
const asarName="resources/app.asar";
const maxPlan=16*1024*1024;

export {desktopIdentity,previousStable};

function prepareAdmission(base,inputs,historic,reviewed){
  fs.mkdirSync(inputs);
  const admissionRoot=join(inputs,"admission");
  const {launch}=prepareWorkshopRuntime({base,plan:historic,service:join(root,"community-services"),output:admissionRoot});
  const admission=readConnectedAdmission({file:join(admissionRoot,"admission.json"),expectedSha256:reviewed.admissionSha256});
  assert.equal(admission.schema,"erafield-connected-desktop-admission/12");
  verifyWorkshopEvidence(admissionRoot,admission);
  verifyTrustedRuntime({root:join(admissionRoot,"trusted-runtime-stage"),receiptPath:join(admissionRoot,"trusted-stage-receipt.json"),
    receiptSha256:admission.runtimeReceiptSha256,inventorySha256:admission.runtimeInventorySha256});
  return {launch,admissionRoot};
}

function compile(temp,build){
  const log=execFileSync(process.execPath,["scripts/erafield-compiler-inputs.mjs",temp],{
    env:{...process.env,ERAFIELD_DESKTOP_BUILD_ID:build},encoding:"utf8",stdio:["ignore","pipe","inherit"],maxBuffer:32*1024*1024
  });
  const {workspace}=JSON.parse(log.trim().split("\n").at(-1));
  assert.equal(path.dirname(workspace),temp);
  directory(workspace);
  return workspace;
}

export function reviewedPlan({reviewed,identity,sourceTree,predecessor,archive,archiveInventory}){
  assert.equal(archive.path,asarName);
  const image=reviewed.image.map(r=>r.path===asarName?archive:r);
  const plan={...reviewed,identity,sourceTree,predecessor,image,archiveInventory,cscSha256:hostedCscHash};
  plan.evidence=stableEvidence(plan,reviewed.evidence.geographyRightsSha256);
  deriveReviewedImageRows(plan);
  return plan;
}

async function propose({temp,base,proposal,historic,launch,context}){
  const asar=createRequire(import.meta.url)("@electron/asar");
  prepareSeeds(join(base,"payload/server/seed"));
  const workspace=compile(temp,context.identity.build);
  const payload=join(temp,"payload");
  fs.mkdirSync(payload);
  const archiveInventory=stablePayload({root,base,historic,launch,workspace,identity:context.identity,write(name,bytes){
    const file=join(payload,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,bytes,{flag:"wx"});
  }});
  verifyPayloadTree(payload,archiveInventory);
  fs.mkdirSync(proposal);
  const archive=join(proposal,"app.asar");
  await asar.createPackage(payload,archive);
  verifyPayloadArchive(asar,archive,archiveInventory);
  const plan=reviewedPlan({...context,archive:row(asarName,fs.readFileSync(archive)),archiveInventory});
  const bytes=encode(plan);
  assert(bytes.length<=maxPlan,"Build plan exceeds the verification limit");
  fs.writeFileSync(join(proposal,"plan.json"),bytes,{flag:"wx"});
  console.log("Proposed stable",plan.identity.gameVersion,archiveInventory.length,digest(bytes));
}

async function build({temp,base,proposal,inputs,admissionRoot,context,expected,target}){
  const approved=join(temp,"approved"),product=join(temp,"product");
  directory(proposal);
  directory(approved);
  const planFile=join(proposal,"plan.json"),signatureFile=join(approved,"plan.sig"),keyFile=join(approved,"public.pem");
  const plan=verifyWindowsBuildPlan({bytes:small(planFile,maxPlan),signature:small(signatureFile,64),publicKey:small(keyFile,16384),
    expectedKeySha256:process.env.ERAFIELD_RELEASE_KEY_SHA256,expected,expectedTree:context.sourceTree});
  const {archive}=deriveReviewedImageRows(plan);
  assert.deepEqual(plan,reviewedPlan({...context,archive,archiveInventory:plan.archiveInventory}),
    "Approved installer plan differs from the runner's verified inputs");
  const approvedArchive=join(proposal,"app.asar");
  await checkFile(approvedArchive,archive);
  const reviewedCommit=expected.sourceCommit;
  if(target==="win32-x64"){
    prepareSeeds(join(base,"payload/server/seed"));
    await provisionCompiler(temp);
    const output=join(temp,"setup");
    const receipt=await assembleAndBuildReviewedWindows({channel:"stable",reviewedCommit,planFile,signatureFile,keyFile,
      electronRoot:join(base,"electron"),approvedArchive,admissionRoot,nsisRoot:join(base,"nsis"),output});
    fs.mkdirSync(product);
    for(const name of [receipt.installer.path,"windows-builder-receipt.json"])
      copy(join(output,"compiled",name),join(product,name));
  }else{
    copy(planFile,join(inputs,"plan.json"));
    copy(signatureFile,join(inputs,"plan.sig"));
    copy(approvedArchive,join(inputs,"app.asar"));
    const zip=join(temp,"electron.zip");
    assert(!fs.existsSync(zip));
    // packageUnix verifies the target-specific SHA-256 before extraction.
    execFileSync("curl",["-fsSL","--proto","=https","--proto-redir","=https","--retry","3","-o",zip,
      "https://github.com/electron/electron/releases/download/v44.1.1/electron-v44.1.1-"+target+".zip"],{stdio:"inherit"});
    execFileSync(process.execPath,["scripts/erafield-stable-unix.mjs",target,reviewedCommit,inputs,keyFile,zip,product],{stdio:"inherit"});
  }
}

async function main(mode){
  assert(["propose","build"].includes(mode)&&process.argv.length===3,"Specify propose or build");
  const target=process.platform+"-"+process.arch;
  assert(target==="win32-x64"||mode==="build"&&["linux-x64","darwin-arm64"].includes(target),"Unexpected build host");
  const {RUNNER_TEMP,GITHUB_SHA,ERAFIELD_STABLE_BUILD}=process.env;
  assert(path.isAbsolute(RUNNER_TEMP)&&path.relative(root,process.cwd())==="");
  const temp=fs.realpathSync.native(RUNNER_TEMP);
  directory(temp);
  for(const [a,b] of [[root,temp],[temp,root]]){
    const relative=path.relative(a,b);
    assert(path.isAbsolute(relative)||relative.startsWith(".."+path.sep),"Use an external runner workspace");
  }
  process.env.RUNNER_TEMP=temp;
  const source={root,channel:"stable",reviewedCommit:GITHUB_SHA};
  const expected=readReleaseExpectation(source);
  const identity=desktopIdentity(expected,ERAFIELD_STABLE_BUILD);
  const sourceTree=execFileSync("git",["rev-parse","HEAD^{tree}"],{encoding:"utf8"}).trim();
  const base=join(temp,"base"),proposal=join(temp,"proposal"),inputs=join(temp,"native-inputs");
  directory(base);
  const baseBytes=small(join(base,"plan.json"),maxPlan);
  assert.equal(digest(baseBytes),basePlan,"Unexpected desktop foundation");
  const historic=JSON.parse(baseBytes),reviewed=workshopPlan(historic);
  const predecessor=previousStable(JSON.parse(small(join(temp,"prior/state.json"),maxPlan)),identity);
  const context={reviewed,identity,sourceTree,predecessor};
  const {launch,admissionRoot}=prepareAdmission(base,inputs,historic,reviewed);
  if(mode==="propose")await propose({temp,base,proposal,historic,launch,context});
  else{
    stableManifest(root);
    await build({temp,base,proposal,inputs,admissionRoot,context,expected,target});
  }
  readReleaseExpectation(source);
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))
  main(process.argv[2]).catch(error=>{console.error(error.message);process.exitCode=1;});
