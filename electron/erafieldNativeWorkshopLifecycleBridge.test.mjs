import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {randomUUID} from 'node:crypto';
import {installNativeWorkshopLifecycleBridge} from './erafieldNativeWorkshopLifecycleBridge.mjs';
import * as w from '../community-services/api/workshopLifecycleContract.mjs';
import * as s from '../community-services/api/staffModerationContract.mjs';
const scenarioId=randomUUID(),versionId=randomUUID(),target={scenarioId,versionId};
const state=Object.freeze({phase:'verified',account:Object.freeze({accountId:randomUUID(),emailVerified:true,profileComplete:true,mfaSatisfied:true})});
const value={...target,ownRating:4,bookmarked:false,canRate:true,metrics:{ratingCount:1,averageRating:4,verifiedDownloadAccounts:0}};
function fixture({admit=true,staff=false,mfa=true,action=async()=>({phase:'accepted',value}),reviews=async()=>({phase:'accepted',value:{items:[],next:null}}),staffRun=async i=>({phase:'accepted',value:{items:[],nextId:null}})}={}){
 const wc=new EventEmitter(),handlers=new Map(),listeners=new Set();
 wc.mainFrame={url:'http://127.0.0.1:4180/'};wc.isDestroyed=()=>false;
 let snapshot=mfa?state:{...state,account:{...state.account,mfaSatisfied:false}},invalidated=0;
 const runtime={sessionClient:{getState:()=>snapshot},subscribeSessionChange(f){listeners.add(f);return()=>listeners.delete(f);}};
 const bridge=installNativeWorkshopLifecycleBridge({ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents:wc,accountRuntime:runtime,workshop:{action,reviews,invalidate(){invalidated++}},staff:staff?{run:staffRun,invalidate(){invalidated++}}:null,workshopContract:w,staffContract:s,assertAdmitted:()=>admit});
 const e={sender:wc,senderFrame:wc.mainFrame};
 return {bridge,handlers,e,wc,run:(k,...args)=>handlers.get(k)(e,...args),change(){snapshot={phase:'signed_out'};for(const f of listeners)f()},invalidations:()=>invalidated};
}
const A='erafield:workshop-lifecycle:action',R='erafield:workshop-lifecycle:reviews',S='erafield:staff-moderation:run';
test('no explicit admission refuses registration',()=>assert.throws(()=>fixture({admit:false})));
test('a refused Workshop session reaches the renderer without leaking the raw response',async()=>{
 const f=fixture({action:async()=>({phase:'session_invalid',code:'SESSION_INVALID'})});
 try{assert.deepEqual(await f.run(A,{operation:'state',...target}),{phase:'session_invalid'});}
 finally{f.bridge.dispose();}
});
test('exact canonical version projected; no staff channel by default',async()=>{const f=fixture();try{assert.equal(f.handlers.has(S),false);assert.deepEqual(await f.run(A,{operation:'state',...target}),{phase:'accepted',value});assert.equal((await f.run(A,{operation:'state',...target,accountId:state.account.accountId})).phase,'invalid_input');assert.equal((await f.run(A,{operation:'state',...target},'extra')).phase,'unavailable');}finally{f.bridge.dispose()}});
test('foreign frame and stale version reject result',async()=>{const f=fixture({action:async()=>({phase:'accepted',value:{...value,versionId:randomUUID()}})});try{assert.equal((await f.handlers.get(A)({...f.e,senderFrame:{url:f.e.senderFrame.url}},{operation:'state',...target})).phase,'unavailable');assert.equal((await f.run(A,{operation:'state',...target})).phase,'unavailable');}finally{f.bridge.dispose()}});
test('guest pagination exact; actor or extra fields rejected',async()=>{const f=fixture();try{assert.equal((await f.run(R,{...target,afterId:null,limit:24})).phase,'accepted');assert.equal((await f.run(R,{...target,afterId:null,limit:24,token:'bad'})).phase,'invalid_input');}finally{f.bridge.dispose()}});
test('in-flight mutation signout yields outcome_unknown; new request requires sign-in',async()=>{let release;const f=fixture({action:()=>new Promise(r=>release=r)});try{const pending=f.run(A,{operation:'rate',...target,stars:4});assert.equal((await f.run(A,{operation:'state',...target})).phase,'busy');f.change();release({phase:'accepted',value});assert.equal((await pending).phase,'outcome_unknown');assert.ok(f.invalidations()>0);assert.equal((await f.run(A,{operation:'state',...target})).phase,'sign_in_required');}finally{f.bridge.dispose()}});
test('staff scope requires current MFA and exact operation; service errors survive without raw detail',async()=>{const f=fixture({staff:true,mfa:false});try{assert.equal((await f.run(S,{operation:'page',kind:'review',afterId:null,limit:25})).phase,'mfa_required');}finally{f.bridge.dispose()}const g=fixture({staff:true,staffRun:async()=>({phase:'rejected',code:'STAFF_REQUIRED'})});try{assert.deepEqual(await g.run(S,{operation:'page',kind:'review',afterId:null,limit:25}),{phase:'rejected',code:'STAFF_REQUIRED'});assert.equal((await g.run(S,{operation:'decide',kind:'review',reportId:randomUUID(),requestId:randomUUID(),outcome:'unlist',reason:'invalid'})).phase,'invalid_input');}finally{g.bridge.dispose()}});
test('navigation and disposal fence late responses and remove handlers',async()=>{let release;const f=fixture({reviews:()=>new Promise(r=>release=r)});const p=f.run(R,{...target,afterId:null,limit:24});f.wc.emit('did-start-loading');release({phase:'accepted',value:{items:[],next:null}});assert.equal((await p).phase,'session_changed');f.bridge.dispose();assert.equal(f.handlers.size,0)});
