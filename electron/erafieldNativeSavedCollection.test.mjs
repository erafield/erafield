// Local synthetic admission and session fixtures. No actual provider or host activation.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {randomUUID,createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {readConnectedAdmission} from './erafieldConnectedDesktopEntry.mjs';
import {installNativeWorkshopLifecycleBridge} from './erafieldNativeWorkshopLifecycleBridge.mjs';
import * as contract from '../community-services/api/workshopLifecycleContract.mjs';
import {createErafieldAssuranceController} from '../src/runtime/erafieldAccountController.js';
import {registerNativeWorkshopPresentation} from '../src/runtime/erafieldNativeWorkshopPresentation.js';

const id='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222',version=randomUUID();
const available={scenarioId:id,availability:'available',versionId:version,ordinal:4,title:'Fixture history',creatorUsername:'FixtureCreator',packageBytes:1000};
const unavailable={scenarioId:second,availability:'unavailable',versionId:null,ordinal:null,title:null,creatorUsername:null,packageBytes:null};
const query={operation:'savedScenarios',afterId:null,limit:25};
const ok=value=>({phase:'accepted',value});
const auth=Object.freeze({phase:'verified',account:Object.freeze({accountId:randomUUID(),emailVerified:true,profileComplete:true,mfaSatisfied:false})});
function bridge({saved=false,allow=true,action=async()=>ok({items:[available,unavailable],next:null})}={}){
 const wc=new EventEmitter(),handlers=new Map(),listeners=new Set();let snapshot=auth,scope=allow,calls=0;
 wc.mainFrame={url:'http://127.0.0.1:4180/'};wc.isDestroyed=()=>false;
 const b=installNativeWorkshopLifecycleBridge({ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents:wc,accountRuntime:{sessionClient:{getState:()=>snapshot},subscribeSessionChange(f){listeners.add(f);return()=>listeners.delete(f);}},workshop:{action:v=>{calls++;return action(v);},reviews:async()=>ok({items:[],next:null}),invalidate(){}},workshopContract:contract,savedScenarios:saved,assertAdmitted:s=>s==='workshop'||s==='savedScenarios'&&scope});
 const run=v=>handlers.get('erafield:workshop-lifecycle:action')({sender:wc,senderFrame:wc.mainFrame},v);
 return {run,calls:()=>calls,change(){snapshot={phase:'signed_out'};for(const f of listeners)f()},revoke(){scope=false},dispose:b.dispose};
}
test('v4 cannot opt into saved collection and v5 requires explicit true and exact fields',t=>{
 const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'erafield-saved-admission-test-')));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'fixture.json'),h='a'.repeat(64);
 const r={schema:'erafield-connected-desktop-admission/4',status:'approved-connected-alpha',mode:'community-read',origin:'https://api.erafield.net',publishableKey:'sb_publishable_fixture',reviewedBy:'fixture only',hostEvidenceSha256:h,geographyEvidenceSha256:h,runtimeReceiptSha256:h,runtimeInventorySha256:h,contentPolicySha256:null,catalogueReviewSha256:h,accountLifecycle:{productionAccounts:true,recoveryEnabled:false,socialProviders:[],challengeEvidenceSha256:h,providerEvidenceSha256:h,accountManagement:true,rememberedSession:false},communityLifecycle:{workshopLifecycle:true,staffModeration:false,evidenceSha256:h}};
 const read=x=>{const b=Buffer.from(JSON.stringify(x));fs.writeFileSync(file,b);return readConnectedAdmission({file,expectedSha256:createHash('sha256').update(b).digest('hex')});};
 assert.equal(read(r).communityLifecycle.savedScenarios,undefined);
 assert.throws(()=>read({...r,communityLifecycle:{...r.communityLifecycle,savedScenarios:true}}));
 const v5={...r,schema:'erafield-connected-desktop-admission/5',communityLifecycle:{...r.communityLifecycle,savedScenarios:true}};
 assert.equal(read(v5).communityLifecycle.savedScenarios,true);
 assert.throws(()=>read({...v5,communityLifecycle:{...v5.communityLifecycle,savedScenarios:false}}));
 assert.throws(()=>read({...v5,communityLifecycle:r.communityLifecycle}));
 assert.throws(()=>read({...v5,mode:'full'}));
 assert.throws(()=>read({...v5,accountLifecycle:{...v5.accountLifecycle,accountManagement:false}}));
});
test('existing native Workshop scope alone does not grant saved collection',async()=>{
 const b=bridge();try{assert.equal((await b.run(query)).phase,'unavailable');assert.equal(b.calls(),0);}finally{b.dispose();}
 assert.throws(()=>bridge({saved:true,allow:false}));
});
test('admitted native collection projects exact version and redacted unavailable membership',async()=>{
 const b=bridge({saved:true});try{assert.deepEqual(await b.run(query),ok({items:[available,unavailable],next:null}));assert.equal((await b.run({...query,accountId:auth.account.accountId})).phase,'invalid_input');assert.equal((await b.run({...query,limit:26})).phase,'invalid_input');assert.equal(b.calls(),1);}finally{b.dispose();}
});
test('native collection rejects metadata leaks, duplicate/out-of-order ids and invalid cursor',async()=>{
 for(const page of [{items:[{...unavailable,title:'private title'}],next:null},{items:[available,available],next:null},{items:[unavailable,available],next:null},{items:[available],next:second}]){
  const b=bridge({saved:true,action:async()=>ok(page)});try{assert.equal((await b.run(query)).phase,'unavailable');}finally{b.dispose();}
 }
});
test('native collection retains valid exact keyset continuation',async()=>{
 const b=bridge({saved:true,action:async()=>ok({items:[available],next:id})});try{assert.deepEqual(await b.run({...query,limit:1}),ok({items:[available],next:id}));assert.equal((await b.run({...query,afterId:id,limit:1})).phase,'unavailable');}finally{b.dispose();}
});
test('native collection is fenced by session change and scope revocation',async()=>{
 for(const revoke of [false,true]){let resolve;const b=bridge({saved:true,action:()=>new Promise(r=>resolve=r)});try{const p=b.run(query);revoke?b.revoke():b.change();resolve(ok({items:[available],next:null}));assert.equal((await p).phase,'session_changed');assert.equal((await b.run(query)).phase,revoke?'unavailable':'sign_in_required');}finally{b.dispose();}}
});
async function renderer({saved=true,action=async()=>ok({enabled:false}),list=async()=>ok({items:[available,unavailable],next:null})}={}){
 let invalidate=()=>{},signedIn=true;
 const c=createErafieldAssuranceController({sessionClient:{verify:async()=>signedIn?{phase:'verified',assurance:{emailVerified:true,profileComplete:true,mfaSatisfied:false,username:'FixtureAccount'}}:{phase:'signed_out',assurance:null},invalidate(){}},subscribeSessionChange:f=>{invalidate=f;return()=>{};}});
 await c.verify();const api=registerNativeWorkshopPresentation({controller:c,desktop:true,currentOrigin:'http://127.0.0.1:4180',workshop:{action,reviews:async()=>ok({items:[],next:null}),...(saved?{savedScenarios:list}:{})}});
 return {c,api,async signOut(){signedIn=false;invalidate();await c.verify();},dispose(){api.dispose();c.dispose();}};
}
test('renderer defaults off and does not send collection request through ordinary action',async()=>{
 let calls=0;const r=await renderer({saved:false,action:async()=>{calls++;return ok({});}});try{assert.equal(r.api.savedScenariosEnabled,false);assert.equal((await r.api.action(query)).phase,'invalid_input');assert.equal(calls,0);}finally{r.dispose();}
});
test('renderer routes only collection reads to separately exposed method',async()=>{
 let calls=[];const r=await renderer({action:async v=>{calls.push(v);return ok({enabled:false});},list:async v=>{calls.push(v);return ok({items:[available],next:null});}});try{assert.equal(r.api.savedScenariosEnabled,true);assert.equal((await r.api.action(query)).phase,'accepted');assert.equal((await r.api.action({operation:'removeBookmark',scenarioId:id})).phase,'accepted');assert.deepEqual(calls,[query,{operation:'removeBookmark',scenarioId:id}]);}finally{r.dispose();}
});
test('uncertain removal cannot replay and requires explicit successful collection read',async()=>{
 const calls=[];let fail=true;const r=await renderer({action:async v=>{calls.push(v);return {phase:'outcome_unknown'};},list:async v=>{calls.push(v);return fail?{phase:'unavailable'}:ok({items:[available],next:null});}});try{
 const remove={operation:'removeBookmark',scenarioId:id};assert.equal((await r.api.action(remove)).phase,'outcome_unknown');assert.ok(r.api.getSnapshot().pending);assert.equal((await r.api.action(remove)).phase,'outcome_unknown');assert.equal((await r.api.replay()).phase,'unavailable');assert.deepEqual(calls,[remove]);
 assert.equal((await r.api.recheck()).phase,'unavailable');assert.ok(r.api.getSnapshot().pending);fail=false;
 assert.equal((await r.api.recheck()).phase,'accepted');assert.equal(r.api.getSnapshot().pending,null);assert.match(r.api.getSnapshot().notice,/original removal outcome is not established/);assert.deepEqual(calls,[remove,query,query]);
 }finally{r.dispose();}
});
test('renderer discards late private collection after account invalidation',async()=>{
 let resolve;const r=await renderer({list:()=>new Promise(f=>resolve=f)});try{const pending=r.api.action(query);await r.signOut();resolve(ok({items:[available],next:null}));assert.equal((await pending).phase,'session_changed');assert.equal((await r.api.action(query)).phase,'sign_in_required');}finally{r.dispose();}
});
