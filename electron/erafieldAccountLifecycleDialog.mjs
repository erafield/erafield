// Production account lifecycle. All credentials, OTPs, challenges and provider
// SDK calls remain inside the isolated credential window and trusted main.
import {randomUUID} from "node:crypto";
import {fileURLToPath} from "node:url";
const channel="erafield:account-lifecycle-dialog:action";
const accountDocument=channel=>new URL(channel==="beta"?"./erafieldAccountLifecycleBeta.html":"./erafieldAccountLifecycle.html",import.meta.url).href;
const preload=fileURLToPath(new URL("./erafieldAccountLifecyclePreload.cjs",import.meta.url));
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const email=v=>typeof v==="string"&&Buffer.byteLength(v,"utf8")<=320&&v.includes("@")&&v===v.trim()&&!/[\x00-\x20\x7f]/.test(v);
const password=v=>typeof v==="string"&&v.length>0&&Buffer.byteLength(v,"utf8")<=1024&&!v.includes("\0");
const otp=v=>typeof v==="string"&&v.length===8&&/^[0-9]{8}$/.test(v);
const name=v=>typeof v==="string"&&v.length>=3&&v.length<=24&&/^[A-Za-z0-9][A-Za-z0-9_]*[A-Za-z0-9]$/.test(v);
const phaseOnly=v=>exact(v,["phase"])&&typeof v.phase==="string"?v.phase:"unavailable";
const phase=p=>Object.freeze({phase:p});
const navigation=new Set(["sign_in","sign_up","verify_signup","recover_request"]);
const setupCode=v=>typeof v==="string"&&v.length===6&&/^[0-9]{6}$/.test(v);
function validSetup(v){
 if(!exact(v,["phase","expiresEpoch","qr"])||v.phase!=="challenge_ready"||!Number.isSafeInteger(v.expiresEpoch))return false;
 const {qr,expiresEpoch}=v,now=Math.floor(Date.now()/1000);
 return expiresEpoch>now&&expiresEpoch<=now+300&&Array.isArray(qr)&&qr.length>=21&&qr.length<=177&&qr.length%4===1&&
  Object.keys(qr).length===qr.length&&Array.from(qr).every(row=>typeof row==="string"&&row.length===qr.length&&!/[^01]/.test(row));
}
const setupFailures=new Set(["existing_factor_requires_review","profile_required","email_verification_required","setup_unconfirmed","verification_unconfirmed","challenge_expired","sign_out_required","storage_unavailable"]);
const recoveryTerminal=new Set(["cancelled","expired","request_unconfirmed","verification_unconfirmed","reset_unconfirmed","password_reset_sign_in_required","revocation_unconfirmed","unavailable"]);
const uncertain=new Set(["verification_unconfirmed","reset_unconfirmed","revocation_unconfirmed","unavailable","outcome_unknown"]);
export function createAccountLifecycleActions({runtime,acquireChallenge,validateNewPassword,socialProviders=[],recoveryEnabled=false,authenticatorSetupEnabled=false,setupMethods=[],onCodeRequired=null,onComplete=()=>{}}={}){
 if(!["signIn","signUp","verifySignupEmail","profileStatus","completeProfile","signOut"].every(k=>typeof runtime?.[k]==="function")||
 typeof runtime?.sessionClient?.verify!=="function"||typeof acquireChallenge!=="function"||typeof validateNewPassword!=="function"||typeof onComplete!=="function"||
 !Array.isArray(socialProviders)||socialProviders.length>2||new Set(socialProviders).size!==socialProviders.length||socialProviders.some(p=>!["google","discord"].includes(p))||
 socialProviders.length&&![runtime.signInSocial,runtime.cancelSocial].every(f=>typeof f==="function")||typeof recoveryEnabled!=="boolean"||
 recoveryEnabled&&!["requestRecovery","verifyRecoveryCode","setRecoveredPassword","cancelRecovery","recoveryStatus"].every(k=>typeof runtime[k]==="function"))throw Error("Invalid production account dialog composition.");
 const providers=Object.freeze([...socialProviders]),rememberEnabled=typeof runtime.rememberSession==="function";
 const chosenEnabled=rememberEnabled&&typeof runtime.signInChosen==="function"&&typeof runtime.finishChosenSignIn==="function"&&(!providers.length||typeof runtime.signInSocialChosen==="function");
 if(typeof authenticatorSetupEnabled!=="boolean"||authenticatorSetupEnabled&&(!chosenEnabled||
  !["beginAuthenticatorSetup","verifyAuthenticatorSetup","cancelAuthenticatorSetup"].every(k=>typeof runtime[k]==="function")))throw Error("Invalid authenticator setup composition.");
 let keepSignedIn=false,rememberKnown=true,chosenPending=false,socialCancellationRequested=false,socialTerminal=null,fencedOutcome=null;
 const signInArgs=(args,keys)=>rememberEnabled?exact(args,[...keys,"remember"])&&typeof args.remember==="boolean":exact(args,keys);
 let screen="sign_in",pending=null,closed=false,initialized=false,challengeAbort=null,recoveryActive=false,socialActive=false,closePromise=null;
 const result=p=>Object.freeze({phase:p,screen});
 const fence=p=>{screen="fenced";fencedOutcome=["revocation_unconfirmed","outcome_unknown"].includes(p)?p:null;return result(p);};
 function finish(outcome){screen="finished";onComplete(phase(outcome));return result(outcome);}
 function chosenResult(p){
  if(["signed_in_unverified","signed_in_session_only"].includes(p)){chosenPending=false;return finish(p);}
  if(p==="profile_required"||p==="profile_unconfirmed"){chosenPending=true;screen=p==="profile_required"?"profile":"profile_check";return result(p);}
  if(p==="busy")return result(p);
  return fence(p==="revocation_unconfirmed"||p==="outcome_unknown"?p:"unavailable");
 }
 async function finishChosen({fallback=false}={}){
  const p=phaseOnly(await runtime.finishChosenSignIn());if(closed)return result("outcome_unknown");
  if(p==="unavailable"&&fallback&&!chosenPending)return checkProfile();
  return chosenResult(p);
 }
 async function complete(){
  let outcome="signed_in_unverified";
  // Persist only after this window has completed a new, verified sign-in
  // with the visible device preference explicitly submitted by its own frame.
  if(rememberEnabled&&keepSignedIn){
   keepSignedIn=false;
   try{if(phaseOnly(await runtime.rememberSession())!=="remembered")outcome="signed_in_session_only";}catch{outcome="signed_in_session_only";}
   if(closed)return result("outcome_unknown");
  }
  return finish(outcome);
 }
 async function checkProfile({initial=false}={}){
  const v=await runtime.profileStatus();
  if(closed)return result("outcome_unknown");
  if(exact(v,["phase"])&&v.phase==="profile_required"){screen="profile";return result("profile_required");}
  if(exact(v,["phase","username"])&&v.phase==="complete"&&name(v.username)){
   const state=await runtime.sessionClient.verify();
   if(closed)return result("outcome_unknown");
   if(state?.phase==="verified"&&state.account?.emailVerified===true&&state.account?.profileComplete===true)return complete();
   screen="profile_check";return result("profile_unconfirmed");
  }
  if(initial){screen="sign_in";return result("ready");}
  screen="profile_check";return result("profile_unconfirmed");
 }
 async function challenge(fn){
  const ac=new AbortController();challengeAbort=ac;
  let token=null;
  try{
   const r=await acquireChallenge(ac.signal);
   if(closed||ac.signal.aborted)return result("challenge_cancelled");
   if(!exact(r,["phase","token"])||r.phase!=="solved"||typeof r.token!=="string"||!r.token.length||Buffer.byteLength(r.token,"utf8")>8192||/[\x00-\x20\x7f]/.test(r.token))return result(r?.phase==="expired"?"challenge_expired":r?.phase==="cancelled"?"challenge_cancelled":"challenge_unavailable");
   token=r.token;challengeAbort=null;
   return await fn(token);
  }finally{token=null;if(challengeAbort===ac)challengeAbort=null;}
 }
 async function recoveryResult(v){
  const p=phaseOnly(v);
  if(p==="check_email"){screen="recover_code";recoveryActive=true;}
  else if(p==="verification_denied"){screen="recover_code";recoveryActive=true;}
  else if(p==="recovery_ready"){screen="recover_password";recoveryActive=true;}
  else if(recoveryTerminal.has(p)){
   recoveryActive=false;
   if(uncertain.has(p))return fence(p);
   screen="sign_in";
  }else if(!["invalid_input","busy","recovery_in_progress"].includes(p))return fence("unavailable");
  return result(p);
 }
 // Bind browser confirmation to Account -> setup. A signed-out user
 // must first choose their account in the normal sign-in screen.
 let linked=Object.freeze(authenticatorSetupEnabled?setupMethods.filter(p=>p==="email"||
  providers.includes(p)&&typeof runtime.beginSocialAuthenticatorSetup==="function"):[]);
 let resolveCode=null;
 function requestCode(){
  if(closed||!socialActive||socialCancellationRequested||resolveCode||typeof onCodeRequired!=="function")return null;
  return new Promise(resolve=>{
   resolveCode=value=>{resolveCode=null;resolve(value);};
   try{onCodeRequired();}catch{resolveCode(null);}
  });
 }
 // The QR goes directly to its requesting frame, never into account status.
 let setupActive=false,setupUntil=0,setupTimer=null,setupExpiry=null;
 function clearSetup(){
  clearTimeout(setupTimer);setupTimer=null;setupActive=false;setupUntil=0;
 }
 async function cancelSetup(){
  clearSetup();
  try{return phaseOnly(await runtime.cancelAuthenticatorSetup())==="cancelled";}
  catch{return false;}
 }
 async function stopSetup(reason){
  if(!await cancelSetup())return fence("outcome_unknown");
  screen="sign_in";return result(reason);
 }
 async function beginSetup(args,social=false){
  if(social?(!exact(args,["provider"])||!providers.includes(args.provider)||!linked.includes(args.provider)):
    (!linked.includes("email")||!exact(args,["email","password"])||!email(args.email)||!password(args.password)))return result("invalid_input");
  const start=async captcha=>{
   setupActive=true;
   const reply=social?await runtime.beginSocialAuthenticatorSetup(args.provider):await runtime.beginAuthenticatorSetup(args.email,args.password,captcha);
   if(closed)return result("outcome_unknown");
   if(validSetup(reply)){
    screen="setup_verify";setupUntil=reply.expiresEpoch;
    // The host expires the temporary session even if the page timer is suspended.
    setupTimer=setTimeout(()=>{
     if(!closed&&setupActive&&!pending)setupExpiry=dispatch("cancel_setup",{});
    },setupUntil*1000-Date.now());
    setupTimer.unref?.();
    return Object.freeze({...result("challenge_ready"),expiresEpoch:setupUntil,qr:reply.qr});
   }
   const p=phaseOnly(reply);
   if(p==="unavailable"||p==="outcome_unknown")return stopSetup("setup_unconfirmed");
   clearSetup();
   if(["invalid_input","busy","sign_in_denied"].includes(p))return result(p);
   if(social&&["cancelled","denied","expired","account_mismatch"].includes(p))return result(p);
   if(setupFailures.has(p)){screen="sign_in";return result(p);}
   return fence(p==="revocation_unconfirmed"?p:"unavailable");
  };
  return social?start(null):challenge(start);
 }
 async function verifySetup(args){
  if(Date.now()>=setupUntil*1000)return stopSetup("setup_expired");
  if(!exact(args,["code"])||!setupCode(args.code))return result("invalid_input");
  const p=phaseOnly(await runtime.verifyAuthenticatorSetup(args.code));
  if(closed)return result("outcome_unknown");
  if(["invalid_input","busy","unavailable","outcome_unknown"].includes(p))return stopSetup("setup_unconfirmed");
  clearSetup();
  if(p==="revocation_unconfirmed")return fence(p);
  if(p==="verified")linked=Object.freeze([]);
  screen="sign_in";
  return result(p==="verified"?"authenticator_added":p==="challenge_expired"?"setup_expired":"setup_unconfirmed");
 }
 async function work(action,args){
  if(action==="init"&&exact(args,[])&&!initialized){
   initialized=true;const r=await checkProfile({initial:true});
   let rememberDefault;
   if(rememberEnabled&&typeof runtime.getRememberPreference==="function"){let p;try{p=await runtime.getRememberPreference();}catch{}rememberKnown=(p?.phase==="known"||p?.phase==="missing")&&typeof p.remember==="boolean";rememberDefault=rememberKnown?p.remember:null;}
   if(linked.length&&rememberKnown&&r.screen==="sign_in"&&r.phase==="ready")screen="setup_start";
   return Object.freeze({...r,screen,providers,recoveryEnabled,...(authenticatorSetupEnabled&&rememberKnown?{authenticatorSetupEnabled:true,setupMethods:linked}:{}),...(rememberEnabled?{rememberedSession:true,...(rememberDefault!==undefined?{rememberDefault}:{})}:{})});
  }
  if(!initialized)return result("unavailable");
  if(linked.length&&rememberKnown&&action==="open_setup"&&screen==="sign_in"&&exact(args,[])){
   screen="setup_start";return result("ready");
  }
  if(authenticatorSetupEnabled&&screen==="setup_start"){
   if(action==="setup_social")return beginSetup(args,true);
   if(action==="setup_start")return beginSetup(args);
   if(action==="cancel_setup"&&exact(args,[])){screen="sign_in";return result("ready");}
  }
  if(authenticatorSetupEnabled&&screen==="setup_verify"&&setupActive){
   if(action==="setup_verify")return verifySetup(args);
   if(action==="cancel_setup"&&exact(args,[]))return stopSetup(Date.now()>=setupUntil*1000?"setup_expired":"setup_cancelled");
  }
  if(!rememberKnown&&(action==="sign_in"||action==="social"))return result("unavailable");
  if(action==="navigate"&&exact(args,["screen"])&&navigation.has(args.screen)&&navigation.has(screen)&&(!recoveryActive)&&!(args.screen==="recover_request"&&!recoveryEnabled)){
   screen=args.screen;return result("ready");
  }
  if(action==="profile_check"&&exact(args,[])&&["profile_check","sign_in"].includes(screen))return chosenEnabled&&screen==="profile_check"?finishChosen({fallback:true}):checkProfile({initial:screen==="sign_in"});
  if(action==="sign_in"&&screen==="sign_in"&&(signInArgs(args,["email","password"])||chosenEnabled&&signInArgs(args,["email","password","authenticator"])&&typeof args.authenticator==="string"&&args.authenticator.length===6&&/^[0-9]{6}$/.test(args.authenticator))){
   if(!email(args.email)||!password(args.password))return result("invalid_input");
   return challenge(async captcha=>{
    const p=phaseOnly(await (chosenEnabled?runtime.signInChosen(args.email,args.password,captcha,args.remember,...(args.authenticator?[args.authenticator]:[])):runtime.signIn(args.email,args.password,captcha)));
    if(closed)return result("outcome_unknown");
    if(chosenEnabled&&["signed_in_unverified","signed_in_session_only","profile_required","profile_unconfirmed"].includes(p))return chosenResult(p);
    if(p==="signed_in_unverified"){keepSignedIn=rememberEnabled&&args.remember===true;return checkProfile();}
    if(p==="sign_out_required")return checkProfile();
    if(p==="email_verification_required"){screen="verify_signup";return result(p);}
    if(p==="sign_in_denied"||p==="invalid_input"||p==="busy")return result(p);
    return fence(["recovery_in_progress","outcome_unknown","revocation_unconfirmed"].includes(p)?p:"unavailable");
   });
  }
  if(action==="sign_up"&&screen==="sign_up"&&exact(args,["email","password"])){
   if(!email(args.email)||!validateNewPassword(args.password))return result("invalid_input");
   return challenge(async captcha=>{
    const p=phaseOnly(await runtime.signUp(args.email,args.password,captcha));
    if(closed)return result("outcome_unknown");
    if(p==="check_email"||p==="registration_request_unconfirmed"){screen="verify_signup";return result(p);}
    if(p==="sign_out_required")return checkProfile();
    if(["invalid_input","busy"].includes(p))return result(p);
    return fence("unavailable");
   });
  }
  if(action==="verify_signup"&&screen==="verify_signup"&&exact(args,["email","code"])){
   if(!email(args.email)||!otp(args.code))return result("invalid_input");
   return challenge(async captcha=>{
    const p=phaseOnly(await runtime.verifySignupEmail(args.email,args.code,captcha));
    if(closed)return result("outcome_unknown");
    if(p==="email_verified_sign_in_required"){screen="sign_in";return result(p);}
    if(p==="sign_out_required")return checkProfile();
    if(["invalid_input","busy"].includes(p))return result(p);
    return fence(uncertain.has(p)?p:"unavailable");
   });
  }
  if(action==="social"&&screen==="sign_in"&&signInArgs(args,["provider"])&&providers.includes(args.provider)){
   socialActive=true;socialCancellationRequested=false;socialTerminal=null;
   try{
    const p=phaseOnly(await (chosenEnabled?runtime.signInSocialChosen(args.provider,args.remember,...(authenticatorSetupEnabled?[requestCode]:[])):runtime.signInSocial(args.provider)));
    if(chosenEnabled)socialTerminal=p;
    if(closed)return result("outcome_unknown");
    if(chosenEnabled&&socialCancellationRequested){if(["cancelled","denied","expired"].includes(p))return result(p);return fence(p==="revocation_unconfirmed"?p:"outcome_unknown");}
    if(chosenEnabled&&["signed_in_unverified","signed_in_session_only","profile_required","profile_unconfirmed"].includes(p))return chosenResult(p);
    if(p==="signed_in_unverified"){keepSignedIn=rememberEnabled&&args.remember===true;return checkProfile();}
    if(p==="sign_out_required")return checkProfile();
    if(["sign_in_denied","cancelled","denied","expired","invalid_input","busy","unavailable"].includes(p))return result(p);
    return fence(["revocation_unconfirmed","outcome_unknown"].includes(p)?p:"unavailable");
   }finally{resolveCode?.(null);socialActive=false;}
  }
  if(action==="recover_request"&&screen==="recover_request"&&recoveryEnabled&&exact(args,["email"])){
   if(!email(args.email))return result("invalid_input");
   return challenge(async captcha=>{recoveryActive=true;const r=await runtime.requestRecovery(args.email,captcha);return closed?result("outcome_unknown"):recoveryResult(r);});
  }
  if(action==="recover_code"&&screen==="recover_code"&&recoveryEnabled&&recoveryActive&&exact(args,["code"])){
   if(!otp(args.code))return result("invalid_input");
   return challenge(async captcha=>{const r=await runtime.verifyRecoveryCode(args.code,captcha);return closed?result("outcome_unknown"):recoveryResult(r);});
  }
  if(action==="recover_password"&&screen==="recover_password"&&recoveryEnabled&&recoveryActive&&exact(args,["password"])){
   if(!validateNewPassword(args.password))return result("invalid_input");
   const r=await runtime.setRecoveredPassword(args.password);return closed?result("outcome_unknown"):recoveryResult(r);
  }
  if(action==="cancel_recovery"&&recoveryEnabled&&recoveryActive&&exact(args,[]))return recoveryResult(await runtime.cancelRecovery());
  if(action==="complete_profile"&&screen==="profile"&&exact(args,["username"])){
   if(!name(args.username))return result("invalid_input");
   const r=await runtime.completeProfile(args.username);
   if(closed)return result("outcome_unknown");
   if(exact(r,["phase","username"])&&r.phase==="complete"&&name(r.username)||phaseOnly(r)==="profile_already_exists")return chosenEnabled?finishChosen({fallback:true}):checkProfile();
   const p=phaseOnly(r);
   if(["username_unavailable","invalid_input","busy"].includes(p))return result(p);
   screen="profile_check";return result("profile_unconfirmed");
  }
  if(action==="sign_out"&&["profile","profile_check","fenced"].includes(screen)&&exact(args,[])&&!recoveryActive){
   const p=phaseOnly(await runtime.signOut());
   if(closed)return result("outcome_unknown");
   if(p==="signed_out"){keepSignedIn=false;chosenPending=false;socialTerminal=null;socialCancellationRequested=false;fencedOutcome=null;screen="sign_in";return result(p);}
   return fence(p==="revocation_unconfirmed"?p:"unavailable");
  }
  return result("invalid_input");
 }
 async function dispatch(action,args){
  if(closed||typeof action!=="string"||!args||typeof args!=="object"||Array.isArray(args))return result("unavailable");
  if(action==="social_code"){
   if(!socialActive||!resolveCode||!exact(args,["code"])||!setupCode(args.code))return result("invalid_input");
   resolveCode(args.code);return result("ready");
  }
  if(action==="cancel_operation"&&exact(args,[])){
   if(setupActive&&screen==="setup_start"){await runtime.cancelAuthenticatorSetup();return result("cancel_requested");}
   resolveCode?.(null);
   if(challengeAbort){challengeAbort.abort();return result("cancel_requested");}
   if(socialActive){socialCancellationRequested=true;try{const p=phaseOnly(await runtime.cancelSocial());if(chosenEnabled&&p==="revocation_unconfirmed")return result(p);}catch{if(chosenEnabled)return result("outcome_unknown");}return result("cancel_requested");}
   if(recoveryActive){try{await runtime.cancelRecovery();}catch{}return result("cancel_requested");}
   return result("busy");
  }
  // The host timer may beat the page timer or a last-second submit.
  // Both should see the same cancellation, even while sign-out is in flight.
  if(setupExpiry&&(action==="cancel_setup"&&exact(args,[])||action==="setup_verify"&&exact(args,["code"])&&setupCode(args.code)))return setupExpiry;
  if(pending)return result("busy");
  setupExpiry=null;
  if(["sign_in","sign_up","verify_signup","recover_request","navigate","sign_out"].includes(action)){socialCancellationRequested=false;socialTerminal=null;}
  const p=Promise.resolve().then(()=>closed?result("unavailable"):work(action,args)).catch(()=>setupActive?stopSetup("setup_unconfirmed"):fence("unavailable")).finally(()=>{if(pending===p)pending=null;});
  pending=p;return p;
 }
 function close({drain=true}={}){
  if(closePromise)return closePromise;closed=true;challengeAbort?.abort();resolveCode?.(null);
  closePromise=Promise.resolve().then(async()=>{
   let ok=true;
   if(drain){
    try{if(socialActive){socialCancellationRequested=true;const r=await runtime.cancelSocial();if(!["cancelled","denied","expired"].includes(r?.phase))ok=false;}}catch{ok=false;}
    try{if(recoveryActive){const r=await runtime.cancelRecovery();if(!["cancelled","expired","password_reset_sign_in_required"].includes(r?.phase))ok=false;}}catch{ok=false;}
   }
   if(setupActive&&pending&&screen==="setup_start"&&!await cancelSetup())ok=false;
   if(pending)await pending;
   if(setupActive&&!await cancelSetup())ok=false;
   return ok;
  });
  return closePromise;
 }
 return Object.freeze({dispatch,close,isPending:()=>pending!==null,closeOutcome:()=>fencedOutcome??(chosenEnabled&&socialCancellationRequested?(["cancelled","denied","expired"].includes(socialTerminal)?"cancelled":socialTerminal==="revocation_unconfirmed"?"revocation_unconfirmed":"outcome_unknown"):null)});
}
export function createNativeAccountLifecycleDialog({BrowserWindow,ipcMain,session,parent,runtime,challenge,validateNewPassword,socialProviders=[],recoveryEnabled=false,authenticatorSetupEnabled=false,brandChannel="stable",icon}={}){
 if(brandChannel!=="stable"&&brandChannel!=="beta")throw Error("Invalid account dialog brand.");
 const documentUrl=accountDocument(brandChannel);
 if(typeof BrowserWindow!=="function"||typeof ipcMain?.handle!=="function"||typeof ipcMain?.removeHandler!=="function"||typeof session?.fromPartition!=="function"||typeof parent?.isDestroyed!=="function"||typeof challenge?.acquire!=="function")throw Error("Invalid production account dialog.");
 const isolated=session.fromPartition("erafield-account-lifecycle-"+randomUUID(),{cache:false});
 isolated.webRequest.onBeforeRequest((d,reply)=>reply({cancel:d.url!==documentUrl||d.method!=="GET"||d.resourceType!=="mainFrame"}));
 isolated.setPermissionRequestHandler((_wc,_permission,reply)=>reply(false));isolated.setPermissionCheckHandler(()=>false);
 isolated.on("will-download",event=>event.preventDefault());
 let active=null,disposed=false;
 const setupMethods=Object.freeze(authenticatorSetupEnabled?["email",
  ...(typeof runtime.beginSocialAuthenticatorSetup==="function"?socialProviders:[])]:[]);
 function open(preset,linked=[]){
  if(disposed||parent.isDestroyed())return Promise.resolve(phase("unavailable"));
  if(active)return Promise.resolve(phase("busy"));
  return new Promise(resolve=>{
   let win,registered=false,finished=false,final=phase("cancelled"),actions;
   const state={close(){try{win?.destroy();}catch{}finish();}};active=state;
   function finish(){
    if(finished)return;finished=true;
    if(registered){ipcMain.removeHandler(channel);registered=false;}parent.removeListener?.("closed",state.close);
    const pending=actions?.isPending()===true;
    const cleanup=actions?.close({drain:!disposed});
    void Promise.resolve(cleanup).then(ok=>{if(active===state)active=null;const settled=actions?.closeOutcome();resolve(["signed_in_unverified","signed_in_session_only"].includes(final.phase)?final:settled?phase(settled):pending||ok===false?phase("outcome_unknown"):final);},()=>{if(active===state)active=null;resolve(phase("outcome_unknown"));});
   }
   const closeWith=v=>{final=v;state.close();};
   const valid=event=>{try{return !disposed&&!finished&&win&&!win.isDestroyed()&&event?.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&event.senderFrame.url===documentUrl;}catch{return false;}};
   try{
    actions=createAccountLifecycleActions({runtime,acquireChallenge:signal=>challenge.acquire({parent:win,signal}),validateNewPassword,socialProviders,recoveryEnabled,authenticatorSetupEnabled,setupMethods:preset==="staff_setup"?linked:[],
     onCodeRequired:()=>{
      if(finished||win.isDestroyed()||win.webContents.mainFrame.url!==documentUrl)throw Error("Account window closed");
      win.webContents.send(channel+":social-code");win.focus();
     },onComplete:v=>{final=v;queueMicrotask(()=>state.close());}});
    win=new BrowserWindow({parent,modal:false,title:brandChannel==="beta"?"erafield Beta | Account":"erafield | Account",...(icon?{icon}:{}),width:520,height:730,minWidth:380,minHeight:420,resizable:true,show:false,autoHideMenuBar:true,backgroundColor:"#101D20",
     webPreferences:{session:isolated,preload,nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,webviewTag:false,spellcheck:false,devTools:false}});
    if(authenticatorSetupEnabled)win.setContentProtection?.(true);
    win.webContents.setWindowOpenHandler(()=>({action:"deny"}));
    for(const n of ["will-navigate","will-redirect","will-attach-webview"])win.webContents.on(n,e=>e.preventDefault());
    win.webContents.once("render-process-gone",()=>closeWith(phase("unavailable")));win.once("closed",finish);parent.once("closed",state.close);
    ipcMain.handle(channel,async(event,...args)=>{
     const unavailable=Object.freeze({phase:"unavailable",screen:"fenced"});
     if(!valid(event)||args.length!==2)return unavailable;
     const reply=await actions.dispatch(args[0],args[1]);
     return reply?.phase==="challenge_ready"&&!valid(event)?unavailable:reply;
    });registered=true;
    Promise.resolve(win.loadURL(documentUrl)).then(()=>{if(!finished&&!win.isDestroyed())win.show();},()=>closeWith(phase("unavailable")));
   }catch{closeWith(phase("unavailable"));}
  });
 }
 return Object.freeze({open,setupMethods,dispose(){if(disposed)return;disposed=true;challenge.dispose();active?.close();}});
}
