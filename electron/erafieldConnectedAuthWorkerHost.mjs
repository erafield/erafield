// Native /10 host. A single fixed trusted worker owns every account and
// catalogue transport. The local game loop never performs recurring ACL,
// SDK, vault or account network work. No renderer-facing worker handle.
import {Worker} from "node:worker_threads";
import {createOrdinaryWorkshopHost,inspectVerifiedWorkshopFile,installVerifiedWorkshopFile} from "./erafieldOrdinaryWorkshopLane.mjs";
import {connectedProfileBinding} from "./erafieldConnectedHost.mjs";
import {createWorkshopInstallControlHost,validWorkshopWorkerPolicy} from "./erafieldWorkshopInstallControl.mjs";
import path from "node:path";
import {createAuthLaneCustody} from "./erafieldAuthLaneCustody.mjs";
import {createAuthLaneOwnerFence} from "./erafieldAuthLaneOwnerFence.mjs";
import {validLaneCall,validLaneReply,laneUnavailable} from "./erafieldAuthLaneProtocol.mjs";
import {isFlagImagePath,parsePublicCatalogueTarget} from "../server/erafieldPublicCatalogueContract.js";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const stateUnavailable=()=>Object.freeze({phase:"unavailable",account:null});
const neutral=()=>Object.freeze({phase:"restoring",assurance:null,presentationEpoch:null,displayName:null,persistence:"restoring",activity:"idle"});
const unavailableView=()=>Object.freeze({...neutral(),phase:"unavailable",persistence:"unavailable"});
const socialMethods=new Set(["signInSocial","signInSocialChosen","linkDiscord","beginSocialAuthenticatorSetup"]);
const manager=createAuthLaneOwnerFence(); // process-local exclusive owner
export function createConnectedAuthWorkerHost({app,paths,appData,profileId,profileBinding,stage,helperFile,publishableKey,socialProviders,recoveryEnabled,safeStorage,openExternal,validSocialURL,validateNewPassword,workshopContract,isOnline,onResume,removeResume,workshopInstall=null,ordinaryWorkshop=null,inspectBackup=null}={}){
 if(!app.hasSingleInstanceLock()||app.getPath("userData")!==paths.root||socialProviders?.join(",")!=="google,discord"||typeof recoveryEnabled!=="boolean"||![openExternal,validSocialURL,validateNewPassword,isOnline,onResume,removeResume].every(f=>typeof f==="function")||!workshopContract)throw Error("Invalid connected worker host.");
 if(typeof profileBinding!=="string"||!/^[a-f0-9]{64}$/.test(profileBinding))throw Error("Invalid profile binding.");
 if(workshopInstall!==null&&(!exact(workshopInstall,["policy","storage","assertCustody","installRequestId"])||!validWorkshopWorkerPolicy(workshopInstall.policy)||![workshopInstall.assertCustody,workshopInstall.installRequestId,workshopInstall.storage?.installArchive,workshopInstall.storage?.captureCreator,workshopInstall.storage?.dispose].every(f=>typeof f==="function")))throw Error("Invalid native Workshop install composition.");
 if(ordinaryWorkshop!==null&&(!exact(ordinaryWorkshop,["createStorage","readFile","decodeFile","normalizeMetadata"])||!Object.values(ordinaryWorkshop).every(f=>typeof f==="function")||workshopInstall!==null))throw Error("Invalid ordinary Workshop composition.");
 const cancelled=new Int32Array(new SharedArrayBuffer(4));
 if(inspectBackup!==null&&(!ordinaryWorkshop||typeof inspectBackup!=="function"))throw Error("Invalid portable save composition");
 const flags=Object.freeze({...(inspectBackup?{portableSaves:true}:{}),recoveryEnabled,socialProviders:Object.freeze([...socialProviders])}),owner=manager.reserve();
 let worker=null,gate=null,ready=false,started=false,starting=null,startupTimer=null,startupRetry=0,localReady=false,closing=false,closed=false,closePromise=null,next=0,bootTimer=null,view=neutral(),state=stateUnavailable(),stateGeneration=null,activeBrowser=null;
 let installControl=null,ordinaryLane=null,ordinaryStorage=null,installClosed=false,installCloseOk=true;
 const storageCurrent=()=>{try{return !closed&&!closing&&app.hasSingleInstanceLock()&&app.getPath("userData")===paths.root&&connectedProfileBinding(paths)===profileBinding;}catch{return false;}};
 function closeInstall(){if(installClosed)return installCloseOk;installClosed=true;try{ordinaryLane?.dispose();if(ordinaryStorage?.dispose()===false)installCloseOk=false;}catch{installCloseOk=false;}try{installCloseOk=installCloseOk&&(installControl?installControl.dispose():workshopInstall?.storage.dispose())!==false;}catch{installCloseOk=false;}return installCloseOk;}
 // Only dialog initialization and validated public GETs wait for the worker.
 // The existing boot timer fences it on timeout. Never defer mutations.
 // Reserve one of the 16 worker slots for startPersistence on readiness.
 const startupReads=new Set();
 function finishStartup(ok){
  for(const done of startupReads)done(ok);
 }
 function waitForStartup(signal){
  if(!localReady||!current()||signal?.aborted||startupReads.size>=15)return Promise.resolve(false);
  return new Promise(resolve=>{
   const abort=()=>done(false);
   const done=ok=>{
    startupReads.delete(done);
    signal?.removeEventListener("abort",abort);
    resolve(ok);
   };
   startupReads.add(done);
   signal?.addEventListener("abort",abort,{once:true});
  });
 }
 const pending=new Map(),sessionListeners=new Set(),viewListeners=new Set();
 const current=()=>!closed&&!closing&&owner.isCurrent()&&gate?.isLive()===true;
 const notify=set=>{for(const fn of [...set])try{fn();}catch{}};
 const unavailable=()=>{view=unavailableView();state=stateUnavailable();stateGeneration=null;notify(sessionListeners);notify(viewListeners);};
 function failPending(){for(const [id,p] of pending){clearTimeout(p.timer);p.removeAbort?.();p.resolve(p.method==="catalogue"?null:p.method==="assertCustody"||p.method==="startPersistence"||p.method==="shutdown"?false:laneUnavailable());pending.delete(id);}}
 let diagnostic=()=>{};
 function fence(reason="protocol"){
  if(!closed&&!closing)diagnostic(reason);
  if(closed)return;closed=true;ready=false;clearTimeout(bootTimer);clearStartupRetry();activeBrowser=null;closeInstall();gate?.revoke();finishStartup(false);failPending();unavailable();removeResume(resume);
  if(worker)void owner.close();else owner.abandonBeforeLaunch();
 }
 function send(method,args=[],{signal=null,allowClosing=false,requestCode=null}={}){
  if(!ready||closed||(!allowClosing&&closing)||!owner.isCurrent()||gate?.isLive()!==true||pending.size>=16||next>=0x7ffffffe||!validLaneCall(method,args,flags,ordinaryWorkshop!==null))return Promise.resolve(method==="catalogue"?null:method==="assertCustody"||method==="startPersistence"||method==="shutdown"?false:laneUnavailable());
  if(socialMethods.has(method)&&[...pending.values()].some(p=>socialMethods.has(p.method)))return Promise.resolve({phase:"busy"});
  if(signal?.aborted)return Promise.resolve(null);
  const id=++next;
  return new Promise(resolve=>{
   // Desktop OAuth allows five minutes. Leave time for profile checks and
   // cleanup before treating a silent worker as lost.
   const timeout=method==="beginAuthenticatorSetup"?120000:method==="verifyAuthenticatorSetup"?60000:socialMethods.has(method)?480000:method==="shutdown"?12000:method==="startPersistence"?60000:30000;
   const p={method,args,resolve,requestCode,timer:null,removeAbort:null,cancelled:false};
   p.timer=setTimeout(()=>{if(pending.has(id))fence(method==="startPersistence"?"persistenceTimeout":"requestTimeout");},timeout);
   if(signal){const abort=()=>{if(!pending.has(id))return;p.cancelled=true;try{worker.postMessage({ownerEpoch:owner.epoch,type:"cancelCatalogue",id});}catch{fence();}};signal.addEventListener("abort",abort,{once:true});p.removeAbort=()=>signal.removeEventListener("abort",abort);}
   pending.set(id,p);
   try{worker.postMessage({ownerEpoch:owner.epoch,type:"call",id,method,args});}catch{fence();}
  });
 }
 function acceptSnapshot(w,m){
  const nextView=owner.accept(w,{ownerEpoch:m.ownerEpoch,sequence:m.sequence,snapshot:m.snapshot});
  if(!nextView){fence();return;}
  const s=m.snapshot,old=state,oldView=view;
  // Canonical identity is native-only; presentation is the sole game IPC
  // payload. The worker performs the actual fresh checks on every operation.
  if(nextView.phase==="verified"&&s.phase==="verified"&&s.account){
   // Match the exact authority scope exposed to the renderer. A username
   // change or reconnect must also revoke an outstanding native dialog.
   const key=s.lifecycleGeneration+":"+s.credentialGeneration+":"+JSON.stringify(s.account)+":"+nextView.securityEpoch;
   if(stateGeneration!==key){stateGeneration=key;state=Object.freeze({phase:"verified",account:Object.freeze({...s.account})});}
  }else if(state.phase!==nextView.phase||state.account!==null){stateGeneration=null;state=Object.freeze({phase:nextView.phase,account:null});}
  view=!started&&s.revision===0&&s.phase==="signed_out"?neutral():nextView;
  if(state!==old)notify(sessionListeners);if(state!==old||view!==oldView)notify(viewListeners);
 }
 async function browser(w,m){
  const p=pending.get(m.id);
  if(!current()||!p||!socialMethods.has(p.method)||activeBrowser||!validSocialURL(m.url,flags.socialProviders)||new URL(m.url).searchParams.get("provider")!==p.args[0]){fence();return;}
  // Exact queued browser request can race cancellation. Deny without killing cleanup.
  if(p.cancelled)return; // same-port cancel already rejects the worker opening; no stale second reply
  const marker={id:m.id};activeBrowser=marker;let ok=false;
  try{if(await send("assertCustody")===true&&current()&&activeBrowser===marker&&!p.cancelled&&pending.get(m.id)===p){await openExternal(m.url);ok=current()&&activeBrowser===marker&&!p.cancelled;}}catch{}
  if(activeBrowser===marker)activeBrowser=null;
  if(current()&&pending.get(m.id)===p&&!p.cancelled)try{w.postMessage({ownerEpoch:owner.epoch,type:"browserResult",id:m.id,ok});}catch{fence();}
 }
 async function socialCode(w,id){
  const p=pending.get(id);
  if(!ordinaryWorkshop||!p||p.method!=="signInSocialChosen"||p.prompted){fence();return;}
  p.prompted=true;
  let code=null;
  try{if(current()&&!p.cancelled&&p.requestCode)code=await p.requestCode();}catch{}
  if(!current()||pending.get(id)!==p||p.cancelled)return;
  if(typeof code!=="string"||code.length!==6||!/^[0-9]{6}$/.test(code))code=null;
  try{w.postMessage({ownerEpoch:owner.epoch,type:"socialCodeResult",id,code});}catch{fence();}
 }
 function receive(w,m){
  if(w!==worker||closed)return;
  if(!owner.isCurrent()||gate?.isLive()!==true||m?.ownerEpoch!==owner.epoch){fence("ownershipLost");return;}
  if(m.type==="ready"&&exact(m,["ownerEpoch","type"])&&!ready){ready=true;clearTimeout(bootTimer);finishStartup(true);diagnostic("ready");notify(viewListeners);resume();return;}
  if((m.type==="bootFailed"||m.type==="custodyLost")&&exact(m,["ownerEpoch","type"])){fence(m.type==="bootFailed"?"bootFailed":"ownershipLost");return;}
  if(!ready){fence();return;}
  if(m.type==="snapshot"&&exact(m,["ownerEpoch","type","sequence","snapshot"])){acceptSnapshot(w,m);return;}
  if(m.type==="socialCodeRequired"&&exact(m,["ownerEpoch","type","id"])){void socialCode(w,m.id);return;}
  if(m.type==="browser"&&exact(m,["ownerEpoch","type","id","url"])){void browser(w,m);return;}
  const p=pending.get(m.id);
  if(!p||!(m.type==="result"&&exact(m,["ownerEpoch","type","id","value"])||m.type==="failure"&&exact(m,["ownerEpoch","type","id"]))){fence();return;}
  if(m.type==="result"&&!validLaneReply(p.method,m.value)){fence();return;}
  pending.delete(m.id);clearTimeout(p.timer);p.removeAbort?.();
  if(p.method==="getRememberPreference"&&(m.type==="failure"||m.value?.phase==="unavailable"))diagnostic("preferenceUnavailable");
  const fallback=p.method==="catalogue"?null:p.method==="assertCustody"||p.method==="startPersistence"||p.method==="shutdown"?false:laneUnavailable();
  if(p.cancelled&&socialMethods.has(p.method)){
   const settled=m.type==="result"&&["cancelled","denied","expired","revocation_unconfirmed"].includes(m.value?.phase);
   p.resolve(settled?m.value:Object.freeze({phase:"outcome_unknown"}));return;
  }
  p.resolve(p.cancelled||m.type==="failure"?fallback:m.value);
 }
 function clearStartupRetry(){if(startupTimer!==null){clearTimeout(startupTimer);startupTimer=null;}}
 function scheduleOfflineRetry(){
  if(startupTimer!==null||started||starting||!localReady||!ready||!current())return;
  // Only test connectivity until the one startup flight can run. No HTTP, SDK,
  // vault work or periodic reconciliation while known offline.
  const delay=[5000,15000,30000][Math.min(startupRetry++,2)];
  startupTimer=setTimeout(()=>{startupTimer=null;void ensurePersistence();},delay);startupTimer.unref?.();
 }
 function ensurePersistence(){
  if(started)return Promise.resolve(true);if(starting)return starting;
  if(!localReady||!current()||!ready)return Promise.resolve(false);
  if(!isOnline()){scheduleOfflineRetry();return Promise.resolve(false);}
  clearStartupRetry();
  const p=Promise.resolve().then(()=>current()&&isOnline()?send("startPersistence"):false).then(ok=>{
   if(ok===true&&current()){started=true;startupRetry=0;return true;}
   if(current()){view=unavailableView();notify(viewListeners);}return false;
  },()=>false).finally(()=>{if(starting===p)starting=null;if(!started&&current()&&!isOnline())scheduleOfflineRetry();});
  starting=p;return p;
 }
 async function reconcilePresentation(reason){
  const initialized=started;
  if(!await ensurePersistence()||!current())return null;
  // Initialization itself performs the authoritative startup reconciliation.
  if(!initialized)return null;
  return send("reconcilePresentation",[reason]);
 }
 async function withPersistence(method,args,options){
  // Only dialog initialization may await startup. A mutation must not be queued
  // behind it, where closing its initiating dialog could not cancel dispatch.
  if(method==="profileStatus"){
   if(!ready&&!await waitForStartup())return laneUnavailable();
   if(!await ensurePersistence()||!current())return laneUnavailable();
  }
  else if(!started||!current())return laneUnavailable();
  return send(method,args,options);
 }
 function resume(){
  if(!localReady||!current()||!ready)return;
  if(!started){void ensurePersistence();return;}
  if(isOnline())void send("reconcilePresentation",["material_resume"]); // trusted scheduler decides due
 }
 function startLocalReady(report){
  if(localReady||closing||closed)return;localReady=true;
  diagnostic=code=>{try{report?.(code);}catch{}};
  try{
   gate=createAuthLaneCustody({app,root:paths.root,profileId,safeStorage,
    onStorageTimeout:()=>diagnostic("storageTimeout")});
   const transfer=gate.transfer(),systemRoot=process.env.SystemRoot??process.env.SYSTEMROOT;
   if(workshopInstall!==null)installControl=createWorkshopInstallControlHost({...workshopInstall,ownerEpoch:owner.epoch,profileId,assertCurrent:current});
   const installTransfer=installControl?.transfer();
   if(ordinaryWorkshop!==null){if(!ordinaryStorage)throw Error("Workshop storage not prepared");ordinaryLane=createOrdinaryWorkshopHost({ownerEpoch:owner.epoch,assertCurrent:current});}
   const ordinaryTransfer=ordinaryLane?.transfer();
   worker=new Worker(new URL("./erafieldConnectedAuthWorker.mjs",import.meta.url),{transferList:[...transfer.transferList,...(installTransfer?.transferList??[]),...(ordinaryTransfer?.transferList??[])],workerData:{...transfer.workerData,ownerEpoch:owner.epoch,appData,paths:{root:paths.root,data:paths.data},profileId,profileBinding,cancelState:cancelled.buffer,helperFile,stage,flags,publishableKey,...(installTransfer?{workshopInstall:installTransfer.workerData}:{}),...(ordinaryTransfer?{ordinaryWorkshopPort:ordinaryTransfer.port}:{})},execArgv:[],env:process.platform==="win32"?{SystemRoot:systemRoot,WINDIR:systemRoot,PATH:path.join(systemRoot,"System32")}:{}});
   owner.bind(worker,gate);const w=worker;w.on("message",m=>receive(w,m));w.on("messageerror",()=>fence("workerMessage"));w.once("error",()=>fence("workerError"));w.once("exit",()=>{if(!closed)fence("workerExit");});
   bootTimer=setTimeout(()=>fence("startupTimeout"),30000);onResume(resume);
  }catch{fence("launchFailed");}
 }
 const cancelPendingSocial=()=>{for(const [id,p] of pending)if(socialMethods.has(p.method)){p.cancelled=true;Atomics.store(cancelled,0,id);}activeBrowser=null;};
 const cancelSocial=()=>{cancelPendingSocial();return send("cancelSocial");};
 async function dispose(){
  if(closePromise)return closePromise;closing=true;finishStartup(false);const installDrained=closeInstall()!==false;clearStartupRetry();cancelPendingSocial();removeResume(resume);
  closePromise=(async()=>{let drained=!worker;
   try{if(worker&&ready&&!closed){const r=await send("shutdown",[],{allowClosing:true});drained=r===true;}}catch{}
   if(worker){gate?.revoke();failPending();unavailable();closed=true;clearTimeout(bootTimer);await owner.close();}
   else if(!closed){closed=true;owner.abandonBeforeLaunch();}
   sessionListeners.clear();viewListeners.clear();
   if(!drained||!installDrained)throw Error("Account lifecycle shutdown could not be confirmed.");
  })();return closePromise;
 }
 const methods=[...(ordinaryWorkshop?["beginSocialAuthenticatorSetup","beginAuthenticatorSetup","verifyAuthenticatorSetup","cancelAuthenticatorSetup"]:[]),"signIn","signInChosen","signUp","verifySignupEmail","profileStatus","finishChosenSignIn","completeProfile","signOut","signInSocial","getRememberPreference","rememberSession","restoreRememberedSession","forgetRememberedSession","renameAccount",...(recoveryEnabled?["requestRecovery","verifyRecoveryCode","setRecoveredPassword","cancelRecovery","recoveryStatus"]:[])];
 const accountRuntime=Object.freeze({
  ...(ordinaryWorkshop&&flags.socialProviders.includes("discord")?{
   linkDiscord:()=>withPersistence("linkDiscord",["discord"]),
   cancelDiscordLink:()=>[...pending.values()].some(p=>p.method==="linkDiscord")?cancelSocial():Promise.resolve(laneUnavailable())
  }:{}),
  ...Object.fromEntries(methods.map(k=>[k,(...args)=>k==="getRememberPreference"?send(k,args):withPersistence(k,args)])),signIn:(...args)=>withPersistence("signInChosen",[...args,false]),signInSocial:p=>withPersistence("signInSocialChosen",[p,false]),cancelSocial,
  signInSocialChosen:(provider,remember,requestCode=null)=>withPersistence("signInSocialChosen",[provider,remember],{requestCode}),
  sessionClient:Object.freeze({getState:()=>current()?state:stateUnavailable(),verify:()=>send("verify"),invalidate:()=>{}}),
  getPresentation:()=>current()?view:worker||closed?unavailableView():view,
  reconcilePresentation,
  readPresentationDetails:opts=>send("readPresentationDetails",[opts]),
  subscribePresentation(fn){viewListeners.add(fn);return ()=>viewListeners.delete(fn);},
  subscribeSessionChange(fn){sessionListeners.add(fn);return ()=>sessionListeners.delete(fn);},
  dispose
 });
 const verifyCustody=()=>send("assertCustody").then(v=>v===true&&current());
 const invalidate=()=>{if(current())void send("invalidateCommunityLifecycle");};
 const nativeWorkshop=Object.freeze({workshop:Object.freeze({action:v=>v?.operation==="download"?Promise.resolve(laneUnavailable()):send("workshopAction",[v]),reviews:v=>send("workshopReviews",[v]),invalidate}),staff:null,staffContract:null,workshopContract,savedScenarios:true,assertAdmitted:s=>!closed&&!closing&&app.hasSingleInstanceLock()&&app.getPath("userData")===paths.root&&(s==="workshop"||s==="savedScenarios")});
 const communityCatalogueTransport=Object.freeze({async request(input){
  if(!current()||!(input instanceof Request)||input.method!=="GET"||input.credentials!=="omit"||input.redirect!=="error"||input.cache!=="no-store"||input.body||input.signal.aborted||[...input.headers.keys()].some(k=>k!=="accept"))throw Error("COMMUNITY_TRANSPORT_UNAVAILABLE");
  const u=new URL(input.url);if(u.origin!=="https://api.erafield.net"||u.username||u.password||u.hash)throw Error("COMMUNITY_TRANSPORT_UNAVAILABLE");
  const target=u.pathname+u.search;
  const accept=isFlagImagePath(parsePublicCatalogueTarget(target).path)?"image/png":"application/json";
  if(input.headers.get("accept")!==accept)throw Error("COMMUNITY_TRANSPORT_UNAVAILABLE");
  if(!ready&&!await waitForStartup(input.signal))throw Error("COMMUNITY_TRANSPORT_UNAVAILABLE");
  const r=await send("catalogue",[target],{signal:input.signal});if(!current()||input.signal.aborted||!validLaneReply("catalogue",r))throw Error("COMMUNITY_TRANSPORT_UNAVAILABLE");
  return new Response(r.body,{status:r.status,headers:{"Content-Type":r.status===200?accept:"application/json","Cache-Control":"no-store"}});
 },dispose(){}});
 // The transfer lane validates target, byte count and SHA-256 before decoding.
 async function fetchWorkshopFile(target,fence){
  if(!ordinaryStorage||!ready||!current()||!fence())return laneUnavailable();
  const r=await ordinaryLane.fetch(target,fence);
  if(r.phase!=="verified_bytes")return r;
  if(!await verifyCustody()||!fence())return {phase:"selection_changed"};
  return r;
 }
 const ordinary=ordinaryWorkshop===null?null:Object.freeze({
  prepare(){if(ordinaryStorage||!storageCurrent())throw Error("Workshop storage unavailable");ordinaryStorage=ordinaryWorkshop.createStorage(query=>storageCurrent()&&query.root===paths.data&&query.profileId===profileId);},
  readFile:ordinaryWorkshop.readFile,decodeFile:ordinaryWorkshop.decodeFile,normalizeMetadata:ordinaryWorkshop.normalizeMetadata,
  ...(inspectBackup?{async flag(ownerId,submission,fence){
    if(!ordinaryStorage||!ready||!current()||!fence()||!await verifyCustody()||!fence())return laneUnavailable();
    return ordinaryLane.flag(ownerId,submission,()=>current()&&storageCurrent()&&fence());
  },async backup(ownerId,operation,id,fence,confirm){
    if(!ordinaryStorage||!ready||!current()||!fence()||!await verifyCustody())return laneUnavailable();
    const {createPortableClient}=await import("./erafieldPortableSaves.mjs");
    const perform=createPortableClient({storage:ordinaryStorage,lane:ordinaryLane,inspect:inspectBackup,version:app.getVersion()});
    return perform(ownerId,operation,id,()=>current()&&storageCurrent()&&fence(),confirm);
  }}:{}),
  async capture(localId,fence){if(!ordinaryStorage||!ready||!current()||!fence()||!await verifyCustody()||!fence())return null;return ordinaryStorage.captureWorkshopFile(localId,()=>current()&&storageCurrent()&&fence());},
  async inspect(target,fence){
   const r=await fetchWorkshopFile(target,fence);
   return inspectVerifiedWorkshopFile(target,r,ordinaryWorkshop.decodeFile,()=>current()&&storageCurrent()&&fence());
  },
  install(target,fence){
   return installVerifiedWorkshopFile(target,{
    getAccountState:accountRuntime.sessionClient.getState,
    fetchFile:()=>fetchWorkshopFile(target,fence),
    active:()=>current()&&storageCurrent()&&fence(),
    install:(...args)=>ordinaryStorage.installWorkshopFile(...args),
    acknowledge:action=>send("workshopAction",[action])
   });
  },
  list:(id,f)=>ready&&current()&&ordinaryLane?ordinaryLane.list(id,f):Promise.resolve(laneUnavailable()),publish:(ownerId,m,b,f)=>ready&&current()&&ordinaryLane?ordinaryLane.publish(ownerId,m,b,f):Promise.resolve(laneUnavailable()),retry:(ownerId,id,f)=>ready&&current()&&ordinaryLane?ordinaryLane.retry(ownerId,id,f):Promise.resolve(laneUnavailable()),check:(ownerId,id,f)=>ready&&current()&&ordinaryLane?ordinaryLane.check(ownerId,id,f):Promise.resolve(laneUnavailable()),cancelWaiting:()=>ordinaryLane?.cancelWaiting()
 });
 return Object.freeze({mode:"community-read",...(ordinary?{ordinaryWorkshop:ordinary}:{}),accountRuntime,nativeWorkshop,communityCatalogueTransport,communityContent:null,createCommunityLibrary:null,accountLifecycle:Object.freeze({validateNewPassword,socialProviders:flags.socialProviders,recoveryEnabled,...(ordinary?{authenticatorSetupEnabled:true}:{})}),assertCustody:verifyCustody,asyncCustody:true,startLocalReady,...(workshopInstall?{nativeWorkshopInstall:Object.freeze({installDefault:(target,selected)=>ready&&current()&&installControl?installControl.installDefault(target,selected):Promise.resolve(laneUnavailable())})}:{}),dispose});
}
