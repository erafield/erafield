import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createMemoryRevisionStore} from '../contracts/memoryRevisionStore.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
const owner=randomUUID(),campaign=randomUUID(),other=randomUUID(),clock=1800000000000;
const data=Buffer.from('synthetic cloud fixture');
const meta=(overrides={})=>({ownerId:owner,campaignId:campaign,revisionId:randomUUID(),sha256:hash(data),bytes:data.length,expiresAt:clock+1000,...overrides});
const fixture=(limits={})=>createMemoryRevisionStore({now:()=>clock,...limits});
const put=(s,m,b=data)=>s.put(m.ownerId,m.campaignId,m.revisionId,b);
const read=(s,m)=>s.read(m.ownerId,m.campaignId,m.revisionId);
const retire=(s,m)=>s.retire(m.ownerId,m.campaignId,m.revisionId);
test('storage simulation derives exact private key and copies bytes',()=>{
  const s=fixture(),m=meta(),b=Buffer.from(data);
  const reservation=s.register(m);
  assert.equal(reservation.objectKey,'private-saves/'+owner+'/'+campaign+'/'+m.revisionId+'/save.zip');
  const r=put(s,m,b);b.fill(0);
  assert.equal(r.simulation,true);assert.equal(r.sha256,m.sha256);
  const copy=read(s,m);assert.deepEqual(copy,data);copy.fill(0);
  assert.deepEqual(read(s,m),data);assert.equal(s.retainedBytes(),data.length);
});
test('storage simulation denies mismatched owner or campaign',()=>{
  const s=fixture(),m=meta();s.register(m);put(s,m);
  for(const fn of [s.read,s.retire])assert.throws(()=>fn(other,campaign,m.revisionId),{code:'REVISION_NOT_FOUND'});
  assert.throws(()=>s.put(owner,other,m.revisionId,data),{code:'REVISION_NOT_FOUND'});
  assert.deepEqual(read(s,m),data);
});
test('storage simulation checks actual size/hash before retaining and never overwrites',()=>{
  const s=fixture(),m=meta();s.register(m);
  assert.throws(()=>put(s,m,Buffer.from('short')),{code:'STORAGE_SIZE_MISMATCH'});
  assert.throws(()=>put(s,m,Buffer.alloc(data.length)),{code:'STORAGE_DIGEST_MISMATCH'});
  assert.equal(s.retainedBytes(),0);
  const r=put(s,m);assert.equal(put(s,m),r);
  assert.throws(()=>put(s,m,Buffer.alloc(data.length)),{code:'STORAGE_DIGEST_MISMATCH'});
  assert.deepEqual(read(s,m),data);assert.equal(s.retainedBytes(),data.length);
});
test('storage simulation rejects changed reservation metadata and unsafe ids',()=>{
  const s=fixture(),m=meta();s.register(m);
  assert.throws(()=>s.register({...m,bytes:m.bytes+1}),{code:'IDEMPOTENCY_CONFLICT'});
  for(const v of ['../other','00000000-0000-0000-0000-000000000000','C:/file'])
    assert.throws(()=>s.register(meta({revisionId:v})),{code:'INVALID_RESERVATION'});
  assert.throws(()=>s.register(meta({bytes:50_000_001})),{code:'INVALID_RESERVATION'});
});
test('storage simulation expiry prevents new writes; exact stored replay is harmless',()=>{
  let t=clock;const s=fixture({now:()=>t}),m=meta(),n=meta();
  s.register(m);s.register(n);const r=put(s,m);
  t=clock+1000;
  assert.throws(()=>put(s,n),{code:'RESERVATION_EXPIRED'});
  assert.throws(()=>s.register(n),{code:'RESERVATION_EXPIRED'});
  assert.throws(()=>s.register(meta()),{code:'RESERVATION_EXPIRED'});
  assert.equal(put(s,m),r);assert.deepEqual(read(s,m),data);
});
test('storage simulation retires stored and pending objects and prevents resurrection',()=>{
  const s=fixture(),m=meta(),n=meta();s.register(m);s.register(n);put(s,m);
  const absent=retire(s,m);assert.equal(absent.simulation,true);assert.equal(absent.writeAuthority,'retired');
  assert.equal(retire(s,m),absent);assert.equal(s.retainedBytes(),0);
  retire(s,n);
  for(const v of [m,n]){
    assert.throws(()=>put(s,v),{code:'REVISION_RETIRED'});
    assert.throws(()=>s.register(v),{code:'REVISION_RETIRED'});
    assert.throws(()=>read(s,v),{code:'OBJECT_UNAVAILABLE'});
  }
});
test('storage simulation bounded bytes and retained tombstone count',()=>{
  const s=fixture({maxBytes:data.length,maxRecords:2}),m=meta(),n=meta();
  s.register(m);s.register(n);put(s,m);
  assert.throws(()=>put(s,n),{code:'STORE_CAPACITY'});
  retire(s,m);put(s,n);
  assert.equal(s.retainedBytes(),data.length);
  assert.throws(()=>s.register(meta()),{code:'STORE_RECORD_LIMIT'});
});
test('storage simulation unknown revisions never produce absence proof',()=>{
  const s=fixture(),m=meta();
  assert.throws(()=>retire(s,m),{code:'REVISION_NOT_FOUND'});
  assert.throws(()=>put(s,m),{code:'REVISION_NOT_FOUND'});
  assert.equal(s.retainedBytes(),0);
});
