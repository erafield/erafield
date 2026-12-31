// No contextBridge, network, storage, SDK, callback URL or token in the
// credential page. Only the exact native window can invoke lifecycle actions.
const {ipcRenderer}=require("electron");
const channel="erafield:account-lifecycle-dialog:action";
if(process.isMainFrame)document.addEventListener("DOMContentLoaded",()=>{
 const $=id=>document.getElementById(id);
 const form=$("account-form"),email=$("email"),password=$("password"),code=$("code"),username=$("username"),status=$("status"),submit=$("submit");
 let screen="sign_in",busy=false,ready=false,providers=[],recoveryEnabled=false,rememberEnabled=false,rememberKnown=true;
 const remember=$("remember-session"),authenticator=$("authenticator");
 const screens={
  sign_in:["Sign in","Sign in to your erafield account.","Sign in",["email","password"]],
  sign_up:["Create an account","Register with your email address. You will need to verify it before signing in.","Create account",["email","password"]],
  verify_signup:["Verify your email","Enter the 8-digit code sent to your email address. After verification, sign in with your password.","Verify email",["email","code"]],
  recover_request:["Recover your account","Enter your email address. If it is eligible for recovery, you may receive a code.","Request recovery",["email"]],
  recover_code:["Enter recovery code","Enter the 8-digit recovery code if you received one.","Verify code",["code"]],
  recover_password:["Choose a new password","Set a new password. Recovery must finish before signing in again.","Reset password",["password"]],
  profile:["Complete your account","Choose your public username to create your canonical erafield account.","Complete account",["username"]],
  profile_check:["Check your account","A session was returned, but account completion is not confirmed. Check again or sign out.","",[]],
  fenced:["Account access unavailable","The last operation could not be confirmed. Do not retry until account status is resolved.","",[]],
  finished:["Account acknowledged","Returning to erafield for account verification.","",[]]
 };
 const messages={
  ready:"",invalid_input:"Check the fields and password requirements.",busy:"An account operation is already in progress.",challenge_cancelled:"Security check cancelled.",challenge_expired:"Security check expired. Start a new check.",challenge_unavailable:"Security check is unavailable. No account request was sent.",cancel_requested:"Cancellation requested. Checking the outcome...",sign_in_denied:"Sign-in denied. Check your email, password and authenticator code.",email_verification_required:"Verify your email before signing in.",check_email:"If eligible, check your inbox for the email code. Delivery is not confirmed.",registration_request_unconfirmed:"Registration request could not be confirmed. If you receive a code, verify your email.",email_verified_sign_in_required:"Email verified. Sign in with your password.",profile_required:"Choose a username to finish your account.",profile_unconfirmed:"Canonical account status could not be confirmed.",username_unavailable:"That username is unavailable. Choose another.",verification_denied:"Code verification denied. Check the code or cancel recovery.",recovery_ready:"Code verified. Choose a new password.",password_reset_sign_in_required:"Password reset acknowledged. Sign in with your new password.",request_unconfirmed:"Recovery request could not be confirmed.",verification_unconfirmed:"Verification could not be confirmed.",reset_unconfirmed:"Password reset could not be confirmed.",revocation_unconfirmed:"Session revocation could not be confirmed. Account access is fenced.",unavailable:"Account operation unavailable.",outcome_unknown:"The operation could not be confirmed.",cancelled:"Operation cancelled.",denied:"Browser sign-in was denied.",expired:"Operation expired.",signed_out:"Signed out.",recovery_in_progress:"Finish or cancel recovery first.",signed_in_unverified:"Sign-in acknowledged.",signed_in_session_only:"Signed in for this session. Remembered storage was not confirmed."
 };
 const fields={email,password,code,username};
 // Presentation only; sandboxed preload cannot import the trusted ESM policy.
 // Keep these checks in parity with validNewAccountPassword (regression tested).
 const symbols="!@#$%^&*()_+-=[]{};'\\:\"|<>?,./`~";
 function drawPasswordRequirements(){
  const show=["sign_up","recover_password"].includes(screen);$("password-help").hidden=!show;
  if(show)password.setAttribute("aria-describedby","password-help");else password.removeAttribute("aria-describedby");
  const value=show?password.value:"";
  const checks={length:[...value].length>=8,upper:/[A-Z]/.test(value),lower:/[a-z]/.test(value),digit:/[0-9]/.test(value),symbol:[...value].some(c=>symbols.includes(c)),encoding:value.length>0&&value.isWellFormed()&&!value.includes("\0")&&new TextEncoder().encode(value).byteLength<=72};
  const count=Object.values(checks).filter(Boolean).length,meter=$("password-meter");
  meter.dataset.tone=count===6?"complete":count>=3?"partial":count>0?"low":"empty";
  meter.setAttribute("aria-valuenow",String(count));
  meter.setAttribute("aria-valuetext",count+" of 6 requirements met");
  $("password-count").textContent=count===6?"Requirements met":count+" / 6";
  document.querySelectorAll("[data-password-segment]").forEach((el,i)=>{el.dataset.filled=String(i<count);});
  for(const el of document.querySelectorAll("[data-password-rule]")){
   const met=checks[el.dataset.rule]===true;el.dataset.met=String(met);
   el.querySelector(".rule-state").textContent=met?"Met":"Not met";
  }
 }
 password.addEventListener("input",drawPasswordRequirements);

 function draw(next,focus=false){
  if(!Object.hasOwn(screens,next))next="fenced";const changed=screen!==next;screen=next;
  const [title,description,label,shown]=screens[screen];$("heading").textContent=title;$("description").textContent=description;
  for(const [key,input] of Object.entries(fields)){const visible=shown.includes(key);$(key+"-field").hidden=!visible;input.disabled=busy||!visible;input.required=visible;if(!visible&&key!=="email")input.value="";}
  if(changed)password.value="";
  const showAuthenticator=screen==="sign_in"&&rememberEnabled;
  $("authenticator-field").hidden=!showAuthenticator;authenticator.disabled=busy||!showAuthenticator;
  if(!showAuthenticator)authenticator.value="";
  drawPasswordRequirements();
  form.hidden=!shown.length;submit.textContent=label;submit.disabled=busy||!ready||screen==="sign_in"&&!rememberKnown;
  $("remember-session-field").hidden=screen!=="sign_in"||!rememberEnabled;remember.disabled=busy||!ready||!rememberEnabled||!rememberKnown;
  $("social").hidden=screen!=="sign_in"||providers.length===0;
  for(const b of document.querySelectorAll("[data-provider]")){b.hidden=!providers.includes(b.dataset.provider);b.disabled=busy||!ready||!rememberKnown;}
  const nav=["sign_in","sign_up","verify_signup","recover_request"].includes(screen);
  $("navigation").hidden=!nav;
  for(const b of document.querySelectorAll("[data-screen]")){b.hidden=!nav||b.dataset.screen===screen||b.dataset.screen==="recover_request"&&!recoveryEnabled;b.disabled=busy||!ready;}
  const progress=$("account-progress");if(progress)progress.hidden=!busy;
  $("cancel-operation").hidden=!busy;
  $("cancel-recovery").hidden=!["recover_code","recover_password"].includes(screen);$("cancel-recovery").disabled=busy;
  $("profile-check").hidden=screen!=="profile_check";$("profile-check").disabled=busy;
  $("sign-out").hidden=!["profile","profile_check","fenced"].includes(screen);$("sign-out").disabled=busy;
  if(focus&&changed&&shown.length&&!busy)fields[shown[0]].focus();
 }
 async function call(action,args={},pendingText="Working..."){
  if(busy)return;busy=true;draw(screen);status.textContent=pendingText;
  try{
   const r=await ipcRenderer.invoke(channel,action,args);
   if(action==="init"){providers=Array.isArray(r?.providers)?r.providers.filter(p=>["google","discord"].includes(p)):[];recoveryEnabled=r?.recoveryEnabled===true;rememberEnabled=r?.rememberedSession===true;rememberKnown=!rememberEnabled||!Object.hasOwn(r,"rememberDefault")||typeof r.rememberDefault==="boolean";if(typeof r?.rememberDefault==="boolean")remember.checked=r.rememberDefault;ready=true;}
   if(!r||!Object.hasOwn(screens,r.screen)){screen="fenced";status.textContent=messages.unavailable;return;}
   const next=r.screen;status.textContent=next==="sign_in"&&!rememberKnown?"Remembered-session preference unavailable. Close and reopen this window to retry. Local play remains available.":messages[r.phase]??messages.unavailable;busy=false;draw(next,true);
  }catch{screen="fenced";status.textContent=messages.outcome_unknown;}
  finally{for(const k of Object.keys(args))args[k]=null;password.value="";code.value="";busy=false;draw(screen);}
 }
 form.addEventListener("submit",event=>{
  event.preventDefault();if(busy||!ready||screen==="sign_in"&&!rememberKnown)return;
  const args={};
  if(["sign_in","sign_up","verify_signup","recover_request"].includes(screen))args.email=email.value;
  if(["sign_in","sign_up","recover_password"].includes(screen))args.password=password.value;
  if(["verify_signup","recover_code"].includes(screen))args.code=code.value;
  if(screen==="profile")args.username=username.value;
  if(screen==="sign_in"&&rememberEnabled){args.remember=remember.checked===true;if(authenticator.value)args.authenticator=authenticator.value;}
  authenticator.value="";
  password.value="";code.value="";
  void call(screen==="profile"?"complete_profile":screen,args,["sign_in","sign_up","verify_signup","recover_request","recover_code"].includes(screen)?"Complete the security check when prompted...":screen==="recover_password"?"Updating your password...":screen==="profile"?"Creating your account...":"Checking your account...");
 });
 for(const b of document.querySelectorAll("[data-screen]"))b.addEventListener("click",()=>void call("navigate",{screen:b.dataset.screen},""));
 for(const b of document.querySelectorAll("[data-provider]"))b.addEventListener("click",()=>void call("social",{provider:b.dataset.provider,...(rememberEnabled?{remember:remember.checked===true}:{})},"Continue in your system browser. Return here when finished."));
 $("cancel-operation").addEventListener("click",async()=>{if(!busy)return;try{const r=await ipcRenderer.invoke(channel,"cancel_operation",{});if(busy)status.textContent=messages[r?.phase]??messages.outcome_unknown;}catch{if(busy)status.textContent=messages.outcome_unknown;}});
 $("cancel-recovery").addEventListener("click",()=>void call("cancel_recovery"));
 $("profile-check").addEventListener("click",()=>void call("profile_check"));
 $("sign-out").addEventListener("click",()=>void call("sign_out"));
 window.addEventListener("pagehide",()=>{authenticator.value="";for(const f of Object.values(fields))f.value="";drawPasswordRequirements();},{once:true});
 draw(screen);void call("init",{},"Checking account status...");
},{once:true});