import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createOrdinaryWorkshopHost,serveOrdinaryWorkshop,installVerifiedWorkshopFile} from './erafieldOrdinaryWorkshopLane.mjs';
const owner=randomUUID(),id=randomUUID(),epoch='a'.repeat(32);
test('only a completed transfer and install in one verified account can acknowledge a download',async()=>{
 const selected={phase:'verified',account:{accountId:owner,emailVerified:true,profileComplete:true}};
 const target={scenarioId:randomUUID(),versionId:randomUUID()},calls=[];
 const deps={getAccountState:()=>selected,active:()=>true,
  fetchFile:async()=>({phase:'verified_bytes',bytes:Buffer.from('fixture')}),
  install:async()=>({replayed:false,localScenarioId:'local-only'}),
  acknowledge:async action=>{calls.push(action);throw Error('offline');}};
 const run=overrides=>installVerifiedWorkshopFile(target,{...deps,...overrides});
 assert.equal((await run({fetchFile:async()=>({phase:'unavailable'})})).phase,'unavailable');
 assert.equal((await run({install:async()=>{throw Error('invalid archive');}})).phase,'outcome_unknown');
 for(const getAccountState of [()=>({phase:'signed_out'}),()=>({...selected}),()=>null]){
  assert.equal((await run({getAccountState})).phase,'installed');
 }
 assert.equal((await run({active:()=>false})).phase,'installed');
 assert.deepEqual(calls,[]);
 assert.deepEqual(await run({}),{phase:'installed',replayed:false,localScenarioId:'local-only'});
 assert.equal((await run({install:async()=>({replayed:true})})).replayed,true);
 assert.equal(calls.length,2);
 assert.notEqual(calls[0].requestId,calls[1].requestId);
 assert.notEqual(calls[0].proof,calls[1].proof);
 for(const action of calls){
  assert.deepEqual(Object.keys(action).sort(),['operation','proof','requestId','scenarioId','versionId']);
  assert.equal(action.operation,'download');assert.equal(action.scenarioId,target.scenarioId);
  assert.equal(action.versionId,target.versionId);assert.match(action.proof,/^[a-f0-9]{64}$/);
 }
});
const trace=[{stage:'transport_entered',status:null,code:null},{stage:'response_accepted',status:404,code:'NOT_FOUND'}];
function setup(t,{result={phase:'not_found',trace},state={phase:'verified',account:{accountId:owner}},operations=[{requestId:id,phase:'outcome_unknown',terminal:false}],hold=null}={}){
 let current=state;const calls=[];const fence=()=>true;
 const host=createOrdinaryWorkshopHost({ownerEpoch:epoch,assertCurrent:fence});
 const worker=serveOrdinaryWorkshop({port:host.transfer().port,ownerEpoch:epoch,getAccountState:()=>current,assertCustody:fence,canWrite:fence,content:{
  stageWorkshop:async()=>assert.fail('download'),takeArchive:()=>assert.fail('download bytes'),stageUpload:async()=>assert.fail('stage'),reserve:async()=>assert.fail('reserve'),upload:async()=>assert.fail('upload'),reconcile:async()=>assert.fail('retry path'),
  listOperations:async()=>({phase:'available',operations}),async checkAttempt(v){calls.push(v);if(hold)await hold;return result;}
 }});
 t.after(()=>{host.dispose();worker.dispose();});
 return {host,worker,calls,change:()=>{current={phase:'signed_out'}}};
}
test('same pending ID only, returns bounded diagnostics, never reserve or upload',async t=>{
 const {host,calls}=setup(t);assert.equal((await host.check(owner,randomUUID(),()=>true)).phase,'not_found');assert.equal((await host.check(randomUUID(),id,()=>true)).phase,'sign_in_required');assert.equal((await host.check(owner,'invalid',()=>true)).phase,'invalid_input');assert.deepEqual(calls,[]);
 assert.deepEqual(await host.check(owner,id,()=>true),{phase:'not_found',trace});assert.deepEqual(calls,[id]);
});
test('foreign diagnostics cannot cross the lane',async t=>{
 const {host}=setup(t,{result:{phase:'unavailable',trace:[{stage:'response_accepted',status:503,code:'arbitrary secret or body'}]}});assert.deepEqual(await host.check(owner,id,()=>true),{phase:'unavailable'});
});
test('session replacement during status check suppresses response; mutation lane is busy',async t=>{
 let release;const hold=new Promise(r=>release=r);const {host,worker,calls,change}=setup(t,{hold});const pending=host.check(owner,id,()=>true);
 try{for(let i=0;i<100&&calls.length===0;i++)await new Promise(r=>setTimeout(r,5));assert.equal(calls.length,1);assert.equal(worker.isMutationBusy(),true);assert.equal((await host.check(owner,id,()=>true)).phase,'busy');change();}finally{release();}
 assert.equal((await pending).phase,'session_changed');assert.equal(worker.isMutationBusy(),false);
});
test('committed and reserved checks remain read-only',async t=>{
 for(const phase of ['committed','reserved','unavailable']){const {host,calls}=setup(t,{result:{phase,trace:[]}});assert.deepEqual(await host.check(owner,id,()=>true),{phase,trace:[]});assert.deepEqual(calls,[id]);}
});

import {EventEmitter} from 'node:events';
import {installOrdinaryWorkshopBridge,ordinaryChannels} from './erafieldOrdinaryWorkshopBridge.mjs';
test('native read-only IPC checks only an owned pending request, with no confirmation or writer call',async t=>{
 const handlers=new Map(),ipcMain={handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents=new EventEmitter();webContents.isDestroyed=()=>false;webContents.mainFrame={url:'http://127.0.0.1:4180/'};
 const selected={phase:'verified',account:{accountId:owner,emailVerified:true,profileComplete:true}},calls=[];
 const bridge=installOrdinaryWorkshopBridge({ipcMain,webContents,parent:{},dialog:{showMessageBox:()=>assert.fail('mutation confirmation'),showOpenDialog:()=>assert.fail()},accountRuntime:{subscribeSessionChange:()=>()=>{},sessionClient:{getState:()=>selected}},workshop:{install:()=>assert.fail(),capture:()=>assert.fail(),publish:()=>assert.fail(),retry:()=>assert.fail(),list:async()=>({phase:'available',operations:[{requestId:id,phase:'outcome_unknown',terminal:false}]}),check:async(o,v,fence)=>{assert.equal(o,owner);assert.equal(fence(),true);calls.push(v);return {phase:'not_found',trace};}},readFile:()=>assert.fail(),decodeFile:()=>assert.fail(),normalizeMetadata:()=>assert.fail()});
 t.after(()=>bridge.dispose());const invoke=handlers.get(ordinaryChannels.check),e={sender:webContents,senderFrame:webContents.mainFrame};
 assert.deepEqual(await invoke({...e,senderFrame:{url:'http://127.0.0.1:4180/'}},id),{phase:'unavailable'});assert.deepEqual(await invoke(e,randomUUID()),{phase:'not_found'});assert.deepEqual(await invoke(e,'invalid'),{phase:'invalid_input'});assert.deepEqual(calls,[]);
 assert.deepEqual(await invoke(e,id),{phase:'not_found',trace});assert.deepEqual(calls,[id]);
});

test("public file inspection validates identity, decodes only verified bytes and exposes only status",async t=>{
 const {inspectVerifiedWorkshopFile}=await import("./erafieldOrdinaryWorkshopLane.mjs");
 const {createWorkshopFileDecoder}=await import("./erafieldWorkshopFiles.mjs");
 const {inspectOrdinaryWorkshopZip}=await import("../community-services/validation/zipEnvelope.mjs");
 const {parseOrdinaryScenarioJson}=await import("../community-services/validation/ordinaryScenarioJson.mjs");
 const {strictLiftedRegionJson}=await import("../community-services/validation/scenarioManifest.mjs");
 const {zipBundle}=await import("../src/runtime/bundleZip.js");
 const {createHash}=await import("node:crypto");
 const decode=createWorkshopFileDecoder({inspectZip:inspectOrdinaryWorkshopZip,parseJson:parseOrdinaryScenarioJson,parseRegionJson:strictLiftedRegionJson});
 const bytes=Buffer.from(JSON.stringify({schema:"open-historia-scenario-bundle/2",scenario:{name:"QA"},data:{}}));
 const target=(b,mediaType="application/json")=>({scenarioId:owner,versionId:id,packageBytes:b.length,sha256:createHash("sha256").update(b).digest("hex"),mediaType});
 const transfer=bytes=>({phase:"verified_bytes",bytes});
 const check=(b,type)=>inspectVerifiedWorkshopFile(target(b,type),transfer(b),decode,()=>true);
 assert.deepEqual(await check(bytes),{phase:"file_readable"});
 const zip=Buffer.from(await (await zipBundle({"scenario.json":bytes.toString()})).arrayBuffer());
 assert.deepEqual(await check(zip,"application/zip"),{phase:"file_readable"});
 assert.deepEqual(await check(Buffer.from("{}")),{phase:"file_rejected"});
 assert.deepEqual(await check(bytes,"application/zip"),{phase:"file_rejected"});
 assert.deepEqual(await inspectVerifiedWorkshopFile(target(bytes),transfer(Buffer.alloc(bytes.length)),decode,()=>true),{phase:"unavailable"});
 assert.deepEqual(await inspectVerifiedWorkshopFile(target(bytes),{phase:"unavailable"},decode,()=>true),{phase:"unavailable"});
 let valid=true;
 assert.deepEqual(await inspectVerifiedWorkshopFile(target(bytes),transfer(bytes),async()=>{valid=false},()=>valid),{phase:"selection_changed"});
 const handlers=new Map(),wc=new EventEmitter(),frame={url:"http://127.0.0.1:4180/"};
 wc.isDestroyed=()=>false;wc.mainFrame=frame;
 let calls=0;
 const forbidden=()=>{throw Error("unexpected writer")};
 const workshop={install:forbidden,capture:forbidden,publish:forbidden,retry:forbidden,list:forbidden,check:forbidden,
  inspect:async(v,fence)=>{calls++;const r=await inspectVerifiedWorkshopFile(v,transfer(bytes),decode,fence);return {...r,bytes,path:"private"};}};
 const bridge=installOrdinaryWorkshopBridge({ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents:wc,dialog:{},workshop,accountRuntime:{subscribeSessionChange:()=>()=>{},sessionClient:{getState:()=>({phase:"signed_out"})}},readFile:forbidden,decodeFile:decode,normalizeMetadata:forbidden});
 t.after(()=>bridge.dispose());
 const run=handlers.get(ordinaryChannels.inspect),event={sender:wc,senderFrame:frame};
 assert.deepEqual(await run({...event,senderFrame:{...frame}},target(bytes)),{phase:"unavailable"});
 assert.deepEqual(await run(event,{...target(bytes),path:"x"}),{phase:"invalid_input"});
 assert.equal(calls,0);
 assert.deepEqual(await run(event,target(bytes)),{phase:"file_readable"});
 const pending=run(event,target(bytes));
 assert.deepEqual(await run(event,target(bytes)),{phase:"busy"});
 wc.emit("did-start-loading");
 assert.deepEqual(await pending,{phase:"selection_changed"});
 bridge.dispose();assert.equal(handlers.size,0);
});
