import test from 'node:test';
import assert from 'node:assert/strict';
import {createNativeLifecycleProjection} from './erafieldAccountLifecycleProjection.mjs';
import {createErafieldEventAssuranceController} from '../src/runtime/erafieldAccountController.js';
import {getWorkshopAccountScope,registerNativeWorkshopPresentation} from '../src/runtime/erafieldNativeWorkshopPresentation.js';

const accountId='12345678-1234-4234-8234-123456789012';
const cursor='22345678-1234-4234-8234-123456789012';
const snapshot=(over={})=>({revision:1,lifecycleGeneration:1,credentialGeneration:1,phase:'verified',account:{accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false},username:'FixturePlayer',persistence:'remembered',activity:'idle',...over});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const accepted=(items=[],next=null)=>({phase:'accepted',value:{items,next}});
async function setup(t,action){
 const projection=createNativeLifecycleProjection();let sequence=0,notify,packet={sequence:++sequence,view:projection.accept(snapshot())};
 const controller=createErafieldEventAssuranceController({read:async()=>structuredClone(packet),verify:async()=>structuredClone(packet),subscribeSessionChange(f){notify=f;return ()=>{};}});
 await tick();
 const api=registerNativeWorkshopPresentation({controller,desktop:true,currentOrigin:'http://127.0.0.1:4180',workshop:{action,reviews:async()=>accepted()}});
 assert(api);t.after(()=>{api.dispose();controller.dispose();});
 const deliver=async raw=>{packet={sequence:++sequence,view:projection.accept(raw)};notify();await tick();};
 return {controller,api,deliver,projection};
}
test('duplicate native deliveries preserve display and private scope; real rotation still invalidates',async t=>{
 const s=await setup(t,async()=>accepted()),first=s.controller.getSnapshot(),scope=getWorkshopAccountScope(s.controller);let notifications=0;s.controller.subscribe(()=>notifications++);
 assert.match(first.securityEpoch,/^[a-f0-9]{32}$/);
 assert(!JSON.stringify(first).includes(accountId));assert(!Object.hasOwn(first,'credentialGeneration'));
 await s.deliver(snapshot());assert.equal(s.controller.getSnapshot(),first);assert.equal(notifications,0);assert.equal(getWorkshopAccountScope(s.controller),scope);
 await s.deliver(snapshot({revision:2,activity:'reconciling'}));assert.notEqual(s.controller.getSnapshot(),first);assert.equal(getWorkshopAccountScope(s.controller),scope);assert.equal(notifications,1);
 await s.deliver(snapshot({revision:3,credentialGeneration:2}));assert.equal(s.controller.getPresentationEpoch(),first.presentationEpoch);assert.notEqual(s.controller.getSnapshot().securityEpoch,first.securityEpoch);assert.notEqual(getWorkshopAccountScope(s.controller),scope);
});
test('reconnect and same-username account replacement cannot retain private authority',async t=>{
 const s=await setup(t,async()=>accepted()),initial=s.controller.getSnapshot();
 await s.deliver(snapshot({revision:2,phase:'reconnecting',account:null,username:null}));assert.equal(s.controller.getSnapshot().assurance,null);
 await s.deliver(snapshot({revision:3}));assert.equal(s.controller.getPresentationEpoch(),initial.presentationEpoch);assert.notEqual(s.controller.getSnapshot().securityEpoch,initial.securityEpoch);
 const current=s.controller.getSnapshot();await s.deliver(snapshot({revision:4,lifecycleGeneration:2,account:{...snapshot().account,accountId:cursor}}));assert.notEqual(s.controller.getSnapshot().presentationEpoch,current.presentationEpoch);assert.notEqual(s.controller.getSnapshot().securityEpoch,current.securityEpoch);
});
test('siblings share each cursor and refresh; activity packets do not restart reads',async t=>{
 let requests=0,read=deferred();const s=await setup(t,async input=>{assert.equal(input.operation,'ownPublications');requests++;return read.promise;});
 const a=s.api.readOwnPublications(),b=s.api.readOwnPublications();assert.equal(a,b);await tick();assert.equal(requests,1);
 await s.deliver(snapshot({revision:2,activity:'reconciling'}));read.resolve(accepted([{scenarioId:cursor,visibility:'published'}],cursor));assert.equal((await a).phase,'accepted');
 assert.equal((await s.api.readOwnPublications()).value.items[0].scenarioId,cursor);assert.equal(requests,1);
 read=deferred();const next=s.api.readOwnPublications(cursor),next2=s.api.readOwnPublications(cursor);assert.equal(next,next2);await tick();assert.equal(requests,2);read.resolve(accepted());await next;assert.equal(s.api.getPublicationSnapshot().pages.length,2);
 read=deferred();const fresh=s.api.readOwnPublications(null,true),join=s.api.readOwnPublications(null,true);assert.equal(fresh,join);await tick();assert.equal(requests,3);assert.equal(s.api.getPublicationSnapshot().pages.length,0);read.resolve(accepted());await fresh;
 assert.equal(s.api.getPublicationSnapshot().pages.length,1);assert.equal(s.api.getPublicationSnapshot().error,null);
});
test('credential change and signout suppress delayed private page results',async t=>{
 let requests=0,read=deferred();const s=await setup(t,async()=>{requests++;return read.promise;});
 const a=s.api.readOwnPublications();await tick();await s.deliver(snapshot({revision:2,credentialGeneration:2}));read.resolve(accepted([{scenarioId:cursor,visibility:'published'}]));
 assert.equal((await a).phase,'session_changed');assert.equal(s.api.getPublicationSnapshot().pages.length,0);assert.equal(requests,1);
 read=deferred();const b=s.api.readOwnPublications();await tick();await s.deliver(snapshot({revision:3,lifecycleGeneration:2,phase:'signed_out',account:null,username:null}));read.resolve(accepted([{scenarioId:cursor}]));assert.equal((await b).phase,'session_changed');assert.equal(s.api.getPublicationSnapshot().pages.length,0);assert.equal((await s.api.readOwnPublications()).phase,'sign_in_required');
});
test('failed listing is not cached as an accepted empty page or automatically replayed',async t=>{
 let requests=0;const s=await setup(t,async()=>{requests++;return {phase:'busy'};});
 assert.equal((await s.api.readOwnPublications()).phase,'busy');assert.equal(s.api.getPublicationSnapshot().error,'busy');assert.equal(s.api.getPublicationSnapshot().pages.length,0);await tick();assert.equal(requests,1);
});
test('withdrawal invalidates shared publication pages and retains existing uncertainty barrier',async t=>{
 const s=await setup(t,async input=>input.operation==='withdraw'?{phase:'outcome_unknown'}:accepted([{scenarioId:cursor,visibility:'published'}]));
 await s.api.readOwnPublications();assert.equal(s.api.getPublicationSnapshot().pages.length,1);
 const r=await s.api.action({operation:'withdraw',requestId:'32345678-1234-4234-8234-123456789012',scenarioId:cursor,versionId:cursor,visibilityRevision:1});
 assert.equal(r.phase,'outcome_unknown');assert.equal(s.api.getPublicationSnapshot().pages.length,0);assert(s.api.getSnapshot().pending);
});

// Use the exact native host snapshot acceptance logic and actual bridge.
import fs from 'node:fs';
import {EventEmitter} from 'node:events';
import {installOrdinaryWorkshopBridge,ordinaryChannels} from './erafieldOrdinaryWorkshopBridge.mjs';
const hostSource=fs.readFileSync(new URL('./erafieldConnectedAuthWorkerHost.mjs',import.meta.url),'utf8'),hostStart=hostSource.indexOf(' function acceptSnapshot('),hostEnd=hostSource.indexOf(' async function browser(',hostStart);
assert(hostStart>=0&&hostEnd>hostStart);
const makeHost=new Function('owner','notify','fence','stateUnavailable','neutral','let state=stateUnavailable(),stateGeneration=null,view=neutral(),started=true;const sessionListeners=new Set(),viewListeners=new Set();'+hostSource.slice(hostStart,hostEnd)+';return {acceptSnapshot,state:()=>state,view:()=>view,subscribeSessionChange(f){sessionListeners.add(f);return ()=>sessionListeners.delete(f)}}');
for(const kind of ['activity','username','credential','reconnect','frame'])test('delayed native consent: '+kind,async t=>{
 const projection=createNativeLifecycleProjection(),host=makeHost({accept:(_w,m)=>projection.accept(m.snapshot)},set=>{for(const f of [...set])f()},()=>assert.fail('unexpected fence'),()=>Object.freeze({phase:'unavailable',account:null}),()=>Object.freeze({phase:'restoring'}));
 const base=snapshot();host.acceptSnapshot({}, {snapshot:base});const oldState=host.state(),oldView=host.view();let notifications=0,dispatch=0,cancels=0;host.subscribeSessionChange(()=>notifications++);
 const handlers=new Map(),wc=new EventEmitter();wc.mainFrame={url:'http://127.0.0.1:4180/'};wc.isDestroyed=()=>false;
 const entered=deferred(),hold=deferred();
 const bridge=installOrdinaryWorkshopBridge({ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents:wc,parent:{},dialog:{showMessageBox:async()=>{entered.resolve();await hold.promise;return {response:1}},showOpenDialog:async()=>assert.fail()},accountRuntime:{sessionClient:{getState:host.state},subscribeSessionChange:host.subscribeSessionChange},workshop:{install:()=>assert.fail(),capture:()=>assert.fail(),publish:()=>assert.fail(),list:async()=>({phase:'available',operations:[{requestId:cursor,terminal:false,phase:'unavailable'}]}),retry:async()=>{dispatch++;return {phase:'committed'}},check:()=>assert.fail(),cancelWaiting:()=>cancels++},readFile:()=>assert.fail(),decodeFile:()=>assert.fail(),normalizeMetadata:()=>assert.fail()});
 t.after(()=>{hold.resolve();bridge.dispose();});
 const p=handlers.get(ordinaryChannels.retry)({sender:wc,senderFrame:wc.mainFrame},cursor);await entered.promise;
 if(kind==='activity')host.acceptSnapshot({}, {snapshot:{...base,revision:2,activity:'reconciling'}});
 if(kind==='username')host.acceptSnapshot({}, {snapshot:{...base,revision:2,username:'RenamedFixture'}});
 if(kind==='credential')host.acceptSnapshot({}, {snapshot:{...base,revision:2,credentialGeneration:2}});
 if(kind==='reconnect'){host.acceptSnapshot({}, {snapshot:{...base,revision:2,phase:'reconnecting',account:null,username:null}});host.acceptSnapshot({}, {snapshot:{...base,revision:3}});}
 if(kind==='frame')wc.emit('did-start-loading');
 hold.resolve();const r=await p;
 if(kind==='activity'){assert.equal(dispatch,1);assert.equal(r.phase,'committed');assert.equal(host.state(),oldState);assert.equal(notifications,0);assert.equal(cancels,0);}
 else{assert.equal(dispatch,0);assert.equal(r.phase,'session_changed');assert(cancels>=1);}
 if(kind==='username'){assert.notEqual(host.view().securityEpoch,oldView.securityEpoch);assert.notEqual(host.state(),oldState);assert.equal(notifications,1);assert.equal(cancels,1);}
});

// The normal detail page starts a state POST immediately. Hold it in the
// actual restricted transport while the user presses Install.
test('a first install during the initial rating read fetches one package after the read',async t=>{
 const {createConnectedContentTransport}=await import('../community-services/client/connectedContentTransport.mjs');
 const {createPackageReadClient}=await import('../community-services/client/packageReadClient.mjs');
 const {EventEmitter}=await import('node:events');
 const {createHash}=await import('node:crypto');
 const body=Buffer.from('fixture'),sha256=createHash('sha256').update(body).digest('hex');
 const owner='https://api.erafield.net',started=deferred(),release=deferred();
 const calls=[];
 const transport=createConnectedContentTransport({productionAccounts:true,accountManagement:true,workshopLifecycle:true,fullContent:true,workshopOnly:true,ordinaryWorkshop:true,
  request(url,opts,reply){
   const binary=opts.method==='GET';calls.push(opts.method);
   const request=new EventEmitter();
   request.end=async()=>{
    if(!binary){started.resolve();await release.promise;}
    const bytes=binary?body:Buffer.from('{}');
    const res=Object.assign(new EventEmitter(),{complete:true,statusCode:200,rawHeaders:['Cache-Control','no-store','Content-Type',binary?'application/zip':'application/json','Content-Length',String(bytes.length),...(binary?['X-Content-SHA256',sha256]:[])]});
    reply(res);res.emit('data',bytes);res.emit('end');
   };
   return request;
  }});
 t.after(()=>transport.dispose());
 const s=await setup(t,async input=>{
  const text=JSON.stringify(input);
  await transport.request(new Request(owner+'/v1/workshop/actions',{method:'POST',headers:{Authorization:'Bearer qa.fixture.token',Accept:'application/json','Content-Type':'application/json','Content-Length':String(text.length)},body:text,credentials:'omit',cache:'no-store',redirect:'error'}));
  return accepted([]);
 });
 const client=createPackageReadClient({origin:owner,publicRequest:transport.request,privateRequest:()=>assert.fail('private fetch'),ordinaryWorkshop:true});
 const action={operation:'state',scenarioId:accountId,versionId:cursor};
 const read=s.api.action(action);await started.promise;
 const download=()=>client.workshop({scenarioId:accountId,versionId:cursor,mediaType:'application/zip',sha256,packageBytes:body.length});
 const install=s.api.withTransfer(download);
 await tick();release.resolve();assert.equal((await read).phase,'accepted');
 const result=await install;
 assert.equal(result.phase,'verified_bytes');assert.deepEqual(calls,['POST','GET']);
});

test('transfer reservation yields to mutations, stops later reads and cancels if the selection changes',async t=>{
 const wait=deferred(),s=await setup(t,()=>wait.promise);
 const action={operation:'state',scenarioId:accountId,versionId:cursor};
 const read=s.api.action(action);let active=true;
 const transfer=s.api.withTransfer(()=>assert.fail("stale transfer"),()=>active);
 assert.equal((await s.api.withTransfer(()=>assert.fail())).phase,'busy');
 active=false;wait.resolve(accepted([]));await read;
 assert.equal((await transfer).phase,'selection_changed');
 const inFlight=deferred(),download=s.api.withTransfer(()=>inFlight.promise);
 assert.equal(s.api.getSnapshot().busy,true);
 assert.equal((await s.api.action(action)).phase,'busy');
 inFlight.resolve({phase:'installed'});await download;
 assert.equal(s.api.getSnapshot().busy,false);
 const write=s.api.action({...action,operation:'rate',stars:3});
 assert.equal((await s.api.withTransfer(()=>assert.fail())).phase,'busy');await write;
});
test('a sign-out while waiting for activity prevents the queued install',async t=>{
 const wait=deferred(),s=await setup(t,()=>wait.promise);
 const read=s.api.action({operation:'ownReview',scenarioId:accountId});
 const transfer=s.api.withTransfer(()=>assert.fail("wrong account"));
 await s.deliver(snapshot({revision:2,phase:'signed_out',account:null,username:null}));
 wait.resolve(accepted([]));await read;
 assert.equal((await transfer).phase,'selection_changed');
});
