// Production-connected packaged entry. Admission is independently pinned at assembly.
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {normalizeGameBuildIdentity} from "../src/runtime/erafieldVersion.js";
import {desktopGeographyCacheRoot} from "../scripts/erafield-desktop-assets.mjs";
import {verifyPrivateRenderer} from "./erafieldRendererIdentity.mjs";
import {startConnectedDesktop} from "./erafieldConnectedDesktopEntry.mjs";
const require=createRequire(import.meta.url),{app,dialog}=require("electron");
const fail=()=>{dialog.showErrorBox("erafield","This connected build has not passed launch admission.");app.exit(1);};
try{
 const appRoot=app.getAppPath(),launch=JSON.parse(fs.readFileSync(path.join(appRoot,"electron/erafield-connected-launch.json"),"utf8"));
 if(!app.isPackaged||Object.keys(launch).sort().join(",")!=="admissionSha256,schema,status"||launch.schema!=="erafield-connected-launch/1"||launch.status!=="approved"||typeof launch.admissionSha256!=="string"||!/^[a-f0-9]{64}$/.test(launch.admissionSha256))throw Error("Launch admission blocked.");
 const identity=normalizeGameBuildIdentity(JSON.parse(fs.readFileSync(path.join(appRoot,"dist/assets/erafield-build.json"),"utf8")));
 const pkg=JSON.parse(fs.readFileSync(path.join(appRoot,"package.json"),"utf8"));
 if(!identity||identity.platform!=="desktop"||pkg.erafieldChannel!==identity.channel||identity.sourceState!=="clean"||pkg.version!==identity.gameVersion)throw Error("Invalid packaged channel.");
 verifyPrivateRenderer(path.join(appRoot,"dist/index.html"),"desktop",identity.gameVersion,identity.channel);
 const {connectedAppDataForChannel}=require("./erafieldDesktopProfile.cjs");
 const osAppData=app.getPath("appData"),appData=connectedAppDataForChannel(osAppData,identity.channel);
 const resources=path.join(process.resourcesPath,"erafield-connected-admission"),file=name=>path.join(resources,name);
 Promise.resolve(startConnectedDesktop({updateIdentity:identity,updateClientId:pkg.erafieldUpdateClientId,appRoot,appData,geographyCacheRoot:desktopGeographyCacheRoot(osAppData),admissionFile:file("admission.json"),admissionSha256:launch.admissionSha256,trustedRoot:file("trusted-runtime-stage"),runtimeReceipt:file("trusted-stage-receipt.json"),hostEvidenceFile:file("host-evidence.json"),geographyEvidenceFile:file("geography-evidence.json"),catalogueReviewFile:file("catalogue-review.json"),challengeEvidenceFile:file("challenge-evidence.json"),providerEvidenceFile:file("provider-evidence.json"),communityLifecycleEvidenceFile:file("community-lifecycle-evidence.json"),ordinaryWorkshopEvidenceFile:file("ordinary-workshop-evidence.json"),contentPolicyReviewFile:file("content-policy-review.json"),policyModule:path.join(appRoot,"electron/erafieldProductionContentPolicy.mjs")})).catch(fail);
}catch{fail();}
