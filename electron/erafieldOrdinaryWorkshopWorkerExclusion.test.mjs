import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {createOrdinaryWorkshopHost,serveOrdinaryWorkshop} from './erafieldOrdinaryWorkshopLane.mjs';

// Exercise exact production gate and real MessagePort lane without starting the
// privileged worker, accessing the owner's profile or connecting to a service.
const source=fs.readFileSync(new URL('./erafieldConnectedAuthWorker.mjs',import.meta.url),'utf8');
const start=source.indexOf('let exclusiveOperation=null;'),end=source.indexOf('async function runOperation(',start);
assert.ok(start>=0&&end>start);
const canWrite=source.match(/canWrite:(\(\)=>started&&!starting&&!exclusiveOperation)(?:,|\})/)?.[1];
assert.ok(canWrite);
const canList=source.match(/canList:(.*?),canWrite:/)?.[1]??canWrite;
const factory=new Function('ordinaryWorkshopPort','ordinaryControl','runOperation','laneUnavailable','started','starting','runtime','owns','closing','setTimeout',source.slice(start,end)+';return {run,canWrite:'+canWrite+',canList:'+canList+',waitForWrite:waitForWorkshopWrite};');
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const fence=()=>true;
test('account mutation continues to block pending discovery',async t=>{
 const s=setup(t,{holdLifecycle:true}),active=s.gate.run(1,'signOut',[]);
 await s.lifecycleEntered.promise;
 try{assert.deepEqual(await s.host.list(s.owner,fence),{phase:'busy'});}finally{s.lifecycleRelease.resolve();await active;}
});
for(const invalidate of ['replaceSession','loseCustody'])test('local discovery fences '+invalidate,async t=>{
 const s=setup(t,{holdList:true}),active=s.host.list(s.owner,fence);
 await s.listEntered.promise;
 s[invalidate]();s.listRelease.resolve();
 assert.deepEqual(await active,{phase:'session_changed'});
});
function setup(t,{ordinary=true,holdLifecycle=false,holdReconcile=false,throwLifecycle=false,holdList=false,coordinated=false,deadlineMs=null,publication=null}={}){
 const owner=randomUUID(),id=randomUUID(),epoch='a'.repeat(32);let state={phase:'verified',account:{accountId:owner}},custody=true,credentialGeneration=1,username="FixturePlayer";
 const lifecycleEntered=deferred(),lifecycleRelease=deferred(),reconcileEntered=deferred(),reconcileRelease=deferred(),listEntered=deferred(),listRelease=deferred(),waitingEntered=deferred(),calls=[];
 const host=createOrdinaryWorkshopHost({ownerEpoch:epoch,assertCurrent:fence});
 let gate,worker;
 const runOperation=async(i,method)=>{
  calls.push(method);lifecycleEntered.resolve();
  if(holdLifecycle)await lifecycleRelease.promise;
  if(throwLifecycle)throw Error('fixture failure');
  return {phase:'ok'};
 };
 gate=factory(ordinary?{}:null,{isMutationBusy:()=>worker?.isMutationBusy()??false,cancelWaiting:()=>worker?.cancelWaiting()},runOperation,()=>({phase:'unavailable'}),true,false,{accountRuntime:{getLifecycleSnapshot:()=>({phase:state.phase,lifecycleGeneration:1,credentialGeneration,username,account:state.account})}},()=>custody,false,(fn,ms)=>{assert.equal(ms,25000);return setTimeout(fn,deadlineMs??ms);});
 worker=serveOrdinaryWorkshop({port:host.transfer().port,ownerEpoch:epoch,getAccountState:()=>state,assertCustody:()=>custody,canWrite:gate.canWrite,canList:gate.canList,...(coordinated?{waitForWrite:async args=>{waitingEntered.resolve();return gate.waitForWrite(args);}}:{}),content:{
  stageWorkshop:async()=>assert.fail('download'),takeArchive:()=>assert.fail('download bytes'),
  stageUpload:async(kind,metadata,bytes)=>{
   assert.equal(kind,'workshop');assert.deepEqual(metadata,publication.metadata);assert.deepEqual(bytes,publication.bytes);
   calls.push('stage');return {phase:'staged'};
  },
  listOperations:async()=>{listEntered.resolve();if(holdList)await listRelease.promise;return {phase:'available',operations:publication?[]:[{requestId:id,phase:'unavailable',terminal:false}]};},
  reserve:async v=>{assert.equal(v,id);calls.push('reserve');return {phase:'reserved'};},
  upload:async v=>{assert.equal(v,id);calls.push('upload');return {phase:'committed'};},
  reconcile:async v=>{assert.equal(v,id);calls.push('reconcile');reconcileEntered.resolve();if(holdReconcile)await reconcileRelease.promise;return {phase:'not_found'};},
  checkAttempt:async v=>{assert.equal(v,id);calls.push('check');reconcileEntered.resolve();if(holdReconcile)await reconcileRelease.promise;return {phase:'not_found',trace:[]};}
 }});
 t.after(()=>{lifecycleRelease.resolve();reconcileRelease.resolve();listRelease.resolve();host.dispose();worker.dispose();});
 return {host,worker,gate,owner,id,calls,lifecycleEntered,lifecycleRelease,reconcileEntered,reconcileRelease,listEntered,listRelease,waitingEntered,rotateCredential:()=>{credentialGeneration++;},rename:()=>{username="RenamedFixture";},replaceSession:()=>{state={phase:"signed_out"};},loseCustody:()=>{custody=false;}};
}
for(const method of ['workshopAction','workshopReviews']){
 test(method+' permits owned local pending discovery without releasing the write gate',async t=>{
  const s=setup(t,{holdLifecycle:true}),active=s.gate.run(1,method,[]);
  await s.lifecycleEntered.promise;
  try{
   assert.equal(s.gate.canWrite(),false);
   assert.deepEqual(await s.host.list(s.owner,fence),{phase:'available',operations:[{requestId:s.id,phase:'unavailable',terminal:false}]});
   assert.deepEqual(await s.host.list(randomUUID(),fence),{phase:'sign_in_required'});
   assert.deepEqual(await s.host.check(s.owner,s.id,fence),{phase:'busy'});
   assert.deepEqual(await s.host.retry(s.owner,s.id,fence),{phase:'busy'});
   assert.deepEqual(s.calls,[method]);
  }finally{s.lifecycleRelease.resolve();await active;}
 });
 test(method+' excludes Resume until lifecycle operation releases',async t=>{
  const s=setup(t,{holdLifecycle:true});const active=s.gate.run(1,method,[]);
  await s.lifecycleEntered.promise;
  try{
   assert.equal(s.gate.canWrite(),false);
   assert.deepEqual(await s.host.retry(s.owner,s.id,fence),{phase:'busy'});
   assert.deepEqual(s.calls,[method]);
  }finally{s.lifecycleRelease.resolve();await active;}
  assert.equal(s.gate.canWrite(),true);
  assert.deepEqual(await s.host.retry(s.owner,s.id,fence),{phase:'committed'});
  assert.deepEqual(s.calls,[method,'reconcile','reserve','upload']);
 });
 for(const kind of ['retry','check']){
  test(method+' cannot overlap active ordinary '+kind,async t=>{
   const s=setup(t,{holdReconcile:true}),active=s.host[kind](s.owner,s.id,fence);
   await s.reconcileEntered.promise;
   try{
    assert.equal(s.worker.isMutationBusy(),true);
    assert.deepEqual(await s.gate.run(1,method,[]),{phase:'busy'});
    assert.deepEqual(s.calls,[kind==='retry'?'reconcile':'check']);
   }finally{s.reconcileRelease.resolve();await active;}
   assert.equal(s.worker.isMutationBusy(),false);
   assert.deepEqual(await s.gate.run(2,method,[]),{phase:'ok'});
   assert.deepEqual(s.calls,kind==='retry'?['reconcile','reserve','upload',method]:['check',method]);
  });
 }
 test(method+' releases exclusive ticket after failure',async t=>{
  const s=setup(t,{throwLifecycle:true});
  await assert.rejects(s.gate.run(1,method,[]),/fixture failure/);
  assert.equal(s.gate.canWrite(),true);
  assert.deepEqual(await s.host.check(s.owner,s.id,fence),{phase:'not_found',trace:[]});
  assert.deepEqual(s.calls,[method,'check']);
 });
 test(method+' legacy gate behavior unchanged',async t=>{
  const s=setup(t,{ordinary:false,holdLifecycle:true}),active=s.gate.run(1,method,[]);
  await s.lifecycleEntered.promise;
  try{assert.equal(s.gate.canWrite(),true);}finally{s.lifecycleRelease.resolve();await active;}
 });
}

for(const [method,args] of [['workshopAction',[{operation:'ownPublications'}]],['workshopReviews',[]]])test(method+' permits exactly one confirmed foreground after a safe read drains',async t=>{
 const s=setup(t,{holdLifecycle:true,coordinated:true}),read=s.gate.run(1,method,args);await s.lifecycleEntered.promise;
 const write=s.host.retry(s.owner,s.id,fence);await s.waitingEntered.promise;
 assert.equal(s.worker.isMutationBusy(),true);
 assert.deepEqual(await s.gate.run(2,'workshopAction',[{operation:'ownPublications'}]),{phase:'busy'});
 assert.deepEqual(await s.host.retry(s.owner,s.id,fence),{phase:'busy'});
 assert.deepEqual(s.calls,[method]);
 s.lifecycleRelease.resolve();await read;assert.deepEqual(await write,{phase:'committed'});assert.deepEqual(s.calls,[method,'reconcile','reserve','upload']);
});
// The native Publish dialog returns focus to Community, which starts a self
// read. A confirmed update must survive this read without a second click.
for(const payload of [{operation:'self'},{operation:'self',staffSetup:true}]){
 test('publish an update during focus recheck (staff hint '+!!payload.staffSetup+')',async t=>{
  const bytes=Buffer.from('fixture'),publication={bytes};
  const s=setup(t,{holdLifecycle:true,coordinated:true,publication});
  const metadata=publication.metadata={requestId:s.id,scenarioId:randomUUID(),expectedVersionId:randomUUID(),
   title:'Fixture',description:'',mediaType:'application/zip',categories:['historical'],tags:[],rightsAcknowledged:true,
   sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length};
  const active=s.gate.run(1,'workshopAction',[{operation:'community',payload}]);
  await s.lifecycleEntered.promise;
  const write=s.host.publish(s.owner,metadata,bytes,fence);
  await s.waitingEntered.promise;
  assert.deepEqual(s.calls,['workshopAction']);
  assert.deepEqual(await s.host.publish(s.owner,metadata,bytes,fence),{phase:'busy'});
  s.lifecycleRelease.resolve();await active;
  assert.deepEqual(await write,{phase:'committed'});
  assert.deepEqual(s.calls,['workshopAction','stage','reserve','upload']);
 });
}
for(const operation of ['govern','feature','selectBadges','unknown']){
 test('foreground never queues behind Community '+operation,async t=>{
  const s=setup(t,{holdLifecycle:true,coordinated:true});
  const active=s.gate.run(1,'workshopAction',[{operation:'community',payload:{operation,requestId:randomUUID()}}]);
  await s.lifecycleEntered.promise;
  try{assert.deepEqual(await s.host.retry(s.owner,s.id,fence),{phase:'busy'});assert.deepEqual(s.calls,['workshopAction']);}
  finally{s.lifecycleRelease.resolve();await active;}
 });
}
test('confirmed foreground never waits behind a lifecycle mutation',async t=>{
 const s=setup(t,{holdLifecycle:true,coordinated:true}),read=s.gate.run(1,'workshopAction',[{operation:'withdraw'}]);await s.lifecycleEntered.promise;
 try{assert.deepEqual(await s.host.retry(s.owner,s.id,fence),{phase:'busy'});assert.deepEqual(s.calls,['workshopAction']);}finally{s.lifecycleRelease.resolve();await read;}
});
for(const invalidate of ['replaceSession','loseCustody','rotateCredential','rename'])test('foreground wait revalidates '+invalidate,async t=>{
 const s=setup(t,{holdLifecycle:true,coordinated:true}),read=s.gate.run(1,'workshopAction',[{operation:'ownPublications'}]);await s.lifecycleEntered.promise;
 const write=s.host.retry(s.owner,s.id,fence);await s.waitingEntered.promise;s[invalidate]();s.lifecycleRelease.resolve();await read;
 assert.deepEqual(await write,{phase:'session_changed'});assert.deepEqual(s.calls,['workshopAction']);
});
test('cancelled foreground cannot start after the read drains',async t=>{
 const s=setup(t,{holdLifecycle:true,coordinated:true}),read=s.gate.run(1,'workshopAction',[{operation:'ownPublications'}]);await s.lifecycleEntered.promise;
 const write=s.host.retry(s.owner,s.id,fence);await s.waitingEntered.promise;s.host.cancelWaiting();assert.deepEqual(await write,{phase:'session_changed'});
 s.lifecycleRelease.resolve();await read;assert.deepEqual(s.calls,['workshopAction']);assert.deepEqual(await s.host.retry(s.owner,s.id,fence),{phase:'committed'});
});
test('expired foreground wait never dispatches, including after the active read drains',async t=>{
 const s=setup(t,{holdLifecycle:true,coordinated:true,deadlineMs:10}),read=s.gate.run(1,'workshopAction',[{operation:'ownPublications'}]);await s.lifecycleEntered.promise;
 assert.deepEqual(await s.host.retry(s.owner,s.id,fence),{phase:'wait_expired'});s.lifecycleRelease.resolve();await read;
 assert.deepEqual(s.calls,['workshopAction']);assert.deepEqual(await s.host.retry(s.owner,s.id,fence),{phase:'committed'});
});
test('port disposal cancels a waiting foreground operation before dispatch',async t=>{
 const s=setup(t,{holdLifecycle:true,coordinated:true}),read=s.gate.run(1,'workshopAction',[{operation:'ownPublications'}]);await s.lifecycleEntered.promise;
 const write=s.host.retry(s.owner,s.id,fence);await s.waitingEntered.promise;s.host.dispose();assert.deepEqual(await write,{phase:'outcome_unknown'});
 await new Promise(resolve=>setImmediate(resolve));s.lifecycleRelease.resolve();await read;await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(s.calls,['workshopAction']);
});
