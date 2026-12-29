// Offline stable release preparation on the trusted build machine. Signing
// happens separately. This module has no GitHub credentials or upload path.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {small,checkFile,directory,identity,windowsUnsignedWarning} from "../electron/erafieldReleaseVerification.mjs";
import {readReleaseExpectation} from "./erafield-release-delivery.mjs";
import {verifyWindowsBuildPlan} from "./erafield-windows-install-plan.mjs";
import {prepareWebCandidate} from "./erafield-website-delivery.mjs";
import {fileRow} from "./erafield-stable-release.mjs";

const ROOT=fileURLToPath(new URL("../",import.meta.url));
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const need=(ok,message)=>{if(!ok)throw Error(message);};
const git=(...args)=>execFileSync("git",["-C",ROOT,...args],{maxBuffer:32*1024*1024});
const encode=value=>Buffer.from(JSON.stringify(value)+"\n");
const fresh=output=>{
  need(path.isAbsolute(output)&&!fs.existsSync(output),"Fresh absolute output required");
  directory(path.dirname(output));
  const rel=path.relative(ROOT,output);
  need(path.isAbsolute(rel)||rel.startsWith(".."+path.sep),"Use an output outside the checkout");
};

const nativeTargets={"darwin-arm64":"command","linux-x64":"run"};

async function acceptedPlatforms({dir,review,plan,expected,planSha256}){
  directory(dir);
  const platforms={};
  const archiveSha256=plan.image.find(row=>row.path==="resources/app.asar").sha256;
  for(const [target,extension] of Object.entries(nativeTargets)){
    const raw=small(path.join(dir,target+".json"),65536);
    const receiptSha256=sha(raw);
    const installer=await fileRow(path.join(dir,"erafield-stable-"+expected.gameVersion+"-setup."+extension));
    const accepted=review.platforms?.[target];
    need(isDeepStrictEqual(JSON.parse(raw),{schema:"erafield-stable-unix/1",target,
      sourceCommit:expected.sourceCommit,gameVersion:expected.gameVersion,planSha256,archiveSha256,installer}),
      "Platform receipt differs from signed plan or installer: "+target);
    need(accepted?.receiptSha256===receiptSha256&&accepted.installerSha256===installer.sha256&&
      accepted.freshInstall===true&&accepted.geographyProvisioned===true&&accepted.campaignReopened===true&&
      accepted.betaProfilePreserved===true&&(!plan.predecessor||accepted.upgrade===true),
      "Missing native acceptance: "+target);
    platforms[target]={installer,receiptSha256};
  }
  return platforms;
}

export async function makeStableManifest({planOptions,receiptBytes,unsignedInstaller,signedInstaller,
  site,landingBytes,reviewBytes,certificate,platformDir}){
  const {expected,expectedTree,bytes}=planOptions;
  need(expected.channel==="stable","Stable plan required");
  const plan=verifyWindowsBuildPlan(planOptions);
  const receipt=JSON.parse(receiptBytes),review=JSON.parse(reviewBytes);
  const id=identity(receipt.identity,expected,"desktop");
  const name="erafield-stable-"+expected.gameVersion+"-setup.exe";
  need(receipt.schema==="erafield-windows-builder-receipt/1"&&receipt.status==="unsigned-installer-compiled"&&
    receipt.sourceTree===expectedTree&&receipt.planSha256===sha(bytes)&&receipt.admissionSha256===plan.admissionSha256&&
    isDeepStrictEqual(id,plan.identity)&&receipt.installer.path===name&&path.basename(unsignedInstaller)===name&&
    path.basename(signedInstaller)===name,"Windows receipt differs from the signed build plan");
  await checkFile(unsignedInstaller,receipt.installer);
  const installer=await fileRow(signedInstaller);
  const unsigned=certificate===null;
  if(unsigned){
    const warning=windowsUnsignedWarning(expected.gameVersion);
    need((expected.gameVersion==="1.0.0")===(plan.predecessor===null)&&
      review.windowsPublisher==="unsigned"&&review.signerCertificateSha256===null&&
      review.unsignedWarning===warning&&landingBytes.includes(warning),
      "Unsigned Windows installer requires the correct predecessor, explicit review and versioned warning");
    need(isDeepStrictEqual(installer,receipt.installer),"Unsigned setup differs from verified compiler output");
  }else{
    need(installer.sha256!==receipt.installer.sha256,"Supply the separately signed installer");
    need(review.windowsPublisher===undefined&&review.unsignedWarning===undefined&&
      /^[a-f0-9]{64}$/.test(certificate)&&review.signerCertificateSha256===certificate,"Publisher review mismatch");
  }
  need(review.schema==="erafield-stable-review/1"&&review.status==="approved"&&
    typeof review.reviewedBy==="string"&&review.reviewedBy.trim()&&
    review.receiptSha256===sha(receiptBytes)&&review.installerSha256===installer.sha256&&
    review.freshInstall===true&&review.geographyProvisioned===true&&review.webAccepted===true&&
    review.predecessor===(plan.predecessor?.identity.gameVersion??null)&&(!plan.predecessor||review.upgrade===true),
    "Missing exact installer and web acceptance");
  const {web}=await prepareWebCandidate({site,expected,desktopIdentity:id,landingBytes});
  need(review.webSha256===sha(encode(web)),"Reviewed web inventory changed");
  const platforms=await acceptedPlatforms({dir:platformDir,review,plan,expected,planSha256:sha(bytes)});
  return {schema:"erafield-release-delivery/3",channel:"stable",gameVersion:expected.gameVersion,
    sourceCommit:expected.sourceCommit,desktop:{identity:id,installer,platforms},web,
    evidence:{runtimeSha256:plan.evidence.runtimeSha256,packagingSha256:sha(receiptBytes),
      geographyRightsSha256:plan.evidence.geographyRightsSha256,
      ...(unsigned?{windowsPublisher:"unsigned",installerReviewSha256:sha(reviewBytes)}:{installerSignatureSha256:sha(reviewBytes)}),
      webAcceptanceSha256:sha(reviewBytes)}};
}

export function verifySigner(file,unsigned){
  need(process.platform==="win32","Verify the signed setup on Windows");
  const pin=process.env.ERAFIELD_STABLE_CERT_SHA256;
  if(!unsigned)need(/^[a-f0-9]{64}$/.test(pin??""),"Configure the reviewed Authenticode certificate fingerprint");
  const ps=path.join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
  const script=[
    "$ErrorActionPreference='Stop'",
    "$s=Get-AuthenticodeSignature -LiteralPath $env:ERAFIELD_SIGNED_SETUP",
    ...(unsigned?["if($s.Status -ne 'NotSigned' -or $s.SignerCertificate){throw 'Expected unsigned setup'}","'NotSigned'","exit 0"]:[]),
    "if($s.Status -ne 'Valid' -or $s.SignatureType -ne 'Authenticode'){throw 'Invalid installer signature'}",
    "[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($s.SignerCertificate.RawData)).Replace('-','').ToLowerInvariant()"
  ].join(";");
  const actual=execFileSync(ps,["-NoProfile","-NonInteractive","-Command",script],
    {encoding:"utf8",env:{...process.env,ERAFIELD_SIGNED_SETUP:file},windowsHide:true}).trim();
  if(unsigned){need(actual==="NotSigned","Unexpected publisher status");return null;}
  need(actual===pin,"Unexpected installer publisher");
  return actual;
}

async function main(){
  const [mode,reviewedCommit,inputs,publicKeyFile,build,...rest]=process.argv.slice(2);
  const unsigned=mode==="manifest-unsigned"||mode==="manifest-unsigned-1.0.0";
  need((mode==="build"&&rest.length===0||(mode==="manifest"||unsigned)&&rest.length===3)&&
    [inputs,publicKeyFile,build,...rest].every(p=>typeof p==="string"&&path.isAbsolute(p)),
    "Supply build, manifest or manifest-unsigned, reviewed commit, absolute inputs, authority public key, Windows output and (for manifest) setup, review and output file");
  const source=()=>readReleaseExpectation({root:ROOT,channel:"stable",reviewedCommit});
  const expected=source(),site=path.join(ROOT,"dist-erafield-stable-site");
  directory(inputs);
  const planFile=path.join(inputs,"plan.json"),signatureFile=path.join(inputs,"plan.sig");
  const planOptions={expected,expectedTree:git("rev-parse","HEAD^{tree}").toString().trim(),
    bytes:small(planFile,16*1024*1024),signature:small(signatureFile,64),
    publicKey:small(publicKeyFile,16384),expectedKeySha256:process.env.ERAFIELD_RELEASE_KEY_SHA256};
  const plan=verifyWindowsBuildPlan(planOptions);
  const landingBytes=git("show",reviewedCommit+":erafield-site/index.html");
  const compiled=path.join(build,"compiled"),receiptFile=path.join(compiled,"windows-builder-receipt.json");
  if(mode==="build"){
    fresh(build);
    need(!fs.existsSync(site),"Preserve the previous stable site before building");
    const {assembleAndBuildReviewedWindows}=await import("./erafield-build-windows-release.mjs");
    const receipt=await assembleAndBuildReviewedWindows({channel:"stable",reviewedCommit,planFile,signatureFile,
      keyFile:publicKeyFile,electronRoot:path.join(inputs,"electron"),approvedArchive:path.join(inputs,"app.asar"),
      admissionRoot:path.join(inputs,"admission"),nsisRoot:path.join(inputs,"nsis"),output:build});
    execFileSync(process.execPath,["scripts/erafield-web-preview.mjs","--stable",reviewedCommit],
      {cwd:ROOT,stdio:"inherit",windowsHide:true});
    const {web}=await prepareWebCandidate({site,expected:source(),desktopIdentity:receipt.identity,landingBytes});
    const review={schema:"erafield-stable-review/1",status:"pending",reviewedBy:null,
      receiptSha256:sha(small(receiptFile,16*1024*1024)),installerSha256:null,signerCertificateSha256:null,
      freshInstall:false,geographyProvisioned:false,predecessor:plan.predecessor?.identity.gameVersion??null,
      upgrade:false,webAccepted:false,webSha256:sha(encode(web)),
      platforms:Object.fromEntries(Object.keys(nativeTargets).map(target=>[target,{
        receiptSha256:null,installerSha256:null,freshInstall:false,geographyProvisioned:false,
        campaignReopened:false,betaProfilePreserved:false,upgrade:false}]))};
    fs.writeFileSync(path.join(build,"review-template.json"),encode(review),{flag:"wx"});
    console.log("Unsigned Windows setup and web build ready for independent review.");
    return;
  }
  const [signedInstaller,reviewFile,output]=rest;
  fresh(output);
  const receiptBytes=small(receiptFile,16*1024*1024);
  const signedRow=await fileRow(signedInstaller);
  if(mode==="manifest-unsigned-1.0.0")need(expected.gameVersion==="1.0.0","Legacy command is specific to 1.0.0");
  if(unsigned){
    need(!process.env.ERAFIELD_STABLE_CERT_SHA256,"Remove conflicting publisher settings before unsigned review");
    console.warn(windowsUnsignedWarning(expected.gameVersion));
  }
  const certificate=verifySigner(signedInstaller,unsigned);
  const doc=await makeStableManifest({planOptions,receiptBytes,site,landingBytes,signedInstaller,certificate,
    unsignedInstaller:path.join(compiled,"erafield-stable-"+expected.gameVersion+"-setup.exe"),
    platformDir:path.dirname(signedInstaller),reviewBytes:small(reviewFile,1024*1024)});
  need(isDeepStrictEqual(signedRow,doc.desktop.installer),"Installer changed during signature checks");
  source();
  const raw=encode(doc);
  need(raw.length<=8*1024*1024,"Oversized stable release manifest");
  fs.writeFileSync(output,raw,{flag:"wx"});
  console.log(JSON.stringify({unsignedManifestSha256:sha(raw),published:false}));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
