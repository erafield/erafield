import test from 'node:test';
import assert from 'node:assert/strict';
import {planAutosaveRetention as plan} from '../contracts/autosaveRetention.mjs';
const id=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owner=id(1),campaign=id(2),other=id(3),foreign=id(4),digest='a'.repeat(64);
function rev(n,base,bytes=10_000_000,overrides={}){
  return {ownerId:owner,campaignId:campaign,revisionId:id(n),baseRevisionId:base===null?null:id(base),
    bytes,sha256:digest,state:'committed',wasCommitted:true,...overrides};
}
function copy(r,overrides={}){
  return {ownerId:r.ownerId,campaignId:r.campaignId,revisionId:r.revisionId,bytes:r.bytes,sha256:r.sha256,
    durableVerified:true,restoreVerified:true,...overrides};
}
function fixture(){
  const revisions=[rev(10,null),rev(11,10),rev(12,11),rev(13,12)];
  return {ownerId:owner,campaignId:campaign,expectedHead:id(13),incomingBytes:15_000_000,chargedBytes:40_000_000,
    campaigns:[{ownerId:owner,campaignId:campaign,headRevisionId:id(13),deleted:false}],revisions,
    recoveryCopies:revisions.map(r=>copy(r)),retentionOptIn:true};
}
const deny=(input,code)=>assert.throws(()=>plan(input),{code});
test('retention: fitting upload needs no reclamation, exact quota boundary',()=>{
  const f=fixture();f.incomingBytes=10_000_000;
  const r=plan(f);assert.equal(r.status,'fits');assert.equal(r.deficitBytes,0);
  assert.deepEqual(r.candidateRevisionIds,[]);assert.equal(r.releasedBytes,0);
});
test('retention: oldest eligible ancestor first; candidate never releases quota',()=>{
  const f=fixture(),r=plan(f);
  assert.equal(r.status,'reclamation_candidate');assert.equal(r.deficitBytes,5_000_000);
  assert.deepEqual(r.candidateRevisionIds,[id(10)]);assert.equal(r.potentialReclaimBytes,10_000_000);
  assert.equal(r.chargedBytes,40_000_000);assert.equal(r.releasedBytes,0);
  assert.equal(r.advisoryOnly,true);assert.equal(r.requiresFreshCheck,true);
  assert.ok(Object.isFrozen(r));assert.ok(Object.isFrozen(r.candidateRevisionIds));
});
test('retention: multiple candidates only if sufficient; head and newest predecessor protected',()=>{
  const f=fixture();f.incomingBytes=30_000_000;
  assert.deepEqual(plan(f).candidateRevisionIds,[id(10),id(11)]);
  f.incomingBytes=30_000_001;
  const r=plan(f);assert.equal(r.status,'quota_blocked');assert.deepEqual(r.candidateRevisionIds,[]);
});
test('retention: missing recovery evidence or incorrect hash/bytes blocks deletion candidate',()=>{
  const f=fixture();f.recoveryCopies=f.recoveryCopies.filter(r=>r.revisionId!==id(10));
  assert.deepEqual(plan(f).candidateRevisionIds,[id(11)]);
  f.recoveryCopies=f.recoveryCopies.map(r=>r.revisionId===id(11)?{...r,sha256:'b'.repeat(64)}:r);
  assert.equal(plan(f).status,'quota_blocked');
  f.recoveryCopies=f.revisions.map(r=>copy(r,{bytes:r.bytes-1}));
  assert.equal(plan(f).status,'quota_blocked');
});
test('retention: durable and independently restore-verified evidence both required',()=>{
  for(const delta of [{durableVerified:false},{restoreVerified:false}]){
    const f=fixture();f.recoveryCopies=f.revisions.map(r=>copy(r,delta));
    assert.equal(plan(f).status,'quota_blocked');
  }
});
test('retention: explicit opt-in absent or stale head produces no candidates',()=>{
  const f=fixture();f.retentionOptIn=false;assert.equal(plan(f).status,'retention_not_enabled');
  f.retentionOptIn=true;f.expectedHead=id(12);assert.equal(plan(f).status,'stale_head');
});
test('retention: divergent committed branch blocks all advisory reclamation',()=>{
  const f=fixture();f.revisions.push(rev(14,11,1000));f.chargedBytes+=1000;
  assert.equal(plan(f).status,'branch_or_transfer_protected');
  // Explicit choice changed the head but old branch still exists.
  f.campaigns[0].headRevisionId=id(14);f.expectedHead=id(14);
  assert.equal(plan(f).status,'branch_or_transfer_protected');
});
test('retention: any pending or queued transfer blocks campaign pruning',()=>{
  for(const state of ['pending','queued']){
    const f=fixture();f.revisions.push(rev(14,13,1000,{state,wasCommitted:false}));f.chargedBytes+=1000;
    assert.equal(plan(f).status,'branch_or_transfer_protected');
  }
});
test('retention: reclaimed history is not charged and never a candidate',()=>{
  const f=fixture();f.revisions[0].state='reclaimed';f.chargedBytes-=10_000_000;f.incomingBytes=30_000_000;
  assert.deepEqual(plan(f).candidateRevisionIds,[id(11)]);
  f.revisions[2].state='reclaimed';f.chargedBytes-=10_000_000;f.incomingBytes=40_000_000;
  assert.equal(plan(f).status,'quota_blocked'); // next available ancestor protected
});
test('retention: account-wide usage includes other campaigns but never deletes their objects',()=>{
  const f=fixture();f.campaigns.push({ownerId:owner,campaignId:other,headRevisionId:id(20),deleted:false});
  f.revisions.push(rev(20,null,10_000_000,{campaignId:other}));f.chargedBytes+=10_000_000;
  f.incomingBytes=25_000_000;
  assert.equal(plan(f).status,'quota_blocked');
  f.incomingBytes=10_000_000;assert.deepEqual(plan(f).candidateRevisionIds,[id(10)]);
});
test('retention: pending deletion in other campaign remains charged',()=>{
  const f=fixture();f.campaigns.push({ownerId:owner,campaignId:other,headRevisionId:id(20),deleted:true});
  f.revisions.push(rev(20,null,10_000_000,{campaignId:other,state:'queued'}));f.chargedBytes+=10_000_000;
  assert.equal(plan(f).deficitBytes,15_000_000);
  f.revisions[4].state='reclaimed';f.chargedBytes-=10_000_000;
  assert.equal(plan(f).deficitBytes,5_000_000);
});
test('retention: fail closed on inconsistent quota or incomplete account snapshot',()=>{
  const f=fixture();f.chargedBytes--;
  deny(f,'RETENTION_QUOTA_MISMATCH');
  const g=fixture();g.revisions.pop();g.chargedBytes-=10_000_000;
  deny(g,'INVALID_RETENTION_HEAD');
});
test('retention: reject malformed foreign, duplicate, or cross-campaign state',()=>{
  let f=fixture();f.revisions[0].ownerId=foreign;deny(f,'INVALID_RETENTION_REVISION');
  f=fixture();f.revisions.push({...f.revisions[0]});deny(f,'INVALID_RETENTION_REVISION');
  f=fixture();f.campaigns.push({ownerId:owner,campaignId:other,headRevisionId:null,deleted:false});
  f.revisions[0].campaignId=other;deny(f,'INVALID_RETENTION_ANCESTRY');
  f=fixture();f.recoveryCopies[0].ownerId=foreign;deny(f,'INVALID_RECOVERY_EVIDENCE');
});
test('retention: detect ancestry cycles even outside selected head chain',()=>{
  const f=fixture();f.revisions[0].baseRevisionId=id(13);deny(f,'RETENTION_ANCESTRY_CYCLE');
});
test('retention: reject missing or uncommitted base, deleted campaign and bad sizes',()=>{
  let f=fixture();f.revisions[1].baseRevisionId=id(99);deny(f,'INVALID_RETENTION_ANCESTRY');
  f=fixture();f.revisions[0].wasCommitted=false;f.revisions[0].state='pending';deny(f,'INVALID_RETENTION_ANCESTRY');
  f=fixture();f.campaigns[0].deleted=true;deny(f,'RETENTION_CAMPAIGN_UNAVAILABLE');
  f=fixture();f.incomingBytes=50_000_001;deny(f,'INVALID_RETENTION_INPUT');
});
test('retention: order-independent input, no mutation or destructive callbacks',()=>{
  const f=fixture(),before=JSON.stringify(f),a=plan(f);
  assert.equal(JSON.stringify(f),before);
  f.revisions.reverse();f.recoveryCopies.reverse();
  assert.deepEqual(plan(f),a);
});
