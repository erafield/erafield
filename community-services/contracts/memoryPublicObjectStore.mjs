// Disposable PUBLIC-content store, separate from private campaign storage.
// Not durable R2, not a publication authority, no client-supplied storage keys.
// A staged scenario has PARTIAL validation only and cannot authorize admission.
import {createHash} from 'node:crypto';
import {inspectFlagPng} from '../validation/flagPng.mjs';
import {inspectScenarioPackageJsonContent,inspectScenarioPackagePresentation} from '../validation/zipEnvelope.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const check=(ok,code)=>{if(!ok)throw Object.assign(Error(code),{code});};
const size=(n,max)=>Number.isSafeInteger(n)&&n>0&&n<=max;
export function createMemoryPublicObjectStore({maxBytes=64_000_000,maxObjects=1024,maxBindings=1024,capturePresentation=false}={}){
 check(typeof capturePresentation==='boolean'&&size(maxBytes,64_000_000)&&size(maxObjects,1024)&&size(maxBindings,4096),'INVALID_STORE_LIMIT');
 const objects=new Map(),bindings=new Map();let retained=0,busy=false;
 const scenarioKey=(s,v)=>{check(uuid(s)&&uuid(v),'INVALID_OBJECT_ID');return 'scenario-packages/'+s+'/'+v+'/package.zip';};
 function snapshot(input,max){
  check(input instanceof Uint8Array&&size(input.byteLength,max),'INVALID_OBJECT_BYTES');return Buffer.from(input);
 }
 function commit(key,kind,b,technical){
  const sha256=hash(b),physical=kind+':'+sha256;
  check(technical.sha256===sha256&&technical.bytes===b.length,'OBJECT_VALIDATION_MISMATCH');
  const prior=bindings.get(key);
  if(prior){
   check(prior.physical===physical&&prior.receipt.bytes===b.length,'OBJECT_BINDING_CONFLICT');
   check(objects.get(prior.physical)?.equals(b),'OBJECT_DIGEST_COLLISION');
   return prior.receipt;
  }
  check(bindings.size<maxBindings,'STORE_BINDING_LIMIT');
  const existing=objects.get(physical);
  if(existing)check(existing.equals(b),'OBJECT_DIGEST_COLLISION');
  else{
   check(objects.size<maxObjects&&retained+b.length<=maxBytes,'STORE_CAPACITY');
   objects.set(physical,b);retained+=b.length;
  }
  const receipt=Object.freeze({simulation:true,kind,objectKey:key,sha256,bytes:b.length,technical});
  bindings.set(key,{physical,receipt});return receipt;
 }
 function fetch(key,kind,sha256,bytes){
  check(digest(sha256)&&size(bytes,kind==='flag'?2_000_000:50_000_000),'INVALID_OBJECT_EXPECTATION');
  const r=bindings.get(key);
  check(r&&r.receipt.kind===kind,'OBJECT_UNAVAILABLE');
  check(r.receipt.sha256===sha256&&r.receipt.bytes===bytes,'OBJECT_BINDING_MISMATCH');
  const b=objects.get(r.physical);
  check(b&&b.length===bytes&&hash(b)===sha256,'OBJECT_INTEGRITY_FAILURE');
  return {bytes:Buffer.from(b),receipt:r.receipt};
 }
 return Object.freeze({
  stageFlag(input){
   const b=snapshot(input,2_000_000),technical=inspectFlagPng(b);
   return commit('flag-assets/'+technical.sha256,'flag',b,technical);
  },
  async stageScenario({scenarioId,versionId,sha256,bytes},input){
   const key=scenarioKey(scenarioId,versionId);
   check(digest(sha256)&&size(bytes,50_000_000),'INVALID_OBJECT_EXPECTATION');
   check(!busy,'STORE_VALIDATION_BUSY');busy=true;
   try{
    const b=snapshot(input,50_000_000);
    check(b.length===bytes&&hash(b)===sha256,'OBJECT_BINDING_MISMATCH');
    const technical=await (capturePresentation?inspectScenarioPackagePresentation(b):inspectScenarioPackageJsonContent(b));
    return commit(key,'scenario',b,technical);
   }finally{busy=false;}
  },
  // Trusted QA projection only. The caller must enforce current distribution.
  readScenarioPresentation({scenarioId,versionId,sha256,bytes}){
   const r=bindings.get(scenarioKey(scenarioId,versionId));
   check(capturePresentation&&r?.receipt.sha256===sha256&&r.receipt.bytes===bytes&&r.receipt.technical.presentation,'OBJECT_BINDING_MISMATCH');
   return r.receipt.technical.presentation;
  },
  readScenario({scenarioId,versionId,sha256,bytes}){return fetch(scenarioKey(scenarioId,versionId),'scenario',sha256,bytes);},
  readFlag({sha256,bytes,widthPx,heightPx,mediaType}){
   check(digest(sha256)&&mediaType==='image/png','INVALID_OBJECT_EXPECTATION');
   const r=fetch('flag-assets/'+sha256,'flag',sha256,bytes),t=r.receipt.technical;
   check(t.widthPx===widthPx&&t.heightPx===heightPx&&t.mediaType===mediaType,'OBJECT_BINDING_MISMATCH');return r;
  },
  // Trusted QA diagnostics only. No raw object key is accepted, and every
  // returned receipt is backed by an actual verified byte snapshot.
  listFlagDigests(){return Object.freeze([...bindings.values()].filter(x=>x.receipt.kind==='flag').map(x=>x.receipt.sha256).sort());},
  inspectFlagObject(sha256){
   check(digest(sha256),'INVALID_OBJECT_EXPECTATION');
   const entry=bindings.get('flag-assets/'+sha256);
   if(!entry)return null;
   return fetch('flag-assets/'+sha256,'flag',sha256,entry.receipt.bytes).receipt;
  },
  stats(){return Object.freeze({bytes:retained,objects:objects.size,bindings:bindings.size});}
 });
}
