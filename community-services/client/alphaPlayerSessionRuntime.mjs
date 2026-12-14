// Trusted desktop-process player session composition. No renderer exposure,
// ambient network, credential persistence, account enrollment or host activation.
// The owner supplies the reviewed HTTPS origin and official SDK constructor.
import {validSessionVault,refreshTokenShape,encodeRememberedSession,decodeRememberedSession} from './rememberedSessionRecord.mjs';
import {createMfaChallengeAdmission,mfaChallengeMethod} from './mfaChallengeAdmission.mjs';
import {createMfaChallengeFlow} from './mfaChallengeFlow.mjs';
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
export function createAlphaPlayerSessionRuntime({origin,publishableKey,createClient,fetchImpl,contentRequest=null,contentReadRequest=null,workshopRequest=null,staffRequest=null,savedScenarios=false,productionAccounts=false,accountManagement=false,sessionControl=false,mfaTransportFactory=null,sessionVault=null,socialFactory=null,recoveryFactory=null,diagnosticSink=null}={}){
 let endpoint;try{endpoint=new URL(origin);}catch{throw Error('INVALID_PLAYER_SESSION_CONFIGURATION');}
 if(mfaTransportFactory!==null&&(!productionAccounts||!accountManagement||typeof mfaTransportFactory!=='function'))throw Error('INVALID_LIFECYCLE_CAPABILITY');
 if(typeof sessionControl!=='boolean'||sessionControl&&(!productionAccounts||!accountManagement))throw Error('INVALID_LIFECYCLE_CAPABILITY');
 if(typeof savedScenarios!=="boolean"||savedScenarios&&workshopRequest===null||workshopRequest!==null&&(!productionAccounts||!accountManagement||typeof workshopRequest!=='function')||staffRequest!==null&&(workshopRequest===null||typeof staffRequest!=='function'))throw Error('INVALID_LIFECYCLE_CAPABILITY');
 if((diagnosticSink!==null&&typeof diagnosticSink!=='function')||endpoint.protocol!=='https:'||endpoint.origin!==origin||origin===provider||
 typeof publishableKey!=='string'||publishableKey.length>256||/[^A-Za-z0-9_-]/.test(publishableKey)||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)||
 typeof productionAccounts!=='boolean'||typeof accountManagement!=='boolean'||accountManagement&&!productionAccounts||sessionVault!==null&&(!productionAccounts||!validSessionVault(sessionVault))||socialFactory!==null&&(!productionAccounts||typeof socialFactory!=='function')||recoveryFactory!==null&&(!productionAccounts||typeof recoveryFactory!=='function')||typeof createClient!=='function'||typeof fetchImpl!=='function'||contentRequest!==null&&typeof contentRequest!=='function'||contentReadRequest!==null&&typeof contentReadRequest!=='function')throw Error('INVALID_PLAYER_SESSION_CONFIGURATION');
 const lifetime=new AbortController(),listeners=new Set();
 let rememberedAccount=null,credential=null,verifiedBearer=null,observedMissingSession=false,resuming=false,resumeWire=null;
 let mfaAdmission=null,mfaTransport=null,mfaFlow=null,mfaInFlight=false,mfaExpectedAccount=null;
 let mode='signed_out',disposed=false,busy=false,read=null,generation=0,auth,subscription,logoutAck=false,contentWriter=null,contentReader=null,management=null,sessionControls=null,workshop=null,staff=null,social=null,recovery=null,lastRecovery=phase('idle');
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
  if(op==='refresh'&&!beforeRefresh())throw failure();
  let rawResponse;try{rawResponse=await fetchImpl(request);}catch(e){diagnostic(op,'fetch_rejected');throw e;}
  let response;try{response=await boundedAuthResponse(rawResponse,request);}catch(e){diagnostic(op,'wrapper_rejected');throw e;}
  diagnostic(op,response.ok?'wrapper_accepted':'wrapper_error_accepted');
  if(resuming&&op==='refresh')resumeWire=response.status;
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
  if(!read){
   const pending=Promise.resolve().then(()=>social?social.getSession(sessionVault!==null):auth.getSession()).catch(()=>unavailable());
   read=pending;
   void pending.finally(()=>{if(read===pending)read=null;});
  }
  const result=await read;
  if(disposed||!sessionReadable()||generation!==mine||result?.error)return unavailable();
  const session=result?.data?.session;
  if(session===null){observedMissingSession=true;return absent();}observedMissingSession=false;
  if(!tokenShape(session?.access_token)||mode==='mfa_verifying'&&!mfaFlow?.acceptsUpgrade(session.access_token))return unavailable();
  if(sessionVault){credential=refreshTokenShape(session.refresh_token)?{generation:mine,access:session.access_token,refresh:session.refresh_token}:null;verifiedBearer=null;}
  // Only the existing verifier receives the access token; no refresh token,
  // SDK user, claims or raw provider result leave the trusted runtime.
  return {data:{session:{access_token:session.access_token}}};
 }
 const sessionClient=createAccountSessionClient({origin,getSession,request});
 function invalidate(){
  generation++;credential=null;verifiedBearer=null;observedMissingSession=false;sessionClient.invalidate();contentWriter?.invalidate();contentReader?.invalidate();management?.invalidate();sessionControls?.invalidate();workshop?.invalidate();staff?.invalidate();
  for(const listener of [...listeners])try{listener();}catch{/* Lifecycle observers cannot break SDK operations. */}
 }
 try{
  const sdk=createClient(provider,publishableKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,debug:false},global:{fetch:sdkFetch}});
  auth=sdk?.auth;
  if(!['getSession','signInWithPassword','signOut','onAuthStateChange',...(productionAccounts?['signUp','verifyOtp']:[]),...(sessionVault?['refreshSession']:[])].every(k=>typeof auth?.[k]==='function'))throw failure();
  subscription=auth.onAuthStateChange(event=>{
   // Never use the callback's session/user/token as identity evidence, and
   // never call back into the SDK from its synchronous lifecycle callback.
   if(disposed)return;
   if(event==='SIGNED_OUT'&&!social&&mode==='ready'){mode=discardRemembered()?'signed_out':'revocation_unconfirmed';}
   invalidate();
  })?.data?.subscription;
  if(typeof subscription?.unsubscribe!=='function')throw failure();
  if(mfaTransportFactory){
   mfaAdmission=createMfaChallengeAdmission();mfaTransport=mfaTransportFactory({publishableKey,lifecycleMode:'mfa',authorizeLifecycle:mfaAdmission.consume,diagnosticSink});
   if(typeof mfaTransport?.request!=='function'||typeof mfaTransport?.dispose!=='function'||typeof auth.getUser!=='function'||typeof auth.mfa?.challenge!=='function'||typeof auth.mfa?.verify!=='function')throw failure();
  }
  if(accountManagement)management=createAccountManagementClient({origin,getSession,verify:verifyAccount,getState:sessionClient.getState,request:fetchImpl,assertCurrent:()=>!disposed&&mode==='ready'});
  if(sessionControl)sessionControls=createSessionControlClient({origin,getSession,verify:verifyAccount,getState:sessionClient.getState,request:fetchImpl,assertCurrent:()=>!disposed&&mode==='ready'});
  const lifecycleState=()=>mode==='ready'&&!disposed?sessionClient.getState():Object.freeze({phase:'unavailable',account:null});
  const lifecycleRequest=send=>raw=>{if(disposed||raw.signal.aborted||raw.headers.has('authorization')&&mode!=='ready')throw failure();return send(new Request(raw,{signal:AbortSignal.any([raw.signal,lifetime.signal])}));};
  if(workshopRequest!==null)workshop=createWorkshopLifecycleClient({getSession,getAccountState:lifecycleState,request:lifecycleRequest(workshopRequest),savedScenarios});
  if(staffRequest!==null)staff=createStaffModerationClient({getSession,getAccountState:lifecycleState,request:lifecycleRequest(staffRequest)});
  // Explicit separate capability; the status-only runtime never mounts writes.
  if(contentReadRequest!==null)contentReader=createConnectedContentReader({
   origin,getSession,getAccountState:sessionClient.getState,verifyRequest:request,
   contentRequest:async raw=>{
    if(disposed||raw.signal.aborted)throw failure();
    if(raw.headers.has('authorization')&&mode!=='ready')throw failure();
    return contentReadRequest(new Request(raw,{signal:AbortSignal.any([raw.signal,lifetime.signal])}));
   }
  });
  if(contentRequest!==null)contentWriter=createContentWriterClient({
   origin,getSession,getAccountState:sessionClient.getState,verifyRequest:request,
   writeRequest:async raw=>{
    if(disposed||mode!=='ready'||raw.signal.aborted)throw failure();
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
 function removeStored(){try{return !sessionVault||sessionVault.clear()===true;}catch{return false;}}
 function discardRemembered(){rememberedAccount=null;credential=null;verifiedBearer=null;return removeStored();}
 function beforeRefresh(){return rememberedAccount===null||removeStored();}
 function saveVerified(state,accountId){
  if(!sessionVault||disposed||mode!=='ready'||state!==sessionClient.getState()||state?.phase!=='verified'||state.account?.accountId!==accountId||state.account.emailVerified!==true||state.account.profileComplete!==true||!credential||credential.generation!==generation||credential.access!==verifiedBearer||!refreshTokenShape(credential.refresh))return false;
  try{return sessionVault.replace(encodeRememberedSession({accountId,refreshToken:credential.refresh}))===true;}catch{return false;}
 }
 const hiddenVerification=()=>mode==='restoring'||mode==='checking_link'||mode.startsWith('mfa_');
 const publicUnavailable=()=>Object.freeze({phase:'unavailable',account:null});
 async function verifyAccount(){
  if(hiddenVerification())return publicUnavailable();
  const state=await sessionClient.verify();
  if(rememberedAccount!==null){
   if(state?.phase==='verified'){
    if(state.account?.accountId!==rememberedAccount){discardRemembered();mode='uncertain';invalidate();return publicUnavailable();}
    if(!saveVerified(state,rememberedAccount)&&!discardRemembered()){mode='uncertain';invalidate();return publicUnavailable();}
   }else if(state?.phase==='session_invalid'||state?.phase==='signed_out'&&(mode==='signed_out'||observedMissingSession)){
    if(!discardRemembered()){mode='uncertain';invalidate();return sessionClient.getState();}
   }
  }
  return state;
 }
 async function rememberSession(){
  if(!sessionVault||disposed||mode!=='ready')return phase('unavailable');if(busy)return phase('busy');busy=true;
  try{
   const state=await sessionClient.verify();
   if(rememberedAccount!==null&&state?.phase==='verified'&&state.account?.accountId!==rememberedAccount){discardRemembered();mode='uncertain';invalidate();return phase('unavailable');}
   if(state?.phase!=='verified'||!saveVerified(state,state.account?.accountId)){if(!discardRemembered()){mode='uncertain';invalidate();}return phase('storage_unavailable');}
   rememberedAccount=state.account.accountId;return phase('remembered');
  }catch{discardRemembered();return phase('storage_unavailable');}finally{busy=false;}
 }
 function forgetRememberedSession(){
  if(!sessionVault||disposed)return phase('unavailable');if(busy)return phase('busy');
  return phase(discardRemembered()?'forgotten':'storage_unavailable');
 }
 async function restoreRememberedSession(){
  if(!sessionVault||disposed||mode!=='signed_out')return phase('unavailable');if(busy)return phase('busy');syncRecovery();if(recovery)return phase('recovery_in_progress');
  busy=true;
  let record;
  try{const saved=sessionVault.take();if(saved===null)return phase('sign_in_required');try{record=decodeRememberedSession(saved);}catch{return phase('sign_in_required');}}
  catch{busy=false;return phase('storage_unavailable');}
  finally{if(!record)busy=false;}
  mode='transition';invalidate();resuming=true;resumeWire=null;
  try{
   const result=await auth.refreshSession({refresh_token:record.refreshToken});resuming=false;
   if(disposed)return phase('unavailable');
   if(resumeWire!==200||result?.error||!tokenShape(result?.data?.session?.access_token)||!refreshTokenShape(result?.data?.session?.refresh_token)){
    if(resumeWire>=400&&resumeWire<500&&['refresh_token_not_found','refresh_token_already_used','session_not_found'].includes(result?.error?.code)&&!result?.data?.session){mode='signed_out';return phase('sign_in_required');}
    mode='revocation_unconfirmed';return phase(mode);
   }
   mode='restoring';invalidate();
   const state=await sessionClient.verify();
   if(disposed)return phase('unavailable');
   if(state?.phase==='verified'&&state.account?.accountId===record.accountId&&state.account.emailVerified===true&&state.account.profileComplete===true){
    mode='ready';
    if(saveVerified(state,record.accountId)){rememberedAccount=record.accountId;return phase('restored');}
    if(discardRemembered())return phase('restored_session_only');
   }
   // The returned token never authorizes a different canonical account.
   // Revoke the new local provider session; do not retry an uncertain refresh.
   mode='transition';invalidate();logoutAck=false;
   try{const out=await auth.signOut({scope:'local'});if(disposed)return phase('unavailable');mode=out&&!out.error&&logoutAck?'signed_out':'revocation_unconfirmed';}
   catch{mode='revocation_unconfirmed';}
   if(!discardRemembered())mode='revocation_unconfirmed';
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
 async function signInSocial(providerName){
  if(disposed||!socialFactory)return phase('unavailable');
  if(busy)return phase('busy');syncRecovery();
  if(recovery)return phase('recovery_in_progress');
  if(mode!=='signed_out')return phase(mode==='ready'?'sign_out_required':'unavailable');
  if(!['google','discord'].includes(providerName))return phase('invalid_input');
  if(!discardRemembered())return phase('storage_unavailable');
  busy=true;mode='transition';invalidate();
  try{
   social=socialFactory({beforeRefresh});
   if(!['start','getSession','signOut','cancel','dispose'].every(k=>typeof social?.[k]==='function'))throw failure();
   const r=await social.start(providerName);
   if(disposed)return phase('unavailable');
   if(r?.phase==='signed_in_unverified'){
    mode=accountManagement?'checking_link':'ready';
    // Existing account or an explicitly admitted first-time profile response.
    // A session 401 alone never proves eligibility to create an account.
    if(accountManagement){const state=await sessionClient.verify();if(disposed)return phase('unavailable');if(state?.phase!=='verified'||state.account?.emailVerified!==true||state.account?.profileComplete!==true){const onboarding=state?.phase==='session_invalid'?await requestProfile(null,'checking_link'):null;if(disposed)return phase('unavailable');if(onboarding?.phase==='profile_required'){mode='ready';return phase(r.phase);}mode='transition';invalidate();const out=await social.signOut();if(disposed)return phase('unavailable');if(out?.phase!=='signed_out'){mode='revocation_unconfirmed';return phase(mode);}social.dispose();social=null;mode='signed_out';return phase('social_account_not_linked');}}
    mode='ready';return phase(r.phase);
   }
   if(['cancelled','denied','expired','invalid_input','unavailable'].includes(r?.phase)){
    social.dispose();social=null;mode='signed_out';return phase(r.phase);
   }
   mode='revocation_unconfirmed';return phase(mode);
  }catch{if(!disposed){mode='uncertain';try{social?.dispose();}catch{}social=null;}return phase('unavailable');}
  finally{busy=false;if(!disposed)invalidate();}
 }
 async function cancelSocial(){
  if(disposed||!social||!busy||mode!=='transition')return phase('unavailable');
  try{const r=await social.cancel();return phase(r?.phase??'unavailable');}catch{return phase('unavailable');}
 }
 async function recoveryAction(method,args){
  if(disposed||!recoveryFactory)return phase('unavailable');
  if(busy)return phase('busy');syncRecovery();
  if(mode!=='signed_out')return phase(mode==='ready'?'sign_out_required':'unavailable');
  if(method==='requestReset'&&recovery&&recovery.status().phase!=='idle')return phase('recovery_in_progress');
  if(method!=='requestReset'&&!recovery)return phase('unavailable');
  if(method==='requestReset'&&!discardRemembered())return phase('storage_unavailable');
  busy=true;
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

 async function signIn(email,password,captchaToken){
  if(disposed)return phase('unavailable');
  if(busy)return phase('busy');syncRecovery();if(recovery)return phase('recovery_in_progress');
  if(mode!=='signed_out')return phase(mode==='ready'?'sign_out_required':'unavailable');
  if(!bounded(email,320)||email!==email.trim()||/[\x00-\x20\x7f]/.test(email)||!email.includes('@')||
     !bounded(password,1024)||password.includes('\0')||productionAccounts&&!captchaValid(captchaToken))return phase('invalid_input');
  if(!discardRemembered())return phase('storage_unavailable');
  busy=true;mode='transition';invalidate();
  try{
   const result=await auth.signInWithPassword({email,password,...(productionAccounts?{options:{captchaToken}}:{})});
   if(disposed)return phase('unavailable');
   if(['invalid_credentials','email_not_confirmed','captcha_failed','over_request_rate_limit'].includes(result?.error?.code)&&!result?.data?.session){
    mode='signed_out';return phase(result.error.code==='email_not_confirmed'?'email_verification_required':'sign_in_denied');
   }
   if(result?.error||!tokenShape(result?.data?.session?.access_token)){diagnostic('password',result?.error?'sdk_error':'sdk_session_shape');mode='uncertain';return phase('unavailable');}
   // A successful SDK sign-in allows only a later canonical verification.
   mode='ready';return phase('signed_in_unverified');
  }catch{diagnostic('password','sdk_exception');if(!disposed)mode='uncertain';return phase('unavailable');}
  finally{busy=false;if(!disposed)invalidate();}
 }
 async function signUp(email,password,captchaToken){
  if(disposed||!productionAccounts)return phase('unavailable');
  if(busy)return phase('busy');syncRecovery();if(recovery)return phase('recovery_in_progress');if(mode!=='signed_out')return phase('sign_out_required');
  if(!emailValid(email)||!validNewAccountPassword(password)||!captchaValid(captchaToken))return phase('invalid_input');
  if(!discardRemembered())return phase('storage_unavailable');
  busy=true;mode='transition';invalidate();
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
  if(!discardRemembered())return phase('storage_unavailable');
  busy=true;mode='transition';invalidate();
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
  if(busy)return phase('busy');
  if(username!==null&&(typeof username!=='string'||username.length<3||username.length>24||!/^[A-Za-z0-9][A-Za-z0-9_]*[A-Za-z0-9]$/.test(username)||/[^A-Za-z0-9_]/.test(username)))return phase('invalid_input');
  busy=true;
  try{return await requestProfile(username,'ready');}finally{busy=false;}
 }
 async function requestProfile(username,expectedMode){
  try{
   const s=await getSession(),mine=generation,token=s?.data?.session?.access_token;
   if(!tokenShape(token)||disposed||mode!==expectedMode)return phase('unavailable');
   const body=username===null?null:JSON.stringify({username});
   const url=origin+'/v1/me/profile';
   const request=new Request(url,{method:body===null?'GET':'POST',headers:{Authorization:'Bearer '+token,Accept:'application/json',...(body===null?{}:{'Content-Type':'application/json','Content-Length':String(new TextEncoder().encode(body).length)})},...(body===null?{}:{body}),cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.any([lifetime.signal,AbortSignal.timeout(10000)])});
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
    sessionClient.invalidate();return Object.freeze({phase:'complete',username:v.username});
   }
   return phase('unavailable');
  }catch{return phase('unavailable');}
 }
 async function manageAccount(method,args){
  if(disposed||!management||mode!=='ready')return phase('unavailable');if(busy)return phase('busy');busy=true;
  try{return await management[method](...args);}finally{busy=false;}
 }
 function clearMfa(){mfaExpectedAccount=null;mfaFlow?.dispose();mfaFlow=null;mfaAdmission?.clear();mfaInFlight=false;}
 async function mfaAction(method,args){
  if(disposed||!mfaTransport||social)return phase('unavailable');if(busy)return phase('busy');
  if(method==='discover'?mode!=='ready'||mfaFlow!==null:mode!=='mfa_pending'||mfaFlow===null)return phase('unavailable');
  busy=true;
  try{
   if(method==='discover'){mfaExpectedAccount=sessionClient.getState().account?.accountId??null;if(!discardRemembered()){mode='uncertain';invalidate();return phase('storage_unavailable');}mode='mfa_pending';invalidate();if(read)await read;if(disposed)return phase('unavailable');mfaFlow=createMfaChallengeFlow({auth,admission:mfaAdmission});}
   mfaInFlight=true;const r=await mfaFlow[method](...args);mfaInFlight=false;if(disposed)return phase('unavailable');
   if(r.phase==='not_required'){clearMfa();mode='ready';invalidate();return r;}
   if(r.phase==='provider_verified'){mode='mfa_verifying';invalidate();const s=await sessionClient.verify();if(disposed)return phase('unavailable');if(s.phase==='verified'&&s.account?.mfaSatisfied===true&&s.account.emailVerified===true&&s.account.profileComplete===true&&(mfaExpectedAccount===null||s.account.accountId===mfaExpectedAccount)){clearMfa();mode='ready';invalidate();return phase('verified');}clearMfa();mode='mfa_unconfirmed';invalidate();return phase('verification_unconfirmed');}
   if(!['factor_required','challenge_ready','invalid_input','busy'].includes(r.phase)){clearMfa();mode='mfa_unconfirmed';invalidate();}
   return r;
  }catch{clearMfa();if(!disposed){mode='mfa_unconfirmed';invalidate();}return phase('verification_unconfirmed');}finally{mfaInFlight=false;busy=false;}
 }
 async function manageSessions(method,args){
  if(disposed||!sessionControls||mode!=='ready')return phase('unavailable');if(busy)return phase('busy');busy=true;
  try{return await sessionControls[method](...args);}finally{busy=false;}
 }
  async function signOut(){
  if(disposed)return phase('unavailable');
  if(busy)return phase('busy');syncRecovery();if(recovery)return phase('recovery_in_progress');
  clearMfa();const storageCleared=discardRemembered();
  if(mode==='signed_out')return phase(storageCleared?'signed_out':'revocation_unconfirmed');
  if(mode==='revocation_unconfirmed')return phase('revocation_unconfirmed');
  busy=true;mode='transition';logoutAck=false;invalidate();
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
  if(disposed)return;
  disposed=true;mode='uncertain';lifetime.abort();clearMfa();mfaAdmission?.close();try{mfaTransport?.dispose();}catch{}invalidate();contentWriter?.dispose();contentReader?.dispose();management?.dispose();sessionControls?.dispose();staff?.dispose();listeners.clear();
  try{social?.dispose();}catch{}social=null;try{void Promise.resolve(recovery?.dispose()).catch(()=>{});}catch{}recovery=null;
  const oldSubscription=subscription;subscription=null;auth=null;
  try{oldSubscription.unsubscribe();}catch{}
  // No implicit provider logout or network activity on process disposal.
 }
 return Object.freeze({sessionClient:sessionVault||accountManagement?Object.freeze({getState:()=>hiddenVerification()?publicUnavailable():sessionClient.getState(),verify:verifyAccount,invalidate:sessionClient.invalidate}):sessionClient,signIn,signOut,dispose,...(sessionVault?{rememberSession,restoreRememberedSession,forgetRememberedSession}:{}),...(accountManagement?{accountStatus:()=>manageAccount('status',[]),renameAccount:v=>manageAccount('rename',[v])}:{}),...(mfaTransport?{discoverMfa:()=>mfaAction('discover',[]),startMfaChallenge:handle=>mfaAction('start',[handle]),verifyMfaChallenge:code=>mfaAction('verify',[code])}:{}),...(sessionControls?{listSessions:(...args)=>manageSessions('list',args),revokeSession:id=>manageSessions('revokeSession',[id]),revokeOtherSessions:()=>manageSessions('revokeOthers',[]),sessionControlAttempt:id=>manageSessions('attempt',[id])}:{}),...(socialFactory?{signInSocial,cancelSocial}:{}),...(recoveryFactory?{requestRecovery:(...args)=>recoveryAction('requestReset',args),verifyRecoveryCode:(...args)=>recoveryAction('verifyCode',args),setRecoveredPassword:(...args)=>recoveryAction('setPassword',args),cancelRecovery,recoveryStatus:()=>disposed?phase('unavailable'):syncRecovery()}:{}),...(productionAccounts?{signUp,verifySignupEmail,profileStatus:()=>profile(null),completeProfile:profile}:{}),...(contentWriter===null?{}:{contentWriter}),...(contentReader===null?{}:{contentReader}),...(workshop?{workshopAction:v=>disposed?Promise.resolve(phase('unavailable')):workshop.action(v),workshopReviews:v=>disposed?Promise.resolve(phase('unavailable')):workshop.reviews(v),invalidateCommunityLifecycle(){workshop.invalidate();staff?.invalidate();}}:{}),...(staff?{staffModeration:v=>disposed?Promise.resolve(phase('unavailable')):staff.run(v)}:{}),
  subscribeSessionChange(listener){
   if(disposed||typeof listener!=='function')return ()=>{};
   listeners.add(listener);return ()=>listeners.delete(listener);
  }
 });
}
