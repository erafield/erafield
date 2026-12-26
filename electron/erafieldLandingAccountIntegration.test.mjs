import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {createHash,randomUUID} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {installNativeAccountStatusBridge,ACCOUNT_STATUS_VERIFY} from "./erafieldAccountStatusBridge.mjs";
import {readConnectedAdmission} from "./erafieldConnectedDesktopEntry.mjs";
import {classifyAccountOnlyRequest} from "./erafieldAccountOnlyNetworkAdmission.mjs";
import {createNativeAccountPresentation,getNativeAccountSecurity} from "../src/runtime/erafieldNativeAccountPresentation.js";
import {projectAccountSecurity} from "../src/runtime/erafieldAccountSecurityProjection.js";
const origin="http://127.0.0.1:4180",account={accountId:randomUUID(),emailVerified:true,profileComplete:true,mfaSatisfied:false},valid={phase:"verified",account};
const details={phase:"complete",username:"AtlasPlayer",nextRenameEpoch:null,linkedProviders:["email"],mfaSatisfied:false};
function fixture({profile=async()=>({phase:"complete",username:"AtlasPlayer"}),after=valid}={}){
 const wc=new EventEmitter(),handlers=new Map(),listeners=new Set();let reads=0;
 wc.mainFrame={url:origin+"/"};wc.isDestroyed=()=>false;wc.send=()=>{};
 const runtime={sessionClient:{verify:async()=>++reads===1?valid:after,getState:()=>reads===1?valid:after,invalidate(){}},subscribeSessionChange(f){listeners.add(f);return()=>listeners.delete(f)},profileStatus:profile,accountStatus:async()=>details,renameAccount:async()=>details,rememberSession:async()=>({phase:"remembered"})};
 const bridge=installNativeAccountStatusBridge({ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents:wc,runtime});
 const event={sender:wc,senderFrame:wc.mainFrame};return {bridge,event,handlers,invoke:(k,...args)=>handlers.get(k)(event,...args),change:()=>{for(const l of [...listeners])l()}};
}
test("canonical username is projected only after the same verified account survives both checks",async()=>{
 const x=fixture();try{const v=await x.invoke(ACCOUNT_STATUS_VERIFY);assert.equal(v.assurance.username,"AtlasPlayer");assert.ok(!JSON.stringify(v).includes(account.accountId));}finally{x.bridge.dispose()}
 for(const opt of [{after:{...valid,account:{...account,accountId:randomUUID()}}},{profile:async()=>({phase:"complete",username:"AtlasPlayer",token:"bad"})}]){
  const y=fixture(opt);try{const v=await y.invoke(ACCOUNT_STATUS_VERIFY);assert.equal(v.assurance?.username,undefined);}finally{y.bridge.dispose()}
 }
});
test("profile lookup invalidation and foreign frame cannot project identity",async()=>{
 let release;const p=new Promise(r=>release=r),x=fixture({profile:()=>p});try{
 const result=x.invoke(ACCOUNT_STATUS_VERIFY);await new Promise(r=>setImmediate(r));x.change();release({phase:"complete",username:"AtlasPlayer"});assert.equal((await result).phase,"not_checked");
 assert.equal((await x.handlers.get("erafield:account-security:accountStatus")({...x.event,senderFrame:{url:origin+"/"}})).phase,"unavailable");
 }finally{x.bridge.dispose()}
});
test("security IPC is method-specific, exact and omits unadmitted methods",async()=>{
 const x=fixture();try{
 assert.equal(x.handlers.has("erafield:account-security:restoreRememberedSession"),false);
 assert.deepEqual(await x.invoke("erafield:account-security:accountStatus"),details);
 assert.equal((await x.invoke("erafield:account-security:accountStatus","extra")).phase,"unavailable");
 assert.equal((await x.invoke("erafield:account-security:renameAccount",{expectedUsername:"AtlasPlayer",username:"NewName",accountId:account.accountId})).phase,"unavailable");
 assert.deepEqual(await x.invoke("erafield:account-security:renameAccount",{expectedUsername:"AtlasPlayer",username:"NewName"}),details);
 assert.equal(projectAccountSecurity({...details,refreshToken:"bad"},"accountStatus").phase,"unavailable");
 assert.equal(projectAccountSecurity({phase:"remembered"},"accountStatus").phase,"unavailable");
 }finally{x.bridge.dispose()}
});
test("renderer refuses partial security groups and unverified username",async()=>{
 const bridge={verify:async()=>({phase:"verified",assurance:{emailVerified:false,profileComplete:true,mfaSatisfied:false,username:"AtlasPlayer"}}),subscribeSessionChange:()=>()=>{}};
 const c=createNativeAccountPresentation({desktop:true,currentOrigin:origin,bridge,security:{accountStatus:async()=>details}});try{assert.equal(getNativeAccountSecurity(c),null);assert.equal((await c.verify()).phase,"unavailable");}finally{c.dispose()}
 const d=createNativeAccountPresentation({desktop:true,currentOrigin:origin,bridge,security:{accountStatus:async()=>({...details,accountId:account.accountId}),renameAccount:async()=>details}});try{const s=getNativeAccountSecurity(d);assert.equal((await s.accountStatus()).phase,"unavailable");assert.equal((await s.renameAccount({expectedUsername:"AtlasPlayer",username:"X"})).phase,"invalid_input");}finally{d.dispose()}
});
test("v3 requires explicit security booleans and exact prior schemas stay unchanged",t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"ef-admission-test-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,"admission.json"),h="a".repeat(64),base={schema:"erafield-connected-desktop-admission/3",status:"approved-connected-alpha",mode:"account-only",origin:"https://api.erafield.net",publishableKey:"sb_publishable_fixture",reviewedBy:"fixture",hostEvidenceSha256:h,geographyEvidenceSha256:h,runtimeReceiptSha256:h,runtimeInventorySha256:h,contentPolicySha256:null,catalogueReviewSha256:h,accountLifecycle:{productionAccounts:true,recoveryEnabled:true,socialProviders:[],challengeEvidenceSha256:h,providerEvidenceSha256:h,accountManagement:true,rememberedSession:true}};
 const read=x=>{const b=Buffer.from(JSON.stringify(x));fs.writeFileSync(file,b);return readConnectedAdmission({file,expectedSha256:createHash("sha256").update(b).digest("hex")})};
 assert.equal(read(base).accountLifecycle.rememberedSession,true);
 assert.throws(()=>read({...base,schema:"erafield-connected-desktop-admission/2"}));
 assert.throws(()=>read({...base,accountLifecycle:{...base.accountLifecycle,socialProviders:["discord"]}}));
 assert.throws(()=>read({...base,accountLifecycle:{...base.accountLifecycle,rememberedSession:"true"}}));
 const {rememberedSession,accountManagement,...old}=base.accountLifecycle;
 assert.equal(read({...base,schema:"erafield-connected-desktop-admission/2",accountLifecycle:old}).accountLifecycle.rememberedSession,undefined);
});
test("account route opt-in admits exact GET and POST without content or other routes",()=>{
 const host="api.erafield.net",u=new URL("https://"+host+"/v1/me/account"),cfg={publishableKey:"sb_publishable_fixture",https:true,productionAccounts:true,accountManagement:true};
 const headers={Accept:"application/json","Accept-Encoding":"identity","Cache-Control":"no-store",authorization:"Bearer a.b.c"};
 const opts=(method,extra={})=>({method,agent:false,family:4,autoSelectFamily:false,servername:host,rejectUnauthorized:true,minVersion:"TLSv1.2",maxHeaderSize:16384,lookup(){},signal:new AbortController().signal,headers:{...headers,...extra}});
 assert.equal(classifyAccountOnlyRequest(u,opts("GET"),cfg),"community-account");
 assert.equal(classifyAccountOnlyRequest(u,opts("POST",{"Content-Type":"application/json","Content-Length":"100"}),cfg),"community-account");
 for(const c of [{...cfg,accountManagement:false},{...cfg,productionAccounts:false}])assert.equal(classifyAccountOnlyRequest(u,opts("GET"),c),"deny");
 for(const o of [opts("PUT"),opts("GET",{cookie:"bad"}),opts("POST",{"Content-Type":"application/json","Content-Length":"4097"})])assert.equal(classifyAccountOnlyRequest(u,o,cfg),"deny");
 assert.equal(classifyAccountOnlyRequest(new URL(u.href+"?other=1"),opts("GET"),cfg),"deny");
});
test("native progress contains the exact canonical mosaic and keeps script and connection denial",()=>{
 const html=fs.readFileSync(new URL("./erafieldAccountLifecycle.html",import.meta.url),"utf8"),logo=fs.readFileSync(new URL("../public/logo.png",import.meta.url));
 const m=html.match(/<div id="account-progress"[^>]*><img alt="" src="data:image\/png;base64,([A-Za-z0-9+/=]+)/);assert.ok(m);assert.deepEqual(Buffer.from(m[1],"base64"),logo);
 assert.match(html,/default-src 'none'/);assert.match(html,/connect-src 'none'/);assert.match(html,/prefers-reduced-motion/);assert.match(html,/id="account-progress"[^>]*hidden/);
});

test("renderer recognizes the native contract's three provider labels without accepting unknown or duplicate providers",()=>{
 for(const providers of [["discord"],["discord","email","google"]])assert.deepEqual(projectAccountSecurity({...details,linkedProviders:providers},"accountStatus").linkedProviders,providers);
 for(const providers of [["unknown"],["discord","discord"],["email","google","discord","unknown"]])assert.equal(projectAccountSecurity({...details,linkedProviders:providers},"accountStatus").phase,"unavailable");
});

test("same canonical account uses one fresh session check after initial profile reconciliation",async()=>{
 let profiles=0;
 const x=fixture({profile:async()=>{profiles++;return {phase:"complete",username:"AtlasPlayer"};}});
 try{
  const a=await x.invoke(ACCOUNT_STATUS_VERIFY),b=await x.invoke(ACCOUNT_STATUS_VERIFY);
  assert.equal(a.phase,"verified");assert.equal(a.assurance.username,"AtlasPlayer");
  assert.match(a.presentationEpoch,/^[a-f0-9]{32}$/);assert.equal(b.presentationEpoch,a.presentationEpoch);assert.equal(profiles,1);
  assert.ok(!JSON.stringify(a).includes(account.accountId));
  x.change();const c=await x.invoke(ACCOUNT_STATUS_VERIFY);assert.notEqual(c.presentationEpoch,a.presentationEpoch);assert.equal(profiles,2);
 }finally{x.bridge.dispose();}
});
