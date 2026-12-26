import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {createNativeAccountSignInDialog} from "./erafieldAccountSignInDialog.mjs";
import {installNativeAccountStatusBridge,ACCOUNT_SIGN_IN,ACCOUNT_SIGN_OUT,ACCOUNT_STATUS_VERIFY} from "./erafieldAccountStatusBridge.mjs";
import {createNativeAccountPresentation,getNativeAccountLifecycle} from "../src/runtime/erafieldNativeAccountPresentation.js";
const doc=new URL("./erafieldAccountSignIn.html",import.meta.url).href,submitChannel="erafield:account-dialog:submit",origin="http://127.0.0.1:4180";
const p=phase=>({phase}),deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const syntheticEmail="qa@example.invalid",syntheticPassword="fixture-only";
function ipc(){
 const handlers=new Map();
 return {handlers,api:{handle(k,f){assert.ok(!handlers.has(k));handlers.set(k,f);},removeHandler(k){handlers.delete(k);}}};
}
function dialogFixture(signIn=async()=>p("signed_in_unverified")){
 const i=ipc(),parent=new EventEmitter(),windows=[],calls=[],partitionNames=[];
 let parentDead=false,checkRequest,permission,checkPermission;
 parent.isDestroyed=()=>parentDead;
 const isolated=new EventEmitter();isolated.webRequest={onBeforeRequest(f){checkRequest=f;}};
 isolated.setPermissionRequestHandler=f=>permission=f;isolated.setPermissionCheckHandler=f=>checkPermission=f;
 const session={fromPartition(name,options){partitionNames.push(name);assert.equal(name.startsWith("persist:"),false);assert.deepEqual(options,{cache:false});return isolated;}};
 class BrowserWindow extends EventEmitter{
  constructor(options){super();this.options=options;this.dead=false;this.webContents=new EventEmitter();this.webContents.mainFrame={url:doc};this.webContents.setWindowOpenHandler=f=>this.openHandler=f;windows.push(this);}
  isDestroyed(){return this.dead;}destroy(){if(!this.dead){this.dead=true;this.emit("closed");}}loadURL(url){this.url=url;return Promise.resolve();}show(){this.visible=true;}
 }
 const runtime={async signIn(...args){calls.push(args);return signIn(...args);}};
 const dialog=createNativeAccountSignInDialog({BrowserWindow,ipcMain:i.api,session,parent,runtime});
 return {dialog,i,windows,calls,partitionNames,isolated,parent,request(d){let r;checkRequest(d,v=>r=v);return r;},permission(){let r;permission(null,"camera",v=>r=v);return r;},checkPermission,closeParent(){parentDead=true;parent.emit("closed");},event(win=windows.at(-1)){return {sender:win.webContents,senderFrame:win.webContents.mainFrame};}};
}
test("credential dialog exact document-only session and no external network, permissions or popups",async()=>{
 const x=dialogFixture(),promise=x.dialog.open(),win=x.windows[0];
 assert.equal(x.partitionNames.length,1);assert.equal(win.options.modal,false);
 assert.equal(win.options.webPreferences.session,x.isolated);
 for(const [k,v] of Object.entries({nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,webviewTag:false,devTools:false}))assert.equal(win.options.webPreferences[k],v);
 assert.equal(win.url,doc);assert.deepEqual(win.openHandler(),{action:"deny"});
 assert.deepEqual(x.request({url:doc,method:"GET",resourceType:"mainFrame"}),{cancel:false});
 for(const d of [{url:"https://other.invalid/",method:"GET",resourceType:"mainFrame"},{url:doc,method:"POST",resourceType:"mainFrame"},{url:doc,method:"GET",resourceType:"xhr"},{url:doc+"?x=1",method:"GET",resourceType:"mainFrame"}])assert.deepEqual(x.request(d),{cancel:true});
 assert.equal(x.permission(),false);assert.equal(x.checkPermission(),false);
 for(const event of ["will-navigate","will-redirect","will-attach-webview"]){let denied=false;win.webContents.emit(event,{preventDefault(){denied=true;}});assert.equal(denied,true);}
 assert.deepEqual(await x.dialog.open(),p("busy"));win.destroy();assert.deepEqual(await promise,p("cancelled"));assert.equal(x.i.handlers.size,0);assert.equal(x.calls.length,0);x.dialog.dispose();
});
test("only exact credential-window top frame submits; denial can retry, acknowledged login closes",async()=>{
 let n=0;const x=dialogFixture(async()=>++n===1?p("sign_in_denied"):p("signed_in_unverified"));
 const promise=x.dialog.open(),win=x.windows[0],submit=x.i.handlers.get(submitChannel),valid=x.event();
 for(const event of [{sender:{},senderFrame:valid.senderFrame},{sender:win.webContents,senderFrame:{url:doc}},{sender:win.webContents,senderFrame:null}])assert.deepEqual(await submit(event,syntheticEmail,syntheticPassword),p("unavailable"));
 assert.deepEqual(await submit(valid,syntheticEmail,syntheticPassword,"extra"),p("unavailable"));
 assert.deepEqual(await submit(valid," invalid ",syntheticPassword),p("invalid_input"));assert.equal(x.calls.length,0);
 win.webContents.mainFrame.url="https://other.invalid/";assert.deepEqual(await submit(valid,syntheticEmail,syntheticPassword),p("unavailable"));win.webContents.mainFrame.url=doc;
 assert.deepEqual(await submit(valid,syntheticEmail,syntheticPassword),p("sign_in_denied"));assert.equal(win.dead,false);
 assert.deepEqual(await submit(valid,syntheticEmail,syntheticPassword),p("signed_in_unverified"));assert.deepEqual(await promise,p("signed_in_unverified"));assert.equal(win.dead,true);assert.equal(x.i.handlers.size,0);
 x.dialog.dispose();
});
test("closing during pending sign-in is uncertain and cannot start another while SDK still settles",async()=>{
 const d=deferred(),x=dialogFixture(()=>d.promise),promise=x.dialog.open(),win=x.windows[0],submit=x.i.handlers.get(submitChannel),event=x.event();
 const pending=submit(event,syntheticEmail,syntheticPassword);
 assert.deepEqual(await submit(event,syntheticEmail,syntheticPassword),p("busy"));
 win.destroy();assert.deepEqual(await promise,p("outcome_unknown"));assert.equal(x.i.handlers.size,0);assert.deepEqual(await x.dialog.open(),p("busy"));
 d.resolve(p("signed_in_unverified"));assert.deepEqual(await pending,p("outcome_unknown"));
 const again=x.dialog.open();x.closeParent();assert.deepEqual(await again,p("cancelled"));x.dialog.dispose();assert.deepEqual(await x.dialog.open(),p("unavailable"));
});
test("SDK extra fields or ambiguous error do not cross window boundary or permit automatic retry",async()=>{
 const x=dialogFixture(async()=>({phase:"signed_in_unverified",token:"fixture-secret"})),promise=x.dialog.open();
 const out=await x.i.handlers.get(submitChannel)(x.event(),syntheticEmail,syntheticPassword);
 assert.deepEqual(out,p("unavailable"));assert.deepEqual(await promise,p("unavailable"));assert.equal(x.i.handlers.size,0);x.dialog.dispose();
});
function bridgeFixture({lifecycle=true,open=async()=>p("signed_in_unverified"),signOut=async()=>p("signed_out")}={}){
 const i=ipc(),wc=new EventEmitter(),listeners=new Set();let opens=0,outs=0,invalidations=0;
 wc.mainFrame={url:origin+"/"};wc.isDestroyed=()=>false;wc.send=()=>{};
 const runtime={sessionClient:{verify:async()=>({phase:"signed_out",account:null}),invalidate(){invalidations++;}},subscribeSessionChange(f){listeners.add(f);return()=>listeners.delete(f);},signOut:async()=>{outs++;return signOut();}};
 const bridge=installNativeAccountStatusBridge({ipcMain:i.api,webContents:wc,runtime,...(lifecycle?{openSignIn:async()=>{opens++;return open();}}:{})});
 const event=()=>({sender:wc,senderFrame:wc.mainFrame});
 return {i,wc,bridge,event,stats:()=>({opens,outs,invalidations}),invoke:(channel,e=event(),...args)=>i.handlers.get(channel)(e,...args)};
}
test("game lifecycle has no credential parameter, requires exact frame and explicit capability",async()=>{
 const closed=bridgeFixture({lifecycle:false});assert.deepEqual([...closed.i.handlers.keys()],[ACCOUNT_STATUS_VERIFY]);closed.bridge.dispose();
 const x=bridgeFixture();assert.deepEqual([...x.i.handlers.keys()],[ACCOUNT_STATUS_VERIFY,ACCOUNT_SIGN_IN,ACCOUNT_SIGN_OUT]);
 assert.deepEqual(await x.invoke(ACCOUNT_SIGN_IN,x.event(),syntheticEmail,syntheticPassword),p("unavailable"));
 assert.deepEqual(await x.invoke(ACCOUNT_SIGN_OUT,{sender:{},senderFrame:x.wc.mainFrame}),p("unavailable"));assert.equal(x.stats().opens,0);assert.equal(x.stats().outs,0);
 assert.deepEqual(await x.invoke(ACCOUNT_SIGN_IN),p("signed_in_unverified"));assert.deepEqual(await x.invoke(ACCOUNT_SIGN_OUT),p("signed_out"));assert.equal(x.stats().opens,1);assert.equal(x.stats().outs,1);
 x.bridge.dispose();assert.equal(x.i.handlers.size,0);
});
test("navigation fences pending lifecycle; concurrent verify and sign-out denied, unconfirmed revocation stays explicit",async()=>{
 const d=deferred(),x=bridgeFixture({open:()=>d.promise,signOut:async()=>p("revocation_unconfirmed")});
 const pending=x.invoke(ACCOUNT_SIGN_IN);assert.deepEqual(await x.invoke(ACCOUNT_SIGN_OUT),p("busy"));
 assert.equal((await x.invoke(ACCOUNT_STATUS_VERIFY)).phase,"not_checked");
 x.wc.emit("did-start-loading");x.wc.emit("did-stop-loading");d.resolve(p("signed_in_unverified"));assert.deepEqual(await pending,p("outcome_unknown"));
 assert.deepEqual(await x.invoke(ACCOUNT_SIGN_OUT),p("revocation_unconfirmed"));x.bridge.dispose();
});
test("ordinary preload lifecycle only opens dialog or signs out; no raw credential forwarding",async()=>{
 const source=readFileSync(new URL("./erafieldAccountStatusPreload.cjs",import.meta.url),"utf8"),exposed={},calls=[];
 const ipc=new EventEmitter();ipc.invoke=async(...args)=>{calls.push(args);return p("cancelled");};
 runInNewContext(source,{process:{isMainFrame:true,argv:["--erafield-account-lifecycle"]},require:()=>({contextBridge:{exposeInMainWorld(k,v){exposed[k]=v;}},ipcRenderer:ipc})});
 assert.deepEqual(Object.keys(exposed.erafieldAccountLifecycle).sort(),["openSignIn","signOut"]);
 await exposed.erafieldAccountLifecycle.openSignIn(syntheticEmail,syntheticPassword);await exposed.erafieldAccountLifecycle.signOut("ignored");
 assert.deepEqual(calls,[[ACCOUNT_SIGN_IN],[ACCOUNT_SIGN_OUT]]);
 const c=createNativeAccountPresentation({desktop:true,currentOrigin:origin,bridge:exposed.erafieldAccountStatus,lifecycle:exposed.erafieldAccountLifecycle});
 const lifecycle=getNativeAccountLifecycle(c);assert.ok(lifecycle);assert.deepEqual(await lifecycle.openSignIn(),p("cancelled"));c.dispose();assert.equal(getNativeAccountLifecycle(c),null);assert.deepEqual(await lifecycle.openSignIn(),p("unavailable"));
});
test("credential form has no page script, no network and no game renderer password input",()=>{
 const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
 const html=read("./erafieldAccountSignIn.html"),preload=read("./erafieldAccountSignInPreload.cjs"),panel=read("../src/Game/GameUI/ErafieldCommunityPanel.jsx");
 assert.match(html,/default-src 'none'; script-src 'none'; connect-src 'none'/);assert.match(html,/form-action 'none'/);assert.match(html,/type="password"/);assert.doesNotMatch(html,/<script\b|https?:\/\//i);
 assert.match(preload,/password\.value=""/);assert.doesNotMatch(preload,/contextBridge\.exposeInMainWorld|localStorage|sessionStorage|fetch\(|console\./);
 assert.match(panel,/getNativeAccountLifecycle\(controller\)/);assert.doesNotMatch(panel,/type="password"|access_token|refresh_token|accountId/);
});
