import {createHash} from 'node:crypto';
// Trusted desktop-process player session composition. No renderer exposure,
// ambient network, credential persistence, account enrollment or host activation.
// The owner supplies the reviewed HTTPS origin and official SDK constructor.
import {validSessionVault,refreshTokenShape,encodeRememberedSession,decodeRememberedSession} from './rememberedSessionRecord.mjs';
import {createMfaChallengeAdmission,mfaChallengeMethod} from './mfaChallengeAdmission.mjs';
import {createMfaChallengeFlow} from './mfaChallengeFlow.mjs';
import {createAuthenticatorSetupSession} from './mfaSetupFlow.mjs';
import {createSessionControlClient} from './sessionControlClient.mjs';
import {createAccountManagementClient} from './accountManagementClient.mjs';
import {createAccountSessionClient} from './accountSessionClient.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {validNewAccountPassword} from './newAccountPasswordPolicy.mjs';
import {createContentWriterClient} from './contentWriterClient.mjs';
import {createConnectedContentReader} from './connectedContentReader.mjs';
import {createWorkshopLifecycleClient} from './workshopLifecycleClient.mjs';
import {createStaffModerationClient} from './staffModerationClient.mjs';
const provider='https://dojiwnpjggufhpimpzmz.supabase.co';
const paths=new Set(['/auth/v1/token?grant_type=password','/auth/v1/token?grant_type=refresh_token','/auth/v1/logout?scope=local']);
const phase=p=>Object.freeze({phase:p});
const absent=()=>({data:{session:null}});
const unavailable=()=>({error:true});
const tokenShape=v=>typeof v==='string'&&v.length<=8192&&!/[^A-Za-z0-9_.-]/.test(v)&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
const bounded=(v,max)=>typeof v==='string'&&v.length>0&&new TextEncoder().encode(v).byteLength<=max;
const failure=()=>Error('PLAYER_SESSION_TRANSPORT_UNAVAILABLE');
async function boundedAuthResponse(response,request){
 if(!(response instanceof Response)||response.redirected||response.status<200||(response.status>=300&&response.status<400)||(response.url&&response.url!==request.url)||request.signal.aborted)throw failure();
 const headers=new Headers();
 for(const k of ['content-type','x-supabase-api-version'])if(response.headers.has(k))headers.set(k,response.headers.get(k));
 if(!response.body)return new Response(null,{status:response.status,headers});
 const reader=response.body.getReader(),chunks=[];let total=0;
 try{
  for(;;){
   const {done,value}=await reader.read();if(done)break;
   if(request.signal.aborted||!(value instanceof Uint8Array)||total+value.byteLength>262144){void reader.cancel().catch(()=>{});throw failure();}
   chunks.push(value);total+=value.byteLength;
  }
 }finally{reader.releaseLock();}
 if(request.signal.aborted)throw failure();
 const bytes=new Uint8Array(total);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.byteLength;}
 return new Response(bytes,{status:response.status,headers});
}
export function createAlphaPlayerSessionRuntime({origin,publishableKey,createClient,fetchImpl,contentRequest=null,contentReadRequest=null,workshopRequest=null,staffRequest=null,savedScenarios=false,productionAccounts=false,accountManagement=false,sessionControl=false,mfaTransportFactory=null,sessionVault=null,socialFactory=null,recoveryFactory=null,diagnosticSink=null,distributionPolicy=null,ordinaryWorkshop=false,portableSaves=false}={}){
 let endpoint;try{endpoint=new URL(origin);}catch{throw Error('INVALID_PLAYER_SESSION_CONFIGURATION');}
 if(typeof ordinaryWorkshop!=='boolean'||ordinaryWorkshop&&(!productionAccounts||distributionPolicy!==null))throw Error('INVALID_LIFECYCLE_CAPABILITY');
 if(mfaTransportFactory!==null&&(!productionAccounts||!accountManagement||typeof mfaTransportFactory!=='function'))throw Error('INVALID_LIFECYCLE_CAPABILITY');
 if(typeof sessionControl!=='boolean'||sessionControl&&(!productionAccounts||!accountManagement))throw Error('INVALID_LIFECYCLE_CAPABILITY');
 if(typeof savedScenarios!=="boolean"||savedScenarios&&workshopRequest===null||workshopRequest!==null&&(!productionAccounts||!accountManagement||typeof workshopRequest!=='function')||staffRequest!==null&&(workshopRequest===null||typeof staffRequest!=='function'))throw Error('INVALID_LIFECYCLE_CAPABILITY');
 if((diagnosticSink!==null&&typeof diagnosticSink!=='function')||endpoint.protocol!=='https:'||endpoint.origin!==origin||origin===provider||
 typeof publishableKey!=='string'||publishableKey.length>256||/[^A-Za-z0-9_-]/.test(publishableKey)||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)||
 typeof productionAccounts!=='boolean'||typeof accountManagement!=='boolean'||accountManagement&&!productionAccounts||sessionVault!==null&&(!productionAccounts||!validSessionVault(sessionVault))||socialFactory!==null&&(!productionAccounts||typeof socialFactory!=='function')||recoveryFactory!==null&&(!productionAccounts||typeof recoveryFactory!=='function')||typeof createClient!=='function'||typeof fetchImpl!=='function'||contentRequest!==null&&typeof contentRequest!=='function'||contentReadRequest!==null&&typeof contentReadRequest!=='function')throw Error('INVALID_PLAYER_SESSION_CONFIGURATION');
 const lifetime=new AbortController(),listeners=new Set(),lifecycleListeners=new Set();
 const lifecycleCapable=productionAccounts&&accountManagement&&sessionVault!==null;
 let initialized=false,initializeFlight=null,rememberDefault=false,rememberNext=false,life=0,credGen=0,revision=0,lastAccess=null,lastRefresh=null,expiryMs=null,expectedAccount=null,profilePending=false,restoreDeferred=false;
 let presentationFlight=null,detailFlight=null,restoreRetryFlight=null,detailCache=null,timer=null,lastSuccess=0,retryAt=0,retryStep=0;
 let snapshot=Object.freeze({revision:0,lifecycleGeneration:0,credentialGeneration:0,phase:"signed_out",account:null,username:null,persistence:"session_only",activity:"idle"});
 let chosenOperation=null,chosenContinuation=null,socialAttempt=null;
 let rememberedAccount=null,credential=null,verifiedBearer=null,observedMissingSession=false,resuming=false,resumeWire=null;
 let durableCredential=null,vaultState="uncertain",refreshDispatched=false,refreshAccepted=false,verificationFlight=null,persistenceGeneration=0,vaultTail=Promise.resolve();
 let mfaAdmission=null,mfaTransport=null,mfaFlow=null,mfaInFlight=false,mfaExpectedAccount=null;
 let mode='signed_out',disposed=false,busy=false,read=null,readGeneration=-1,generation=0,auth,subscription,logoutAck=false,contentWriter=null,contentReader=null,management=null,sessionControls=null,workshop=null,staff=null,social=null,recovery=null,lastRecovery=phase('idle');
 // Only fixed stage labels; no raw SDK errors, session data or response bytes.
 const diagnostic=(operation,stage)=>{if(productionAccounts)try{diagnosticSink?.('lifecycle',operation,stage);}catch{}};
 const sdkFetch=async(input,init)=>{
  const raw=new Request(input,init),u=new URL(raw.url);
  if(mfaInFlight){
   if(disposed||!mfaTransport||u.origin!==provider||u.username||u.password||u.hash||u.search||raw.headers.has('cookie')||mfaChallengeMethod(u.pathname)!==raw.method||!mfaAdmission.matches(u.pathname,raw.method))throw failure();
   const request=new Request(raw,{redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.any([raw.signal,lifetime.signal,AbortSignal.timeout(10000)])});
   return boundedAuthResponse(await mfaTransport.request(request),request);
  }
  if(disposed||mode.startsWith('mfa_')||u.origin!==provider||u.username||u.password||u.hash||raw.method!=='POST'||
     !(paths.has(u.pathname+u.search)||productionAccounts&&!u.search&&['/auth/v1/signup','/auth/v1/verify'].includes(u.pathname))||raw.headers.has('cookie'))throw failure();
  const request=new Request(raw,{redirect:'error',credentials:'omit',cache:'no-store',
   signal:AbortSignal.any([raw.signal,lifetime.signal,AbortSignal.timeout(productionAccounts&&u.pathname==='/auth/v1/signup'&&!u.search?30000:10000)])});
  const op=u.pathname==='/auth/v1/signup'?'signup':u.pathname==='/auth/v1/verify'?'verify':u.pathname==='/auth/v1/logout'?'logout':u.search==='?grant_type=password'?'password':'refresh';
  if(resuming&&op!=='refresh')throw failure();
  const dispatchGeneration=generation,dispatchPersistence=persistenceGeneration;
  if(op==='refresh'&&!await beforeRefresh())throw failure();
  if(disposed||request.signal.aborted||op==='refresh'&&(generation!==dispatchGeneration||persistenceGeneration!==dispatchPersistence||vaultState!=='absent'&&sessionVault!==null))throw failure();
  let rawResponse;try{rawResponse=await fetchImpl(request);}catch(e){diagnostic(op,'fetch_rejected');throw e;}
  let response;try{response=await boundedAuthResponse(rawResponse,request);}catch(e){diagnostic(op,'wrapper_rejected');throw e;}
  diagnostic(op,response.ok?'wrapper_accepted':'wrapper_error_accepted');
  if(op==='refresh'){refreshAccepted=response.status===200;if(resuming)resumeWire=response.status;}
  // SDK 2.120.0 can swallow 401/403/404 logout failures. Its local
  // result alone is not evidence that the remote logout was acknowledged.
  if(u.pathname==='/auth/v1/logout'&&busy&&mode==='transition'&&response.status===204)logoutAck=true;
  return response;
 };
 const sessionReadable=()=>['ready','restoring','checking_link','mfa_verifying'].includes(mode);
 const request=async raw=>{
  if(disposed||!sessionReadable()||!(raw instanceof Request)||raw.url!==origin+'/v1/me/session'||
     raw.method!=='GET'||raw.body||raw.headers.has('cookie')||raw.redirect!=='error'||raw.credentials!=='omit')throw failure();
  const next=new Request(raw,{signal:AbortSignal.any([raw.signal,lifetime.signal])});
  const response=await fetchImpl(next);
  if(next.signal.aborted)throw failure();
  if(sessionVault&&response?.status===200&&credential?.generation===generation&&next.headers.get('authorization')==='Bearer '+credential.access)verifiedBearer=credential.access;
  return response;
 };
 async function getSession(){
  if(disposed||(!sessionReadable()&&mode!=='signed_out'))return unavailable();
  if(mode==='signed_out')return absent();
  const mine=generation;
  if(read&&readGeneration!==mine){await read;if(disposed||generation!==mine||!sessionReadable())return unavailable();return getSession();}
  if(!read){
   readGeneration=mine;const pending=Promise.resolve().then(()=>social?social.getSession(sessionVault!==null):auth.getSession()).catch(()=>unavailable());
   read=pending;
   void pending.finally(()=>{if(read===pending){read=null;readGeneration=-1;}});
  }
  const result=await read;
  if(disposed||!sessionReadable()||generation!==mine||result?.error)return unavailable();
  const session=result?.data?.session;
  if(session===null){observedMissingSession=true;return absent();}observedMissingSession=false;
  if(!tokenShape(session?.access_token)||mode==='mfa_verifying'&&!mfaFlow?.acceptsUpgrade(session.access_token))return unavailable();
  if(sessionVault){
   if(refreshDispatched){if(!(social||refreshAccepted)||!refreshTokenShape(session.refresh_token)||session.refresh_token===lastRefresh)return unavailable();refreshDispatched=false;refreshAccepted=false;}
   const next=refreshTokenShape(session.refresh_token)?{generation:mine,access:session.access_token,refresh:session.refresh_token}:null;
   if(!next||credential?.generation!==mine||credential.access!==next.access||credential.refresh!==next.refresh)verifiedBearer=null;credential=next;
   if(next){if(lastAccess!==next.access||lastRefresh!==next.refresh){lastAccess=next.access;lastRefresh=next.refresh;credGen++;publish({},"credential_changed");}expiryMs=Number.isSafeInteger(session.expires_at)&&session.expires_at>0&&session.expires_at<=Math.floor(Number.MAX_SAFE_INTEGER/1000)?session.expires_at*1000:null;}
  }
  // Only the existing verifier receives the access token; no refresh token,
  // SDK user, claims or raw provider result leave the trusted runtime.
  return {data:{session:{access_token:session.access_token}}};
 }
 // No token, arbitrary URL, file path or archive crosses renderer IPC.
 async function publishFlag({ownerId,submission}){
  const state=sessionClient.getState(),mine=generation;
  const current=()=>!disposed&&mode==='ready'&&mine===generation&&!chosenOperation&&
   sessionClient.getState()===state&&state.phase==='verified'&&state.account.accountId===ownerId;
  const activity=['rate','save'].includes(submission?.action);
  const management=['withdraw','publish-pack','withdraw-pack'].includes(submission?.action);
  if(!portableSaves||!ordinaryWorkshop||!productionAccounts||!sessionVault||!current()||!activity&&!management&&submission?.rightsAcknowledged!==true)return phase('invalid_input');
  const body=Buffer.from(JSON.stringify(submission));
  if(body.length>2690000)return phase('invalid_input');
  const token=(await getVerifiedSession(state))?.data?.session?.access_token;
  if(!current()||!tokenShape(token))return phase('session_changed');
  const verify=createAccountSessionClient({origin,getSession:async()=>({data:{session:{access_token:token}}}),request});
  const verified=await verify.verify();
  if(!current()||verified.phase!=='verified'||verified.account.accountId!==ownerId||
     !verified.account.profileComplete||!verified.account.emailVerified)return phase('session_changed');
  try{
   const response=await contentRequest(new Request(origin+(activity?'/v1/flags/activity':'/v1/flags/publish'),{
    method:'POST',headers:{Authorization:'Bearer '+token,Accept:'application/json','Content-Type':'application/json','Content-Length':String(body.length)},
    body,signal:lifetime.signal,redirect:'error',cache:'no-store',credentials:'omit',
   }));
   const data=await response.arrayBuffer();
   if(!current())return phase('outcome_unknown');
   if(response.status===401)return phase('sign_in_required');
   if(response.status===429)return phase('quota');
   if([400,403,409,413,415].includes(response.status))return phase('rejected');
   if(response.status!==200)return phase('outcome_unknown');
   const value=strictJson(Buffer.from(data),4096);
   if(management){
    const key=submission.action==='withdraw'?'flagId':'packId';
    return phase(value?.schemaVersion===1&&value[key]===submission[key]?'committed':'outcome_unknown');
   }
   if(activity)return phase(value?.schemaVersion===1&&value.flagId===submission.flagId?'committed':'outcome_unknown');
   const sha=createHash('sha256').update(Buffer.from(submission.imageBase64,'base64')).digest('hex');
   return phase(value?.schemaVersion===1&&value.assetSha256===sha&&typeof value.flagId==='string'&&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.flagId)?'committed':'outcome_unknown');
  }catch{return phase('outcome_unknown');}
 }
 async function portable({operation,ownerId,id},bytes) {
  const state=sessionClient.getState(),mine=generation;
  const current=()=>!disposed&&mode==='ready'&&mine===generation&&!chosenOperation&&
   sessionClient.getState()===state&&state.phase==='verified'&&state.account.accountId===ownerId;
  const put=operation==='upload',get=operation==='download',list=operation==='list';
  if(!ordinaryWorkshop||!productionAccounts||!sessionVault||!current()||!(list||put||get)||
     (list?id!==null:typeof id!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)))
    return {phase:'invalid_input'};
  const token=(await getVerifiedSession(state))?.data?.session?.access_token;
  if(!current()||!tokenShape(token))return {phase:'session_changed'};
  const verify=createAccountSessionClient({origin,getSession:async()=>({data:{session:{access_token:token}}}),request});
  const verified=await verify.verify();
  if(!current()||verified.phase!=='verified'||verified.account.accountId!==ownerId||
     !verified.account.profileComplete||!verified.account.emailVerified)return {phase:'session_changed'};
  const headers={Authorization:'Bearer '+token,Accept:get?'application/zip':'application/json'};
  if(put){
   if(!(bytes instanceof ArrayBuffer)||bytes.byteLength<1||bytes.byteLength>50000000)return {phase:'invalid_input'};
   headers['Content-Length']=String(bytes.byteLength);
   headers['Content-Type']='application/zip';
  }
  const response=await (put?contentRequest:contentReadRequest)(new Request(origin+'/v1/me/cloud/portable'+(list?'':'/'+id),{
   method:put?'PUT':'GET',headers,body:put?bytes:undefined,signal:lifetime.signal,redirect:'error',cache:'no-store',credentials:'omit',
  }));
  const data=await response.arrayBuffer();
  if(!current())return {phase:'session_changed'};
  if(response.status!==200) {
   if(response.status===404)return {phase:list?'disabled':'not_found'};
   if(response.status===401||response.status===403)return {phase:'sign_in_required'};
   if(response.status===409&&strictJson(Buffer.from(data),4096)?.error?.code==='CLOUD_QUOTA_EXCEEDED')return {phase:'quota'};
   return {phase:put?'outcome_unknown':'unavailable'};
  }
  if(get)return {phase:'downloaded',bytes:data,sha256:response.headers.get('x-content-sha256')};
  const value=strictJson(Buffer.from(data),list?4000000:4096);
  return {phase:list?'history':'uploaded',value};
 }
 const sessionClient=createAccountSessionClient({origin,getSession,request});
 async function getVerifiedSession(state){
  if(!sessionVault)return getSession();
  if(disposed||mode!=="ready"||state!==sessionClient.getState()||state?.phase!=="verified"||credential?.generation!==generation||credential.access!==verifiedBearer||refreshDispatched)return unavailable();
  return {data:{session:{access_token:credential.access}}};
 }
 // Only reuse the exact bearer verified for this native lifecycle. A Workshop
 // read still goes to the service, which checks current session and permissions.
 // Never cache a response or reuse credentials across rotation or recovery.
 function verifiedWorkshopReadToken(state){
  if(!initialized||disposed||mode!=='ready'||busy||chosenOperation||refreshDispatched||
     retryAt||!lastSuccess||Date.now()>=deadline()||!expiryMs||Date.now()>=expiryMs-85000||
     state!==sessionClient.getState()||state?.phase!=='verified'||state.account.accountId!==expectedAccount||
     snapshot.phase!=='verified'||snapshot.account?.accountId!==expectedAccount||
     credential?.generation!==generation||credential.access!==verifiedBearer)return null;
  return verifiedBearer;
 }
 function invalidate(){
  generation++;verificationFlight=null;credential=null;verifiedBearer=null;observedMissingSession=false;sessionClient.invalidate();contentWriter?.invalidate();contentReader?.invalidate();management?.invalidate();sessionControls?.invalidate();workshop?.invalidate();staff?.invalidate();
  for(const listener of [...listeners])try{listener();}catch{/* Lifecycle observers cannot break SDK operations. */}
 }
 try{
  const sdk=createClient(provider,publishableKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,debug:false},global:{fetch:sdkFetch}});
  auth=sdk?.auth;
  if(!['getSession','signInWithPassword','signOut','onAuthStateChange',...(productionAccounts?['signUp','verifyOtp']:[]),...(sessionVault?['refreshSession']:[])].every(k=>typeof auth?.[k]==='function'))throw failure();
  subscription=auth.onAuthStateChange(event=>{
   // Never use the callback's session/user/token as identity evidence, and
   // never call back into the SDK from its synchronous lifecycle callback.
   if(disposed||event==='INITIAL_SESSION')return;
   if(event==='SIGNED_OUT'&&!social&&mode==='ready'){mode='transition';beginLife('signed_out');const clear=discardRemembered();invalidate();void clear.then(ok=>{if(!disposed&&mode==='transition'){mode=ok?'signed_out':'revocation_unconfirmed';invalidate();publish({phase:ok?'signed_out':'unavailable',activity:'idle'},'reconciled');}});return;}
   invalidate();
   if(initialized&&mode==='ready'&&!busy&&!presentationFlight&&!read)queueMicrotask(()=>{if(!disposed&&mode==='ready'&&!busy)void reconcilePresentation('lifecycle').catch(()=>{});});
  })?.data?.subscription;
  if(typeof subscription?.unsubscribe!=='function')throw failure();
  if(mfaTransportFactory){
   mfaAdmission=createMfaChallengeAdmission();mfaTransport=mfaTransportFactory({publishableKey,lifecycleMode:'mfa',authorizeLifecycle:mfaAdmission.consume,diagnosticSink});
   if(typeof mfaTransport?.request!=='function'||typeof mfaTransport?.dispose!=='function'||typeof auth.getUser!=='function'||typeof auth.mfa?.challenge!=='function'||typeof auth.mfa?.verify!=='function')throw failure();
  }
  if(accountManagement)management=createAccountManagementClient({origin,getSession:getVerifiedSession,verify:verifyAccountOnce,getState:sessionClient.getState,request:fetchImpl,assertCurrent:()=>!disposed&&mode==='ready',onSessionInvalid:confirmSessionInvalid});
  if(sessionControl)sessionControls=createSessionControlClient({origin,getSession,verify:verifyAccountOnce,getState:sessionClient.getState,request:fetchImpl,assertCurrent:()=>!disposed&&mode==='ready'});
  const lifecycleState=()=>mode==='ready'&&!disposed&&!chosenOperation?sessionClient.getState():Object.freeze({phase:'unavailable',account:null});
  const lifecycleRequest=send=>raw=>{if(disposed||raw.signal.aborted||raw.headers.has('authorization')&&(mode!=='ready'||chosenOperation!==null))throw failure();return send(new Request(raw,{signal:AbortSignal.any([raw.signal,lifetime.signal])}));};
  if(workshopRequest!==null)workshop=createWorkshopLifecycleClient({getSession,getAccountState:lifecycleState,request:lifecycleRequest(workshopRequest),savedScenarios,ordinaryWorkshop,
   verifiedReadToken:ordinaryWorkshop&&lifecycleCapable?verifiedWorkshopReadToken:null});
  if(staffRequest!==null)staff=createStaffModerationClient({getSession,getAccountState:lifecycleState,request:lifecycleRequest(staffRequest)});
  // Explicit separate capability; the status-only runtime never mounts writes.
  if(contentReadRequest!==null)contentReader=createConnectedContentReader({
   origin,getSession,getAccountState:lifecycleState,verifyRequest:request,distributionPolicy,ordinaryWorkshop,
   contentRequest:async raw=>{
    if(disposed||raw.signal.aborted)throw failure();
    if(raw.headers.has('authorization')&&(mode!=='ready'||chosenOperation!==null))throw failure();
    return contentReadRequest(new Request(raw,{signal:AbortSignal.any([raw.signal,lifetime.signal])}));
   }
  });
  if(contentRequest!==null)contentWriter=createContentWriterClient({
   origin,getSession,getAccountState:lifecycleState,verifyRequest:request,ordinaryWorkshop,
   writeRequest:async raw=>{
    if(disposed||mode!=='ready'||chosenOperation!==null||raw.signal.aborted)throw failure();
    const next=new Request(raw,{signal:AbortSignal.any([raw.signal,lifetime.signal])});
    return contentRequest(next);
   }
  });
 }catch{
  disposed=true;lifetime.abort();sessionClient.invalidate();
  try{subscription?.unsubscribe?.();}catch{}
  try{mfaTransport?.dispose();}catch{}mfaAdmission?.close();
  throw Error('INVALID_PLAYER_SESSION_ADAPTER');
 }
 const emailValid=v=>bounded(v,320)&&v===v.trim()&&!/[\x00-\x20\x7f]/.test(v)&&v.includes('@');
 const captchaValid=v=>bounded(v,8192)&&!/[\x00-\x20\x7f]/.test(v);


 // Remembered credentials are opt-in and never participate in authorization.
 // Before every rotation, remove the old durable token; on crash or ambiguity
 // require fresh authentication rather than replay a possibly consumed token.
 // Serialize even asynchronous vault adapters. The native execution lane must
 // independently preserve exclusive profile custody and dispatch-time checks.
 function vaultOperation(fn){const p=vaultTail.then(fn);vaultTail=p.then(()=>{},()=>{});return p;}
 async function clearStored(){
  // Called only inside the serialized vault lane. A failed operation may
  // already have changed the file; neither rejection nor false proves absence.
  vaultState='uncertain';durableCredential=null;
  if(await sessionVault.clear()!==true)return false;
  vaultState='absent';return true;
 }
 async function replaceStored(record){
  vaultState='uncertain';durableCredential=null;
  if(await sessionVault.replace(record)!==true)return false;
  vaultState='present';return true;
 }
 async function takeStored(){
  vaultState='uncertain';durableCredential=null;
  const value=await sessionVault.take();
  if(value!==null&&typeof value!=='string')throw failure();
  // A successful take attests consumption/absence under native custody.
  vaultState='absent';return value;
 }
 async function removeStored(){try{return !sessionVault||await vaultOperation(clearStored)===true;}catch{return false;}}
 function discardRemembered(){persistenceGeneration++;rememberedAccount=null;durableCredential=null;credential=null;verifiedBearer=null;return removeStored();}
 async function beforeRefresh(){
  if(!sessionVault)return true;
  if(disposed||refreshDispatched||observeSocialCancellation())return false;
  refreshDispatched=true;refreshAccepted=false;
  if(initialized&&presentationFlight)publish({activity:'refreshing'},'activity_changed');
  const mine=generation,persist=persistenceGeneration;
  const current=()=>!disposed&&!observeSocialCancellation()&&mine===generation&&persist===persistenceGeneration;
  try{return await vaultOperation(async()=>{
   if(!current())return false;
   // Always join the vault lane before wire admission. A pending or partially
   // committed replacement must settle; only confirmed absence can skip clear.
   if(vaultState!=='absent'&&!await clearStored())return false;
   return current()&&vaultState==='absent';
  });}catch{return false;}
 }
 async function saveVerified(state,accountId){
  const c=credential,mine=generation,persist=persistenceGeneration;
  const valid=()=>!!sessionVault&&!disposed&&!observeSocialCancellation()&&mode==='ready'&&state===sessionClient.getState()&&state?.phase==='verified'&&state.account?.accountId===accountId&&state.account.emailVerified===true&&state.account.profileComplete===true&&c!==null&&credential?.generation===mine&&generation===mine&&persistenceGeneration===persist&&credential.access===c.access&&credential.refresh===c.refresh&&c.access===verifiedBearer&&refreshTokenShape(c.refresh)&&!refreshDispatched;
  if(!valid())return false;
  try{return await vaultOperation(async()=>{
   if(!valid())return false;
   if(vaultState==='present'&&durableCredential?.accountId===accountId&&durableCredential.refresh===c.refresh)return true;
   if(!await replaceStored(encodeRememberedSession({accountId,refreshToken:c.refresh})))return false;
   if(!valid()){if(!await clearStored())throw failure();return false;}
   durableCredential={accountId,refresh:c.refresh};return true;
  });}catch{return false;}
 }
 const hiddenVerification=()=>mode==='restoring'||mode==='checking_link'||mode.startsWith('mfa_');
 const publicUnavailable=()=>Object.freeze({phase:'unavailable',account:null});
 async function verifyAccount(){
  if(hiddenVerification())return publicUnavailable();
  if(verificationFlight)return verificationFlight;
  const pending=verifyAccountOnce();verificationFlight=pending;
  try{return await pending;}finally{if(verificationFlight===pending)verificationFlight=null;}
 }
 async function verifyAccountOnce(){
  const persist=persistenceGeneration,mine=generation;
  const state=await sessionClient.verifyFresh();
  if(disposed||mine!==generation||persist!==persistenceGeneration||state!==sessionClient.getState())return publicUnavailable();
  if(state?.phase==='unavailable')observeUnavailable(state);
  if(initialized&&expectedAccount!==null&&state?.phase==='verified'&&state.account.accountId!==expectedAccount){mode='uncertain';invalidate();await discardRemembered();if(!disposed)terminal('unavailable');return publicUnavailable();}
  if(rememberedAccount!==null&&persist===persistenceGeneration){
   if(state?.phase==='verified'){
    if(state.account?.accountId!==rememberedAccount){mode='uncertain';invalidate();await discardRemembered();if(initialized&&!disposed)terminal('unavailable');return publicUnavailable();}
    const saved=await saveVerified(state,rememberedAccount);
    if(disposed||mine!==generation||persist!==persistenceGeneration||state!==sessionClient.getState())return publicUnavailable();
    if(!saved&&!await discardRemembered()){mode='uncertain';invalidate();if(initialized&&!disposed)terminal('unavailable');return publicUnavailable();}
   }else if(state?.phase==='session_invalid'||state?.phase==='signed_out'&&(mode==='signed_out'||observedMissingSession)){
    if(!await discardRemembered()){mode='uncertain';invalidate();if(initialized&&!disposed)terminal('unavailable');return sessionClient.getState();}
    if(initialized&&expectedAccount!==null&&mode==='ready'&&mine===generation){terminal(state.phase);return state;}
   }
  }
  if(initialized&&expectedAccount!==null&&mode==='ready'&&state===sessionClient.getState()&&['session_invalid','signed_out'].includes(state.phase)){
   const epoch=life;await discardRemembered();if(!disposed&&epoch===life)terminal(state.phase);return state;
  }
  return state===sessionClient.getState()?state:publicUnavailable();
 }
 async function rememberSession(){
  if(!sessionVault||disposed||mode!=='ready')return phase('unavailable');if(busy||chosenOperation)return phase('busy');busy=true;
  try{
   const mine=generation,persist=persistenceGeneration,state=await sessionClient.verifyFresh();
   if(disposed||mine!==generation||persist!==persistenceGeneration||state!==sessionClient.getState())return phase('unavailable');
   if(state?.phase==='unavailable'){observeUnavailable(state);return phase('unavailable');}
   if(initialized&&expectedAccount!==null&&['session_invalid','signed_out'].includes(state?.phase)){
    const epoch=life,cleared=await discardRemembered();if(!disposed&&life===epoch&&mine===generation)terminal(cleared?state.phase:'unavailable');return phase(cleared?state.phase:'storage_unavailable');
   }
   if(state?.phase==='verified'&&(rememberedAccount!==null&&state.account?.accountId!==rememberedAccount||initialized&&expectedAccount!==null&&state.account?.accountId!==expectedAccount)){mode='uncertain';invalidate();await discardRemembered();if(initialized&&!disposed)terminal('unavailable');return phase('unavailable');}
   if(state?.phase!=='verified'||!await saveVerified(state,state.account?.accountId)){if(!await discardRemembered()){mode='uncertain';invalidate();}return phase('storage_unavailable');}
   rememberedAccount=state.account.accountId;return phase('remembered');
  }catch{await discardRemembered();return phase('storage_unavailable');}finally{busy=false;}
 }
 async function forgetRememberedSession(){
  if(!sessionVault||disposed)return phase('unavailable');if(busy||chosenOperation)return phase('busy');busy=true;
  try{return phase(await discardRemembered()?'forgotten':'storage_unavailable');}finally{busy=false;}
 }
 async function restoreRememberedSession(){
  if(!sessionVault||disposed||mode!=='signed_out')return phase('unavailable');if(busy)return phase('busy');syncRecovery();if(recovery)return phase('recovery_in_progress');
  busy=true;
  let record,saved;restoreDeferred=false;
  try{saved=await vaultOperation(takeStored);if(disposed)return phase('unavailable');if(saved===null)return phase('sign_in_required');try{record=decodeRememberedSession(saved);}catch{return phase('sign_in_required');}}
  catch{busy=false;return phase('storage_unavailable');}
  finally{if(!record)busy=false;}
  lastRefresh=record.refreshToken;refreshDispatched=false;refreshAccepted=false;mode='transition';invalidate();resuming=true;resumeWire=null;
  try{
   const result=await auth.refreshSession({refresh_token:record.refreshToken});resuming=false;
   if(disposed)return phase('unavailable');
   if(resumeWire!==200||result?.error||!tokenShape(result?.data?.session?.access_token)||!refreshTokenShape(result?.data?.session?.refresh_token)){
    // Only a positively observed no-dispatch SDK rejection may preserve the
    // original record, with its original age. A timeout after admission is
    // never considered proof of no dispatch.
    if(initialized&&result?.error&&!result?.data?.session&&!refreshDispatched&&resumeWire===null){
     const epoch=generation,persist=persistenceGeneration;
     const preserved=await vaultOperation(async()=>{if(disposed||generation!==epoch||persist!==persistenceGeneration)return false;if(!await replaceStored(saved))return false;if(disposed||generation!==epoch||persist!==persistenceGeneration){await clearStored();return false;}return true;}).catch(()=>false);
     if(preserved){mode='signed_out';restoreDeferred=true;return phase('unavailable');}
    }
    if(resumeWire>=400&&resumeWire<500&&['refresh_token_not_found','refresh_token_already_used','session_not_found'].includes(result?.error?.code)&&!result?.data?.session){mode='signed_out';return phase('sign_in_required');}
    mode='revocation_unconfirmed';return phase(mode);
   }
   mode='restoring';invalidate();
   const state=await sessionClient.verifyFresh();
   if(disposed)return phase('unavailable');
   if(state?.phase==='verified'&&state.account?.accountId===record.accountId&&state.account.emailVerified===true&&state.account.profileComplete===true){
    mode='ready';
    if(await saveVerified(state,record.accountId)){rememberedAccount=record.accountId;return phase('restored');}
    if(await discardRemembered())return phase('restored_session_only');
   }
   // The returned token never authorizes a different canonical account.
   // Revoke the new local provider session; do not retry an uncertain refresh.
   mode='transition';invalidate();logoutAck=false;
   try{const out=await auth.signOut({scope:'local'});if(disposed)return phase('unavailable');mode=out&&!out.error&&logoutAck?'signed_out':'revocation_unconfirmed';}
   catch{mode='revocation_unconfirmed';}
   if(!await discardRemembered())mode='revocation_unconfirmed';
   invalidate();return phase(mode==='signed_out'?'sign_in_required':mode);
  }catch{if(!disposed){mode='revocation_unconfirmed';invalidate();}return phase('revocation_unconfirmed');}
  finally{resuming=false;busy=false;}
 }

 const recoveryTerminal=new Set(['cancelled','expired','request_unconfirmed','verification_unconfirmed','reset_unconfirmed','password_reset_sign_in_required','revocation_unconfirmed','unavailable']);
 function syncRecovery(){
  if(!recovery)return lastRecovery;
  const r=recovery.status();
  if(recoveryTerminal.has(r?.phase)){
   lastRecovery=phase(r.phase);recovery=null;
   if(r.phase==='revocation_unconfirmed'&&!disposed){mode='revocation_unconfirmed';invalidate();}
   return lastRecovery;
  }
  return phase(r?.phase??'unavailable');
 }
 // Keep the new PKCE session private until the provider and erafield agree.
 // No password, remembered session or renderer-supplied identity is used.
 async function challengeSocial(attempt,requestCode){
  if(!mfaTransport||!ordinaryWorkshop)return 'not_required';
  let flow;
  const stopped=()=>disposed||observeSocialCancellation(attempt);
  try{
   flow=createMfaChallengeFlow({auth:social.factorClient(mfaTransport),admission:mfaAdmission});
   const factors=await flow.discover();
   if(stopped())return 'cancelled';
   if(factors.phase==='not_required')return 'not_required';
   if(factors.phase!=='factor_required'||factors.factors.length!==1||typeof requestCode!=='function')return 'sign_in_denied';
   const code=await requestCode();
   if(stopped()||code===null)return 'cancelled';
   if(typeof code!=='string'||code.length!==6||!/^[0-9]{6}$/.test(code))return 'sign_in_denied';
   const challenge=await flow.start(factors.factors[0].handle);
   if(stopped()||challenge.phase!=='challenge_ready')return 'sign_in_denied';
   const upgrade=await flow.verify(code);
   if(stopped()||upgrade.phase!=='provider_verified')return 'sign_in_denied';
   mode='checking_link';invalidate();
   const state=await sessionClient.verifyFresh();
   if(stopped()||state?.phase!=='verified'||!state.account?.mfaSatisfied||!state.account.emailVerified||
    !state.account.profileComplete||!flow.acceptsUpgrade(verifiedBearer))return 'sign_in_denied';
   if(attempt?.chosen)attempt.linkState=state;
   return 'verified';
  }catch{return 'sign_in_denied';}finally{flow?.dispose();}
 }
 async function rejectSocial(attempt,reason){
  mode='transition';invalidate();
  if(attempt){attempt.stage='revoking';attempt.revocationAttempted=true;}
  let revoked=false;
  try{revoked=(await social.signOut())?.phase==='signed_out';}catch{}
  if(attempt)attempt.revocationConfirmed=revoked;
  if(disposed)return phase('unavailable');
  if(!revoked){mode='revocation_unconfirmed';return phase(mode);}
  social.dispose();social=null;mode='signed_out';return phase(reason);
 }
 async function signInSocial(providerName,attempt=null,requestCode=null){
  if(disposed||!socialFactory)return phase('unavailable');
  if(busy)return phase('busy');syncRecovery();
  if(recovery)return phase('recovery_in_progress');
  if(mode!=='signed_out')return phase(mode==='ready'?'sign_out_required':'unavailable');
  if(!['google','discord'].includes(providerName))return phase('invalid_input');
  busy=true;
  if(!await discardRemembered()||disposed){busy=false;return phase('storage_unavailable');}
  if(observeSocialCancellation(attempt)){busy=false;return phase('cancelled');}
  refreshDispatched=false;refreshAccepted=false;mode='transition';invalidate();
  try{
   social=socialFactory({beforeRefresh});
   if(!['start','getSession','signOut','cancel','dispose'].every(k=>typeof social?.[k]==='function'))throw failure();
   if(attempt)attempt.stage='provider';
   const r=await social.start(providerName);
   if(disposed)return phase('unavailable');
   if(attempt){attempt.providerPhase=r?.phase;attempt.issued=r?.phase==='signed_in_unverified';if(observeSocialCancellation(attempt))return phase(attempt.issued?'revocation_unconfirmed':r?.phase==='cancelled'||r?.phase==='denied'||r?.phase==='expired'?'cancelled':'revocation_unconfirmed');attempt.stage='linking';}
   if(r?.phase==='signed_in_unverified'){
    const proof=await challengeSocial(attempt,requestCode);
    if(disposed||observeSocialCancellation(attempt))return phase('revocation_unconfirmed');
    if(proof==='verified'){mode='ready';return phase(r.phase);}
    if(proof!=='not_required')return await rejectSocial(attempt,proof);
    mode=accountManagement?'checking_link':'ready';
    // Existing account or an explicitly admitted first-time profile response.
    // A session 401 alone never proves eligibility to create an account.
    if(accountManagement){const state=await sessionClient.verifyFresh();if(disposed||observeSocialCancellation(attempt))return phase('revocation_unconfirmed');if(state?.phase!=='verified'||state.account?.emailVerified!==true||state.account?.profileComplete!==true){const onboarding=state?.phase==='session_invalid'?await requestProfile(null,'checking_link'):null;if(disposed||observeSocialCancellation(attempt))return phase('revocation_unconfirmed');if(onboarding?.phase==='profile_required'){profilePending=true;mode='ready';return phase(r.phase);}return await rejectSocial(attempt,'social_account_not_linked');}
     if(attempt?.chosen&&state===sessionClient.getState()&&credential?.generation===generation&&credential.access===verifiedBearer)attempt.linkState=state;
    }
    mode='ready';return phase(r.phase);
   }
   if(['cancelled','denied','expired','invalid_input','unavailable'].includes(r?.phase)){
    social.dispose();social=null;mode='signed_out';return phase(r.phase);
   }
   mode='revocation_unconfirmed';return phase(mode);
  }catch{if(!disposed){mode='uncertain';try{social?.dispose();}catch{}social=null;}return phase('unavailable');}
  finally{busy=false;if(!disposed&&(!attempt?.linkState||attempt.cancelled||mode!=='ready'))invalidate();}
 }
 function fenceSocialCancellation(attempt){
  if(!attempt||disposed||attempt.committed)return false;
  if(attempt.cancelled)return true;
  attempt.cancelled=true;attempt.abort.abort();rememberNext=false;chosenContinuation=null;mode='transition';invalidate();beginLife('unavailable');
  // Queue durable cleanup immediately; native shutdown may drain/dispose before
  // the cancelled provider or profile response returns. No later write can
  // pass the generation fence. This promise is part of the existing vault lane.
  attempt.clearPromise=discardRemembered();
  const epoch=life;void attempt.clearPromise.then(ok=>{if(!disposed&&life===epoch)publish({persistence:ok?persistence():'unavailable'},'persistence_changed');});
  return true;
 }
 // Native-only synchronous observation of the exact active operation's shared
 // cancellation marker. The message announcing cancellation may be delayed
 // behind an already-dispatched response. Never treat a Promise as false.
 function observeSocialCancellation(attempt=socialAttempt){
  if(!attempt||disposed||attempt.committed)return false;
  if(attempt.cancelled)return true;
  if(attempt.cancelRequested){let requested=true;try{requested=attempt.cancelRequested()!==false;}catch{}if(requested)return fenceSocialCancellation(attempt);}
  return false;
 }
 async function cancelSocial(){
  const attempt=socialAttempt;if(disposed||!attempt||attempt.committed)return phase('unavailable');
  if(attempt.cancelled)return phase(attempt.stage==='preflight'?'cancelled':'revocation_unconfirmed');
  fenceSocialCancellation(attempt);
  if(attempt.stage==='preflight')return phase('cancelled');
  if(attempt.stage==='provider'&&social){try{const r=await social.cancel();return phase(['cancelled','denied','expired'].includes(r?.phase)?'cancelled':'revocation_unconfirmed');}catch{}}
  return phase('revocation_unconfirmed');
 }
 async function settleAbandonedSocial(attempt,result){
  if(disposed)return phase('revocation_unconfirmed');
  mode='transition';invalidate();
  let revoked=attempt.revocationConfirmed||attempt.stage==='preflight'||!attempt.issued&&['cancelled','denied','expired'].includes(attempt.providerPhase);
  // Only the existing exact adapter may revoke an issued local session.
  // The native guard may deny cleanup; that is an unconfirmed outcome.
  if(attempt.issued&&social&&!attempt.revocationAttempted){attempt.revocationAttempted=true;try{if(read)await read;if(!disposed)revoked=(await social.signOut())?.phase==='signed_out';}catch{revoked=false;}}
  if(disposed)return phase('revocation_unconfirmed');
  const cleared=await (attempt.clearPromise??discardRemembered());if(disposed)return phase('revocation_unconfirmed');
  try{social?.dispose();}catch{}social=null;
  mode=revoked&&cleared?'signed_out':'revocation_unconfirmed';invalidate();terminal(mode==='signed_out'?'signed_out':'unavailable');
  return phase(mode==='signed_out'?'cancelled':'revocation_unconfirmed');
 }
 async function recoveryAction(method,args){
  if(disposed||!recoveryFactory)return phase('unavailable');
  if(busy)return phase('busy');syncRecovery();
  if(mode!=='signed_out')return phase(mode==='ready'?'sign_out_required':'unavailable');
  if(method==='requestReset'&&recovery&&recovery.status().phase!=='idle')return phase('recovery_in_progress');
  if(method!=='requestReset'&&!recovery)return phase('unavailable');
  busy=true;if(method==='requestReset'&&(!await discardRemembered()||disposed)){busy=false;return phase('storage_unavailable');}
  try{
   if(!recovery){recovery=recoveryFactory();if(!['requestReset','verifyCode','setPassword','cancel','dispose','status'].every(k=>typeof recovery?.[k]==='function'))throw failure();}
   const r=await recovery[method](...args);
   if(disposed)return phase('unavailable');
   syncRecovery();return phase(r?.phase??'unavailable');
  }catch{if(!disposed){mode='uncertain';try{void Promise.resolve(recovery?.dispose()).catch(()=>{});}catch{}recovery=null;}return phase('unavailable');}
  finally{busy=false;if(!disposed)invalidate();}
 }
 async function cancelRecovery(){
  if(disposed||!recovery)return phase('unavailable');
  try{const r=await recovery.cancel();if(!disposed)syncRecovery();return phase(r?.phase??'unavailable');}catch{return phase('unavailable');}
 }

 // Hold the normal signed-in lifecycle behind one exclusive operation until
 // the isolated setup session has been revoked, including on timeout.
 let setupAttempt=null,setupAccountId=null;
 async function settleSetup(tx,result){
  clearTimeout(tx.timer);
  let revoked=true;
  try{if(tx.session)revoked=await tx.session.close();}catch{revoked=false;}
  if(disposed||setupAttempt!==tx)return phase('unavailable');
  setupAttempt=null;busy=false;
  mode=revoked?'signed_out':'revocation_unconfirmed';
  invalidate();
  publish({phase:revoked?'signed_out':'unavailable',activity:'idle',persistence:persistence()});
  return !revoked?phase('revocation_unconfirmed'):tx.cancelled?phase('cancelled'):result;
 }
 async function runSetup(tx,action,fallback){
  let result;
  try{result=await action();}catch{result=phase(fallback);}
  if(disposed||setupAttempt!==tx)return phase('unavailable');
  if(!tx.cancelled&&result.phase==='challenge_ready'){
   tx.timer=setTimeout(()=>{if(setupAttempt===tx)void cancelAuthenticatorSetup();},Math.max(1,result.expiresEpoch*1000-Date.now()));
   tx.timer.unref?.();
   tx.flight=null;
   return result;
  }
  if(!tx.cancelled&&fallback==='verification_unconfirmed'&&result.phase==='invalid_input'){tx.flight=null;return result;}
  return settleSetup(tx,result);
 }
 function setupStep(tx,action,fallback){
  tx.flight=Promise.resolve().then(()=>runSetup(tx,action,fallback));
  return tx.flight;
 }
 async function beginAuthenticatorSetup(email,password,captchaToken,presentSetupKey,selected=null){
  if(disposed||!initialized||initializeFlight||restoreRetryFlight||restoreDeferred)return phase('unavailable');
  if(busy||chosenOperation||socialAttempt)return phase('busy');
  syncRecovery();
  if(mode!=='signed_out'||snapshot.phase!=='signed_out'||recovery||social)return phase('sign_out_required');
  if(typeof presentSetupKey!=='function')return phase('invalid_input');
  if(selected!==null){
   if(!socialFactory||!['discord','google'].includes(selected))return phase('invalid_input');
   if(!setupAccountId)return phase('account_mismatch');
  }else if(!emailValid(email)||!bounded(password,1024)||password.includes('\0')||!captchaValid(captchaToken))return phase('invalid_input');
  const tx={session:null,flight:null,timer:null,cancelled:false};
  busy=true;mode='mfa_setup';setupAttempt=tx;
  beginLife('signed_out');invalidate();
  return setupStep(tx,async()=>{
   if(!await discardRemembered())return phase('storage_unavailable');
   if(disposed||tx.cancelled)return phase('cancelled');
   tx.session=createAuthenticatorSetupSession({origin,provider,publishableKey,createClient,fetchImpl,mfaTransportFactory,presentSetupKey,
    oauth:selected===null?null:socialFactory({beforeRefresh:async()=>false}),expectedAccountId:setupAccountId,
    assertExclusive:()=>!disposed&&setupAttempt===tx&&busy&&mode==='mfa_setup'});
   return selected===null?tx.session.start(email,password,captchaToken):tx.session.startProvider(selected);
  },'setup_unconfirmed');
 }
 async function verifyAuthenticatorSetup(code){
  const tx=setupAttempt;
  if(disposed||!tx)return phase('unavailable');
  if(tx.flight||tx.cancelled)return phase('busy');
  return setupStep(tx,()=>tx.session.verify(code),'verification_unconfirmed');
 }
 async function cancelAuthenticatorSetup(){
  const tx=setupAttempt;
  if(!tx)return phase('cancelled');
  tx.cancelled=true;
  tx.session?.cancel();
  if(!tx.flight)tx.flight=settleSetup(tx,phase('cancelled'));
  return tx.flight;
 }
 async function signIn(email,password,captchaToken,authenticator){
  if(authenticator!==undefined&&(!mfaTransport||typeof authenticator!=='string'||authenticator.length!==6||!/^[0-9]{6}$/.test(authenticator)))return phase('invalid_input');
  if(disposed)return phase('unavailable');
  if(busy)return phase('busy');syncRecovery();if(recovery)return phase('recovery_in_progress');
  if(mode!=='signed_out')return phase(mode==='ready'?'sign_out_required':'unavailable');
  if(!bounded(email,320)||email!==email.trim()||/[\x00-\x20\x7f]/.test(email)||!email.includes('@')||
     !bounded(password,1024)||password.includes('\0')||productionAccounts&&!captchaValid(captchaToken))return phase('invalid_input');
  busy=true;
  if(!await discardRemembered()||disposed){busy=false;return phase('storage_unavailable');}
  refreshDispatched=false;refreshAccepted=false;mode='transition';invalidate();
  try{
   const result=await auth.signInWithPassword({email,password,...(productionAccounts?{options:{captchaToken}}:{})});
   if(disposed)return phase('unavailable');
   if(['invalid_credentials','email_not_confirmed','captcha_failed','over_request_rate_limit'].includes(result?.error?.code)&&!result?.data?.session){
    mode='signed_out';return phase(result.error.code==='email_not_confirmed'?'email_verification_required':'sign_in_denied');
   }
   if(result?.error||!tokenShape(result?.data?.session?.access_token)){diagnostic('password',result?.error?'sdk_error':'sdk_session_shape');mode='uncertain';return phase('unavailable');}
   if(authenticator!==undefined){
    // Password sign-in only. A supplied code never falls back to AAL1.
    // Keep the entire upgrade in this exclusive transaction. The renderer
    // receives neither a factor handle nor the provider response.
    let verified=false;
    try{
     mode='mfa_pending';invalidate();
     mfaFlow=createMfaChallengeFlow({auth,admission:mfaAdmission});
     mfaInFlight=true;
     const factors=await mfaFlow.discover();
     if(disposed||factors.phase!=='factor_required'||factors.factors.length!==1)throw failure();
     const challenge=await mfaFlow.start(factors.factors[0].handle);
     if(disposed||challenge.phase!=='challenge_ready')throw failure();
     const upgrade=await mfaFlow.verify(authenticator);
     mfaInFlight=false;
     if(disposed||upgrade.phase!=='provider_verified')throw failure();
     mode='mfa_verifying';invalidate();
     const canonical=await sessionClient.verifyFresh();
     verified=!disposed&&canonical?.phase==='verified'&&canonical.account.mfaSatisfied===true
      &&canonical.account.emailVerified===true&&canonical.account.profileComplete===true;
    }catch{verified=false;}finally{clearMfa();}
    if(!verified){
     if(disposed)return phase('unavailable');
     mode='transition';invalidate();logoutAck=false;
     try{
      const revoked=await auth.signOut({scope:'local'});
      if(!disposed&&revoked&&!revoked.error&&logoutAck){mode='signed_out';return phase('sign_in_denied');}
     }catch{/* Any ambiguous revocation fences this runtime. */}
     mode='revocation_unconfirmed';return phase(mode);
    }
   }
   // Only the canonical session verifier may grant normal account access.
   mode='ready';return phase('signed_in_unverified');
  }catch{diagnostic('password','sdk_exception');if(!disposed)mode='uncertain';return phase('unavailable');}
  finally{busy=false;if(!disposed)invalidate();}
 }
 async function signUp(email,password,captchaToken){
  if(disposed||!productionAccounts)return phase('unavailable');
  if(busy)return phase('busy');syncRecovery();if(recovery)return phase('recovery_in_progress');if(mode!=='signed_out')return phase('sign_out_required');
  if(!emailValid(email)||!validNewAccountPassword(password)||!captchaValid(captchaToken))return phase('invalid_input');
  busy=true;if(!await discardRemembered()||disposed){busy=false;return phase('storage_unavailable');}
  mode='transition';invalidate();
  try{
   const r=await auth.signUp({email,password,options:{captchaToken}});
   if(disposed)return phase('unavailable');
   // Confirmation must be enabled. An unexpected session must never be
   // accepted as verified or used to create a canonical account.
   if(r?.data?.session){diagnostic('signup','unexpected_session');mode='uncertain';return phase('unavailable');}
   if(r?.error){diagnostic('signup','sdk_error');mode='signed_out';return phase('registration_request_unconfirmed');}
   mode='signed_out';return phase('check_email');
  }catch{diagnostic('signup','sdk_exception');if(!disposed)mode='uncertain';return phase('registration_request_unconfirmed');}
  finally{busy=false;if(!disposed)invalidate();}
 }
 async function verifySignupEmail(email,token,captchaToken){
  if(disposed||!productionAccounts)return phase('unavailable');
  if(busy)return phase('busy');syncRecovery();if(recovery)return phase('recovery_in_progress');if(mode!=='signed_out')return phase('sign_out_required');
  if(!emailValid(email)||typeof token!=='string'||!/^[0-9]{6,8}$/.test(token)||!captchaValid(captchaToken))return phase('invalid_input');
  busy=true;if(!await discardRemembered()||disposed){busy=false;return phase('storage_unavailable');}
  mode='transition';invalidate();
  try{
   const r=await auth.verifyOtp({email,token,type:'email',options:{captchaToken}});
   if(disposed)return phase('unavailable');
   if(r?.error||!tokenShape(r?.data?.session?.access_token)){diagnostic('verify',r?.error?'sdk_error':'sdk_session_shape');mode='uncertain';return phase('verification_unconfirmed');}
   // OTP verifies email, not the ordinary password sign-in session. Clear
   // and revoke this session before requiring a new password login.
   diagnostic('verify','sdk_session_accepted');logoutAck=false;const out=await auth.signOut({scope:'local'});
   if(disposed)return phase('unavailable');
   if(out?.error||!logoutAck){diagnostic('verify',out?.error?'logout_sdk_error':'logout_ack_missing');mode='revocation_unconfirmed';return phase('revocation_unconfirmed');}
   mode='signed_out';return phase('email_verified_sign_in_required');
  }catch{diagnostic('verify','sdk_exception');if(!disposed)mode='uncertain';return phase('verification_unconfirmed');}
  finally{busy=false;if(!disposed)invalidate();}
 }
 async function profile(username){
  if(disposed||!productionAccounts||mode!=='ready')return phase('unavailable');
  if(busy||chosenOperation)return phase('busy');
  if(username!==null&&(typeof username!=='string'||username.length<3||username.length>24||!/^[A-Za-z0-9][A-Za-z0-9_]*[A-Za-z0-9]$/.test(username)||/[^A-Za-z0-9_]/.test(username)))return phase('invalid_input');
  busy=true;
  try{return await requestProfile(username,'ready');}finally{busy=false;}
 }
 async function requestProfile(username,expectedMode,verifiedState=null){
  try{
   const before=generation,s=verifiedState===null?await getSession():await getVerifiedSession(verifiedState),mine=generation,token=s?.data?.session?.access_token;
   if(!tokenShape(token)||disposed||mode!==expectedMode||verifiedState!==null&&(before!==mine||verifiedState!==sessionClient.getState()||credential?.access!==token||verifiedBearer!==token))return phase('unavailable');
   const body=username===null?null:JSON.stringify({username});
   const url=origin+'/v1/me/profile';
   const request=new Request(url,{method:body===null?'GET':'POST',headers:{Authorization:'Bearer '+token,Accept:'application/json',...(body===null?{}:{'Content-Type':'application/json','Content-Length':String(new TextEncoder().encode(body).length)})},...(body===null?{}:{body}),cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.any([lifetime.signal,AbortSignal.timeout(10000),...(socialAttempt?[socialAttempt.abort.signal]:[])])});
   const response=await fetchImpl(request);
   if(disposed||mode!==expectedMode||generation!==mine)return phase('unavailable');
   if(!(response instanceof Response)||response.redirected||response.url&&response.url!==url||response.headers.get('cache-control')!=='no-store'||response.headers.get('content-type')?.split(';')[0]!=='application/json')return phase('unavailable');
   const reader=response.body?.getReader();if(!reader)return phase('unavailable');
   let n=0;const chunks=[];try{for(;;){const x=await reader.read();if(x.done)break;if(!(x.value instanceof Uint8Array)||n+x.value.length>4096){void reader.cancel().catch(()=>{});return phase('unavailable');}n+=x.value.length;chunks.push(x.value);}}finally{reader.releaseLock();}
   const v=strictJson(Buffer.concat(chunks),4096,'INVALID_PROFILE_RESPONSE');
   if(disposed||mode!==expectedMode||generation!==mine)return phase('unavailable');
   if(response.status===409&&['USERNAME_UNAVAILABLE','PROFILE_ALREADY_EXISTS'].includes(v?.error?.code))return phase(v.error.code.toLowerCase());
   if(response.status===401)return phase('session_invalid');
   if(response.status!==200||v?.schemaVersion!==1)return phase('unavailable');
   if(v.phase==='profile_required'&&username===null&&Object.keys(v).length===2)return phase('profile_required');
   if(v.phase==='complete'&&Object.keys(v).length===3&&typeof v.username==='string'&&/^[A-Za-z0-9][A-Za-z0-9_]*[A-Za-z0-9]$/.test(v.username)&&v.username.length<=24&&v.username.length>=3){
    if(username!==null){profilePending=false;sessionClient.invalidate();}return Object.freeze({phase:'complete',username:v.username});
   }
   return phase('unavailable');
  }catch{return phase('unavailable');}
 }
 async function manageAccount(method,args){
  if(disposed||!management||mode!=='ready')return phase('unavailable');if(busy||chosenOperation)return phase('busy');busy=true;
  try{return await management[method](...args);}finally{busy=false;}
 }
 function clearMfa(){mfaExpectedAccount=null;mfaFlow?.dispose();mfaFlow=null;mfaAdmission?.clear();mfaInFlight=false;}
 async function mfaAction(method,args){
  if(disposed||!mfaTransport||social)return phase('unavailable');if(busy||chosenOperation)return phase('busy');
  if(method==='discover'?mode!=='ready'||mfaFlow!==null:mode!=='mfa_pending'||mfaFlow===null)return phase('unavailable');
  busy=true;
  try{
   if(method==='discover'){mfaExpectedAccount=sessionClient.getState().account?.accountId??null;if(!await discardRemembered()){mode='uncertain';invalidate();return phase('storage_unavailable');}mode='mfa_pending';invalidate();if(read)await read;if(disposed)return phase('unavailable');mfaFlow=createMfaChallengeFlow({auth,admission:mfaAdmission});}
   mfaInFlight=true;const r=await mfaFlow[method](...args);mfaInFlight=false;if(disposed)return phase('unavailable');
   if(r.phase==='not_required'){clearMfa();mode='ready';invalidate();return r;}
   if(r.phase==='provider_verified'){mode='mfa_verifying';invalidate();const s=await sessionClient.verifyFresh();if(disposed)return phase('unavailable');if(s.phase==='verified'&&s.account?.mfaSatisfied===true&&s.account.emailVerified===true&&s.account.profileComplete===true&&(mfaExpectedAccount===null||s.account.accountId===mfaExpectedAccount)){clearMfa();mode='ready';invalidate();return phase('verified');}clearMfa();mode='mfa_unconfirmed';invalidate();return phase('verification_unconfirmed');}
   if(!['factor_required','challenge_ready','invalid_input','busy'].includes(r.phase)){clearMfa();mode='mfa_unconfirmed';invalidate();}
   return r;
  }catch{clearMfa();if(!disposed){mode='mfa_unconfirmed';invalidate();}return phase('verification_unconfirmed');}finally{mfaInFlight=false;busy=false;}
 }
 async function manageSessions(method,args){
  if(disposed||!sessionControls||mode!=='ready')return phase('unavailable');if(busy||chosenOperation)return phase('busy');busy=true;
  try{return await sessionControls[method](...args);}finally{busy=false;}
 }
  async function signOut(){
  if(disposed)return phase('unavailable');
  if(busy||chosenOperation||socialAttempt)return phase('busy');syncRecovery();if(recovery)return phase('recovery_in_progress');
  clearMfa();const previousMode=mode;busy=true;mode='transition';logoutAck=false;beginLife('signed_out');invalidate();
  const storageCleared=await discardRemembered();
  if(previousMode==='signed_out'||previousMode==='revocation_unconfirmed'){mode=previousMode;busy=false;invalidate();return phase(previousMode==='signed_out'&&storageCleared?'signed_out':'revocation_unconfirmed');}
  try{
   // Do not race a refresh/read against local logout. The presentation was
   // already invalidated and no new account verification can start.
   if(read)await read;
   if(disposed)return phase('unavailable');
   if(social){const result=await social.signOut();if(disposed)return phase('unavailable');if(result?.phase!=='signed_out'){mode='revocation_unconfirmed';return phase(mode);}social.dispose();social=null;mode=storageCleared?'signed_out':'revocation_unconfirmed';return phase(mode);}
   const result=await auth.signOut({scope:'local'});
   if(disposed)return phase('unavailable');
   if(!result||result.error||!logoutAck){
    // SDK local logout can clear memory before the server revoke request
    // succeeds. No retry with a missing token, no false revocation success.
    diagnostic('logout',result?.error?'sdk_error':'ack_missing');mode='revocation_unconfirmed';return phase('revocation_unconfirmed');
   }
   mode=storageCleared?'signed_out':'revocation_unconfirmed';return phase(mode);
  }catch{diagnostic('logout','sdk_exception');if(!disposed)mode='revocation_unconfirmed';return phase('revocation_unconfirmed');}
  finally{busy=false;if(!disposed)invalidate();}
 }
 function dispose(){
  if(disposed)return vaultTail;
  if(setupAttempt){clearTimeout(setupAttempt.timer);setupAttempt.session?.cancel();setupAttempt=null;}
  disposed=true;mode='uncertain';clearTimer();beginLife('unavailable');lifecycleListeners.clear();lifetime.abort();clearMfa();mfaAdmission?.close();try{mfaTransport?.dispose();}catch{}invalidate();contentWriter?.dispose();contentReader?.dispose();management?.dispose();sessionControls?.dispose();staff?.dispose();listeners.clear();
  try{social?.dispose();}catch{}social=null;try{void Promise.resolve(recovery?.dispose()).catch(()=>{});}catch{}recovery=null;
  const oldSubscription=subscription;subscription=null;auth=null;
  try{oldSubscription.unsubscribe();}catch{}
  // No implicit provider logout or network activity on process disposal.
  return vaultTail;
 }

 // Presentation is a projection of settled native evidence, never authority.
 // All scheduling lives in this admitted runtime; MAIN owns only UI/start/resume.
 const reasons=new Set(['startup','lifecycle','user_check','details','due','material_resume','reconnect']);
 function publish(changes,kind='reconciled'){
  if(!lifecycleCapable)return;
  const next={...snapshot,...changes,lifecycleGeneration:life,credentialGeneration:credGen};
  if(next.phase!=='verified'){next.account=null;next.username=null;}
  if(next.account?.emailVerified!==true||next.account?.profileComplete!==true)next.username=null;
  if(Object.keys(next).every(k=>k==='revision'||(k==='account'?JSON.stringify(next.account)===JSON.stringify(snapshot.account):next[k]===snapshot[k])))return;
  snapshot=Object.freeze({...next,revision:++revision});
  for(const listener of [...lifecycleListeners])try{listener(Object.freeze({kind,revision}));}catch{}
 }
 function persistence(){return vaultState==='uncertain'?'unavailable':vaultState==='present'&&durableCredential!==null?'remembered':rememberDefault||rememberNext?'session_only':initialized?'opted_out':'session_only';}
 function clearTimer(){if(timer!==null)clearTimeout(timer);timer=null;}
 function beginLife(p){
  life++;chosenContinuation=null;expectedAccount=null;lastAccess=null;lastRefresh=null;expiryMs=null;detailCache=null;presentationFlight=null;detailFlight=null;restoreRetryFlight=null;lastSuccess=0;retryAt=0;retryStep=0;profilePending=false;restoreDeferred=false;rememberNext=false;clearTimer();
  publish({phase:p,account:null,username:null,activity:'idle',persistence:persistence()},'account_generation_changed');
 }
 function deadline(){
  const now=Date.now();if(lastSuccess>now||retryAt>now+120000)return now;
  const normal=lastSuccess?lastSuccess+900000:now;
  // SDK getSession uses a 90s early-refresh margin. Avoid a tight loop
  // on abnormally short or unknown provider expiry.
  const exp=expiryMs===null?Infinity:Math.max(lastSuccess+60000,expiryMs-85000);
  return retryAt||Math.min(normal,exp);
 }
 function schedule(){
  clearTimer();if(!initialized||disposed||(!restoreDeferred&&mode!=='ready')||profilePending||['session_invalid','unavailable'].includes(snapshot.phase))return;
  const delay=Math.max(5000,deadline()-Date.now());
  timer=setTimeout(()=>{timer=null;void reconcilePresentation('due').catch(()=>{});},delay);timer.unref?.();
 }
 function observeUnavailable(state){
  if(!initialized||disposed||mode!=='ready'||expectedAccount===null||state!==sessionClient.getState()||state?.phase!=='unavailable')return;
  if(refreshDispatched&&!refreshAccepted){mode='revocation_unconfirmed';terminal('unavailable');return;}
  transient();schedule();
 }
 function transient(){
  detailCache=null;const waits=restoreDeferred?[60000,120000]:[5000,15000,30000,60000,120000];retryAt=Date.now()+waits[Math.min(retryStep++,waits.length-1)];
  publish({phase:'reconnecting',activity:'idle',persistence:persistence()},'reconciled');
 }
 function confirmSessionInvalid(){if(disposed||mode!=='ready')return;mode='uncertain';invalidate();const cleared=discardRemembered();if(initialized)terminal('session_invalid');const epoch=life;void cleared.then(ok=>{if(!ok&&!disposed&&epoch===life)publish({persistence:'unavailable'},'persistence_changed');});}
 function terminal(p){if(p==='session_invalid'||p==='unavailable'){if(mode==='ready')mode='uncertain';invalidate();}else if(p==='signed_out'){mode='signed_out';invalidate();}beginLife(p);publish({phase:p,persistence:persistence(),activity:'idle'},'reconciled');}
 async function reconcilePresentation(reason){if(!reasons.has(reason)||disposed)return;if(initializeFlight)return initializeFlight;if(restoreRetryFlight)return restoreRetryFlight;return reconcileInternal(reason,null);}
 async function reconcileInternal(reason,settled){
  if(!lifecycleCapable||disposed||!reasons.has(reason)||observeSocialCancellation())return;
  if(presentationFlight)return presentationFlight;
  if(restoreDeferred&&mode==='signed_out'){
   if(busy||Date.now()<deadline()){schedule();return;}
   const epoch=life;const flight=(async()=>{publish({phase:'restoring',persistence:'restoring',activity:'refreshing'});
    const result=await restoreRememberedSession();if(disposed||epoch!==life)return;
    if(restoreDeferred){transient();schedule();return;}
    if(result.phase==='restored'||result.phase==='restored_session_only')return reconcileInternal('startup',sessionClient.getState());
    if(result.phase==='sign_in_required'){publish({phase:'signed_out',persistence:persistence(),activity:'idle'});return;}
    terminal('unavailable');})();
   restoreRetryFlight=flight;try{await flight;}finally{if(restoreRetryFlight===flight)restoreRetryFlight=null;}return;
  }
  if(mode!=='ready'||profilePending||['session_invalid','unavailable'].includes(snapshot.phase)){if(mode==='signed_out')publish({phase:'signed_out',activity:'idle',persistence:persistence()});return;}
  if(busy){schedule();return;}
  if(['due','material_resume','reconnect'].includes(reason)&&Date.now()<deadline()){schedule();return;}
  const mine=life;
  const flight=(async()=>{
   publish({activity:'reconciling'},'activity_changed');
   let state=settled!==null&&settled===sessionClient.getState()&&settled.phase==='verified'&&credential?.generation===generation&&credential.access===verifiedBearer?settled:await verifyAccount();
   // An expected SDK refresh notification fences the old read. Reconcile
   // once against its new credential, without issuing a second wire refresh.
   if(!disposed&&mine===life&&mode==='ready'&&state?.phase!=='verified'&&refreshDispatched&&refreshAccepted)state=await verifyAccount();
   if(disposed||observeSocialCancellation()||mine!==life||mode!=='ready')return;
   if(state?.phase==='session_invalid'&&expectedAccount===null){
    const p=await requestProfile(null,'ready');if(disposed||observeSocialCancellation()||mine!==life||mode!=='ready')return;
    if(p.phase==='profile_required'){profilePending=true;publish({phase:'reconnecting',activity:'idle'});return;}
   }
   if(state?.phase==='session_invalid'||state?.phase==='signed_out'){await discardRemembered();if(!disposed&&mine===life)terminal(state.phase);return;}
   if(state?.phase!=='verified'||state!==sessionClient.getState()){
    if(refreshDispatched){mode='revocation_unconfirmed';invalidate();terminal('unavailable');}
    else if(snapshot.phase!=='reconnecting'||!retryAt)transient();return;
   }
   const id=state.account.accountId;
   if(expectedAccount!==null&&expectedAccount!==id){mode='uncertain';invalidate();await discardRemembered();if(!disposed&&mine===life)terminal('unavailable');return;}
   expectedAccount=id;
   let name=snapshot.phase==='verified'&&snapshot.account?.accountId===id?snapshot.username:null;
   const epoch=generation,credentialEpoch=credGen;
   if(state.account.emailVerified&&state.account.profileComplete&&name===null){
    const p=await requestProfile(null,'ready',state);
    if(disposed||observeSocialCancellation()||mine!==life||epoch!==generation||credentialEpoch!==credGen||state!==sessionClient.getState())return;
    if(p.phase==='session_invalid'){invalidate();await discardRemembered();if(!disposed&&mine===life)terminal('session_invalid');return;}
    if(p.phase==='complete')name=p.username;
    else if(p.phase==='profile_required'){profilePending=true;}
   }
   if(rememberNext&&state.account.emailVerified&&state.account.profileComplete&&rememberedAccount===null){
    rememberNext=false;
    if(await saveVerified(state,id))rememberedAccount=id;
    // Unconfirmed persistence is not proof of absence. Keep the durable
    // state uncertain; beforeRefresh will require a successful native clear.
   }
   if(disposed||observeSocialCancellation()||mine!==life||epoch!==generation||credentialEpoch!==credGen||state!==sessionClient.getState())return;
   lastSuccess=Date.now();retryAt=0;retryStep=0;
   publish({phase:'verified',account:state.account,username:name,persistence:persistence(),activity:'idle'});
  })();
  presentationFlight=flight;
  try{await flight;}catch{if(!disposed&&mine===life)transient();}
  finally{if(presentationFlight===flight){presentationFlight=null;if(!disposed&&mine===life){publish({activity:'idle'},'activity_changed');schedule();}}}
 }
 async function initializePersistence(options){
  if(!lifecycleCapable||disposed||!options||Object.keys(options).length!==1||typeof options.rememberOnFutureSignIn!=='boolean')return;
  if(initializeFlight)return initializeFlight;if(initialized)return;
  initialized=true;rememberDefault=options.rememberOnFutureSignIn;
  // Never retroactively persist an already signed-in session.
  const flight=(async()=>{
   if(mode!=='signed_out'){await reconcileInternal('startup',null);return;}
   if(!rememberDefault){const mine=life,ok=await discardRemembered();if(!disposed&&mine===life&&mode==='signed_out')publish({phase:ok?'signed_out':'unavailable',persistence:ok?'opted_out':'unavailable'});return;}
   beginLife('restoring');publish({phase:'restoring',persistence:'restoring',activity:'refreshing'},'activity_changed');
   const mine=life,result=await restoreRememberedSession();
   if(disposed||mine!==life)return;
   if(result.phase==='restored'||result.phase==='restored_session_only')await reconcileInternal('startup',sessionClient.getState());
   else if(result.phase==='sign_in_required')publish({phase:'signed_out',persistence:persistence(),activity:'idle'});
   else if(restoreDeferred){transient();schedule();}
   else terminal('unavailable');
  })();
  initializeFlight=flight;try{await flight;}finally{if(initializeFlight===flight)initializeFlight=null;}
 }
 async function readPresentationDetails(options){
  const requestedLife=life,requestedCred=credGen,fallback=()=>Object.freeze({lifecycleGeneration:requestedLife,credentialGeneration:requestedCred,detail:phase('unavailable')});
  if(!lifecycleCapable||disposed||!options||Object.keys(options).length!==1||typeof options.force!=='boolean')return fallback();
  if(detailFlight)return detailFlight;
  if(presentationFlight)await presentationFlight;
  if(detailFlight)return detailFlight;
  if(disposed||requestedLife!==life||busy||chosenOperation||mode!=='ready'||snapshot.phase!=='verified'||!snapshot.account?.profileComplete||!snapshot.account.emailVerified)return fallback();
  if(!options.force&&sessionClient.getState()?.phase==='verified'&&sessionClient.getState().account?.accountId===snapshot.account.accountId&&credential?.generation===generation&&credential.access===verifiedBearer&&detailCache?.life===life&&detailCache.accountId===snapshot.account.accountId&&Date.now()<detailCache.until)return Object.freeze({lifecycleGeneration:life,credentialGeneration:credGen,detail:detailCache.detail});
  const mine=life,id=snapshot.account.accountId;
  const flight=(async()=>{
   const value=await manageAccount('status',[]),state=sessionClient.getState();
   if(disposed||mine!==life||snapshot.phase!=='verified'||state?.phase!=='verified'||state.account?.accountId!==id||value?.phase!=='complete'){
    detailCache=null;
    // Only the authoritative session verifier or actual account-route 401
    // may declare invalidity. A local generation race/transport failure is
    // not evidence of provider revocation.
    return fallback();
   }
   detailCache={life:mine,accountId:id,until:Date.now()+900000,detail:value};
   publish({account:state.account,username:value.username,persistence:persistence()});
   return Object.freeze({lifecycleGeneration:life,credentialGeneration:credGen,detail:value});
  })();
  detailFlight=flight;try{return await flight;}finally{if(detailFlight===flight)detailFlight=null;}
 }
 function chosenResult(attempt){
  if(disposed||observeSocialCancellation(attempt)||attempt.cancelled)return phase('unavailable');
  // Terminal canonical rejection is not an accepted onboarding continuation.
  if(attempt.life!==life||mode!=='ready')return phase(snapshot.phase==='session_invalid'?'session_invalid':'unavailable');
  if(profilePending)return phase('profile_required');
  const state=sessionClient.getState();
  if(snapshot.phase!=='verified'||snapshot.lifecycleGeneration!==attempt.life||snapshot.credentialGeneration!==credGen||!snapshot.username||!lastSuccess||Date.now()<lastSuccess||Date.now()>=lastSuccess+900000||expiryMs!==null&&Date.now()>=expiryMs||state?.phase!=='verified'||state.account?.accountId!==snapshot.account?.accountId||!state.account.emailVerified||!state.account.profileComplete||credential?.generation!==generation||credential.access!==verifiedBearer||refreshDispatched)return phase('profile_unconfirmed');
  const durableCurrent=vaultState==='present'&&durableCredential?.accountId===state.account.accountId&&durableCredential.refresh===credential.refresh;
  return phase(attempt.remember&&!durableCurrent?'signed_in_session_only':'signed_in_unverified');
 }
 async function finishChosenSignIn(){
  const attempt=chosenContinuation;
  if(!lifecycleCapable||!attempt||disposed||attempt.life!==life||attempt.cancelled)return phase('unavailable');
  if(chosenOperation||busy)return phase('busy');
  chosenOperation=attempt;
  try{
   let result=chosenResult(attempt);
   if(result.phase==='profile_unconfirmed'&&mode==='ready'){await reconcileInternal('lifecycle',null);result=chosenResult(attempt);}
   if(['signed_in_unverified','signed_in_session_only'].includes(result.phase)&&chosenContinuation===attempt)chosenContinuation=null;
   return result;
  }finally{if(chosenOperation===attempt)chosenOperation=null;}
 }
 async function interactiveSignIn(fn,args,choice=null,cancelRequested=null){
  const chosen=choice!==null,isSocial=fn===signInSocial;
  if(chosen&&(!lifecycleCapable||!initialized||initializeFlight||disposed||typeof choice!=='boolean'))return phase('unavailable');
  if(cancelRequested!==null&&(!chosen||!isSocial||typeof cancelRequested!=='function'))return phase('invalid_input');
  if(cancelRequested){try{if(cancelRequested()!==false)return phase('cancelled');}catch{return phase('cancelled');}}
  if(chosenOperation||socialAttempt)return phase('busy');
  if(chosen&&(busy||mode!=='signed_out'))return phase(busy?'busy':mode==='ready'?'sign_out_required':'unavailable');
  const started=mode==='signed_out'&&!busy&&!disposed;
  if(started)setupAccountId=null;
  if(lifecycleCapable&&started){beginLife('reconnecting');publish({activity:'explicit_operation'},'activity_changed');}
  const mine=life,attempt={chosen,remember:choice,life:mine,stage:'preflight',cancelled:false,committed:false,issued:false,providerPhase:null,linkState:null,revocationAttempted:false,revocationConfirmed:false,cancelRequested,abort:new AbortController()};
  if(started&&isSocial)socialAttempt=attempt;
  if(chosen)chosenOperation=attempt;
  try{
   const result=await (isSocial?fn(args[0],started?attempt:null,args[1]):fn(args[0],args[1],args[2],args[3]));
   if(isSocial&&started&&observeSocialCancellation(attempt))return await settleAbandonedSocial(attempt,result);
   // Explicit opt-out with a failed clear is intentionally committed for a
   // later startup retry; other rejected operations retain the old default.
   if(chosen&&choice===false&&result.phase==='storage_unavailable'&&!disposed&&mine===life){rememberDefault=false;rememberNext=false;}
   if(!lifecycleCapable)return result;
   if(chosen&&(disposed||mine!==life))return phase('unavailable');
   if(!disposed&&mine===life&&started&&result.phase==='signed_in_unverified'){
    rememberNext=initialized&&(chosen?choice:rememberDefault);
    if(chosen){
     attempt.stage='settling';chosenContinuation=attempt;
     if(!profilePending)await reconcileInternal('lifecycle',attempt.linkState);
     else publish({activity:'idle'},'activity_changed');
     if(isSocial&&observeSocialCancellation(attempt))return await settleAbandonedSocial(attempt,result);
     const complete=chosenResult(attempt);
     if(isSocial&&observeSocialCancellation(attempt))return await settleAbandonedSocial(attempt,result);
     const accepted=['signed_in_unverified','signed_in_session_only','profile_required','profile_unconfirmed'].includes(complete.phase);
     attempt.committed=true;
     if(accepted){rememberDefault=choice;publish({persistence:persistence()},'persistence_changed');}
     else rememberNext=false;
     if(!['profile_required','profile_unconfirmed'].includes(complete.phase))chosenContinuation=null;
     return complete;
    }
    attempt.committed=true;
    if(initialized&&!profilePending)void reconcilePresentation('lifecycle').catch(()=>{});
    else publish({activity:'idle'},'activity_changed');
   }else if(!disposed&&mine===life&&started){if(mode==='signed_out')publish({phase:'signed_out',activity:'idle',persistence:persistence()});else terminal('unavailable');}
   return result;
  }finally{if(socialAttempt===attempt)socialAttempt=null;if(chosenOperation===attempt)chosenOperation=null;}
 }

 async function explicitRemember(){
  const r=await rememberSession();if(!disposed&&r.phase==='remembered'){rememberDefault=true;rememberNext=false;publish({persistence:'remembered'},'persistence_changed');}return r;
 }
 async function explicitForget(){
  if(!disposed&&!busy&&!chosenOperation){rememberDefault=false;rememberNext=false;restoreDeferred=false;if(mode==='signed_out')clearTimer();}
  const r=await forgetRememberedSession();if(!disposed&&r.phase==='forgotten')publish({persistence:'opted_out'},'persistence_changed');else if(!disposed&&r.phase==='storage_unavailable')publish({persistence:'unavailable'},'persistence_changed');return r;
 }
 async function explicitRestore(){
  if(!lifecycleCapable||!initialized)return restoreRememberedSession();
  if(mode!=='signed_out'||busy)return restoreRememberedSession();
  beginLife('restoring');publish({phase:'restoring',activity:'refreshing',persistence:'restoring'},'activity_changed');
  const mine=life,r=await restoreRememberedSession();
  if(!disposed&&mine===life){if(r.phase==='restored'||r.phase==='restored_session_only')await reconcileInternal('startup',sessionClient.getState());else if(r.phase==='sign_in_required')publish({phase:'signed_out',activity:'idle',persistence:persistence()});else if(restoreDeferred){transient();schedule();}else terminal('unavailable');}
  return r;
 }
 async function explicitSignOut(){
  // Pin Account -> setup to the trusted, previously verified account.
  const owner=snapshot.phase==='verified'?snapshot.account?.accountId:null;
  const r=await signOut();
  if(!disposed&&r.phase==='signed_out')setupAccountId=owner;
  if(!disposed&&r.phase!=='busy'&&r.phase!=='unavailable')publish({phase:r.phase==='signed_out'?'signed_out':'unavailable',persistence:persistence(),activity:'idle'});
  return r;
 }
 async function explicitProfile(name){
  const r=await profile(name);if(!disposed&&(r.phase==='complete'||r.phase==='profile_already_exists'&&chosenContinuation!==null)&&lifecycleCapable){profilePending=false;if(initialized)void reconcilePresentation('lifecycle').catch(()=>{});}return r;
 }
 async function explicitRename(value){
  detailCache=null;const mine=life,r=await manageAccount('rename',[value]);if(!disposed&&mine===life&&r.phase==='complete')publish({username:r.username});return r;
 }
 return Object.freeze({sessionClient:sessionVault||accountManagement?Object.freeze({getState:()=>hiddenVerification()||chosenOperation?publicUnavailable():sessionClient.getState(),verify:()=>chosenOperation?Promise.resolve(publicUnavailable()):verifyAccount(),invalidate:sessionClient.invalidate}):sessionClient,signIn:(...args)=>interactiveSignIn(signIn,args),signOut:explicitSignOut,dispose,...(sessionVault?{rememberSession:explicitRemember,restoreRememberedSession:explicitRestore,forgetRememberedSession:explicitForget}:{}),...(accountManagement?{accountStatus:()=>manageAccount('status',[]),renameAccount:explicitRename}:{}),...(mfaTransport?{discoverMfa:()=>mfaAction('discover',[]),startMfaChallenge:handle=>mfaAction('start',[handle]),verifyMfaChallenge:code=>mfaAction('verify',[code])}:{}),...(sessionControls?{listSessions:(...args)=>manageSessions('list',args),revokeSession:id=>manageSessions('revokeSession',[id]),revokeOtherSessions:()=>manageSessions('revokeOthers',[]),sessionControlAttempt:id=>manageSessions('attempt',[id])}:{}),...(socialFactory?{signInSocial:(...args)=>interactiveSignIn(signInSocial,args),cancelSocial}:{}),...(recoveryFactory?{requestRecovery:(...args)=>recoveryAction('requestReset',args),verifyRecoveryCode:(...args)=>recoveryAction('verifyCode',args),setRecoveredPassword:(...args)=>recoveryAction('setPassword',args),cancelRecovery,recoveryStatus:()=>disposed?phase('unavailable'):syncRecovery()}:{}),...(productionAccounts?{signUp,verifySignupEmail,profileStatus:()=>profile(null),completeProfile:explicitProfile}:{}),...(portableSaves?{portable,publishFlag}:{}),...(contentWriter===null?{}:{contentWriter}),...(contentReader===null?{}:{contentReader}),...(workshop?{workshopAction:v=>disposed?Promise.resolve(phase('unavailable')):workshop.action(v),workshopReviews:v=>disposed?Promise.resolve(phase('unavailable')):workshop.reviews(v),invalidateCommunityLifecycle(){workshop.invalidate();staff?.invalidate();}}:{}),...(staff?{staffModeration:v=>disposed?Promise.resolve(phase('unavailable')):staff.run(v)}:{}),
  ...(lifecycleCapable&&ordinaryWorkshop&&mfaTransport?{beginAuthenticatorSetup,verifyAuthenticatorSetup,cancelAuthenticatorSetup,
   ...(socialFactory?{beginSocialAuthenticatorSetup:(provider,present)=>beginAuthenticatorSetup(null,null,null,present,provider)}:{})}:{}),
  ...(lifecycleCapable?{signInChosen:(email,password,captcha,remember,authenticator)=>typeof remember==='boolean'?interactiveSignIn(signIn,[email,password,captcha,authenticator],remember):Promise.resolve(phase('invalid_input')),...(socialFactory?{signInSocialChosen:(provider,remember,cancelRequested=null,requestCode=null)=>typeof remember==='boolean'?interactiveSignIn(signInSocial,[provider,requestCode],remember,cancelRequested):Promise.resolve(phase('invalid_input'))}:{}),finishChosenSignIn,initializePersistence,reconcilePresentation,getLifecycleSnapshot:()=>snapshot,readPresentationDetails,subscribeLifecycleChange(listener){if(disposed||typeof listener!=="function")return ()=>{};lifecycleListeners.add(listener);return ()=>lifecycleListeners.delete(listener);}}:{}),
  subscribeSessionChange(listener){
   if(disposed||typeof listener!=='function')return ()=>{};
   listeners.add(listener);return ()=>listeners.delete(listener);
  }
 });
}
