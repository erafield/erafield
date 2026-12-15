import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {createOrdinaryWorkshopHost,serveOrdinaryWorkshop} from './erafieldOrdinaryWorkshopLane.mjs';

// Exercise exact production gate and real MessagePort lane without starting the
// privileged worker, accessing the owner's profile or connecting to a service.
const source=fs.readFileSync(new URL('./erafieldConnectedAuthWorker.mjs',import.meta.url),'utf8');
const start=source.indexOf('let exclusiveOperation=null;'),end=source.indexOf('async function runOperation(',start);
assert.ok(start>=0&&end>start);
const canWrite=source.match(/canWrite:(\(\)=>started&&!starting&&!exclusiveOperation)\}/)?.[1];
assert.ok(canWrite);
const factory=new Function('ordinaryWorkshopPort','ordinaryControl','runOperation','laneUnavailable','started','starting',source.slice(start,end)+';return {run,canWrite:'+canWrite+'};');
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const fence=()=>true;
function setup(t,{ordinary=true,holdLifecycle=false,holdReconcile=false,throwLifecycle=false}={}){
 const owner=randomUUID(),id=randomUUID(),epoch='a'.repeat(32),state={phase:'verified',account:{accountId:owner}};
 const lifecycleEntered=deferred(),lifecycleRelease=deferred(),reconcileEntered=deferred(),reconcileRelease=deferred(),calls=[];
 const host=createOrdinaryWorkshopHost({ownerEpoch:epoch,assertCurrent:fence});
 let gate,worker;
 const runOperation=async(i,method)=>{
  calls.push(method);lifecycleEntered.resolve();
  if(holdLifecycle)await lifecycleRelease.promise;
  if(throwLifecycle)throw Error('fixture failure');
  return {phase:'ok'};
 };
 gate=factory(ordinary?{}:null,{isMutationBusy:()=>worker?.isMutationBusy()??false},runOperation,()=>({phase:'unavailable'}),true,false);
 worker=serveOrdinaryWorkshop({port:host.transfer().port,ownerEpoch:epoch,getAccountState:()=>state,assertCustody:fence,canWrite:gate.canWrite,content:{
  stageWorkshop:async()=>assert.fail('download'),takeArchive:()=>assert.fail('download bytes'),stageUpload:async()=>assert.fail('stage'),
  listOperations:async()=>({phase:'available',operations:[{requestId:id,phase:'outcome_unknown',terminal:false}]}),
  reserve:async v=>{assert.equal(v,id);calls.push('reserve');return {phase:'reserved'};},
  upload:async v=>{assert.equal(v,id);calls.push('upload');return {phase:'committed'};},
  reconcile:async v=>{assert.equal(v,id);calls.push('reconcile');reconcileEntered.resolve();if(holdReconcile)await reconcileRelease.promise;return {phase:'not_found'};},
  checkAttempt:async v=>{assert.equal(v,id);calls.push('check');reconcileEntered.resolve();if(holdReconcile)await reconcileRelease.promise;return {phase:'not_found',trace:[]};}
 }});
 t.after(()=>{lifecycleRelease.resolve();reconcileRelease.resolve();host.dispose();worker.dispose();});
 return {host,worker,gate,owner,id,calls,lifecycleEntered,lifecycleRelease,reconcileEntered,reconcileRelease};
}
for(const method of ['workshopAction','workshopReviews']){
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
