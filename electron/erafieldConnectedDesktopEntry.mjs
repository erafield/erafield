// Normal connected entrypoint composition for a reviewed closed-alpha
// assembly. Not a QA fixture or release authorization. No default positive
// review, credentials, DNS override, synthetic service or geography bypass.
import {attachDesktopUpdates} from "./erafieldDesktopUpdates.mjs";
import path from "node:path";
import fs from "node:fs";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {createRequire} from "node:module";
import {verifyTrustedRuntime,regularConnectedPath} from "./erafieldConnectedRuntimeVerification.mjs";
import {createConnectedRequestClassifier,installConnectedMainProcessGuard} from "./erafieldConnectedMainGuard.mjs";
import {createConnectedHostFactory,claimConnectedProfile,connectedProfileBinding} from "./erafieldConnectedHost.mjs";
import {createConnectedAuthWorkerHost} from "./erafieldConnectedAuthWorkerHost.mjs";
const require=createRequire(import.meta.url);
const sha=b=>createHash("sha256").update(b).digest("hex");
const digest=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const demand=v=>{if(!v)throw Error("Connected desktop admission is incomplete.");};
// Shell dispatch only accepts the independently reviewed provider start format.
export function validConnectedSocialURL(value,providers){
 try{
  if(typeof value!=="string"||value.length>4096||/[\x00-\x20\x7f]/.test(value)||!Array.isArray(providers))return false;
  const u=new URL(value),p=u.searchParams;
  if(u.origin!=="https://dojiwnpjggufhpimpzmz.supabase.co"||u.pathname!=="/auth/v1/authorize"||u.username||u.password||u.hash||[...p.keys()].length!==4||!["provider","redirect_to","code_challenge","code_challenge_method"].every(k=>p.getAll(k).length===1))return false;
  const cb=/^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/erafield\/oauth\/[A-Za-z0-9_-]{32}$/.exec(p.get("redirect_to")??"");
  return ["google","discord"].includes(p.get("provider"))&&providers.includes(p.get("provider"))&&!!cb&&Number(cb[1])<=65535&&p.get("code_challenge_method")==="s256"&&/^[A-Za-z0-9_-]{43}$/.test(p.get("code_challenge")??"");
 }catch{return false;}
}
// Approval must be supplied by independently verified assembly custody;
// a checked-in blocked template and local self-generated review do not qualify.
export function readConnectedAdmission({file,expectedSha256}={}){
 demand(digest(expectedSha256));const st=regularConnectedPath(file);demand(st.size>0&&st.size<=16384);
 const b=fs.readFileSync(file);demand(sha(b)===expectedSha256);
 const r=JSON.parse(b);
 const fullProduction=r?.schema==="erafield-connected-desktop-admission/9";
 // Controlled hosted community-read with both providers, but no archive writer/reader.
 // Do not infer this scope from /5, /9 or the hosted service being online.
 const portable=r?.schema==="erafield-connected-desktop-admission/12";
 const ordinary=portable||r?.schema==="erafield-connected-desktop-admission/11";
 const controlledSocialRead=ordinary||r?.schema==="erafield-connected-desktop-admission/10";
 const dualProviderScope=fullProduction||controlledSocialRead;
 const savedCollection=dualProviderScope||r?.schema==="erafield-connected-desktop-admission/5";
 const communityRead=savedCollection||r?.schema==="erafield-connected-desktop-admission/4";
 const expanded=communityRead||r?.schema==="erafield-connected-desktop-admission/3";
 const lifecycle=expanded||r?.schema==="erafield-connected-desktop-admission/2";
 demand(exact(r,["schema","status","mode","origin","publishableKey","reviewedBy","hostEvidenceSha256","geographyEvidenceSha256","runtimeReceiptSha256","runtimeInventorySha256","contentPolicySha256","catalogueReviewSha256",...(lifecycle?["accountLifecycle"]:[]),...(communityRead?["communityLifecycle"]:[]),...(fullProduction?["contentPolicyReviewSha256"]:[]),...(ordinary?["ordinaryWorkshopEvidenceSha256"]:[])])&&(lifecycle||r.schema==="erafield-connected-desktop-admission/1")&&r.status==="approved-connected-alpha"&&(fullProduction?r.mode==="production-full":ordinary?r.mode==="workshop-ordinary":communityRead?r.mode==="community-read":["account-only","full"].includes(r.mode))&&r.origin==="https://api.erafield.net"&&typeof r.reviewedBy==="string"&&r.reviewedBy.trim()===r.reviewedBy&&r.reviewedBy.length>0&&r.reviewedBy.length<=128&&typeof r.publishableKey==="string"&&r.publishableKey.length<=256&&/^sb_publishable_[A-Za-z0-9_-]+$/.test(r.publishableKey));
 for(const k of ["hostEvidenceSha256","geographyEvidenceSha256","runtimeReceiptSha256","runtimeInventorySha256","catalogueReviewSha256"])demand(digest(r[k]));
 demand(["full","production-full"].includes(r.mode)?digest(r.contentPolicySha256):r.contentPolicySha256===null);
 if(fullProduction)demand(digest(r.contentPolicyReviewSha256));if(ordinary)demand(digest(r.ordinaryWorkshopEvidenceSha256));
 if(lifecycle){const a=r.accountLifecycle;demand((r.mode==="account-only"||communityRead)&&exact(a,["productionAccounts","recoveryEnabled","socialProviders","challengeEvidenceSha256","providerEvidenceSha256",...(expanded?["accountManagement","rememberedSession"]:[])])&&a.productionAccounts===true&&typeof a.recoveryEnabled==="boolean"&&Array.isArray(a.socialProviders)&&a.socialProviders.length<=2&&new Set(a.socialProviders).size===a.socialProviders.length&&a.socialProviders.every(p=>["google","discord"].includes(p))&&digest(a.challengeEvidenceSha256)&&digest(a.providerEvidenceSha256));if(expanded)demand(typeof a.accountManagement==="boolean"&&typeof a.rememberedSession==="boolean"&&(!a.accountManagement||(dualProviderScope?a.socialProviders.join(",")==="google,discord":a.socialProviders.every(p=>p==="google"))));Object.freeze(a.socialProviders);Object.freeze(a);}
 if(communityRead){const c=r.communityLifecycle;demand(r.accountLifecycle.accountManagement===true&&(dualProviderScope?r.accountLifecycle.socialProviders.join(",")==="google,discord"&&r.accountLifecycle.rememberedSession===true:r.accountLifecycle.socialProviders.every(p=>p==="google"))&&exact(c,["workshopLifecycle","staffModeration","evidenceSha256",...(savedCollection?["savedScenarios"]:[]),...(dualProviderScope?["cloudEnabled"]:[])])&&(!savedCollection||c.savedScenarios===true)&&c.workshopLifecycle===true&&typeof c.staffModeration==="boolean"&&digest(c.evidenceSha256)&&(!dualProviderScope||c.staffModeration===false&&c.cloudEnabled===portable));Object.freeze(c);}
 return Object.freeze(r);
}
export function startConnectedDesktop({updateIdentity=null,updateClientId=null,admissionFile,admissionSha256,trustedRoot,runtimeReceipt,appData,appRoot,geographyCacheRoot=null,policyModule=null,hostEvidenceFile,geographyEvidenceFile,catalogueReviewFile,challengeEvidenceFile,providerEvidenceFile,communityLifecycleEvidenceFile,contentPolicyReviewFile,ordinaryWorkshopEvidenceFile}={}){
 const {app,shell,safeStorage:osStorage,net,powerMonitor,nativeImage}=require("electron");demand(!app.isReady());
 const safeStorage=process.platform!=="linux"?osStorage:new Proxy(osStorage,{
  get(target,property){
   const f=target[property];
   if(typeof f!=="function")return f;
   return (...args)=>{
    if(property!=="getSelectedStorageBackend"&& !["gnome_libsecret","kwallet","kwallet5","kwallet6"].includes(target.getSelectedStorageBackend())){
     if(property==="isAsyncEncryptionAvailable"||property==="isEncryptionAvailable")return false;
     throw Error("No private keyring available.");
    }
    return f.apply(target,args);
   };
  }
 });
 const r=readConnectedAdmission({file:admissionFile,expectedSha256:admissionSha256});
 const lifecycle=r.accountLifecycle??null,communityLifecycle=r.communityLifecycle??null,fullProduction=r.mode==="production-full",portableSaves=r.schema==="erafield-connected-desktop-admission/12",ordinary=portableSaves||r.schema==="erafield-connected-desktop-admission/11",workerMode=ordinary||r.schema==="erafield-connected-desktop-admission/10";
 // Bind the actual reviewed evidence and the application geography record.
 for(const [file,expected] of [[hostEvidenceFile,r.hostEvidenceSha256],[geographyEvidenceFile,r.geographyEvidenceSha256],[catalogueReviewFile,r.catalogueReviewSha256],...(lifecycle?[[challengeEvidenceFile,lifecycle.challengeEvidenceSha256],[providerEvidenceFile,lifecycle.providerEvidenceSha256]]:[]),...(communityLifecycle?[[communityLifecycleEvidenceFile,communityLifecycle.evidenceSha256]]:[]),...(fullProduction?[[contentPolicyReviewFile,r.contentPolicyReviewSha256]]:[]),...(ordinary?[[ordinaryWorkshopEvidenceFile,r.ordinaryWorkshopEvidenceSha256]]:[])]){
  const st=regularConnectedPath(file);demand(st.size>0&&st.size<=2_000_000&&sha(fs.readFileSync(file))===expected);
 }
 demand(typeof appRoot==="string"&&path.isAbsolute(appRoot)&&path.relative(path.resolve(path.dirname(require.resolve("./erafieldDesktopRuntime.cjs")),".."),appRoot)==="");
 const geography=JSON.parse(fs.readFileSync(path.join(appRoot,"electron/erafield-desktop-geography.json"),"utf8"));
 demand(geography.status==="approved-private-desktop"&&geography.geographyEvidence&&geography.reviewedBy);
 const stage=verifyTrustedRuntime({root:trustedRoot,receiptPath:runtimeReceipt,receiptSha256:r.runtimeReceiptSha256,inventorySha256:r.runtimeInventorySha256});
 const {createWindowsProfileAclVerifier}=require("./erafieldWindowsProfileAcl.cjs");
 const acl=createWindowsProfileAclVerifier({appData,rememberedSession:lifecycle?.rememberedSession===true,helperFile:path.join(path.dirname(admissionFile),"verify-profile-acl.exe")});
 demand(acl.preflight()===true);
 // Ordinary providers retain the P2 configured-provider mode. Native guard
 // and private renderer policy remain separate, with no arbitrary fetch.
 const trusted=p=>import(pathToFileURL(path.join(stage.root,p)).href);
 let classify=createConnectedRequestClassifier({mode:"account-only",publishableKey:r.publishableKey,productionAccounts:!!lifecycle,recoveryEnabled:lifecycle?.recoveryEnabled??false,socialEnabled:!!lifecycle?.socialProviders.length,accountManagement:lifecycle?.accountManagement===true}),custody=null,custodyLost=false,hostCustody=null;
 const owns=()=>{
  if(custody===null||custodyLost)return false;
  // Once claimed, host custody includes the same live ACL assertion plus file/directory identity.
  const ok=app.hasSingleInstanceLock()&&app.getPath("userData")===custody.root&&(hostCustody?hostCustody():acl.assertPrivateAcl(custody));
  if(!ok)custodyLost=true;return ok;
 };
 // No asynchronous imports before Electron profile selection and lock.
 installConnectedMainProcessGuard({classify:(...args)=>{const k=classify(...args);return workerMode&&k!=="ordinary-provider"?"deny":k;},matchAclInvocation:acl.matchesInvocation,assertCommunityCustody:owns});
 app.setPath("appData",appData);
 for(const name of ["disable-background-networking","disable-component-update","disable-sync","no-pings"])app.commandLine.appendSwitch(name);
 app.commandLine.appendSwitch("host-resolver-rules",lifecycle?"MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE api.erafield.net, EXCLUDE challenges.cloudflare.com":"MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
 app.commandLine.appendSwitch("proxy-server","http://127.0.0.1:1");
 app.commandLine.appendSwitch("proxy-bypass-list","127.0.0.1");
 app.commandLine.appendSwitch("force-webrtc-ip-handling-policy","disable_non_proxied_udp");
 const verifyTrustedRoot=root=>root===stage.root&&verifyTrustedRuntime({root,receiptPath:runtimeReceipt,receiptSha256:r.runtimeReceiptSha256,inventorySha256:r.runtimeInventorySha256}).verifiedFiles===stage.verifiedFiles;
 const prepareConnectedCommunity=async context=>{
  const {paths}=context;demand(acl.preflight()===true);
  let policy=null;
  if(communityLifecycle&&!fullProduction&&!workerMode){const {communityLifecycleRoute}=await trusted("api/nativeLifecycleRoutePolicy.mjs");classify=createConnectedRequestClassifier({mode:"community-read",publishableKey:r.publishableKey,productionAccounts:true,recoveryEnabled:lifecycle.recoveryEnabled,socialEnabled:!!lifecycle.socialProviders.length,accountManagement:true,lifecycleRoute:communityLifecycleRoute,staffModeration:communityLifecycle.staffModeration});}
  if(r.mode==="full"||fullProduction){
   const routes={...(await trusted("api/contentReadRoutes.mjs")),...(await trusted("api/contentWriteRoutes.mjs"))};
   const lifecycleRoute=fullProduction?(await trusted("api/nativeLifecycleRoutePolicy.mjs")).communityLifecycleRoute:null;
   classify=createConnectedRequestClassifier({mode:r.mode,publishableKey:r.publishableKey,contentReadRoute:routes.contentReadRoute,contentWriteRoute:routes.contentWriteRoute,...(fullProduction?{productionAccounts:true,recoveryEnabled:lifecycle.recoveryEnabled,socialEnabled:true,accountManagement:true,lifecycleRoute,staffModeration:false,cloudEnabled:communityLifecycle.cloudEnabled}:{})});
   demand(typeof policyModule==="string"&&policyModule===path.join(appRoot,"electron","erafieldProductionContentPolicy.mjs"));
   demand(sha(fs.readFileSync(policyModule))===r.contentPolicySha256);
   const mod=await import(pathToFileURL(policyModule).href);demand(typeof mod.createProductionContentPolicy==="function");
   policy=mod.createProductionContentPolicy({admission:r,appData,paths,reviewFile:contentPolicyReviewFile,assertCustody:owns});
  }
  const {createNativePublicCatalogueTransport}=await import("../server/erafieldNativePublicCatalogueTransport.js");
  custody={root:paths.root,community:path.join(paths.root,"community"),journalRoot:path.join(paths.root,"community","journal")};
  // This is the exact reviewed catalogue record, never fabricated from
  // connectivity or a synthetic fixture. Preserve mismatching local state.
  const bytes=fs.readFileSync(catalogueReviewFile),dest=path.join(paths.data,"erafield-public-catalogue.json");
  demand(sha(bytes)===r.catalogueReviewSha256);
  const review=JSON.parse(bytes);demand(exact(review,["schema","origin","reviewedBy","evidence"])&&review.schema==="erafield-public-catalogue-review/1"&&review.origin===r.origin&&typeof review.reviewedBy==="string"&&review.reviewedBy.trim()&&review.reviewedBy.length<=128&&typeof review.evidence==="string"&&review.evidence.trim()&&review.evidence.length<=512);
  if(fs.existsSync(dest)){regularConnectedPath(dest);demand(sha(fs.readFileSync(dest))===r.catalogueReviewSha256);}else fs.writeFileSync(dest,bytes,{flag:"wx",mode:0o600});
  if(workerMode){
   // One initial profile claim, before gameplay. No SDK, vault, HTTPS or recurring custody on the game thread.
   const identity=claimConnectedProfile({app,paths,assertPrivateAcl:acl.assertPrivateAcl});
   const profileId=identity.profileId,profileBinding=connectedProfileBinding(paths);demand(identity.owns({root:paths.data,profileId}));identity.dispose();
   const [{validNewAccountPassword},workshopContract]=await Promise.all([trusted("client/newAccountPasswordPolicy.mjs"),trusted("api/workshopLifecycleContract.mjs")]);
   let ordinaryWorkshop=null;
   if(ordinary){const codec=await import("./erafieldWorkshopFiles.mjs"),{inspectOrdinaryWorkshopZip}=await trusted("validation/zipEnvelope.mjs"),{parseOrdinaryScenarioJson}=await trusted("validation/ordinaryScenarioJson.mjs"),{strictLiftedRegionJson}=await trusted("validation/scenarioManifest.mjs"),{ordinaryCoverInput}=await trusted("validation/ordinaryCoverInput.mjs"),{ordinaryMetadata}=await trusted("api/ordinaryWorkshopContracts.mjs"),{nativeInstallRequestId}=await trusted("client/nativeContentOperations.mjs");const decodeFile=codec.createWorkshopFileDecoder({inspectZip:inspectOrdinaryWorkshopZip,parseJson:parseOrdinaryScenarioJson,parseRegionJson:strictLiftedRegionJson,createPreview:codec.createWorkshopCoverPreview({nativeImage,extractCover:ordinaryCoverInput})});
    // Import the existing library only after the actual runtime selects the profile/environment.
    const {createNativeCommunityStorageOwner}=await import("../server/libraryStore.js");
    ordinaryWorkshop=Object.freeze({readFile:codec.readWorkshopFile,decodeFile,normalizeMetadata:ordinaryMetadata,createStorage:assertExclusiveProfile=>createNativeCommunityStorageOwner({root:paths.data,profileId,assertExclusiveProfile,workshopOnly:true,ordinaryWorkshop:true,portableSaves,decodeWorkshopFile:decodeFile,encodeWorkshopFile:codec.encodeWorkshopFile,installRequestId:nativeInstallRequestId})});}
   const inspectBackup=portableSaves?(await trusted("validation/zipEnvelope.mjs")).inspectPortableSave:null;
   return createConnectedAuthWorkerHost({ordinaryWorkshop,inspectBackup,app,paths,appData,profileId,profileBinding,stage:{root:stage.root,receiptPath:runtimeReceipt,receiptSha256:r.runtimeReceiptSha256,inventorySha256:r.runtimeInventorySha256},helperFile:path.join(path.dirname(admissionFile),"verify-profile-acl.exe"),publishableKey:r.publishableKey,socialProviders:lifecycle.socialProviders,recoveryEnabled:lifecycle.recoveryEnabled,safeStorage,openExternal:url=>shell.openExternal(url),validSocialURL:validConnectedSocialURL,validateNewPassword:validNewAccountPassword,workshopContract,isOnline:()=>net.isOnline(),onResume:fn=>{powerMonitor.on("resume",fn);app.on("browser-window-focus",fn);},removeResume:fn=>{powerMonitor.removeListener("resume",fn);app.removeListener("browser-window-focus",fn);}});
  }
  const factory=createConnectedHostFactory({trustedRoot:stage.root,publishableKey:r.publishableKey,restrictedAuth:true,accountOnly:r.mode==="account-only",productionFull:fullProduction,communityLifecycle,communityCatalogueTransport:createNativePublicCatalogueTransport(),verifyTrustedRoot,assertPrivateAcl:acl.assertPrivateAcl,policy,productionAccounts:!!lifecycle,recoveryEnabled:lifecycle?.recoveryEnabled??false,accountManagement:lifecycle?.accountManagement===true,rememberedSession:lifecycle?.rememberedSession===true,safeStorage:lifecycle?.rememberedSession===true?safeStorage:null,assertPrivateFile:lifecycle?.rememberedSession===true?acl.assertPrivateFile:null,socialProviders:lifecycle?.socialProviders.length?lifecycle.socialProviders:null,openBrowser:lifecycle?.socialProviders.length?async url=>{demand(owns()&&validConnectedSocialURL(url,lifecycle.socialProviders));await shell.openExternal(url);}:null});
  const host=await factory(context);
  hostCustody=host.assertCustody;
  try{demand(owns());if(!lifecycle)return host;const {validNewAccountPassword}=await trusted("client/newAccountPasswordPolicy.mjs");demand(typeof validNewAccountPassword==="function");return Object.freeze({...host,accountLifecycle:Object.freeze({validateNewPassword:validNewAccountPassword,socialProviders:lifecycle.socialProviders,recoveryEnabled:lifecycle.recoveryEnabled})});}catch(error){await host.dispose();throw error;}
 };
 globalThis.__efLocalPlaytestProviders=true;
 const {runDesktop}=require("./erafieldDesktopRuntime.cjs");
 // The shared runtime performs actual native geography acceptance itself.
 const onWindowReady=ordinary&&updateIdentity?.channel==="beta"
  ? (win,origin)=>attachDesktopUpdates({win,origin,app,BrowserWindow:require("electron").BrowserWindow,safeStorage,shell,identity:updateIdentity,clientId:updateClientId,owns})
  : null;
 return runDesktop({prepareConnectedCommunity,geographyCacheRoot,onWindowReady});
}
