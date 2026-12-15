import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createOrdinaryWorkshopHost,serveOrdinaryWorkshop} from './erafieldOrdinaryWorkshopLane.mjs';
const owner=randomUUID(),id=randomUUID(),epoch='a'.repeat(32);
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
