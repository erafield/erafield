import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {randomUUID} from "node:crypto";
import {installNativeAccountStatusBridge,ACCOUNT_STATUS_VERIFY,ACCOUNT_STATUS_CHANGED} from "./erafieldAccountStatusBridge.mjs";
import {createNativeAccountPresentation} from "../src/runtime/erafieldNativeAccountPresentation.js";
import {isErafieldAccountController} from "../src/runtime/erafieldAccountController.js";
const origin="http://127.0.0.1:4180",account={accountId:randomUUID(),emailVerified:true,profileComplete:true,mfaSatisfied:false},valid={phase:"verified",account};
const assurance={phase:"verified",assurance:{emailVerified:true,profileComplete:true,mfaSatisfied:false}};
const pending=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function fixture(verify=async()=>valid){
 const listeners=new Set(),handlers=new Map(),wc=new EventEmitter(),sent=[];
 let invalid=0,calls=0,destroyed=false;
 wc.mainFrame={url:origin+"/"};wc.isDestroyed=()=>destroyed;
 wc.send=(...args)=>{sent.push(args);};
 const ipcMain={handle(k,f){assert.ok(!handlers.has(k));handlers.set(k,f);},removeHandler(k){handlers.delete(k);}};
 const runtime={sessionClient:{verify(){calls++;return verify();},invalidate(){invalid++;}},subscribeSessionChange(f){listeners.add(f);return ()=>listeners.delete(f);}};
 const bridge=installNativeAccountStatusBridge({ipcMain,webContents:wc,runtime});
 const event=()=>({sender:wc,senderFrame:wc.mainFrame});
 return {wc,handlers,sent,bridge,invoke:(e=event(),...args)=>handlers.get(ACCOUNT_STATUS_VERIFY)(e,...args),event,change(){for(const f of [...listeners])f();},counts:()=>({invalid,calls,listeners:listeners.size}),destroy(){destroyed=true;wc.emit("destroyed");}};
}
test("main bridge only serves its own current top-level local frame and projects assurance",async()=>{
 const x=fixture();try{
  assert.deepEqual([...x.handlers.keys()],[ACCOUNT_STATUS_VERIFY]);
  const frame=x.wc.mainFrame;
  for(const e of [{sender:{},senderFrame:frame},{sender:x.wc,senderFrame:{url:origin+"/"}},{sender:x.wc,senderFrame:null}])assert.equal((await x.invoke(e)).phase,"unavailable");
  assert.equal((await x.invoke(x.event(),"unexpected")).phase,"unavailable");
  for(const url of ["https://other.invalid/",origin+"/other",origin+"/?x=1",origin+"/#x"]){frame.url=url;assert.equal((await x.invoke()).phase,"unavailable");}
  assert.equal(x.counts().calls,0);frame.url=origin+"/";
  assert.deepEqual(await x.invoke(),assurance);assert.ok(!JSON.stringify(await x.invoke()).includes(account.accountId));
  x.change();assert.deepEqual(x.sent,[[ACCOUNT_STATUS_CHANGED]]);
 }finally{x.bridge.dispose();}
 assert.equal(x.handlers.size,0);assert.equal(x.counts().listeners,0);
});
test("session changes, loading and frame replacement fence stale results; destruction disposes",async()=>{
 let d=pending();const x=fixture(()=>d.promise);
 const first=x.invoke();x.change();d.resolve(valid);assert.equal((await first).phase,"not_checked");
 d=pending();const next=x.invoke();x.wc.emit("did-start-loading");assert.equal((await x.invoke()).phase,"unavailable");d.resolve(valid);assert.equal((await next).phase,"not_checked");x.wc.emit("did-stop-loading");
 d=pending();const third=x.invoke();x.wc.mainFrame={url:origin+"/"};d.resolve(valid);assert.equal((await third).phase,"not_checked");
 d=pending();const last=x.invoke();x.destroy();d.resolve(valid);assert.equal((await last).phase,"not_checked");assert.equal(x.handlers.size,0);assert.equal(x.counts().listeners,0);
});
test("invalid main result cannot become verified through bridge",async()=>{
 const x=fixture(async()=>({phase:"verified",account:{...account,accessToken:"fixture"}}));try{assert.equal((await x.invoke()).phase,"unavailable");}finally{x.bridge.dispose();}
});
function preload(mainFrame=true){
 const source=readFileSync(new URL("./erafieldAccountStatusPreload.cjs",import.meta.url),"utf8"),ipc=new EventEmitter(),calls=[],exposed={};
 ipc.invoke=async(...args)=>{calls.push(args);return assurance;};
 runInNewContext(source,{process:{isMainFrame:mainFrame},require:n=>{assert.equal(n,"electron");return {contextBridge:{exposeInMainWorld(k,v){exposed[k]=v;}},ipcRenderer:ipc};}});
 return {ipc,calls,exposed};
}
test("preload exposes only named methods; event objects and arbitrary arguments never forwarded",async()=>{
 assert.deepEqual(preload(false).exposed,{});
 const x=preload(),b=x.exposed.erafieldAccountStatus;
 assert.deepEqual(Object.keys(b).sort(),["subscribeSessionChange","verify"]);
 assert.deepEqual(await b.verify("ignored"),assurance);assert.deepEqual(x.calls,[[ACCOUNT_STATUS_VERIFY]]);
 const events=[],unsubscribe=b.subscribeSessionChange((...args)=>events.push(args));assert.throws(()=>b.subscribeSessionChange(()=>{}));
 x.ipc.emit(ACCOUNT_STATUS_CHANGED,{sender:"not exposed"},"ignored");assert.deepEqual(events,[[]]);
 unsubscribe();unsubscribe();x.ipc.emit(ACCOUNT_STATUS_CHANGED);assert.deepEqual(events,[[]]);
});
test("ordinary renderer composition is native-only, missing bridge closed, exact assurance only",async()=>{
 const x=preload(),bridge=x.exposed.erafieldAccountStatus;
 assert.equal(createNativeAccountPresentation({desktop:false,currentOrigin:origin,bridge}),null);
 assert.equal(createNativeAccountPresentation({desktop:true,currentOrigin:"https://erafield.net",bridge}),null);
 assert.equal(createNativeAccountPresentation({desktop:true,currentOrigin:origin}),null);
 assert.equal(createNativeAccountPresentation({desktop:true,currentOrigin:origin,bridge:{...bridge,extra:()=>{}}}),null);
 const c=createNativeAccountPresentation({desktop:true,currentOrigin:origin,bridge});
 assert.equal(isErafieldAccountController(c),true);assert.deepEqual(await c.verify(),assurance);
 x.ipc.emit(ACCOUNT_STATUS_CHANGED);assert.equal(c.getSnapshot().phase,"not_checked");
 c.dispose();assert.equal(x.ipc.listenerCount(ACCOUNT_STATUS_CHANGED),0);assert.equal(isErafieldAccountController(c),false);
});
test("shared composition proposal keeps offline and renderer boundaries explicit",()=>{
 const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
 const desktop=read("./erafieldDesktopRuntime.cjs"),server=read("../server/server.js"),main=read("../src/main.jsx");
 assert.match(desktop,/communityCatalogueTransport = null, accountRuntime = null/);
 assert.match(desktop,/nodeIntegration: false, contextIsolation: true, sandbox: true/);
 assert.match(desktop,/if \(communityCatalogueTransport\) \{/);
 assert.match(desktop,/registerNativePublicCatalogueTransport\(communityCatalogueTransport\)/);
 assert.match(desktop,/if \(accountRuntime\)/);
 assert.match(server,/createPublicCatalogueGateway\(\{record:catalogueReview,request:takeNativePublicCatalogueRequest\(\)\}\)/);
 assert.match(server,/configuredProviders: globalThis\.__efLocalPlaytestProviders === true/);
 assert.match(main,/PRIVATE_DESKTOP_BUILD \? createNativeAccountPresentation/);
 assert.match(main,/<App accountController=\{accountController\} \/>/);
 assert.doesNotMatch(desktop,/globalThis\.fetch\s*=/);
});

test("duplicate native verification requests join exactly one in-flight read",async()=>{
 const d=pending(),x=fixture(()=>d.promise);
 try{const a=x.invoke(),b=x.invoke();await new Promise(setImmediate);assert.equal(x.counts().calls,1);d.resolve(valid);assert.deepEqual(await a,assurance);assert.deepEqual(await b,assurance);}
 finally{x.bridge.dispose();}
});
