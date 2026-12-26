import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {mkdtemp,readFile,writeFile,readdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomUUID,createHash} from "node:crypto";
import {runInNewContext} from "node:vm";
import {readFileSync} from "node:fs";
import {installNativeContentBridge,CONTENT_CHANNELS} from "./erafieldNativeContentBridge.mjs";
const id=()=>randomUUID(),origin="http://127.0.0.1:4180",bytes=Buffer.from("synthetic verified archive"),sha256=createHash("sha256").update(bytes).digest("hex");
const target=Object.freeze({scenarioId:id(),versionId:id(),packageBytes:bytes.length}),revision=Object.freeze({campaignId:id(),revisionId:id(),bytes:bytes.length,sha256,baseRevisionId:null,scenarioId:target.scenarioId,scenarioVersionId:target.versionId});
const snapshot={quotaBytes:50_000_000,chargedBytes:bytes.length,campaigns:[{campaignId:revision.campaignId,headRevisionId:revision.revisionId}],revisions:[revision]};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function fixture(root,{asyncTake=false}={}){
 const wc=new EventEmitter(),handlers=new Map(),listeners=new Set();
 wc.mainFrame={url:origin+"/"};wc.isDestroyed=()=>false;
 const event=()=>({sender:wc,senderFrame:wc.mainFrame});
 const ipcMain={handle(k,f){assert.ok(!handlers.has(k));handlers.set(k,f);},removeHandler(k){handlers.delete(k);}};
 let chosen=join(root,"download.zip"),calls=0,stages=0,holds=null,wrong=false,staged=null;
 const dialog={async showSaveDialog(_parent,options){calls++;assert.ok(options.defaultPath.endsWith(".zip"));return holds?holds.promise:chosen===null?{canceled:true}:{filePath:chosen,canceled:false};}};
 const stage=(kind,input)=>{stages++;const handle={};staged={handle,bytes,receipt:kind==="workshop"?{...input,sha256,...(wrong?{versionId:id()}:{} )}:input};return {phase:"verified_archive",handle};};
 const content={stageWorkshop:async v=>stage("workshop",v),cloudList:async()=>({phase:"available",snapshot}),stageCloud:async v=>{assert.equal(v,revision);return stage("cloud",v);},takeArchive(h){assert.equal(staged.handle,h);const out=staged;staged=null;return asyncTake?Promise.resolve(out):out;}};
 const accountRuntime={subscribeSessionChange(f){listeners.add(f);return()=>listeners.delete(f);}};
 const bridge=installNativeContentBridge({ipcMain,webContents:wc,parent:{},dialog,content,accountRuntime});
 return {wc,handlers,event,bridge,choose:v=>chosen=v,hold:v=>holds=v,wrong:v=>wrong=v,stats:()=>({calls,stages}),change(){for(const f of listeners)f();},invoke:(kind,...args)=>handlers.get(CONTENT_CHANNELS[kind])(event(),...args)};
}
async function withFixture(run){const root=await mkdtemp(join(tmpdir(),"erafield-archive-bridge-qa-")),x=fixture(root);try{await run(root,x);}finally{x.bridge.dispose();await rm(root,{recursive:true,force:true});}}
test("native archive bridge: guest download creates exact new file; cancellation, existing file and wrong receipt refuse",()=>withFixture(async(root,x)=>{
 assert.equal((await x.invoke("workshop",target)).phase,"downloaded");
 const file=join(root,"download.zip");assert.deepEqual(await readFile(file),bytes);
 await writeFile(file,"existing sentinel");
 assert.equal((await x.invoke("workshop",target)).phase,"unavailable");assert.equal(await readFile(file,"utf8"),"existing sentinel");
 x.choose(null);assert.equal((await x.invoke("workshop",target)).phase,"cancelled");assert.equal(x.stats().stages,2);
 x.choose(join(root,"wrong.zip"));x.wrong(true);assert.equal((await x.invoke("workshop",target)).phase,"unavailable");
 assert.deepEqual(await readdir(root),["download.zip"]);
}));
test("private list projects only selected revision summaries; session change invalidates pending save dialog",()=>withFixture(async(root,x)=>{
 assert.equal((await x.invoke("cloud",revision.revisionId)).phase,"selection_required");
 const v=await x.invoke("list");assert.deepEqual(v,{phase:"available",quotaBytes:50_000_000,chargedBytes:bytes.length,revisions:[{revisionId:revision.revisionId,campaignId:revision.campaignId,bytes:bytes.length,head:true}]});
 const d=deferred();x.hold(d);const p=x.invoke("cloud",revision.revisionId);
 assert.equal((await x.invoke("list")).phase,"busy");x.change();d.resolve({filePath:join(root,"private.zip"),canceled:false});
 assert.equal((await p).phase,"selection_changed");assert.equal(x.stats().stages,0);assert.deepEqual(await readdir(root),[]);
 x.hold(null);assert.equal((await x.invoke("cloud",revision.revisionId)).phase,"selection_required");
 await x.invoke("list");x.choose(join(root,"private.zip"));assert.equal((await x.invoke("cloud",revision.revisionId)).phase,"downloaded");
 assert.deepEqual(await readFile(join(root,"private.zip")),bytes);
}));
test("foreign frame, wrong origin, raw destination and arbitrary arguments never reach native file dialog",()=>withFixture(async(root,x)=>{
 const h=x.handlers.get(CONTENT_CHANNELS.workshop),valid=x.event();
 for(const event of [{sender:{},senderFrame:valid.senderFrame},{sender:x.wc,senderFrame:{url:origin+"/"}},{sender:x.wc,senderFrame:null}])assert.equal((await h(event,target)).phase,"unavailable");
 assert.equal((await x.invoke("workshop",{...target,filePath:join(root,"escape.zip")})).phase,"invalid_input");
 assert.equal((await x.invoke("workshop",target,"extra")).phase,"unavailable");
 x.wc.mainFrame.url=origin+"/other";assert.equal((await x.invoke("workshop",target)).phase,"unavailable");
 assert.equal(x.stats().calls,0);x.bridge.dispose();assert.equal(x.handlers.size,0);
}));
test("preload is optional, exposes only named operations and strips arbitrary renderer properties",async()=>{
 const source=readFileSync(new URL("./erafieldAccountStatusPreload.cjs",import.meta.url),"utf8");
 function run(argv){const exposed={},calls=[],ipc=new EventEmitter();ipc.invoke=(...args)=>{calls.push(args);return Promise.resolve({phase:"cancelled"});};runInNewContext(source,{process:{isMainFrame:true,argv},require:()=>({contextBridge:{exposeInMainWorld(k,v){exposed[k]=v;}},ipcRenderer:ipc})});return {exposed,calls};}
 assert.equal(run([]).exposed.erafieldConnectedContent,undefined);
 const x=run(["--erafield-connected-content"]),api=x.exposed.erafieldConnectedContent;
 assert.deepEqual(Object.keys(api).sort(),["cloudList","downloadCloud","downloadWorkshop"]);
 await api.downloadWorkshop({...target,token:"fixture",filePath:"ignored"});await api.cloudList("ignored");await api.downloadCloud(revision.revisionId,"ignored");
 assert.equal(x.calls[0][0],CONTENT_CHANNELS.workshop);assert.equal(JSON.stringify(x.calls[0][1]),JSON.stringify(target));
 assert.deepEqual(x.calls.slice(1),[[CONTENT_CHANNELS.list],[CONTENT_CHANNELS.cloud,revision.revisionId]]);
});
test("shared composition remains explicitly gated; no import, arbitrary download path or web capability",()=>{
 const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
 const runtime=read("./erafieldDesktopRuntime.cjs"),ui=read("../src/Game/GameUI/ErafieldConnectedContent.jsx");
 assert.match(runtime,/communityContent = null/);assert.match(runtime,/let contentEnabled = communityContent !== null && accountRuntime !== null/);assert.match(runtime,/Connected host must be composed through one ownership path/);assert.match(runtime,/pendingCommunity = Promise\.resolve\(\)\.then/);assert.match(runtime,/connectedHost \? \[ordinaryBridge, workshopBridge, contentBridge, accountBridge, signInDialog, connectedHost\]/);
 assert.match(runtime,/if \(contentEnabled\) contentBridge = installContentBridge/);assert.match(runtime,/\[contentBridge, nativeLibrary, accountBridge, signInDialog, accountRuntime, communityCatalogueTransport\]/);assert.match(runtime,/tasks\.push\(resource\?\.dispose\(\)\)/);assert.match(runtime,/shutdown\.beforeQuit\(event\)/);
 assert.match(ui,/PRIVATE_DESKTOP_BUILD/);assert.match(ui,/window\.location\.origin!==\"http:\/\/127\.0\.0\.1:4180\"/);
 assert.doesNotMatch(ui,/access_token|refresh_token|filePath|importScenario|importGame/);
});


test("native library actions require separate admission, explicit consent and exact current selection",async()=>{
 const wc=new EventEmitter(),handlers=new Map(),listeners=new Set();
 wc.mainFrame={url:origin+"/"};wc.isDestroyed=()=>false;
 const event=()=>({sender:wc,senderFrame:wc.mainFrame});
 const ipcMain={handle(k,f){assert.ok(!handlers.has(k));handlers.set(k,f);},removeHandler(k){handlers.delete(k);}};
 let reply=0,consents=0,installs=0,restores=0,pending=null;
 const dialog={showSaveDialog(){assert.fail("library mutation must not use a raw path");},async showMessageBox(_parent,options){consents++;assert.equal(options.defaultId,0);assert.equal(options.cancelId,0);return pending?pending.promise:{response:reply};}};
 const content={stageWorkshop(){assert.fail();},stageCloud(){assert.fail();},takeArchive(){assert.fail();},cloudList:async()=>({phase:"available",snapshot})};
 const accountRuntime={subscribeSessionChange(f){listeners.add(f);return()=>listeners.delete(f);}};
 const nativeLibrary={async installDefault(v,current){installs++;assert.deepEqual(v,target);assert.equal(current(),true);return {phase:"installed",replayed:true,localScenarioId:"private-local-id"};},async restoreDefault(v,current){restores++;assert.equal(v,revision);assert.equal(current(),true);return {phase:"restored",replayed:false,accountId:"must-not-return"};}};
 const args={ipcMain,webContents:wc,parent:{},dialog,content,accountRuntime};
 const install="erafield:content:install-scenario",restore="erafield:content:restore-campaign";
 let bridge=installNativeContentBridge(args);
 assert.equal(handlers.has(install),false);assert.equal(handlers.has(restore),false);bridge.dispose();
 bridge=installNativeContentBridge({...args,nativeLibrary});
 try{
  const call=(k,...v)=>handlers.get(k)(event(),...v);
  assert.equal((await call(install,{...target,filePath:"ignored"})).phase,"invalid_input");
  assert.equal((await call(restore,revision.revisionId)).phase,"selection_required");
  assert.equal(consents,0);
  assert.equal((await call(install,target)).phase,"cancelled");assert.equal(installs,0);
  reply=1;assert.deepEqual(await call(install,target),{phase:"installed",replayed:true});
  await call(CONTENT_CHANNELS.list);assert.deepEqual(await call(restore,revision.revisionId),{phase:"restored",replayed:false});
  pending=deferred();const p=call(restore,revision.revisionId);
  for(const f of listeners)f();pending.resolve({response:1});assert.equal((await p).phase,"selection_changed");assert.equal(restores,1);
  assert.equal((await call(restore,revision.revisionId)).phase,"selection_required");
  assert.equal(installs,1);
 }finally{bridge.dispose();}
 assert.equal(handlers.size,0);
});
test("native library preload requires both flags and exposes only two exact actions",async()=>{
 const source=readFileSync(new URL("./erafieldAccountStatusPreload.cjs",import.meta.url),"utf8");
 function run(argv){const exposed={},calls=[],ipc=new EventEmitter();ipc.invoke=(...args)=>{calls.push(args);return Promise.resolve({phase:"cancelled"});};runInNewContext(source,{process:{isMainFrame:true,argv},require:()=>({contextBridge:{exposeInMainWorld(k,v){exposed[k]=v;}},ipcRenderer:ipc})});return {exposed,calls};}
 assert.equal(run(["--erafield-native-library-content"]).exposed.erafieldNativeLibraryContent,undefined);
 assert.equal(run(["--erafield-connected-content"]).exposed.erafieldNativeLibraryContent,undefined);
 const x=run(["--erafield-connected-content","--erafield-native-library-content"]),api=x.exposed.erafieldNativeLibraryContent;
 assert.deepEqual(Object.keys(api).sort(),["installWorkshop","restoreCloud"]);
 await api.installWorkshop({...target,accountId:"ignored",requestId:"ignored"});await api.restoreCloud(revision.revisionId,"ignored");
 assert.equal(x.calls[0][0],"erafield:content:install-scenario");assert.equal(JSON.stringify(x.calls[0][1]),JSON.stringify(target));
 assert.deepEqual(x.calls[1],["erafield:content:restore-campaign",revision.revisionId]);
});


test("outbound queue preload requires all three explicit capabilities and strips extra inputs",async()=>{
 const source=readFileSync(new URL("./erafieldAccountStatusPreload.cjs",import.meta.url),"utf8");
 function run(argv){const exposed={},calls=[],ipc=new EventEmitter();ipc.invoke=(...args)=>{calls.push(args);return Promise.resolve({phase:"cancelled"});};runInNewContext(source,{process:{isMainFrame:true,argv},require:()=>({contextBridge:{exposeInMainWorld(k,v){exposed[k]=v;}},ipcRenderer:ipc})});return {exposed,calls};}
 const flags=["--erafield-connected-content","--erafield-native-library-content","--erafield-native-outbound-content"];
 for(const absent of flags)assert.equal(run(flags.filter(f=>f!==absent)).exposed.erafieldNativeOutboundContent,undefined);
 const x=run(flags),api=x.exposed.erafieldNativeOutboundContent;
 assert.deepEqual(Object.keys(api).sort(),["act","list","prepare"]);
 const localId="fixture-campaign",requestId=id(),fingerprint="a".repeat(64);
 await api.list("ignored");await api.prepare({kind:"cloud",localId,accountId:id(),filePath:"ignored"});
 await api.act({requestId,action:"reconcile",fingerprint,bytes:"ignored"});
 assert.equal(x.calls[0][0],"erafield:content:outbound-list");assert.equal(x.calls[0].length,1);
 assert.equal(JSON.stringify(x.calls[1][1]),JSON.stringify({kind:"cloud",localId}));
 assert.equal(JSON.stringify(x.calls[2][1]),JSON.stringify({requestId,action:"reconcile",fingerprint}));
});
test("outbound queue is separately admitted, refuses unlisted operations, and fences account changes during native confirmation",async()=>{
 const wc=new EventEmitter(),handlers=new Map(),listeners=new Set();
 wc.mainFrame={url:origin+"/"};wc.isDestroyed=()=>false;
 const event=()=>({sender:wc,senderFrame:wc.mainFrame});
 const ipcMain={handle(k,f){assert.ok(!handlers.has(k));handlers.set(k,f);},removeHandler(k){handlers.delete(k);}};
 let reply=1,hold=null,acts=0,prepares=0;
 const dialog={showSaveDialog(){assert.fail();},async showMessageBox(_parent,o){assert.equal(o.defaultId,0);assert.equal(o.cancelId,0);return hold?hold.promise:{response:reply};}};
 const operation={requestId:id(),kind:"workshop",localId:"fixture",title:"Frozen fixture",bytes:100,sha256:"a".repeat(64),phase:"staged",nextAction:"reserve",fingerprint:"b".repeat(64),terminal:false,conflict:false,targetId:null,versionId:null};
 const content={stageWorkshop(){assert.fail();},stageCloud(){assert.fail();},takeArchive(){assert.fail();},cloudList(){assert.fail();}};
 const accountRuntime={subscribeSessionChange(f){listeners.add(f);return()=>listeners.delete(f);}};
 const outbound={async list(){return {phase:"available",operations:[operation]};},async prepare(){prepares++;return {phase:"staged"};},async act(...args){acts++;assert.deepEqual(args.slice(0,3),[operation.requestId,"reserve",operation.fingerprint]);assert.equal(args[3](),true);return {phase:"reserved",receipt:{private:"never return"}};}};
 const library={installDefault(){assert.fail();},restoreDefault(){assert.fail();}};
 const args={ipcMain,webContents:wc,parent:{},dialog,content,accountRuntime};
 let bridge=installNativeContentBridge({...args,nativeLibrary:library});
 const list="erafield:content:outbound-list",prepare="erafield:content:outbound-prepare",act="erafield:content:outbound-act";
 assert.equal(handlers.has(list),false);bridge.dispose();
 bridge=installNativeContentBridge({...args,nativeLibrary:{...library,outbound}});
 try{
  const call=(k,...v)=>handlers.get(k)(event(),...v);
  const target={requestId:operation.requestId,action:"reserve",fingerprint:operation.fingerprint};
  assert.equal((await call(act,target)).phase,"selection_required");
  assert.equal((await call(prepare,{kind:"cloud",localId:"fixture",campaignId:id()})).phase,"invalid_input");assert.equal(prepares,0);
  assert.deepEqual(await call(list),{phase:"available",operations:[operation]});
  assert.equal((await call(act,{...target,action:"upload"})).phase,"selection_required");
  reply=0;assert.equal((await call(act,target)).phase,"cancelled");assert.equal(acts,0);
  reply=1;hold=deferred();const p=call(act,target);
  for(const f of listeners)f();hold.resolve({response:1});assert.equal((await p).phase,"selection_changed");assert.equal(acts,0);
  hold=null;assert.equal((await call(act,target)).phase,"selection_required");
  await call(list);assert.deepEqual(await call(act,target),{phase:"reserved"});assert.equal(acts,1);
  assert.equal((await call(act,target)).phase,"selection_required");
 }finally{bridge.dispose();}
 assert.equal(handlers.size,0);
});


test("asynchronous worker archive handoff preserves exact new-file and digest checks",async()=>{
 const root=await mkdtemp(join(tmpdir(),"erafield-async-archive-qa-")),x=fixture(root,{asyncTake:true});
 try{assert.equal((await x.invoke("workshop",target)).phase,"downloaded");assert.deepEqual(await readFile(join(root,"download.zip")),bytes);x.choose(join(root,"wrong.zip"));x.wrong(true);assert.equal((await x.invoke("workshop",target)).phase,"unavailable");assert.deepEqual(await readdir(root),["download.zip"]);}finally{x.bridge.dispose();await rm(root,{recursive:true,force:true});}
});
