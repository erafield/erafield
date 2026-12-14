// Connected-only main-process composition. No renderer authority, no default
// Auth transport, no automatic rights grants. The admitted launcher supplies
// the real policy and an exact verified trusted runtime root.
import fs from "node:fs";
import path from "node:path";
import {randomUUID,createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
const sha=b=>createHash("sha256").update(b).digest("hex");
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
function directory(p){const s=fs.lstatSync(p);if(!path.isAbsolute(p)||!s.isDirectory()||s.isSymbolicLink()||path.relative(fs.realpathSync.native(p),p))throw Error("Noncanonical connected profile directory.");return s;}
function same(a,b){return a.dev===b.dev&&a.ino===b.ino;}
function ownedFile(p){const s=fs.lstatSync(p);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>4096)throw Error("Invalid profile identity.");return s;}
function child(p){try{fs.mkdirSync(p,{mode:0o700});}catch(e){if(e.code!=="EEXIST")throw e;}return directory(p);}

// Closed-alpha diagnostic sink. Fixed labels only, no request/response data.
// Independent of GUI stdio; never affects account state or retries a write.
const diagnosticTransport=new Set(["request_admission","request_body","network","cancelled_or_deadline","response_header_shape","response_duplicate_header","response_header_value","response_status","response_location","response_cookie","response_encoding","response_transfer_framing","response_length_header","response_content_type_or_empty","response_api_version","response_stream","response_body_framing","response_json","response_construction","response_accepted","response_error_accepted"]);
const diagnosticLifecycle=new Set(["fetch_rejected","wrapper_rejected","wrapper_accepted","wrapper_error_accepted","sdk_error","sdk_exception","sdk_session_shape","unexpected_session","sdk_session_accepted","logout_sdk_error","logout_ack_missing","ack_missing"]);
const diagnosticOperations=new Set(["unclassified","password","refresh","signup","verify","logout","recovery_request","recovery_verify","recovery_update","recovery_logout","oauth_exchange","oauth_refresh","oauth_logout"]);
export function createLocalAuthDiagnosticSink(parent){
 let initial=null,handle=null,accepting=true,failed=false,count=0,bytes=0,written=0,filename=null,pending=null,closePromise=null;
 const queue=[];
 try{initial=directory(parent);}catch{accepting=false;failed=true;}
 async function currentDirectory(){
  const s=await fs.promises.lstat(parent),real=await fs.promises.realpath(parent);
  return s.isDirectory()&&!s.isSymbolicLink()&&!path.relative(real,parent)&&same(s,initial);
 }
 async function release(){
  const old=handle;handle=null;
  try{await old?.close();}catch{}
 }
 async function stop(){accepting=false;failed=true;queue.length=0;await release();}
 async function drain(){
  // No filesystem work in the authentication call stack.
  await new Promise(resolve=>setImmediate(resolve));
  try{
   while(queue.length&&!failed){
    const b=queue.shift();
    if(!await currentDirectory()){await stop();return;}
    if(handle===null){
     // Retain prior evidence. Bound total created logs to eight, never overwrite.
     if((await fs.promises.readdir(parent)).filter(n=>/^auth-diagnostic-[a-f0-9-]{36}\.log$/i.test(n)).length>=8){await stop();return;}
     filename=path.join(parent,"auth-diagnostic-"+randomUUID()+".log");
     handle=await fs.promises.open(filename,"wx",0o600);
    }
    const opened=await handle.stat(),named=await fs.promises.lstat(filename);
    if(!opened.isFile()||opened.nlink!==1||named.isSymbolicLink()||!same(opened,named)||opened.size!==written||!await currentDirectory()){await stop();return;}
    const result=await handle.write(b,0,b.length,null);
    if(result.bytesWritten!==b.length){await stop();return;}
    written+=b.length;
   }
  }catch{await stop();}
 }
 function schedule(){
  if(pending!==null)return;
  pending=drain().finally(()=>{pending=null;if(queue.length&&!failed)schedule();});
 }
 function emit(scope,operation,stage){
  if(!accepting||!diagnosticOperations.has(operation)||!(scope==="transport"?diagnosticTransport:scope==="lifecycle"?diagnosticLifecycle:null)?.has(stage))return;
  const b=Buffer.from("ERAFIELD_AUTH_DIAGNOSTIC "+scope+" "+operation+" "+stage+"\n","ascii");
  if(count>=64||bytes+b.length>8192){accepting=false;return;}
  queue.push(b);bytes+=b.length;count++;
  if(count===64)accepting=false;
  schedule();
 }
 function close(){
  if(closePromise)return closePromise;
  accepting=false;
  closePromise=(async()=>{while(pending!==null)await pending;await release();})();
  return closePromise;
 }
 return Object.freeze({emit,close});
}

export function connectedProfileBinding(paths){
 const records=[paths.root,paths.data,path.join(paths.root,"community"),path.join(paths.root,"community","journal")].map(p=>{const s=directory(p);return [p,s.dev,s.ino];});
 for(const p of [path.join(paths.root,".erafield-profile.json"),path.join(paths.root,"community","profile.json")]){const s=ownedFile(p);if(path.relative(fs.realpathSync.native(p),p))throw Error("Noncanonical profile marker.");records.push([p,s.dev,s.ino,sha(fs.readFileSync(p))]);}
 const desktop=JSON.parse(fs.readFileSync(path.join(paths.root,".erafield-profile.json")));if(desktop.application!=="io.github.erafield.erafield"||desktop.purpose!=="private-desktop"||desktop.version!==1)throw Error("Invalid desktop marker.");return sha(Buffer.from(JSON.stringify(records)));
}
export function claimConnectedProfile({app,paths,assertPrivateAcl,attachOnly=false,expectedProfileId=null}){
 if(typeof attachOnly!=="boolean"||attachOnly&&!uuid(expectedProfileId))throw Error("Invalid profile attachment.");
 if(typeof assertPrivateAcl!=="function"||!app.hasSingleInstanceLock()||path.relative(app.getPath("userData"),paths.root))throw Error("Connected profile not owned.");
 const root=directory(paths.root),data=directory(paths.data);if(path.relative(path.join(paths.root,"server","data"),paths.data))throw Error("Invalid connected data path.");
 const parent=path.join(paths.root,"community"),created=attachOnly?directory(parent):child(parent),file=path.join(parent,"profile.json"),journalRoot=path.join(parent,"journal");
 // Never adopt an existing unmarked journal or invent identity after its loss.
 if(!fs.existsSync(file)){if(attachOnly||fs.readdirSync(parent).length!==0)throw Error("Existing unowned Community state.");fs.writeFileSync(file,JSON.stringify({schema:"erafield-connected-profile/1",profileId:randomUUID()})+"\n",{flag:"wx",mode:0o600});}
 const initial=ownedFile(file),bytes=fs.readFileSync(file),record=JSON.parse(bytes);if(Object.keys(record).sort().join(",")!=="profileId,schema"||record.schema!=="erafield-connected-profile/1"||!uuid(record.profileId))throw Error("Invalid connected profile identity.");
 if(attachOnly&&record.profileId!==expectedProfileId)throw Error("Connected profile identity changed.");
 const journal=attachOnly?directory(journalRoot):child(journalRoot);let closed=false;
 function owns(query){try{return !closed&&query?.root===paths.data&&query?.profileId===record.profileId&&app.hasSingleInstanceLock()&&path.relative(app.getPath("userData"),paths.root)===""&&same(directory(paths.root),root)&&same(directory(paths.data),data)&&same(directory(parent),created)&&same(directory(journalRoot),journal)&&same(ownedFile(file),initial)&&sha(fs.readFileSync(file))===sha(bytes)&&assertPrivateAcl({root:paths.root,community:parent,journalRoot})===true;}catch{return false;}}
 const identity={root:paths.data,profileId:record.profileId};if(!owns(identity))throw Error("Connected profile ACL or ownership not admitted.");
 return Object.freeze({profileId:record.profileId,journalRoot,owns,dispose(){closed=true;}});
}
export function createConnectedHostFactory({trustedRoot,publishableKey,authRequest=null,restrictedAuth=false,accountOnly=false,productionFull=false,communityLifecycle=null,communityCatalogueTransport,verifyTrustedRoot,assertPrivateAcl,policy=null,productionAccounts=false,recoveryEnabled=false,socialProviders=null,openBrowser=null,accountManagement=false,rememberedSession=false,safeStorage=null,assertPrivateFile=null}){
 const lifecycleRead=communityLifecycle!==null,accountRuntimeOnly=accountOnly||lifecycleRead&&!productionFull,managed=accountRuntimeOnly||productionFull;
 if(typeof productionFull!=="boolean"||productionFull&&(!lifecycleRead||accountOnly||!productionAccounts||!accountManagement||!rememberedSession||socialProviders?.join(",")!=="google,discord"||communityLifecycle.staffModeration!==false||communityLifecycle.cloudEnabled!==false))throw Error("Invalid production full host configuration.");
 if(lifecycleRead&&(accountOnly||!productionAccounts||!accountManagement||communityLifecycle.workshopLifecycle!==true||Object.hasOwn(communityLifecycle,"savedScenarios")&&communityLifecycle.savedScenarios!==true||typeof communityLifecycle.staffModeration!=="boolean"||typeof communityLifecycle.evidenceSha256!=="string"||!/^[a-f0-9]{64}$/.test(communityLifecycle.evidenceSha256)))throw Error("Invalid Community lifecycle host configuration.");
 if(typeof accountManagement!=="boolean"||typeof rememberedSession!=="boolean"||(!productionAccounts&&(accountManagement||rememberedSession))||(!rememberedSession&&(safeStorage!==null||assertPrivateFile!==null))||rememberedSession&&(!safeStorage||typeof assertPrivateFile!=="function"))throw Error("Invalid account security host configuration.");
 if(typeof productionAccounts!=="boolean"||typeof recoveryEnabled!=="boolean"||(!productionAccounts&&(recoveryEnabled||socialProviders!==null||openBrowser!==null))||productionAccounts&&!managed||(socialProviders===null?openBrowser!==null:!Array.isArray(socialProviders)||!socialProviders.length||socialProviders.length>2||new Set(socialProviders).size!==socialProviders.length||socialProviders.some(p=>!["google","discord"].includes(p))||typeof openBrowser!=="function"))throw Error("Invalid account lifecycle host configuration.");
 const methods=["assertSettledCampaign","authorize","reviewOutbound","resolveDraft","authorizeDispatch",...(productionFull?["reviewWorkshopSelection","reviewWorkshopArchive"]:[])];
 if(typeof verifyTrustedRoot!=="function"||typeof assertPrivateAcl!=="function"||typeof restrictedAuth!=="boolean"||(restrictedAuth?authRequest!==null:typeof authRequest!=="function")||!communityCatalogueTransport||typeof communityCatalogueTransport.dispose!=="function"||typeof accountOnly!=="boolean"||(accountRuntimeOnly?(!restrictedAuth||policy!==null):!methods.every(k=>typeof policy?.[k]==="function")||productionFull&&!restrictedAuth))throw Error("Actual connected host policy and transport required.");
 return async ({app,paths,appRoot})=>{
  if(!app.hasSingleInstanceLock())throw Error("Connected host requires the native profile lock.");
  directory(trustedRoot);if(await verifyTrustedRoot(trustedRoot)!==true)throw Error("Trusted runtime closure not verified.");
  const custody=claimConnectedProfile({app,paths,assertPrivateAcl});const diagnostics=productionAccounts?createLocalAuthDiagnosticSink(path.dirname(custody.journalRoot)):null;let runtime,storage,native,outbound,closePromise=null;
  const imp=p=>import(pathToFileURL(path.join(trustedRoot,p)).href),local=p=>import(pathToFileURL(path.join(appRoot,p)).href);
  let custodyLost=false,closing=false;
  // The trusted recovery revoke still needs real profile custody during normal
  // shutdown. External lifecycle calls are separately fenced once closing.
  const ownsCustody=()=>{if(custodyLost)return false;if(custody.owns({root:paths.data,profileId:custody.profileId}))return true;custodyLost=true;void close().catch(()=>{});return false;};
  const owns=()=>!closing&&ownsCustody();
  function closeLibrary(){try{outbound?.dispose();}finally{try{native?.dispose();}finally{try{storage?.dispose();}finally{outbound=native=storage=null;}}}}
  const close=()=>{if(closePromise)return closePromise;closing=true;closePromise=Promise.resolve().then(async()=>{
   let uncertain=false;
   try{
    if(managed&&runtime&&productionAccounts){
     const a=runtime.accountRuntime;
     if(ownsCustody()){
      if(recoveryEnabled){const status=a.recoveryStatus();if(status?.phase==="revocation_unconfirmed"||["verification_unconfirmed","reset_unconfirmed"].includes(status?.phase))uncertain=true;
       else if(["requesting","check_email","verifying","recovery_ready","updating","revoking"].includes(status?.phase)){const r=await a.cancelRecovery();if(!["cancelled","expired","password_reset_sign_in_required"].includes(r?.phase))uncertain=true;}}
      if(socialProviders!==null){const r=await a.cancelSocial();if(r?.phase==="revocation_unconfirmed")uncertain=true;}
     }else uncertain=true;
    }
   }finally{try{await diagnostics?.close();}catch{}custody.dispose();try{closeLibrary();}finally{try{await runtime?.dispose();}finally{communityCatalogueTransport.dispose();}}}
   if(uncertain)throw Error("Account lifecycle shutdown could not be confirmed.");
  });return closePromise;};
  try{const {createConnectedContentRuntime,createConnectedAccountRuntime}=await imp("client/connectedContentRuntime.mjs"),{createClient}=await imp("node_modules/@supabase/supabase-js/dist/index.mjs");
   if(managed){
    const sessionVault=rememberedSession?(await local("electron/erafieldRememberedSessionVault.mjs")).createRememberedSessionVault({directory:path.dirname(custody.journalRoot),profileId:custody.profileId,safeStorage,assertCustody:ownsCustody,assertPrivateFile}):null;
    const config={publishableKey,createClient,assertCustody:ownsCustody,productionAccounts,recoveryEnabled,socialProviders,openBrowser,accountManagement,workshopLifecycle:lifecycleRead,savedScenarios:communityLifecycle?.savedScenarios===true,staffModeration:communityLifecycle?.staffModeration??false,sessionVault,diagnosticSink:diagnostics?.emit??null};
    runtime=productionFull?await createConnectedContentRuntime({...config,restrictedAuth:true,journalRoot:custody.journalRoot}):createConnectedAccountRuntime(config);
    const a=runtime.accountRuntime,unavailable=()=>Object.freeze({phase:"unavailable",account:null}),phase=()=>Object.freeze({phase:"unavailable"});
    const accountRuntime=Object.freeze({sessionClient:Object.freeze({getState:()=>owns()?a.sessionClient.getState():unavailable(),invalidate:()=>a.sessionClient.invalidate(),async verify(){if(!owns())return unavailable();const r=await a.sessionClient.verify();return owns()?r:unavailable();}}),subscribeSessionChange:a.subscribeSessionChange,dispose:close,
     ...Object.fromEntries(["signIn","signOut","signUp","verifySignupEmail","profileStatus","completeProfile","signInSocial","cancelSocial","requestRecovery","verifyRecoveryCode","setRecoveredPassword","cancelRecovery","accountStatus","renameAccount","rememberSession","restoreRememberedSession","forgetRememberedSession"].filter(k=>typeof a[k]==="function").map(k=>[k,async (...args)=>{if(!owns())return phase();const r=await a[k](...args);return owns()?r:phase();}])),...(recoveryEnabled?{recoveryStatus:()=>owns()?a.recoveryStatus():phase()}:{} )});
    let nativeWorkshop=null;
    if(lifecycleRead){
     const workshopContract=await imp("api/workshopLifecycleContract.mjs"),staffContract=communityLifecycle.staffModeration?await imp("api/staffModerationContract.mjs"):null;
     if(!["workshopAction","workshopReviews","invalidateCommunityLifecycle",...(communityLifecycle.staffModeration?["staffModeration"]:[])].every(k=>typeof a[k]==="function"))throw Error("Incomplete Community lifecycle runtime.");
     const invalidate=()=>a.invalidateCommunityLifecycle();
     nativeWorkshop=Object.freeze({workshop:Object.freeze({action:a.workshopAction,reviews:a.workshopReviews,invalidate}),staff:staffContract?Object.freeze({run:a.staffModeration,invalidate}):null,workshopContract,staffContract,savedScenarios:communityLifecycle.savedScenarios===true,assertAdmitted:scope=>owns()&&(scope==="workshop"||scope==="savedScenarios"&&communityLifecycle.savedScenarios===true||scope==="staff"&&communityLifecycle.staffModeration)});
    }
    if(!productionFull)return Object.freeze({mode:lifecycleRead?"community-read":"account-only",accountRuntime,communityContent:null,communityCatalogueTransport,createCommunityLibrary:null,...(nativeWorkshop?{nativeWorkshop}:{}),assertCustody:ownsCustody,dispose:close});
    return await composeContent(accountRuntime,nativeWorkshop);
   }
   runtime=await createConnectedContentRuntime({publishableKey,createClient,authRequest,restrictedAuth,journalRoot:custody.journalRoot});
   const unavailable=()=>Object.freeze({phase:"unavailable",account:null});
   const phase=()=>Object.freeze({phase:"unavailable"});
   const accountRuntime=Object.freeze({sessionClient:Object.freeze({getState:()=>owns()?runtime.accountRuntime.sessionClient.getState():unavailable(),invalidate:()=>runtime.accountRuntime.sessionClient.invalidate(),async verify(){if(!owns())return unavailable();const r=await runtime.accountRuntime.sessionClient.verify();return owns()?r:unavailable();}}),subscribeSessionChange:runtime.accountRuntime.subscribeSessionChange,async signIn(...args){if(!owns())return phase();const r=await runtime.accountRuntime.signIn(...args);return owns()?r:phase();},async signOut(){if(!owns())return phase();const r=await runtime.accountRuntime.signOut();return owns()?r:phase();},dispose:close});
   return await composeContent(accountRuntime,null);
   async function composeContent(accountRuntime,nativeWorkshop){
   function phaseUnavailable(){return Object.freeze({phase:"unavailable"});}
   const guardedContent=Object.freeze(Object.fromEntries(Object.entries(runtime.content).map(([name,fn])=>[name,name==="takeArchive"?(...args)=>{
    if(!owns())return null;
    const entry=fn(...args);
    return !productionFull||entry&&policy.reviewWorkshopArchive(entry)?entry:null;
   }:async (...args)=>{
    if(!owns())return phaseUnavailable();
    if(productionFull){
     if(["stageCloud","cloudList","reserve","upload","reconcile"].includes(name))return phaseUnavailable();
     if(name==="stageWorkshop"&&!policy.reviewWorkshopSelection(args[0]))return Object.freeze({phase:"not_available"});
     if(name==="stageUpload"&&args[0]!=="workshop")return phaseUnavailable();
    }
    const r=await fn(...args);
    return owns()?r:name==="dispatchReviewed"?Object.freeze({phase:"outcome_unknown"}):phaseUnavailable();
   }])));
   const createCommunityLibrary=async ({paths:owned,content,accountRuntime:account})=>{
    if(owned.root!==paths.root||content!==guardedContent||account!==accountRuntime||!owns())throw Error("Connected library ownership changed.");
    const {createNativeCommunityStorageOwner}=await local("server/libraryStore.js"),{zipBundle,unzipBundle}=await local("src/runtime/bundleZip.js"),{splitBundleFiles,restoreBundleFiles}=await local("src/runtime/bundleFiles.js"),{createNativeContentOperations}=await imp("client/nativeContentOperations.mjs"),{createNativeOutboundOperations}=await imp("client/nativeOutboundOperations.mjs");
    if(storage||closePromise)throw Error("Connected library already owned or disposed.");
    try{storage=createNativeCommunityStorageOwner({root:paths.data,profileId:custody.profileId,assertExclusiveProfile:custody.owns,assertSettledCampaign:policy.assertSettledCampaign,authorize:policy.authorize});
    native=createNativeContentOperations({content,storage,profileId:custody.profileId,getAccountState:accountRuntime.sessionClient.getState,zipBundle,unzipBundle,splitBundleFiles,restoreBundleFiles,reviewOutbound:policy.reviewOutbound});
    outbound=createNativeOutboundOperations({content,nativeOperations:native,profileId:custody.profileId,getAccountState:accountRuntime.sessionClient.getState,resolveDraft:policy.resolveDraft,authorizeDispatch:policy.authorizeDispatch});
    return Object.freeze({installDefault:native.installDefault,restoreDefault:native.restoreDefault,outbound,dispose:closeLibrary});
    }catch(error){closeLibrary();throw error;}
   };
   return Object.freeze({...(productionFull?{mode:"production-full",nativeWorkshop,workshopContentOnly:true}:{}),accountRuntime,communityContent:guardedContent,communityCatalogueTransport,createCommunityLibrary,assertCustody:owns,dispose:close});
   }
  }catch(e){await close();throw e;}
 };
}
