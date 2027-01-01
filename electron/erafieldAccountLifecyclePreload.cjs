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
  setup_start:["Set up authenticator","Confirm your account with your erafield email and password. Have your authenticator app ready.","Show QR code",["email","password"]],
  setup_verify:["Scan the QR code","Add an account in your authenticator app, scan the code, then enter the six digits it shows.","Verify and finish",[]],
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
 const setupMessages={
  authenticator_added:"Authenticator verified. Sign in again with your usual method and a fresh six-digit code from your app.",
  existing_factor_requires_review:"An authenticator is already active or pending. Use your existing code to sign in. If you never finished setup, contact support.",
  setup_cancelled:"Setup cancelled. If you scanned the code, keep the entry. An unfinished setup may still be pending.",
  setup_expired:"Setup timed out. If you scanned the code, keep the entry. Check your account before trying again.",
  setup_unconfirmed:"Setup could not be confirmed. If you scanned the code, keep the entry and try signing in with a fresh code. Otherwise contact support.",
  email_verification_required:"Verify your email before setting up an authenticator.",
  sign_out_required:"Sign out before setting up an authenticator.",
  profile_required:"Sign in and finish creating your profile first.",
  storage_unavailable:"Could not start a private session. Close this window and try again."
 };
 let setupMethods=[],waitingForCode=false,socialPending=false;
 let setupEnabled=false,setupTimer=null;
 const setupCode=$("setup-code"),setupCanvas=$("setup-qr"),feedback=$("setup-feedback");
 function eraseSetup(){
  if(setupTimer!==null)clearInterval(setupTimer);
  setupTimer=null;setupCode.value="";setupCanvas.width=setupCanvas.height=1;$("setup-time").textContent="";
 }
 function showSetup(rows,expires){
  eraseSetup();
  // Draw only the trusted binary matrix with a four-module quiet zone.
  const unit=Math.max(2,Math.floor(248/(rows.length+8)));
  setupCanvas.width=setupCanvas.height=(rows.length+8)*unit;
  const g=setupCanvas.getContext("2d");
  g.fillStyle="#fff";g.fillRect(0,0,setupCanvas.width,setupCanvas.height);g.fillStyle="#000";
  for(let y=0;y<rows.length;y++)for(let x=0;x<rows.length;x++){
   if(rows[y][x]==="1")g.fillRect((x+4)*unit,(y+4)*unit,unit,unit);
  }
  function tick(){
   const left=Math.max(0,expires-Math.floor(Date.now()/1000));
   $("setup-time").textContent="Time left "+Math.floor(left/60)+":"+String(left%60).padStart(2,"0");
   if(!left){
    eraseSetup();
    if(screen==="setup_verify"&&!busy)void call("cancel_setup",{},"Closing setup...",true);
   }
  }
  setupTimer=setInterval(tick,500);queueMicrotask(tick);
 }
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
  const [title,description,label,shown]=screens[screen];
  const pairing=screen==="setup_start",hidePassword=pairing&&!setupMethods.includes("email");
  const choices=pairing?providers.filter(p=>setupMethods.includes(p)):providers;
  const providerFirst=pairing&&choices.length>0;
  $("heading").textContent=title;
  $("description").textContent=providerFirst
   ?"Confirm your account using a linked sign-in method. Have your authenticator app ready."
   :description;
  for(const [key,input] of Object.entries(fields)){const visible=!hidePassword&&shown.includes(key);$(key+"-field").hidden=!visible;input.disabled=busy||!visible;input.required=visible;if(!visible&&(key!=="email"||hidePassword))input.value="";}
  if(changed)password.value="";
  $("authenticator-field").firstChild.textContent="Authenticator code (if enabled)";
  const showAuthenticator=screen==="sign_in"&&rememberEnabled;
  $("authenticator-field").hidden=!showAuthenticator;authenticator.disabled=busy||!showAuthenticator;
  if(!showAuthenticator)authenticator.value="";
  drawPasswordRequirements();
  const scan=screen==="setup_verify",setup=screen==="setup_start"||scan;
  if(!scan)eraseSetup();
  $("account-foot").hidden=!ready||setup;
  $("setup-panel").hidden=!scan;
  setupCode.disabled=busy||!scan;setupCode.required=scan;
  $("open-setup").hidden=screen!=="sign_in"||!setupEnabled||!rememberKnown;
  $("open-setup").textContent=setupMethods.length?"Set up authenticator":"How to set up 2FA";
  $("open-setup").disabled=busy||!ready;
  $("cancel-setup").hidden=!setup;$("cancel-setup").disabled=busy;
  $("cancel-setup").textContent=scan?"Cancel setup":"Back to sign in";
  form.hidden=!ready||!shown.length&&!scan;submit.textContent=label;submit.hidden=hidePassword;
  submit.disabled=hidePassword||busy||!ready||screen==="sign_in"&&!rememberKnown;
  $("remember-session-field").hidden=screen!=="sign_in"||!rememberEnabled;remember.disabled=busy||!ready||!rememberEnabled||!rememberKnown;
  const social=$("social");
  social.hidden=!providerFirst&&(screen!=="sign_in"||providers.length===0);
  if(changed&&(pairing||screen==="sign_in")){
   const divider=social.querySelector(".divider");
   divider.hidden=hidePassword;
   if(providerFirst){
    form.before(social);social.append(divider);divider.textContent="or use your erafield password";
   }else{
    $("remember-session-field").after(social);social.prepend(divider);divider.textContent="or continue with";
   }
  }
  for(const b of document.querySelectorAll("[data-provider]")){b.hidden=!choices.includes(b.dataset.provider);b.disabled=b.hidden||busy||!ready||!rememberKnown;}
  const nav=["sign_in","sign_up","verify_signup","recover_request"].includes(screen);
  $("navigation").hidden=!ready||!nav;
  for(const b of document.querySelectorAll("[data-screen]")){b.hidden=!nav||b.dataset.screen===screen||b.dataset.screen==="recover_request"&&!recoveryEnabled;b.disabled=busy||!ready;}
  const progress=$("account-progress");if(progress)progress.hidden=!busy;
  $("cancel-operation").hidden=!busy||scan;
  $("cancel-recovery").hidden=!["recover_code","recover_password"].includes(screen);$("cancel-recovery").disabled=busy;
  $("profile-check").hidden=screen!=="profile_check";$("profile-check").disabled=busy;
  $("sign-out").hidden=!["profile","profile_check","fenced"].includes(screen);$("sign-out").disabled=busy;
  if(focus&&changed&&!busy){
   if(scan)setupCode.focus();
   else if(providerFirst)social.querySelector("[data-provider]:not([hidden])")?.focus();
   else if(shown.length)fields[shown[0]].focus();
  }
 }
 async function call(action,args={},pendingText="Working...",expired=false){
  if(busy)return;busy=true;feedback.hidden=true;feedback.textContent="";
  socialPending=action==="social";
  if(socialPending||action==="setup_social"){authenticator.value="";password.value="";}
  if(screen==="setup_verify")eraseSetup();
  draw(screen);status.textContent=pendingText;
  try{
   const r=await ipcRenderer.invoke(channel,action,args);
   if(action==="init"){
    setupEnabled=r?.authenticatorSetupEnabled===true;
    providers=Array.isArray(r?.providers)?r.providers.filter(p=>["google","discord"].includes(p)):[];
    setupMethods=setupEnabled&&Array.isArray(r.setupMethods)?r.setupMethods.filter(p=>p==="email"||providers.includes(p)):[];
    recoveryEnabled=r?.recoveryEnabled===true;rememberEnabled=r?.rememberedSession===true;
    rememberKnown=!rememberEnabled||!Object.hasOwn(r,"rememberDefault")||typeof r.rememberDefault==="boolean";
    if(typeof r?.rememberDefault==="boolean")remember.checked=r.rememberDefault;
    ready=true;
   }
   if(!r||!Object.hasOwn(screens,r.screen)){screen="fenced";status.textContent=messages.unavailable;return;}
   const next=r.screen;
   if(r.phase==="authenticator_added")setupMethods=[];
   const fromSetup=action==="setup_social"||action==="setup_start"||action==="setup_verify"||action==="cancel_setup";
   if(next==="setup_verify"&&r.phase==="challenge_ready"&&(action==="setup_start"||action==="setup_social")&&setupEnabled){
    showSetup(r.qr,r.expiresEpoch);
   }
   const note=fromSetup&&next==="sign_in"?setupMessages[expired?"setup_expired":r.phase]:null;
   if(note){feedback.textContent=note;feedback.hidden=false;}
   status.textContent=note||r.phase==="challenge_ready"?"":next==="sign_in"&&!rememberKnown?"Remembered-session preference unavailable. Close and reopen this window to retry. Local play remains available.":fromSetup&&r.phase==="sign_in_denied"?"Check your email and password.":messages[r.phase]??messages.unavailable;
   if(r.phase==="account_mismatch")status.textContent="That sign-in did not match your erafield account. Choose the same account in your browser and try again.";
   if(action==="setup_social"&&r.phase==="sign_in_denied")status.textContent="Could not confirm your browser sign-in. Please try again.";
   if(action==="social"&&r.phase==="sign_in_denied")status.textContent="Could not verify the authenticator code. Sign in again with a fresh code.";
   busy=false;draw(next,true);
  }catch{screen="fenced";status.textContent=messages.outcome_unknown;}
  finally{socialPending=false;waitingForCode=false;authenticator.value="";for(const k of Object.keys(args))args[k]=null;password.value="";code.value="";busy=false;draw(screen);}
 }
 form.addEventListener("submit",event=>{
  event.preventDefault();
  if(waitingForCode&&socialPending&&busy){
   const value=authenticator.value;
   if(!/^[0-9]{6}$/.test(value))return;
   waitingForCode=false;authenticator.value="";draw(screen);status.textContent="Verifying your code...";
   void ipcRenderer.invoke(channel,"social_code",{code:value}).catch(()=>{status.textContent=messages.outcome_unknown;});
   return;
  }
  if(busy||!ready||screen==="sign_in"&&!rememberKnown||screen==="setup_start"&&!setupMethods.includes("email"))return;
  const args={};
  if(screen==="setup_verify"){
   if(/^[0-9]{6}$/.test(setupCode.value))void call("setup_verify",{code:setupCode.value},"Verifying your code...");
   return;
  }
  if(["sign_in","sign_up","verify_signup","recover_request","setup_start"].includes(screen))args.email=email.value;
  if(["sign_in","sign_up","recover_password","setup_start"].includes(screen))args.password=password.value;
  if(["verify_signup","recover_code"].includes(screen))args.code=code.value;
  if(screen==="profile")args.username=username.value;
  if(screen==="sign_in"&&rememberEnabled){args.remember=remember.checked===true;if(authenticator.value)args.authenticator=authenticator.value;}
  authenticator.value="";
  password.value="";code.value="";
  void call(screen==="profile"?"complete_profile":screen,args,["sign_in","sign_up","verify_signup","recover_request","recover_code","setup_start"].includes(screen)?"Complete the security check when prompted...":screen==="recover_password"?"Updating your password...":screen==="profile"?"Creating your account...":"Checking your account...");
 });
 for(const b of document.querySelectorAll("[data-screen]"))b.addEventListener("click",()=>void call("navigate",{screen:b.dataset.screen},""));
 ipcRenderer.on(channel+":social-code",()=>{
  if(!busy||!socialPending||screen!=="sign_in"||waitingForCode)return;
  waitingForCode=true;
  $("heading").textContent="Two-factor authentication";
  $("description").textContent="Enter a fresh six-digit code from your authenticator app to finish signing in.";
  for(const key of Object.keys(fields))$(key+"-field").hidden=true;
  $("remember-session-field").hidden=$("social").hidden=$("open-setup").hidden=true;
  $("authenticator-field").firstChild.textContent="Authenticator code";
  $("navigation").hidden=$("account-foot").hidden=true;
  $("authenticator-field").hidden=false;
  authenticator.disabled=false;authenticator.value="";submit.disabled=false;submit.textContent="Verify and sign in";
  const progress=$("account-progress");if(progress)progress.hidden=true;
  status.textContent="";authenticator.focus();
 });
 for(const b of document.querySelectorAll("[data-provider]"))b.addEventListener("click",()=>{
  const provider=b.dataset.provider;
  void (screen==="setup_start"?call("setup_social",{provider},"Confirm your account in your system browser."):
   call("social",{provider,...(rememberEnabled?{remember:remember.checked===true}:{})},"Continue in your system browser. Return here when finished."));
 });
 $("cancel-operation").addEventListener("click",async()=>{if(!busy)return;try{const r=await ipcRenderer.invoke(channel,"cancel_operation",{});if(busy)status.textContent=messages[r?.phase]??messages.outcome_unknown;}catch{if(busy)status.textContent=messages.outcome_unknown;}});
 $("open-setup").addEventListener("click",()=>{
  if(setupMethods.length)void call("open_setup",{},"");
  else status.textContent="Sign in first, then open Account and choose Set up authenticator.";
 });
 $("cancel-setup").addEventListener("click",()=>void call("cancel_setup",{},"Closing setup..."));
 $("cancel-recovery").addEventListener("click",()=>void call("cancel_recovery"));
 $("profile-check").addEventListener("click",()=>void call("profile_check"));
 $("sign-out").addEventListener("click",()=>void call("sign_out"));
 window.addEventListener("pagehide",()=>{eraseSetup();feedback.textContent="";authenticator.value="";for(const f of Object.values(fields))f.value="";drawPasswordRequirements();},{once:true});
 draw(screen);void call("init",{},"Checking account status...");
},{once:true});
