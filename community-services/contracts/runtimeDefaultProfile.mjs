// Candidate desktop import default profile. Source evidence, not release
// or rights approval. A fresh verifier is constructed for every inspection.
import {createHash} from 'node:crypto';
import {inspectScenarioDependencyPlan} from './scenarioDependencyResolver.mjs';
import {inspectScenarioPackageDependencies} from '../validation/zipEnvelope.mjs';
import {createLocalDependencyVerifier} from './localDependencyBytes.mjs';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const assert=(ok,code)=>{if(!ok)throw Error(code);};
const requiredKinds=Object.freeze({cities:'pmtiles',colors:'palette-json',countries:'pmtiles',regions:'pmtiles',regionsGeojson:'regions-geojson'});
const absent=Object.freeze(['backgroundData','citiesGeojson','cover','flags','institutionLogos','ownBasemapsData','stats','tags']);
const slots=Object.freeze([...Object.keys(requiredKinds),...absent].sort());
export function normalizeRuntimeDefaultProfile(input){
 assert(exact(input,['schema','target','source','slots'])&&input.schema==='erafield-runtime-default-profile/1'&&input.target==='desktop-nondefault-import','INVALID_RUNTIME_PROFILE');
 const s=input.source;
 assert(exact(s,['gitHead','desktopStoreSha256','mapManifestSha256'])&&typeof s.gitHead==='string'&&s.gitHead.length===40&&/^[a-f0-9]+$/.test(s.gitHead)&&digest(s.desktopStoreSha256)&&digest(s.mapManifestSha256),'INVALID_RUNTIME_PROFILE_SOURCE');
 assert(exact(input.slots,slots),'INVALID_RUNTIME_PROFILE_SLOTS');
 const rules={};
 for(const slot of slots){
  const r=input.slots[slot];
  if(absent.includes(slot)){
   assert(exact(r,['kind'])&&r.kind==='absent-override','INVALID_RUNTIME_PROFILE_RULE');
   rules[slot]=Object.freeze({kind:r.kind});continue;
  }
  assert(exact(r,['kind','sha256','bytes'])&&r.kind===requiredKinds[slot]&&digest(r.sha256)&&Number.isSafeInteger(r.bytes)&&r.bytes>=1&&r.bytes<=10_000_000_000,'INVALID_RUNTIME_PROFILE_RULE');
  rules[slot]=Object.freeze({kind:r.kind,sha256:r.sha256,bytes:r.bytes});
 }
 const profile=Object.freeze({schema:input.schema,target:input.target,source:Object.freeze({gitHead:s.gitHead,desktopStoreSha256:s.desktopStoreSha256,mapManifestSha256:s.mapManifestSha256}),slots:Object.freeze(rules)});
 return Object.freeze({profile,profileSha256:hash(profile)});
}
export async function inspectRuntimeDependencyPlan(input,db,profileInput,paths,options){
 const {profile,profileSha256}=normalizeRuntimeDefaultProfile(profileInput);
 const base=await inspectScenarioDependencyPlan(input,db);
 return finishRuntimePlan(base,profile,profileSha256,paths,options);
}
// Native-supported archive only: no pretend DB, registry or path resolution.
// This shares the exact plan serializer with publication. Tiled/unsupported
// requirements are rejected before any configured asset reads.
export async function inspectSupportedRuntimeDependencyPlan(input,profileInput,paths,options){
 const {profile,profileSha256}=normalizeRuntimeDefaultProfile(profileInput);
 const archive=await inspectScenarioPackageDependencies(input),d=archive.dependencies;
 assert(d.tiled.length===0&&d.unsupported.length===0,'UNSUPPORTED_NATIVE_DEPENDENCY');
 const base={packageSha256:archive.sha256,packageBytes:archive.bytes,defaults:d.defaultSlots.map(slot=>({slot})),tiled:[],unsupported:d.unsupported};
 return finishRuntimePlan(base,profile,profileSha256,paths,options);
}
export async function verifySupportedRuntimeDependencyPlan(input,subject,profileInput,paths,options){
 assert(subject&&digest(subject.runtimeProfileSha256)&&digest(subject.dependencyPlanSha256)&&digest(subject.packageSha256)&&Number.isSafeInteger(subject.packageBytes),'INVALID_NATIVE_DEPENDENCY_SUBJECT');
 const plan=await inspectSupportedRuntimeDependencyPlan(input,profileInput,paths,options);
 assert(plan.declaredReferencesByteChecked&&plan.profileSha256===subject.runtimeProfileSha256&&plan.planSha256===subject.dependencyPlanSha256&&plan.packageSha256===subject.packageSha256&&plan.packageBytes===subject.packageBytes,'NATIVE_DEPENDENCY_BINDING_MISMATCH');
 return plan;
}
async function finishRuntimePlan(base,profile,profileSha256,paths,options){
 const verify=createLocalDependencyVerifier(paths,options);
 const defaults=[];
 for(const d of base.defaults){
  const r=profile.slots[d.slot];
  if(!r)throw Error('UNPROFILED_DEFAULT');
  const asset=r.kind==='absent-override'?null:await verify(r);
  defaults.push(Object.freeze({slot:d.slot,rule:r.kind,status:asset?asset.status:'absent-override',asset}));
 }
 const tiled=[];
 for(const t of base.tiled){
  const local=t.asset?await verify({sha256:t.asset.sha256,bytes:t.asset.bytes,kind:'tiled-map'}):null;
  tiled.push(Object.freeze({requirement:t.requirement,status:local?local.status:'unresolved',registry:t.asset,asset:local}));
 }
 // This means declared default and tiled references only. It is not complete
 // runtime/format/rights verification or evidence that the game loaded them.
 const declaredReferencesByteChecked=base.unsupported.length===0&&defaults.every(d=>['absent-override','byte-match'].includes(d.status))&&tiled.every(t=>t.status==='byte-match');
 const plan=Object.freeze({schema:'erafield-runtime-dependency-plan/1',packageSha256:base.packageSha256,packageBytes:base.packageBytes,profileSha256,defaults:Object.freeze(defaults),tiled:Object.freeze(tiled),unsupported:base.unsupported,declaredReferencesByteChecked,dependenciesVerified:false,admissionAllowed:false});
 return Object.freeze({...plan,planSha256:hash(plan)});
}
