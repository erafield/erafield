import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {EventEmitter} from "node:events";
import {tmpdir} from "node:os";
import {createAccountLifecycleActions,createNativeAccountLifecycleDialog} from "./erafieldAccountLifecycleDialog.mjs";
import {CHALLENGE_URL,CHALLENGE_CSP,allowsChallengeRequest,acceptsChallengeDocument} from "./erafieldAccountChallenge.mjs";
import {validConnectedSocialURL,readConnectedAdmission} from "./erafieldConnectedDesktopEntry.mjs";
import {createConnectedRequestClassifier} from "./erafieldConnectedMainGuard.mjs";
const phase=phase=>({phase}),key="sb_publishable_test",auth="dojiwnpjggufhpimpzmz.supabase.co",api="api.erafield.net",bearer="Bearer aaa.bbb.ccc";
const options=(host,method,headers)=>({method,agent:false,family:4,autoSelectFamily:false,servername:host,rejectUnauthorized:true,minVersion:"TLSv1.2",maxHeaderSize:16384,lookup(){},signal:new AbortController().signal,headers:{accept:"application/json","accept-encoding":"identity","cache-control":"no-store",...headers}});
const aheaders={apikey:key,authorization:"Bearer "+key,"content-type":"application/json;charset=UTF-8","x-supabase-api-version":"2024-01-01","x-client-info":"supabase-js/2.120.0; runtime=node; runtime-version="+process.versions.node+(process.versions.electron?"; framework=electron; framework-version="+process.versions.electron:""),"content-length":"123"};
const classifiers=(flags={})=>createConnectedRequestClassifier({mode:"account-only",publishableKey:key,...flags});
const req=(classify,host,route,method,headers)=>classify(new URL("https://"+host+route),options(host,method,headers),true);
test("exact native request admission for declared lifecycle only",()=>{
 const old=classifiers(),reg=classifiers({productionAccounts:true}),full=classifiers({productionAccounts:true,recoveryEnabled:true,socialEnabled:true});
 for(const route of ["/auth/v1/signup","/auth/v1/verify"]){assert.equal(req(old,auth,route,"POST",aheaders),"deny");assert.equal(req(reg,auth,route,"POST",aheaders),"community-auth");}
 for(const route of ["/auth/v1/recover","/auth/v1/token?grant_type=pkce"]){assert.equal(req(reg,auth,route,"POST",aheaders),"deny");assert.equal(req(full,auth,route,"POST",aheaders),"community-auth");}
 assert.equal(req(full,auth,"/auth/v1/user","PUT",{...aheaders,authorization:bearer}),"community-auth");
 assert.equal(req(full,auth,"/auth/v1/user","PUT",aheaders),"deny");
 assert.equal(req(reg,auth,"/auth/v1/user","PUT",{...aheaders,authorization:bearer}),"deny");
 for(const [route,method] of [["/auth/v1/user","POST"],["/auth/v1/verify?extra=1","POST"],["/auth/v1/admin/users","GET"],["/auth/v1/recover","PUT"]])assert.equal(req(full,auth,route,method,aheaders),"deny");
 assert.equal(req(old,api,"/v1/me/profile","GET",{authorization:bearer}),"deny");
 assert.equal(req(full,api,"/v1/me/profile","GET",{authorization:bearer}),"community-profile");
 assert.equal(req(full,api,"/v1/me/profile","POST",{authorization:bearer,"content-type":"application/json","content-length":"30"}),"community-profile");
 for(const len of ["0","4097","01"])assert.equal(req(full,api,"/v1/me/profile","POST",{authorization:bearer,"content-type":"application/json","content-length":len}),"deny");
 assert.equal(req(full,api,"/v1/me/profile?x=1","GET",{authorization:bearer}),"deny");
 assert.throws(()=>classifiers({socialEnabled:true}));
});
test("challenge document and vendor path are separate from account authority",()=>{
 assert.ok(allowsChallengeRequest({url:CHALLENGE_URL,resourceType:"mainFrame",method:"GET"}));
 assert.ok(allowsChallengeRequest({url:"https://challenges.cloudflare.com/turnstile/v0/api.js",resourceType:"script",method:"GET"}));
 assert.ok(allowsChallengeRequest({url:"https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/g/flow",resourceType:"xhr",method:"POST"}));
 for(const [url,resourceType,method] of [[CHALLENGE_URL+"?a=1","mainFrame","GET"],[CHALLENGE_URL,"xhr","GET"],[CHALLENGE_URL,"mainFrame","POST"],["https://"+api+"/v1/me/profile","xhr","GET"],["https://challenges.cloudflare.com/elsewhere","script","GET"],["https://challenges.cloudflare.com/turnstile/v0/api.js","xhr","POST"],["https://challenges.cloudflare.com/turnstile/v0/api.js","mainFrame","GET"]])assert.equal(allowsChallengeRequest({url,resourceType,method}),false);
 const h={"Content-Type":["text/html; charset=utf-8"],"Cache-Control":["no-store"],"Content-Security-Policy":[CHALLENGE_CSP]};
 const base={url:CHALLENGE_URL,resourceType:"mainFrame",statusCode:200,responseHeaders:h};
 assert.ok(acceptsChallengeDocument(base));
 assert.equal(acceptsChallengeDocument({...base,statusCode:302}),false);
 for(const headers of [{...h,"Set-Cookie":["secret=1"]},{...h,"Content-Security-Policy":["default-src *"]},{...h,"Cache-Control":["public"]}])assert.equal(acceptsChallengeDocument({...base,responseHeaders:headers}),false);
});
test("system browser admits only exact configured provider PKCE start",()=>{
 const u=new URL("https://"+auth+"/auth/v1/authorize");
 u.searchParams.set("provider","google");u.searchParams.set("redirect_to","http://127.0.0.1:49152/erafield/oauth/"+"a".repeat(32));u.searchParams.set("code_challenge","b".repeat(43));u.searchParams.set("code_challenge_method","s256");
 assert.ok(validConnectedSocialURL(u.href,["google","discord"]));
 assert.equal(validConnectedSocialURL(u.href,["discord"]),false);
 for(const invalid of [u.href+"&extra=1",u.href.replace(auth,"example.com"),u.href.replace("127.0.0.1","localhost"),u.href.replace("49152","65536"),u.href.replace("s256","plain"),u.href+"#fragment"])assert.equal(validConnectedSocialURL(invalid,["google"]),false);
});
test("admission v2 requires independent lifecycle evidence hashes, v1 remains valid",t=>{
 const dir=fs.mkdtempSync(path.join(tmpdir(),"ef-admission-test-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const file=path.join(dir,"record.json"),h="a".repeat(64);
 const base={schema:"erafield-connected-desktop-admission/1",status:"approved-connected-alpha",mode:"account-only",origin:"https://"+api,publishableKey:key,reviewedBy:"Synthetic unit test",hostEvidenceSha256:h,geographyEvidenceSha256:h,runtimeReceiptSha256:h,runtimeInventorySha256:h,contentPolicySha256:null,catalogueReviewSha256:h};
 const read=r=>{const b=JSON.stringify(r);fs.writeFileSync(file,b);return readConnectedAdmission({file,expectedSha256:createHash("sha256").update(b).digest("hex")});};
 assert.equal(read(base).schema,base.schema);
 const lifecycle={productionAccounts:true,recoveryEnabled:true,socialProviders:["google","discord"],challengeEvidenceSha256:h,providerEvidenceSha256:h};
 const v2={...base,schema:"erafield-connected-desktop-admission/2",accountLifecycle:lifecycle};assert.deepEqual(read(v2).accountLifecycle,lifecycle);
 for(const patch of [{socialProviders:["google","google"]},{socialProviders:["github"]},{providerEvidenceSha256:null},{productionAccounts:false}])assert.throws(()=>read({...v2,accountLifecycle:{...lifecycle,...patch}}));
 assert.throws(()=>read({...v2,mode:"full",contentPolicySha256:h}));assert.throws(()=>read({...v2,status:"blocked"}));
});
function fixture(overrides={}){
 const calls=[],done=[];let signed=false,profile=false,n=0;
 const runtime={profileStatus:async()=>signed?profile?{phase:"complete",username:"Example"}:phase("profile_required"):phase("unavailable"),completeProfile:async name=>{calls.push(["profile",name]);profile=true;return {phase:"complete",username:name};},sessionClient:{verify:async()=>({phase:"verified",account:{emailVerified:true,profileComplete:profile}})},signIn:async(...a)=>{calls.push(["signIn",...a]);signed=true;return phase("signed_in_unverified");},signUp:async(...a)=>{calls.push(["signUp",...a]);return phase("check_email");},verifySignupEmail:async(...a)=>{calls.push(["verifySignup",...a]);return phase("email_verified_sign_in_required");},signOut:async()=>{signed=false;return phase("signed_out");},signInSocial:async p=>{calls.push(["social",p]);signed=true;return phase("signed_in_unverified");},cancelSocial:async()=>phase("cancelled"),requestRecovery:async(...a)=>{calls.push(["recover",...a]);return phase("check_email");},verifyRecoveryCode:async(...a)=>{calls.push(["recoverCode",...a]);return phase("recovery_ready");},setRecoveredPassword:async p=>{calls.push(["reset",p]);return phase("password_reset_sign_in_required");},cancelRecovery:async()=>{calls.push(["cancel"]);return phase("cancelled");},recoveryStatus:()=>phase("idle"),...overrides};
 const actions=createAccountLifecycleActions({runtime,acquireChallenge:async()=>({phase:"solved",token:"test-token-"+(++n)}),validateNewPassword:p=>typeof p==="string"&&p.length>=10,socialProviders:["google","discord"],recoveryEnabled:true,onComplete:r=>done.push(r)});
 return {actions,calls,done,runtime};
}
const email="test@example.invalid",password="ExamplePassword1!",code="12345678";
test("registration requires email verification, ordinary sign-in, canonical profile and session assurance",async()=>{
 const {actions:a,calls,done}=fixture(),d=(action,args={})=>a.dispatch(action,args);
 assert.equal((await d("init")).screen,"sign_in");
 assert.equal((await d("navigate",{screen:"sign_up"})).screen,"sign_up");
 assert.equal((await d("sign_up",{email,password})).screen,"verify_signup");
 assert.equal((await d("verify_signup",{email,code:"1234"})).phase,"invalid_input");
 assert.equal((await d("verify_signup",{email,code})).screen,"sign_in");
 assert.deepEqual(done,[]);
 assert.equal((await d("sign_in",{email,password})).screen,"profile");
 assert.equal((await d("complete_profile",{username:"Example"})).screen,"finished");
 assert.deepEqual(done,[phase("signed_in_unverified")]);
 assert.deepEqual(calls,[["signUp",email,password,"test-token-1"],["verifySignup",email,code,"test-token-2"],["signIn",email,password,"test-token-3"],["profile","Example"]]);
 await a.close();
});
test("recovery stays separate and forces ordinary sign-in; cancellation drains",async()=>{
 const {actions:a,calls,done}=fixture(),d=(action,args={})=>a.dispatch(action,args);
 await d("init");await d("navigate",{screen:"recover_request"});
 assert.equal((await d("recover_request",{email})).screen,"recover_code");
 assert.equal((await d("navigate",{screen:"sign_in"})).phase,"invalid_input");
 assert.equal((await d("recover_code",{code})).screen,"recover_password");
 assert.equal((await d("recover_password",{password})).phase,"password_reset_sign_in_required");
 assert.deepEqual(done,[]);
 assert.deepEqual(calls,[["recover",email,"test-token-1"],["recoverCode",code,"test-token-2"],["reset",password]]);
 await d("navigate",{screen:"recover_request"});await d("recover_request",{email});assert.ok(await a.close());assert.deepEqual(calls.at(-1),["cancel"]);
});
test("social requires declared provider; canonical proof cannot be skipped",async()=>{
 const {actions:a,done}=fixture({sessionClient:{verify:async()=>({phase:"verified",account:{emailVerified:false,profileComplete:true}})}});
 const d=(action,args={})=>a.dispatch(action,args);await d("init");
 assert.equal((await d("social",{provider:"github"})).phase,"invalid_input");
 assert.equal((await d("social",{provider:"discord"})).screen,"profile");
 assert.equal((await d("complete_profile",{username:"Example"})).screen,"profile_check");assert.deepEqual(done,[]);await a.close();
});
test("credential renderer only accepts its own exact top frame; no raw result",async()=>{
 const {runtime}=fixture(),parent=new EventEmitter();parent.isDestroyed=()=>false;
 const handlers=new Map(),session={fromPartition:()=>({webRequest:{onBeforeRequest(){}},setPermissionRequestHandler(){},setPermissionCheckHandler(){},on(){}})};
 let win;class Window extends EventEmitter{constructor(options){super();this.options=options;win=this;this.dead=false;this.webContents=new EventEmitter();this.webContents.mainFrame={url:""};this.webContents.setWindowOpenHandler=()=>{};}isDestroyed(){return this.dead;}destroy(){this.dead=true;this.emit("closed");}show(){}async loadURL(url){this.webContents.mainFrame.url=url;}}
 const dialog=createNativeAccountLifecycleDialog({BrowserWindow:Window,ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},session,parent,runtime,challenge:{acquire:async()=>({phase:"solved",token:"synthetic"}),dispose(){}},validateNewPassword:()=>true});
 const opened=dialog.open(),fn=handlers.values().next().value;
 assert.equal(win.options.parent,parent);assert.equal(win.options.modal,false);
 assert.equal((await fn({sender:{},senderFrame:win.webContents.mainFrame},"init",{})).phase,"unavailable");
 assert.equal((await fn({sender:win.webContents,senderFrame:{}}, "init",{})).phase,"unavailable");
 assert.equal((await fn({sender:win.webContents,senderFrame:win.webContents.mainFrame},"init",{},"extra")).phase,"unavailable");
 const r=await fn({sender:win.webContents,senderFrame:win.webContents.mainFrame},"init",{});assert.deepEqual(Object.keys(r).sort(),["phase","providers","recoveryEnabled","screen"]);
 win.destroy();assert.deepEqual(await opened,phase("cancelled"));assert.equal(handlers.size,0);dialog.dispose();
});
test("remember preference only persists a new fully verified sign-in; opt-out and existing session do not persist",async()=>{
 for(const remember of [true,false]){
  let writes=0;const {actions:a,done}=fixture({rememberSession:async()=>{writes++;return phase("remembered");}});
  assert.equal((await a.dispatch("init",{})).rememberedSession,true);
  assert.equal((await a.dispatch("social",{provider:"discord"})).phase,"invalid_input");
  assert.equal((await a.dispatch("social",{provider:"discord",remember})).screen,"profile");assert.equal(writes,0);
  assert.equal((await a.dispatch("complete_profile",{username:"Example"})).screen,"finished");assert.equal(writes,remember?1:0);assert.deepEqual(done,[phase("signed_in_unverified")]);await a.close();
 }
 let writes=0;const x=fixture({rememberSession:async()=>{writes++;return phase("remembered");},profileStatus:async()=>({phase:"complete",username:"Example"}),sessionClient:{verify:async()=>({phase:"verified",account:{emailVerified:true,profileComplete:true}})}});
 assert.equal((await x.actions.dispatch("init",{})).screen,"finished");assert.equal(writes,0);await x.actions.close();
 const y=fixture({rememberSession:async()=>phase("storage_unavailable")});
 await y.actions.dispatch("init",{});await y.actions.dispatch("sign_in",{email,password,remember:true});assert.equal((await y.actions.dispatch("complete_profile",{username:"Example"})).phase,"signed_in_session_only");assert.deepEqual(y.done,[phase("signed_in_session_only")]);await y.actions.close();
});
