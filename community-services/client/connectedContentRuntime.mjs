// Trusted composition for the admitted connected entrypoint. This is not a
// launcher, renderer capability, credential source or deployment admission.
import {createAlphaPlayerSessionRuntime} from './alphaPlayerSessionRuntime.mjs';
import {createContentOperationJournal} from './contentOperationJournal.mjs';
import {createDurableContentClient} from './durableContentClient.mjs';
import {createConnectedContentTransport} from './connectedContentTransport.mjs';
import {createConnectedAuthTransport} from './connectedAuthTransport.mjs';
import {createDesktopOAuthRuntime,validSocialProviders} from './desktopOAuthRuntime.mjs';
import {createRecoveryRuntime} from './recoveryRuntime.mjs';
import {inspectScenarioPackageNativeMapDependencies,inspectCloudSavePackage} from '../validation/zipEnvelope.mjs';
import {uuid,exact} from '../api/contentWriterContracts.mjs';
import {isWorkshopDistributionPolicy} from '../api/workshopDistributionAdmission.mjs';
const origin='https://api.erafield.net';
const check=v=>{if(!v)throw Error('INVALID_CONNECTED_CONTENT_RUNTIME');};
const phase=(p,extra={})=>Object.freeze({phase:p,...extra});
export async function createConnectedContentRuntime({publishableKey,createClient,authRequest=null,restrictedAuth=false,productionAccounts=false,journalRoot,transport=null,assertCustody=null,accountManagement=false,workshopLifecycle=false,savedScenarios=false,staffModeration=false,sessionVault=null,socialProviders=null,openBrowser=null,recoveryEnabled=false,diagnosticSink=null,workshopOnly=false,distributionPolicy=null,ordinaryWorkshop=false,portableSaves=false,passwordAuthenticator=false}={}){
 check(typeof passwordAuthenticator==='boolean'&&(!passwordAuthenticator||ordinaryWorkshop&&productionAccounts&&accountManagement&&restrictedAuth&&sessionVault));
 check(typeof createClient==='function'&&typeof restrictedAuth==='boolean'&&typeof productionAccounts==='boolean'&&(!productionAccounts||restrictedAuth&&transport===null)&&(restrictedAuth?authRequest===null:typeof authRequest==='function'));
 check([accountManagement,workshopLifecycle,savedScenarios,staffModeration,recoveryEnabled].every(v=>typeof v==='boolean')&&(!savedScenarios||workshopLifecycle)&&(!staffModeration||workshopLifecycle));
 const full=productionAccounts;
 check(typeof ordinaryWorkshop==='boolean'&&(!ordinaryWorkshop||workshopOnly&&distributionPolicy===null)&&typeof workshopOnly==='boolean'&&(!workshopOnly||full)&&(distributionPolicy===null||workshopOnly&&isWorkshopDistributionPolicy(distributionPolicy)));
 check(full?accountManagement&&workshopLifecycle&&typeof assertCustody==='function'&&assertCustody()===true:assertCustody===null&&!accountManagement&&!workshopLifecycle&&!savedScenarios&&!staffModeration&&!recoveryEnabled&&sessionVault===null&&socialProviders===null&&openBrowser===null&&diagnosticSink===null);
 check((diagnosticSink===null||typeof diagnosticSink==='function')&&(socialProviders===null?openBrowser===null:full&&validSocialProviders(socialProviders)&&['google','google,discord'].includes(socialProviders.join(','))&&typeof openBrowser==='function'));
 const providers=socialProviders===null?null:Object.freeze([...socialProviders]);
 // Production caller must verify private profile/root and obtain reviewed
 // connected admission separately. Transport is constructed after guards.
 check(typeof portableSaves==='boolean'&&(!portableSaves||ordinaryWorkshop&&productionAccounts&&sessionVault));
 let attemptTrace=null;
 const ownTransport=transport===null?createConnectedContentTransport({productionAccounts,accountManagement,workshopLifecycle,staffModeration,fullContent:full,workshopOnly,ordinaryWorkshop,portableSaves,...(ordinaryWorkshop?{attemptDiagnostic:event=>{if(attemptTrace&&attemptTrace.length<12)attemptTrace.push(event);}}:{})}):transport;
 check(typeof ownTransport?.request==='function'&&typeof ownTransport?.dispose==='function');
 let journal,runtime,durable,authTransport=null,closed=false,busy=false,custodyLost=false,vaultDrain,staged=null,unsubscribe=null,disposePromise=null;
 function current(){if(closed||custodyLost)return false;if(!full)return true;try{if(assertCustody()===true)return true;}catch{}custodyLost=true;if(durable)void dispose().catch(()=>{});return false;}
 async function owned(send,r){check(current());const response=await send(r);if(!current()){void response.body?.cancel().catch(()=>{});throw Error('CONNECTED_PROFILE_UNAVAILABLE');}return response;}
 const sends=r=>owned(ownTransport.request,r);
 try{
  journal=await createContentOperationJournal({root:journalRoot,ordinaryWorkshop});
  if(restrictedAuth)authTransport=createConnectedAuthTransport({publishableKey,productionAccounts,diagnosticSink});
  const sendAuth=authTransport?.request??authRequest;
  const mfaTransportFactory=passwordAuthenticator?options=>{
   const channel=createConnectedAuthTransport(options);
   return Object.freeze({request:r=>owned(channel.request,r),dispose:channel.dispose});
  }:null;
  runtime=createAlphaPlayerSessionRuntime({origin,mfaTransportFactory,publishableKey,createClient,productionAccounts,accountManagement,sessionVault,diagnosticSink,socialFactory:providers===null?null:({beforeRefresh})=>createDesktopOAuthRuntime({publishableKey,createClient,assertCustody:current,openBrowser,providers,diagnosticSink,beforeRefresh}),recoveryFactory:recoveryEnabled?()=>createRecoveryRuntime({publishableKey,createClient,assertCustody:current,diagnosticSink}):null,fetchImpl:r=>new URL(r.url).origin===origin?sends(r):owned(sendAuth,r),contentRequest:sends,contentReadRequest:sends,distributionPolicy,ordinaryWorkshop,portableSaves,savedScenarios,workshopRequest:workshopLifecycle?sends:null,staffRequest:staffModeration?sends:null});
  check(current());
  durable=createDurableContentClient({journal,client:runtime.contentWriter,workshopOnly,ordinaryWorkshop,getAccountState:()=>current()?runtime.sessionClient.getState():Object.freeze({phase:'unavailable',account:null})});
 }catch(e){try{await runtime?.dispose();}finally{try{authTransport?.dispose();}finally{try{ownTransport.dispose();}finally{await journal?.close();}}}throw e;}
 const unavailable=()=>Object.freeze({phase:'unavailable',account:null});
 const identity=()=>current()?runtime.sessionClient.getState():unavailable();
 async function run(fn,mutation=false){
  if(!current())return phase('unavailable');if(busy)return phase('busy');busy=true;
  try{const r=await fn();return current()?r:phase(mutation?'outcome_unknown':'unavailable');}catch{return phase(!current()&&mutation?'outcome_unknown':'unavailable');}finally{busy=false;}
 }
 // Verified archive staging for a trusted native storage adapter. No bytes
 // or inspection details cross game IPC. A later native install still needs
 // reviewed dependency and rights admission; archive validity is not that.
 unsubscribe=runtime.subscribeSessionChange(()=>{staged=null;});
 async function stageWorkshop(input){
  if(!exact(input,['scenarioId','versionId','packageBytes',...(ordinaryWorkshop?['sha256','mediaType']:[])])||![input.scenarioId,input.versionId].every(uuid))return phase('invalid_input');
  return run(async()=>{
   staged=null;const selection=Object.freeze({...input});
   const received=await runtime.contentReader.workshop(selection);
   if(received.phase!=='verified_bytes')return received;
   const inspection=ordinaryWorkshop?Object.freeze({sha256:received.sha256,bytes:received.bytes.length,mediaType:selection.mediaType}):await inspectScenarioPackageNativeMapDependencies(received.bytes);
   if(!current())return phase('unavailable');
   check(inspection.sha256===received.sha256&&inspection.bytes===selection.packageBytes);
   const receipt=Object.freeze({...selection,sha256:received.sha256});
   const handle=Object.freeze({kind:'workshop',receipt});
   const admission=received.admission??null;
   if(distributionPolicy!==null)distributionPolicy.verifyProof(admission?.proof,{...receipt,packageSha256:receipt.sha256,nonce:admission?.nonce});
   else check(admission===null);
   staged={handle,bytes:Buffer.from(received.bytes),inspection,...(admission===null?{}:{admission})};
   return phase('verified_archive',{handle});
  });
 }
 async function stageCloud(revision){
  return run(async()=>{
   staged=null;const selected=identity(),received=await runtime.contentReader.cloud(revision);
   if(received.phase!=='verified_bytes')return received;
   const inspection=await inspectCloudSavePackage(received.bytes),m=inspection.structure;
   if(!current()||identity()!==selected)return phase('session_changed');
   check(m.campaignId===revision.campaignId&&m.baseRevisionId===revision.baseRevisionId&&m.dependency.scenarioId===revision.scenarioId&&m.dependency.scenarioVersionId===revision.scenarioVersionId&&inspection.sha256===revision.sha256&&inspection.bytes===revision.bytes);
   const handle=Object.freeze({kind:'cloud',receipt:revision});
   staged={handle,bytes:Buffer.from(received.bytes),inspection,selected};
   return phase('verified_archive',{handle});
  });
 }
 // Internal, one-use handoff to a reviewed native storage owner. Not IPC.
 function takeArchive(handle){
  const entry=staged?.handle===handle?staged:null;
  if(!current()||!entry||entry.selected&&identity()!==entry.selected)return null;
  staged=null;
  if(entry.admission){try{distributionPolicy.verifyProof(entry.admission.proof,{...handle.receipt,packageSha256:handle.receipt.sha256,nonce:entry.admission.nonce});}catch{return null;}}
  return Object.freeze({bytes:entry.bytes,inspection:entry.inspection,receipt:handle.receipt,...(entry.admission?{admission:entry.admission}:{})});
 }
 // Status-only recovery: same authenticated durable intent, never reserve or upload.
 async function checkAttempt(id){
  return run(async()=>{const trace=[];attemptTrace=trace;try{const r=await durable.reconcile(id);return phase(r.phase,{trace:Object.freeze([...trace])});}finally{attemptTrace=null;}});
 }
 // The trusted process controls lifecycle and can drain before closing its
 // journal. No implicit logout or automatic replay on shutdown.
 const content=Object.freeze({stageWorkshop,
  ...(portableSaves?{publishFlag:input=>run(()=>runtime.publishFlag(input),true),portable:(input,bytes)=>run(()=>runtime.portable(input,bytes),input.operation==='upload')}:{}),...(workshopOnly?{}:{cloudList:()=>run(()=>runtime.contentReader.cloudList()),stageCloud}),takeArchive,
  stageUpload:(kind,m,b,localSource=null)=>run(()=>durable.stage(kind,m,b,localSource)),listOperations:()=>run(()=>durable.list()),
  listPrepared:()=>run(()=>durable.listPrepared()),dispatchReviewed:(id,op,fingerprint,authorize,current)=>run(()=>durable.dispatchReviewed(id,op,fingerprint,authorize,current),true),
  reserve:id=>run(()=>durable.reserve(id),true),upload:id=>run(()=>durable.upload(id),true),reconcile:id=>run(()=>durable.reconcile(id)),...(ordinaryWorkshop?{checkAttempt}:{})});
 function dispose(){
  if(disposePromise)return disposePromise;
  closed=true;staged=null;unsubscribe?.();durable?.dispose();vaultDrain=runtime?.dispose();authTransport?.dispose();ownTransport.dispose();
  disposePromise=(async()=>{await vaultDrain;while(busy)await new Promise(r=>setTimeout(r,10));await journal?.close();})();
  return disposePromise;
 }
 const sessionClient=Object.freeze({getState:identity,invalidate:()=>runtime.sessionClient.invalidate(),async verify(){if(!current())return unavailable();const r=await runtime.sessionClient.verify();return current()?r:unavailable();}});
 async function lifecycle(method,args){if(!current())return phase('unavailable');const r=await runtime[method](...args);return current()?r:phase('unavailable');}
 async function community(method,v,mutation){if(!current())return phase('unavailable');const r=await runtime[method](v);return current()?r:phase(mutation?'outcome_unknown':'unavailable');}
 const lifecycleMethods=typeof runtime.initializePersistence==='function'?{
  signInChosen:(email,password,captcha,remember,authenticator)=>lifecycle('signInChosen',[email,password,captcha,remember,authenticator]),
  ...(passwordAuthenticator?{
   beginAuthenticatorSetup:(email,password,captcha,present)=>typeof present==='function'
    ?lifecycle('beginAuthenticatorSetup',[email,password,captcha,key=>current()&&present(key)===true])
    :Promise.resolve(phase('invalid_input')),
   ...(providers?{beginSocialAuthenticatorSetup:(provider,present)=>typeof present==='function'
    ?lifecycle('beginSocialAuthenticatorSetup',[provider,key=>current()&&present(key)===true])
    :Promise.resolve(phase('invalid_input'))}:{}),
   verifyAuthenticatorSetup:code=>lifecycle('verifyAuthenticatorSetup',[code]),
   cancelAuthenticatorSetup:()=>lifecycle('cancelAuthenticatorSetup',[])
  }:{}),
  ...(providers?{signInSocialChosen:(provider,remember,cancelRequested=null,requestCode=null)=>lifecycle('signInSocialChosen',[provider,remember,cancelRequested,requestCode])}:{}),
  finishChosenSignIn:()=>lifecycle('finishChosenSignIn',[]),
  initializePersistence:async v=>{if(!current())return;await runtime.initializePersistence(v);current();},
  reconcilePresentation:async reason=>{if(!current())return;await runtime.reconcilePresentation(reason);current();},
  getLifecycleSnapshot:()=>{if(!current())return runtime.getLifecycleSnapshot();return runtime.getLifecycleSnapshot();},
  readPresentationDetails:async v=>{if(!current())return Object.freeze({lifecycleGeneration:runtime.getLifecycleSnapshot().lifecycleGeneration,credentialGeneration:runtime.getLifecycleSnapshot().credentialGeneration,detail:phase('unavailable')});const r=await runtime.readPresentationDetails(v);return current()?r:Object.freeze({lifecycleGeneration:runtime.getLifecycleSnapshot().lifecycleGeneration,credentialGeneration:runtime.getLifecycleSnapshot().credentialGeneration,detail:phase('unavailable')});},
  subscribeLifecycleChange:fn=>current()?runtime.subscribeLifecycleChange(fn):()=>{}
 }:{};
 const accountRuntime=Object.freeze({sessionClient,...lifecycleMethods,signIn:(...args)=>lifecycle('signIn',args),signOut:()=>lifecycle('signOut',[]),...(full?{signUp:(...args)=>lifecycle('signUp',args),verifySignupEmail:(...args)=>lifecycle('verifySignupEmail',args),profileStatus:()=>lifecycle('profileStatus',[]),completeProfile:name=>lifecycle('completeProfile',[name]),accountStatus:()=>lifecycle('accountStatus',[]),renameAccount:v=>lifecycle('renameAccount',[v]),workshopAction:v=>community('workshopAction',v,v?.operation==='community'?!!v.payload?.requestId:['download','rate','bookmark','removeBookmark','writeReview','reportReview','withdraw','editListing'].includes(v?.operation)),workshopReviews:v=>community('workshopReviews',v,false),invalidateCommunityLifecycle:()=>runtime.invalidateCommunityLifecycle()}:{}),...(staffModeration?{staffModeration:v=>community('staffModeration',v,v?.operation==='decide')}:{}),...(sessionVault?{rememberSession:()=>lifecycle('rememberSession',[]),restoreRememberedSession:()=>lifecycle('restoreRememberedSession',[]),forgetRememberedSession:()=>lifecycle('forgetRememberedSession',[])}:{}),...(providers?{signInSocial:p=>lifecycle('signInSocial',[p]),cancelSocial:()=>lifecycle('cancelSocial',[])}:{}),...(recoveryEnabled?{requestRecovery:(...a)=>lifecycle('requestRecovery',a),verifyRecoveryCode:(...a)=>lifecycle('verifyRecoveryCode',a),setRecoveredPassword:(...a)=>lifecycle('setRecoveredPassword',a),cancelRecovery:()=>lifecycle('cancelRecovery',[]),recoveryStatus:()=>current()?runtime.recoveryStatus():phase('unavailable')}:{}),subscribeSessionChange:runtime.subscribeSessionChange,dispose});
 return Object.freeze({accountRuntime,content,dispose});
}

// Deliberately narrow first authenticated desktop milestone. No journal,
// content reader/writer, native library, archive or publication authority.
// This is ordinary host composition, not an acceptance launcher.
export function createConnectedAccountRuntime({publishableKey,createClient,assertCustody,productionAccounts=false,accountManagement=false,workshopLifecycle=false,staffModeration=false,savedScenarios=false,sessionVault=null,socialProviders=null,openBrowser=null,recoveryEnabled=false,diagnosticSink=null}={}){
 check(typeof savedScenarios==='boolean'&&(!savedScenarios||workshopLifecycle)&&typeof workshopLifecycle==='boolean'&&typeof staffModeration==='boolean'&&(!workshopLifecycle||productionAccounts&&accountManagement)&&(!staffModeration||workshopLifecycle));
 check((diagnosticSink===null||typeof diagnosticSink==='function')&&typeof createClient==='function'&&typeof productionAccounts==='boolean'&&typeof accountManagement==='boolean'&&(!accountManagement||productionAccounts)&&typeof assertCustody==='function'&&assertCustody()===true&&typeof recoveryEnabled==='boolean'&&(!recoveryEnabled||productionAccounts)&&(socialProviders===null?openBrowser===null:productionAccounts&&validSocialProviders(socialProviders)&&typeof openBrowser==='function'));
 const providers=socialProviders===null?null:Object.freeze([...socialProviders]);
 check(!accountManagement||providers===null||['google','google,discord'].includes(providers.join(',')));
 let closed=false,runtime,auth,session;
 let drain;
 function dispose(){
  if(closed)return drain;closed=true;
  try{drain=runtime?.dispose();}finally{try{auth?.dispose();}finally{session?.dispose();}}return drain;
 }
 function current(){
  if(closed)return false;
  try{if(assertCustody()===true)return true;}catch{}
  dispose();return false;
 }
 async function ownedRequest(r){
  check(current());const response=await (new URL(r.url).origin===origin?session.request(r):auth.request(r));
  if(!current()){void response.body?.cancel().catch(()=>{});throw Error('CONNECTED_PROFILE_UNAVAILABLE');}return response;
 }
 try{
  auth=createConnectedAuthTransport({publishableKey,productionAccounts,diagnosticSink});session=createConnectedContentTransport({productionAccounts,accountManagement,workshopLifecycle,staffModeration});
  runtime=createAlphaPlayerSessionRuntime({origin,publishableKey,createClient,productionAccounts,accountManagement,sessionVault,diagnosticSink,socialFactory:providers===null?null:({beforeRefresh})=>createDesktopOAuthRuntime({publishableKey,createClient,assertCustody:current,openBrowser,providers,diagnosticSink,beforeRefresh}),recoveryFactory:recoveryEnabled?()=>createRecoveryRuntime({publishableKey,createClient,assertCustody:current,diagnosticSink}):null,fetchImpl:ownedRequest,savedScenarios,workshopRequest:workshopLifecycle?ownedRequest:null,staffRequest:staffModeration?ownedRequest:null});
  check(current());
 }catch(e){dispose();throw e;}
 const unavailable=()=>Object.freeze({phase:'unavailable',account:null});
 const sessionClient=Object.freeze({
  getState:()=>current()?runtime.sessionClient.getState():unavailable(),
  invalidate:()=>runtime.sessionClient.invalidate(),
  async verify(){if(!current())return unavailable();const r=await runtime.sessionClient.verify();return current()?r:unavailable();}
 });
 async function lifecycle(method,args){
  if(!current())return phase('unavailable');
  const r=await runtime[method](...args);
  return current()?r:phase('unavailable');
 }
 async function community(method,v,mutation){
  if(!current())return phase('unavailable');
  const r=await runtime[method](v);return current()?r:phase(mutation?'outcome_unknown':'unavailable');
 }
 const lifecycleMethods=typeof runtime.initializePersistence==='function'?{
  signInChosen:(email,password,captcha,remember)=>lifecycle('signInChosen',[email,password,captcha,remember]),
  ...(providers?{signInSocialChosen:(provider,remember,cancelRequested=null)=>lifecycle('signInSocialChosen',[provider,remember,cancelRequested])}:{}),
  finishChosenSignIn:()=>lifecycle('finishChosenSignIn',[]),
  initializePersistence:async v=>{if(!current())return;await runtime.initializePersistence(v);current();},
  reconcilePresentation:async reason=>{if(!current())return;await runtime.reconcilePresentation(reason);current();},
  getLifecycleSnapshot:()=>{if(!current())return runtime.getLifecycleSnapshot();return runtime.getLifecycleSnapshot();},
  readPresentationDetails:async v=>{if(!current())return Object.freeze({lifecycleGeneration:runtime.getLifecycleSnapshot().lifecycleGeneration,credentialGeneration:runtime.getLifecycleSnapshot().credentialGeneration,detail:phase('unavailable')});const r=await runtime.readPresentationDetails(v);return current()?r:Object.freeze({lifecycleGeneration:runtime.getLifecycleSnapshot().lifecycleGeneration,credentialGeneration:runtime.getLifecycleSnapshot().credentialGeneration,detail:phase('unavailable')});},
  subscribeLifecycleChange:fn=>current()?runtime.subscribeLifecycleChange(fn):()=>{}
 }:{};
 const accountRuntime=Object.freeze({sessionClient,...lifecycleMethods,...(workshopLifecycle?{workshopAction:v=>community('workshopAction',v,v?.operation==='community'?!!v.payload?.requestId:['download','rate','bookmark','removeBookmark','writeReview','reportReview','withdraw','editListing'].includes(v?.operation)),workshopReviews:v=>community('workshopReviews',v,false),invalidateCommunityLifecycle:()=>runtime.invalidateCommunityLifecycle()}:{}),...(staffModeration?{staffModeration:v=>community('staffModeration',v,v?.operation==='decide')}:{}),signIn:(email,password,captcha)=>lifecycle('signIn',[email,password,captcha]),signOut:()=>lifecycle('signOut',[]),...(sessionVault?{rememberSession:()=>lifecycle('rememberSession',[]),restoreRememberedSession:()=>lifecycle('restoreRememberedSession',[]),forgetRememberedSession:()=>lifecycle('forgetRememberedSession',[])}:{}),...(accountManagement?{accountStatus:()=>lifecycle('accountStatus',[]),renameAccount:v=>lifecycle('renameAccount',[v])}:{}),...(providers?{signInSocial:p=>lifecycle('signInSocial',[p]),cancelSocial:()=>lifecycle('cancelSocial',[])}:{}),...(recoveryEnabled?{requestRecovery:(...a)=>lifecycle('requestRecovery',a),verifyRecoveryCode:(...a)=>lifecycle('verifyRecoveryCode',a),setRecoveredPassword:(...a)=>lifecycle('setRecoveredPassword',a),cancelRecovery:()=>lifecycle('cancelRecovery',[]),recoveryStatus:()=>current()?runtime.recoveryStatus():phase('unavailable')}:{}),...(productionAccounts?{signUp:(...args)=>lifecycle('signUp',args),verifySignupEmail:(...args)=>lifecycle('verifySignupEmail',args),profileStatus:()=>lifecycle('profileStatus',[]),completeProfile:name=>lifecycle('completeProfile',[name])}:{}),subscribeSessionChange:runtime.subscribeSessionChange,dispose});
 return Object.freeze({accountRuntime,dispose});
}
