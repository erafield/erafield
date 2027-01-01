// Production /10 worker. Fixed entry, no renderer, no general request API.
// The exact admission receipt and package root are supplied only by the
// reviewed native entrypoint. This is a trusted lane, not an OS sandbox.
import {parentPort,workerData,isMainThread} from "node:worker_threads";
import {serveOrdinaryWorkshop} from "./erafieldOrdinaryWorkshopLane.mjs";
import {createWorkshopInstallWorker,readWorkshopWorkerPolicy} from "./erafieldWorkshopInstallControl.mjs";
import path from "node:path";
import fs from "node:fs";
import {pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
import {bindAuthLaneCustody} from "./erafieldAuthLaneCustody.mjs";
import {claimConnectedProfile,createLocalAuthDiagnosticSink,connectedProfileBinding} from "./erafieldConnectedHost.mjs";
import {verifyTrustedRuntime} from "./erafieldConnectedRuntimeVerification.mjs";
import {installConnectedMainProcessGuard,createConnectedRequestClassifier} from "./erafieldConnectedMainGuard.mjs";
import {createRememberedSessionVault} from "./erafieldRememberedSessionVault.mjs";
import {createAuthPreference} from "./erafieldAuthPreference.mjs";
import {beginPrivateSetup} from "./erafieldAuthenticatorSetup.mjs";
import {beginDiscordLink} from "./erafieldDiscordLink.mjs";
import {validLaneCall,validLaneReply,laneUnavailable} from "./erafieldAuthLaneProtocol.mjs";
import {isFlagImagePath} from "../server/erafieldPublicCatalogueContract.js";
import {createNativePublicCatalogueTransport} from "../server/erafieldNativePublicCatalogueTransport.js";
import aclModule from "./erafieldWindowsProfileAcl.cjs";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const demand=v=>{if(!v)throw Error("AUTH_LANE_UNAVAILABLE");};
const baseWorkerKeys=["epoch","state","proofPort","cryptoPort","ownerEpoch","appData","paths","profileId","profileBinding","cancelState","helperFile","stage","flags","publishableKey"];
demand(!isMainThread&&parentPort&&(exact(workerData,baseWorkerKeys)||exact(workerData,[...baseWorkerKeys,"workshopInstall"])||exact(workerData,[...baseWorkerKeys,"ordinaryWorkshopPort"])));
const workshopInstall=workerData.workshopInstall??null,ordinaryWorkshopPort=workerData.ordinaryWorkshopPort??null;
demand((!Object.hasOwn(workerData,"workshopInstall")||workshopInstall!==null)&&(!Object.hasOwn(workerData,"ordinaryWorkshopPort")||ordinaryWorkshopPort!==null));
const {epoch,state,proofPort,cryptoPort,ownerEpoch,appData,paths,profileId,profileBinding,cancelState,helperFile,stage,flags,publishableKey}=workerData;
demand(/^[a-f0-9]{32}$/.test(ownerEpoch)&&exact(flags,["recoveryEnabled","socialProviders",...(flags.portableSaves===true?["portableSaves"]:[])])&&(!flags.portableSaves||ordinaryWorkshopPort!==null)&&typeof flags.recoveryEnabled==="boolean"&&flags.socialProviders.join(",")==="google,discord"&&paths.root===path.join(appData,"erafield-private-desktop")&&paths.data===path.join(paths.root,"server","data"));
demand(typeof profileBinding==="string"&&/^[a-f0-9]{64}$/.test(profileBinding)&&cancelState instanceof SharedArrayBuffer&&cancelState.byteLength===4);
 const cancelled=new Int32Array(cancelState);
 const lane=bindAuthLaneCustody({epoch,state,proofPort,cryptoPort}),acl=aclModule.createWindowsProfileAclVerifier({appData,systemRoot:process.env.SystemRoot,rememberedSession:true,helperFile});
let custody,runtime,catalogue,diag,unsubscribe,installControl,ordinaryControl,closed=false,ready=false,closing=false,classification=()=>"deny",last=0,sequence=0,activeSocial=null,opening=null,started=false,starting=null,pref=null,queued=false,stopping=null;
const pending=new Map(),catalogueSignals=new Map();
let newDiscordOAuth=null;
const marker=path.join(paths.root,".erafield-profile.json");
function markerIdentity(){const s=fs.lstatSync(marker);demand(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&s.size<=4096&&path.relative(fs.realpathSync.native(marker),marker)==="");const bytes=fs.readFileSync(marker),x=JSON.parse(bytes);demand(x.application==="io.github.erafield.erafield"&&x.purpose==="private-desktop"&&x.version===1);return [s.dev,s.ino,createHash("sha256").update(bytes).digest("hex")].join(":");}
let originalMarker;
const owns=()=>{try{return !closed&&profileBinding===connectedProfileBinding(paths)&&originalMarker===markerIdentity()&&custody?.owns({root:paths.data,profileId})===true&&lane.assertOwner()===true;}catch{return false;}};
installConnectedMainProcessGuard({classify:(...args)=>{const k=classification(...args);return k==="ordinary-provider"||workshopInstall!==null&&k==="community-content-write"?"deny":k;},matchAclInvocation:acl.matchesInvocation,assertCommunityCustody:owns,assertDispatch:(url,options,kind)=>{if(options?.signal?.aborted!==false)return false;if(activeSocial&&socialCancelled(activeSocial)&&kind!=="community-catalogue"&&!(kind==="community-auth"&&options.method==="POST"&&url.pathname==="/auth/v1/logout"&&url.search==="?scope=local"))return false;return true;}});
function post(v){if(!closed)parentPort.postMessage({ownerEpoch,...v});}
function snapshot(){
 if(!ready||closed||closing)return;
 if(!owns()){post({type:"custodyLost"});void stop();return;}
 const s=runtime.accountRuntime.getLifecycleSnapshot();
 // The trusted owner may publish its settled proof before the native
 // preference transaction returns. Do not expose that intermediate state.
 if(s.phase==="verified"&&exclusiveOperation&&["signInChosen","signIn","signInSocialChosen","signInSocial","finishChosenSignIn"].includes(exclusiveOperation.method))return;
 post({type:"snapshot",sequence:++sequence,snapshot:s});
}
const socialCancelled=s=>s.cancelled||Atomics.load(cancelled,0)===s.id;
function signal(){if(queued||closed||closing)return;queued=true;queueMicrotask(()=>{queued=false;try{snapshot();}catch{void stop();}});}
async function openBrowser(url){
 const current=activeSocial;
 demand(current&&!socialCancelled(current)&&owns()&&!socialCancelled(current)&&!opening&&typeof url==="string"&&url.length<=4096);
 return await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{opening=null;reject(Error("AUTH_BROWSER_UNAVAILABLE"));},10000);
  opening={id:current.id,resolve,reject,timer};post({type:"browser",id:current.id,url});
 });
}
// Request the code only after the browser has returned and a factor exists.
let codePrompt=null;
function requestSocialCode(marker){
 if(ordinaryWorkshopPort===null||codePrompt||activeSocial!==marker||socialCancelled(marker)||!owns())return null;
 return new Promise(resolve=>{
  const finish=code=>{clearTimeout(timer);codePrompt=null;resolve(code);};
  const timer=setTimeout(()=>finish(null),120000);
  codePrompt={id:marker.id,finish};
  post({type:"socialCodeRequired",id:marker.id});
 });
}
function denyBrowser(){codePrompt?.finish(null);if(opening){const p=opening;opening=null;clearTimeout(p.timer);p.reject(Error("AUTH_BROWSER_UNAVAILABLE"));}}
async function shutdown(){
 if(closed)return false;
 let confirmed=true;denyBrowser();
 try{
  const a=runtime?.accountRuntime;
  if(a&&owns()){
   if(activeSocial?.link&&(await activeSocial.link.cancel()).phase==="revocation_unconfirmed")confirmed=false;
   if(flags.recoveryEnabled){const s=a.recoveryStatus();if(["verification_unconfirmed","reset_unconfirmed","revocation_unconfirmed"].includes(s?.phase))confirmed=false;else if(["requesting","check_email","verifying","recovery_ready","updating","revoking"].includes(s?.phase)){const v=await a.cancelRecovery();if(!["cancelled","expired","password_reset_sign_in_required"].includes(v?.phase))confirmed=false;}}
   if(ordinaryWorkshopPort!==null&&(await a.cancelAuthenticatorSetup())?.phase==="revocation_unconfirmed")confirmed=false;
   const v=await a.cancelSocial();if(v?.phase==="revocation_unconfirmed")confirmed=false;
  }else if(a)confirmed=false;
 }catch{confirmed=false;}
 try{ordinaryControl?.dispose();installControl?.dispose();unsubscribe?.();catalogue?.dispose();await runtime?.dispose();await diag?.close();}catch{confirmed=false;}
 custody?.dispose();return confirmed;
}
async function initialize(){
 if(started)return true;if(starting)return starting;
 const p=pref.read();if(p.phase==="unavailable")return false;
 starting=(async()=>{await runtime.accountRuntime.initializePersistence({rememberOnFutureSignIn:p.remember});started=true;signal();return true;})();
 try{return await starting;}finally{starting=null;}
}
// Trusted chosen admission owns volatile intent and vault clear. Commit the
// nonsecret future-sign-in preference only on an accepted chosen operation.
// Rejects and cancellations never change disk. Commit failure is uncertainty,
// not a second provider/vault operation. A crash before commit is conservative:
// unchecked login never writes a vault; checked login after old opt-out may
// lose persistence but cannot gain authority.
const chosenAccepted=new Set(["signed_in_unverified","signed_in_session_only","profile_required","profile_unconfirmed"]);
async function chosen(a,method,args,remember,marker=null,authenticator=undefined){
 if(authenticator!==undefined&&(ordinaryWorkshopPort===null||method!=="signInChosen"))return laneUnavailable();
 if(!owns()||!started||starting||typeof remember!=="boolean")return laneUnavailable();
 const before=pref.read();if(before.phase==="unavailable")return laneUnavailable();
 if(marker&&socialCancelled(marker))return {phase:"cancelled"};
 const result=await (marker?a[method](...args,remember,()=>socialCancelled(marker),...(ordinaryWorkshopPort!==null?[()=>requestSocialCode(marker)]:[])):a[method](...args,remember,...(authenticator===undefined?[]:[authenticator])));
 if(!chosenAccepted.has(result?.phase)&&!(remember===false&&result?.phase==="storage_unavailable"))return result;
 if(closing||!owns()||!pref.write(remember))return {phase:"outcome_unknown"};
 return result;
}
// Reserve the native transaction before any preference or vault side effect.
// Cancellation, shutdown and read-only custody remain independently routable.
let exclusiveOperation=null;
const exclusiveMethods=new Set(["signInChosen","signIn","signInSocialChosen","signInSocial","signUp","verifySignupEmail","completeProfile","signOut","rememberSession","forgetRememberedSession","restoreRememberedSession","renameAccount","finishChosenSignIn","profileStatus","requestRecovery","verifyRecoveryCode","setRecoveredPassword"]);
if(ordinaryWorkshopPort!==null){exclusiveMethods.add("beginAuthenticatorSetup");exclusiveMethods.add("beginSocialAuthenticatorSetup");exclusiveMethods.add("verifyAuthenticatorSetup");exclusiveMethods.add("workshopAction");exclusiveMethods.add("workshopReviews");}
async function run(id,method,args){
 if(!exclusiveMethods.has(method)){
  if((exclusiveOperation!==null||ordinaryControl?.isMutationBusy())&&method==="reconcilePresentation")return null;
  if(exclusiveOperation!==null&&["workshopAction","workshopReviews"].includes(method))return {phase:"busy"};
  return runOperation(id,method,args);
 }
 if(exclusiveOperation!==null||ordinaryControl?.isMutationBusy()){
  if(method==="signOut")ordinaryControl?.cancelWaiting?.();
  return {phase:"busy"};
 }
 if(!started||starting)return laneUnavailable();
 let release;const drained=new Promise(resolve=>{release=resolve;});
 // Closing a native confirmation can refocus Community before the confirmed
 // upload reaches this worker. Only the read-only self check may drain here.
 // Community also carries moderation and badge writes, so never allow it wholesale.
 const action=method==="workshopAction"?args[0]:null;
 const drainable=method==="workshopReviews"||
  ["ownPublications","ownVersions","ownListing","ownReview","state","savedScenarios"].includes(action?.operation)||
  (action?.operation==="community"&&action.payload?.operation==="self");
 // Retain only the presence of the code on the exclusive ticket.
 const ticket={id,method,drainable,drained,passwordAuthenticator:method==="signInChosen"&&args[4]!==undefined||method==="signInSocialChosen"&&ordinaryWorkshopPort!==null};exclusiveOperation=ticket;
 try{return await runOperation(id,method,args);}finally{if(exclusiveOperation===ticket)exclusiveOperation=null;release();}
}
// The ordinary lane owns one foreground intent (including its bounded wait).
// No new exclusive lifecycle call can start while privateBusy is set. Only an
// already running, classified read may drain; never queue behind a mutation.
async function waitForWorkshopWrite({signal,current}){
 if(signal.aborted||!current()||!started||starting||closing||!owns())return "session_changed";
 const ticket=exclusiveOperation;if(!ticket)return "admitted";
 if(!ticket.drainable)return "busy";
 const before=runtime.accountRuntime.getLifecycleSnapshot();
 const same=()=>{const s=runtime.accountRuntime.getLifecycleSnapshot();return s.phase==="verified"&&before.phase==="verified"&&s.lifecycleGeneration===before.lifecycleGeneration&&s.credentialGeneration===before.credentialGeneration&&s.username===before.username&&JSON.stringify(s.account)===JSON.stringify(before.account);};
 let timer,onAbort;
 try{
  const result=await Promise.race([ticket.drained.then(()=>"admitted"),new Promise(resolve=>{timer=setTimeout(()=>resolve("wait_expired"),25000);onAbort=()=>resolve("session_changed");signal.addEventListener("abort",onAbort,{once:true});if(signal.aborted)onAbort();})]);
  if(signal.aborted||!current()||!started||starting||closing||!owns()||!same())return "session_changed";
  return result==="admitted"&&exclusiveOperation!==null?"busy":result;
 }finally{clearTimeout(timer);if(onAbort)signal.removeEventListener("abort",onAbort);}
}
async function runOperation(id,method,args){
 if(method==="shutdown"){closing=true;return await shutdown();}
 if(!owns()){post({type:"custodyLost"});void stop();return method==="assertCustody"||method==="startPersistence"?false:method==="catalogue"?null:laneUnavailable();}
 const a=runtime.accountRuntime;
 if(method==="assertCustody")return true;
 if(method==="startPersistence")return await initialize();
 if(method==="getRememberPreference")return pref.read();
 if(method==="beginSocialAuthenticatorSetup"){
  if(activeSocial)return {phase:"busy"};
  const marker={id,cancelled:false};activeSocial=marker;
  try{return await beginPrivateSetup(a,args,()=>!closing&&owns()&&exclusiveOperation?.id===id,true);}
  finally{activeSocial=null;denyBrowser();}
 }
 if(method==="beginAuthenticatorSetup"){
  return beginPrivateSetup(a,args,()=>!closing&&owns()&&exclusiveOperation?.id===id);
 }
 // Cancellation is deliberately allowed to interrupt an outstanding setup.
 if(method==="cancelAuthenticatorSetup"){
  if(exclusiveOperation?.method==="beginSocialAuthenticatorSetup"&&activeSocial){activeSocial.cancelled=true;denyBrowser();}
  return a.cancelAuthenticatorSetup();
 }
 if(method==="verifyAuthenticatorSetup")return a.verifyAuthenticatorSetup(args[0]);
 if(method==="verify")return await a.sessionClient.verify();
 if(method==="readPresentationDetails"){const r=await a.readPresentationDetails(args[0]),s=a.getLifecycleSnapshot();return r.lifecycleGeneration===s.lifecycleGeneration&&r.credentialGeneration===s.credentialGeneration?r:{lifecycleGeneration:s.lifecycleGeneration,credentialGeneration:s.credentialGeneration,detail:laneUnavailable()};}
 if(method==="invalidateCommunityLifecycle"){a.invalidateCommunityLifecycle();return null;}
 if(method==="reconcilePresentation"){await a.reconcilePresentation(args[0]);return null;}
 if(method==="catalogue"){
  const ac=new AbortController();catalogueSignals.set(id,ac);
  try{const req=new Request("https://api.erafield.net"+args[0],{method:"GET",credentials:"omit",redirect:"error",cache:"no-store",headers:{accept:isFlagImagePath(args[0])?"image/png":"application/json"},signal:ac.signal}),r=await catalogue.request(req),body=new Uint8Array(await r.arrayBuffer());return {status:r.status,body};}finally{catalogueSignals.delete(id);}
 }
 if(method==="cancelSocial"){
  if(activeSocial)activeSocial.cancelled=true;
  denyBrowser();
  if(activeSocial?.link){
   const outcome=await activeSocial.link.cancel();
   return {phase:outcome.phase==="revocation_unconfirmed"?"revocation_unconfirmed":"cancelled"};
  }
  return await a.cancelSocial();
 }
 if(method==="linkDiscord"){
  if(!newDiscordOAuth||!started||starting)return laneUnavailable();
  if(activeSocial||exclusiveOperation||ordinaryControl?.isMutationBusy())return {phase:"busy"};
  // Keep the game usable while the browser is open. The browser has its own
  // ephemeral runtime and never owns the current session or remembered vault.
  const marker={id,cancelled:false};activeSocial=marker;
  try{
   marker.link=beginDiscordLink({account:a,createOAuth:newDiscordOAuth,
    active:()=>!closing&&activeSocial===marker&&!socialCancelled(marker)&&owns()});
   return await marker.link.result;
  }finally{activeSocial=null;denyBrowser();}
 }
 if(method==="signInSocialChosen"||method==="signInSocial"){
  if(activeSocial)return {phase:"busy"};
  const marker={id,cancelled:false};activeSocial=marker;
  try{return await chosen(a,"signInSocialChosen",[args[0]],method==="signInSocialChosen"?args[1]:false,marker);}
  finally{activeSocial=null;denyBrowser();}
 }
 if(method==="signInChosen"||method==="signIn")return await chosen(a,"signInChosen",args.slice(0,3),method==="signInChosen"?args[3]:false,null,args[4]);
 if(method==="rememberSession"||method==="forgetRememberedSession"){
  if(pref.read().phase==="unavailable")return {phase:"storage_unavailable"};
  const r=await a[method]();
  // Explicit opt-out is recorded even if the clear fails, so startup retries.
  // Busy/invalid/unavailable operations cannot change the disk preference.
  if((method==="rememberSession"&&r?.phase==="remembered"||method==="forgetRememberedSession"&&["forgotten","storage_unavailable"].includes(r?.phase))&&(!owns()||closing||!pref.write(method==="rememberSession")))return {phase:"storage_unavailable"};
  return r;
 }
 if(method==="workshopAction"){const v=workshopContract.actionInput(args[0]);return await a.workshopAction(v);}
 if(method==="workshopReviews")return await a.workshopReviews(args[0]); // runtime validates exact review query
 return await a[method](...args);
}
let workshopContract;
async function boot(){
 demand(lane.assertOwner()&&acl.preflight()&&connectedProfileBinding(paths)===profileBinding);originalMarker=markerIdentity();
 const verified=verifyTrustedRuntime(stage),imp=p=>import(pathToFileURL(path.join(verified.root,p)).href);
 custody=claimConnectedProfile({app:{hasSingleInstanceLock:lane.assertOwner,getPath:k=>k==="userData"?paths.root:null},paths,assertPrivateAcl:acl.assertPrivateAcl,attachOnly:true,expectedProfileId:profileId});
 demand(owns());
 const {communityLifecycleRoute}=await imp("api/nativeLifecycleRoutePolicy.mjs");
 const routes=workshopInstall===null&&ordinaryWorkshopPort===null?{}:{...(await imp("api/contentReadRoutes.mjs")),...(await imp("api/contentWriteRoutes.mjs"))};
 classification=createConnectedRequestClassifier({
  authenticatorSetupOperation:ordinaryWorkshopPort!==null?()=>exclusiveOperation?.method:null,
  passwordAuthenticatorActive:ordinaryWorkshopPort!==null?()=>exclusiveOperation?.passwordAuthenticator===true:null,
  portableSaves:flags.portableSaves===true,mode:ordinaryWorkshopPort!==null?"workshop-ordinary":workshopInstall===null?"community-read":"workshop-distribution",publishableKey,productionAccounts:true,recoveryEnabled:flags.recoveryEnabled,socialEnabled:true,accountManagement:true,lifecycleRoute:communityLifecycleRoute,staffModeration:false,...(workshopInstall===null&&ordinaryWorkshopPort===null?{}:{contentReadRoute:routes.contentReadRoute,contentWriteRoute:routes.contentWriteRoute})});
 workshopContract=await imp("api/workshopLifecycleContract.mjs");
 const {createConnectedAccountRuntime,createConnectedContentRuntime}=await imp("client/connectedContentRuntime.mjs"),{createClient}=await imp("node_modules/@supabase/supabase-js/dist/index.mjs");
 const directory=path.dirname(custody.journalRoot),vault=createRememberedSessionVault({directory,profileId,safeStorage:lane.safeStorage,assertCustody:owns,assertPrivateFile:acl.assertPrivateFile,asyncCrypto:true});
 pref=createAuthPreference({directory,profileId,assertCustody:owns});diag=createLocalAuthDiagnosticSink(directory);
 catalogue=createNativePublicCatalogueTransport();
 const options={publishableKey,createClient,assertCustody:owns,productionAccounts:true,accountManagement:true,workshopLifecycle:true,savedScenarios:true,staffModeration:false,sessionVault:vault,socialProviders:flags.socialProviders,openBrowser,recoveryEnabled:flags.recoveryEnabled,diagnosticSink:diag.emit};
 if(ordinaryWorkshopPort!==null){
  if(flags.socialProviders.includes("discord")){
   const {createDesktopOAuthRuntime}=await imp("client/desktopOAuthRuntime.mjs");
   newDiscordOAuth=current=>createDesktopOAuthRuntime({publishableKey,createClient,providers:["discord"],
    assertCustody:owns,timeoutMs:120000,diagnosticSink:diag.emit,
    openBrowser:url=>{demand(current());return openBrowser(url);}});
  }
  runtime=await createConnectedContentRuntime({...options,passwordAuthenticator:true,restrictedAuth:true,journalRoot:custody.journalRoot,workshopOnly:true,ordinaryWorkshop:true,portableSaves:flags.portableSaves===true});
  ordinaryControl=serveOrdinaryWorkshop({port:ordinaryWorkshopPort,ownerEpoch,content:runtime.content,getAccountState:runtime.accountRuntime.sessionClient.getState,assertCustody:()=>!closing&&owns(),canList:()=>started&&!starting&&(!exclusiveOperation||["workshopAction","workshopReviews"].includes(exclusiveOperation.method)),canWrite:()=>started&&!starting&&!exclusiveOperation,waitForWrite:waitForWorkshopWrite});
 }else if(workshopInstall===null)runtime=createConnectedAccountRuntime(options);
 else{
  const {parseWorkshopDistributionPolicy}=await imp("api/workshopDistributionAdmission.mjs");
  const distributionPolicy=readWorkshopWorkerPolicy(workshopInstall.policy,parseWorkshopDistributionPolicy);
  const {createNativeContentOperations,nativeInstallRequestId}=await imp("client/nativeContentOperations.mjs"),{zipBundle,unzipBundle}=await import("../src/runtime/bundleZip.js"),{splitBundleFiles,restoreBundleFiles}=await import("../src/runtime/bundleFiles.js");
  runtime=await createConnectedContentRuntime({...options,restrictedAuth:true,journalRoot:custody.journalRoot,workshopOnly:true,distributionPolicy});
  installControl=createWorkshopInstallWorker({config:workshopInstall,ownerEpoch,profileId,runtime,distributionPolicy,createNativeContentOperations,nativeInstallRequestId,codec:{zipBundle,unzipBundle,splitBundleFiles,restoreBundleFiles},assertCustody:()=>!closing&&owns()});
 }
 demand(["initializePersistence","reconcilePresentation","getLifecycleSnapshot","readPresentationDetails","subscribeLifecycleChange","signInChosen","signInSocialChosen","finishChosenSignIn"].every(k=>typeof runtime.accountRuntime[k]==="function"));
 unsubscribe=runtime.accountRuntime.subscribeLifecycleChange(signal);ready=true;post({type:"ready"});snapshot();
}
parentPort.on("message",m=>{
 if(closed)return;
 if(m?.ownerEpoch!==ownerEpoch){void stop();return;}
 if(m.type==="socialCodeResult"&&exact(m,["ownerEpoch","type","id","code"])&&Number.isSafeInteger(m.id)&&
  (m.code===null||typeof m.code==="string"&&m.code.length===6&&/^[0-9]{6}$/.test(m.code))){
  if(codePrompt?.id===m.id&&activeSocial?.id===m.id)codePrompt.finish(!closing&&owns()&&!socialCancelled(activeSocial)?m.code:null);
  return;
 }
 if(m.type==="browserResult"&&exact(m,["ownerEpoch","type","id","ok"])&&opening?.id===m.id&&typeof m.ok==="boolean"){
  const p=opening;opening=null;clearTimeout(p.timer);if(m.ok&&activeSocial&&!socialCancelled(activeSocial)&&owns()&&!socialCancelled(activeSocial))p.resolve();else p.reject(Error("AUTH_BROWSER_UNAVAILABLE"));return;
 }
 if(m.type==="cancelCatalogue"&&exact(m,["ownerEpoch","type","id"])&&Number.isSafeInteger(m.id)){catalogueSignals.get(m.id)?.abort();return;}
 if(!ready||closing||!exact(m,["ownerEpoch","type","id","method","args"])||m.type!=="call"||!Number.isSafeInteger(m.id)||m.id!==last+1||pending.size>=16||!validLaneCall(m.method,m.args,flags,ordinaryWorkshopPort!==null)){void stop();return;}
 last=m.id;const {id,method,args}=m;pending.set(id,method);
 void (async()=>{
  let v;try{v=await run(id,method,args);if(v===undefined)v=null;}catch{v=method==="assertCustody"||method==="startPersistence"||method==="shutdown"?false:method==="catalogue"?null:laneUnavailable();}
  pending.delete(id);
  if(closed)return;
  if(method==="catalogue"&&v===null){post({type:"failure",id});return;}
  if(!validLaneReply(method,v)){post({type:"failure",id});return;}
  if(method!=="shutdown"&&method!=="catalogue"&&method!=="assertCustody"&&method!=="getRememberPreference")try{snapshot();}catch{void stop();return;}
  post({type:"result",id,value:v});
  if(method==="shutdown"){closed=true;/* Await main revocation/confirmed exit, not a racing port close. */}

 })();
});
function stop(){if(closed)return Promise.resolve();if(stopping)return stopping;closing=true;stopping=Promise.resolve().then(async()=>{try{await shutdown();}catch{}closed=true;lane.dispose();parentPort.close();});return stopping;}
void boot().catch(()=>{try{post({type:"bootFailed"});}finally{void stop();}});
