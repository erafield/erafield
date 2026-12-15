// Native-only dynamic Workshop import preparation. No production admission.
// The host supplies exact functions from its independently verified trusted
// closure and the actual native codec. The caller never supplies paths,
// trusted profile, policy, account identity or a decoded bundle to commit.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const digest=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const size=v=>Number.isSafeInteger(v)&&v>0&&v<=50_000_000;
const hash=b=>createHash("sha256").update(b).digest("hex");
const jsonHash=v=>hash(JSON.stringify(v));
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==="object"&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const inputHash=v=>hash(canonical(v));
const require=(v,code="NATIVE_COMMUNITY_REVIEW_REQUIRED")=>{if(!v)throw Object.assign(Error(code),{code});};
const live=f=>{try{return f()===true;}catch{return false;}};
const targetKeys=["scenarioId","versionId","packageBytes"];
export const validAdmittedWorkshopTarget=v=>exact(v,targetKeys)&&[v.scenarioId,v.versionId].every(uuid)&&size(v.packageBytes);
const packetKeys=["archive","proof","nonce","packageSha256","bundleSha256","noticeSha256"];
export const validAdmittedWorkshopPacket=v=>exact(v,packetKeys)&&v.archive instanceof ArrayBuffer&&size(v.archive.byteLength)&&typeof v.proof==="string"&&v.proof.length>0&&v.proof.length<=6144&&[v.nonce,v.packageSha256,v.bundleSha256,v.noticeSha256].every(digest);
function checkedPath(p){require(typeof p==="string"&&path.isAbsolute(p)&&path.normalize(p)===p);return p;}
// Retain exact file/parent identity after the trusted asynchronous byte read.
// This is an extra local substitution fence, not protection against a hostile
// administrator; actual exclusive profile and package custody remain required.
function stamp(p,absent){
 const parent=path.dirname(p),dir=fs.lstatSync(parent,{bigint:true});
 require(dir.isDirectory()&&!dir.isSymbolicLink()&&path.relative(parent,fs.realpathSync.native(parent))==="");
 let s;try{s=fs.lstatSync(p,{bigint:true});}catch(e){if(e.code!=="ENOENT")throw e;}
 if(absent){require(!s);return [String(dir.dev),String(dir.ino),"absent"].join(":");}
 require(s?.isFile()&&!s.isSymbolicLink()&&s.nlink===1n&&path.relative(p,fs.realpathSync.native(p))==="");
 return [dir.dev,dir.ino,s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].map(String).join(":");
}
const fnNames=["isWorkshopDistributionPolicy","normalizeRuntimeDefaultProfile","createLocalDependencyVerifier","inspectScenarioPackageDependencies","inspectScenarioPackageNativeMapDependencies","verifyWorkshopArchiveAdmission","workshopDistributionSubjectDigest","strictJson","nativeInstallRequestId"];
// Match the exact service inspectRuntimeDependencyPlan /1 serialization for
// the supported no-registry subset. No mock database or registry fallback.
export function createWorkshopAdmittedVerifier({profileId,policy,runtimeProfile,runtimeProfileSha256,defaultPaths,trusted,unzipBundle,restoreBundleFiles,assertCustody}={}){
 require(uuid(profileId)&&digest(runtimeProfileSha256)&&defaultPaths instanceof Map&&fnNames.every(k=>typeof trusted?.[k]==="function")&&[unzipBundle,restoreBundleFiles,assertCustody].every(f=>typeof f==="function")&&trusted.isWorkshopDistributionPolicy(policy),"INVALID_WORKSHOP_NATIVE_VERIFIER");
 const {profile,profileSha256}=trusted.normalizeRuntimeDefaultProfile(runtimeProfile);
 require(profileSha256===runtimeProfileSha256,"INVALID_WORKSHOP_NATIVE_PROFILE");
 const slots=new Map(defaultPaths),profileSlots=Object.keys(profile.slots);
 require(slots.size===profileSlots.length&&profileSlots.every(k=>slots.has(k)),"INVALID_WORKSHOP_NATIVE_PROFILE");
 for(const [k,p] of slots){require(Object.hasOwn(profile.slots,k));checkedPath(p);}
 require(new Set(slots.values()).size===slots.size,"INVALID_WORKSHOP_NATIVE_PROFILE");
 const owned=new WeakMap();let busy=false,closed=false,prepared=null;
 const current=f=>!closed&&live(assertCustody)&&live(f);
 async function prepare(target,packet,isCurrent){
  require(!closed&&!busy&&validAdmittedWorkshopTarget(target)&&validAdmittedWorkshopPacket(packet)&&typeof isCurrent==="function"&&current(isCurrent));
  busy=true;if(prepared){owned.delete(prepared);prepared=null;}
  try{
   // Own snapshot: a detached/altered caller buffer cannot change a prepared input.
   const selection=Object.freeze({...target}),bytes=Buffer.from(new Uint8Array(packet.archive)),proof=packet.proof,nonce=packet.nonce,packageSha256=packet.packageSha256,bundleSha256=packet.bundleSha256,noticeSha256=packet.noticeSha256;
   require(bytes.length===selection.packageBytes&&hash(bytes)===packageSha256);
   const targetProof={...selection,packageSha256,nonce};
   const early=policy.verifyProof(proof,targetProof);
   require(early.subject.runtimeProfileSha256===profileSha256&&current(isCurrent));
   const base=await trusted.inspectScenarioPackageDependencies(bytes);
   require(base.sha256===packageSha256&&base.bytes===bytes.length&&Array.isArray(base.dependencies?.defaultSlots)&&base.dependencies.tiled.length===0&&base.dependencies.unsupported.length===0);
   const native=await trusted.inspectScenarioPackageNativeMapDependencies(bytes);
   require(native.sha256===base.sha256&&native.bytes===base.bytes&&JSON.stringify(native.dependencies)===JSON.stringify(base.dependencies));
   const stamps=new Map(),paths=new Map();
   for(const slot of base.dependencies.defaultSlots){
    const rule=profile.slots[slot];require(rule&&!stamps.has(slot));
    const p=slots.get(slot),absent=rule.kind==="absent-override";
    stamps.set(slot,stamp(p,absent));
    if(!absent){
     // The actual slot path is the authority, not a path chosen by digest.
     // Two different paths for one digest need explicit reconciliation.
     require(!paths.has(rule.sha256)||paths.get(rule.sha256)===p);
     paths.set(rule.sha256,p);
    }
   }
   const verify=trusted.createLocalDependencyVerifier(paths),defaults=[];
   for(const slot of base.dependencies.defaultSlots){
    const r=profile.slots[slot],asset=r.kind==="absent-override"?null:await verify(r);
    require(!asset||asset.status==="byte-match");
    defaults.push({slot,rule:r.kind,status:asset?asset.status:"absent-override",asset});
   }
   // Property order and values are the exact service contract. These flags
   // remain false: a local byte comparison does not confer rights/admission.
   const plan={schema:"erafield-runtime-dependency-plan/1",packageSha256:base.sha256,packageBytes:base.bytes,profileSha256,defaults,tiled:[],unsupported:base.dependencies.unsupported,declaredReferencesByteChecked:true,dependenciesVerified:false,admissionAllowed:false};
   require(jsonHash(plan)===early.subject.dependencyPlanSha256&&current(isCurrent));
   const zip=await unzipBundle(bytes),raw=trusted.strictJson(Buffer.from(await zip.bytes("scenario.json")));
   const bundle=await restoreBundleFiles(raw,zip);
   for(const [slot,d] of Object.entries(raw.assets))if(d.mode==="file")require(zip.has(d.file)&&bundle.assets[slot]?.mode==="embedded");
   const noticeBytes=await zip.bytes("LICENSE.txt");
   require(noticeBytes instanceof Uint8Array&&noticeBytes.length>0&&noticeBytes.length<=65536);
   const notice=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(noticeBytes);
   require(notice.trim()&&!notice.includes("\0")&&hash(Buffer.from(notice))===hash(noticeBytes)&&hash(noticeBytes)===noticeSha256);
   const text=JSON.stringify(bundle);
   require(typeof text==="string"&&Buffer.byteLength(text)<=96_000_000&&hash(text)===bundleSha256);
   const verified=trusted.verifyWorkshopArchiveAdmission(policy,{proof,nonce},targetProof,raw.license,noticeBytes);
   require(trusted.workshopDistributionSubjectDigest(verified.subject)===trusted.workshopDistributionSubjectDigest(early.subject));
   const receipt=Object.freeze({...selection,packageSha256,noticeSha256,requestId:trusted.nativeInstallRequestId(profileId,selection.scenarioId,selection.versionId),profileId,accountId:null});
   const input={bundle,notice,receipt};
   // Fresh nonce/signatures are deliberately NOT persisted as the replay
   // review identity; both independently retained publication IDs are in
   // the stable canonical subject. A new valid proof for the same immutable
   // version must not manufacture a duplicate scenario or replay conflict.
   const reviewSha256=jsonHash(["erafield-native-workshop-distribution-review/1",trusted.workshopDistributionSubjectDigest(verified.subject)]);
   const fence=()=>{
    if(!current(isCurrent))return false;
    try{
     const fresh=policy.verifyProof(proof,targetProof);
     if(trusted.workshopDistributionSubjectDigest(fresh.subject)!==trusted.workshopDistributionSubjectDigest(verified.subject))return false;
     for(const [slot,s] of stamps)if(stamp(slots.get(slot),profile.slots[slot].kind==="absent-override")!==s)return false;
     return current(isCurrent);
    }catch{return false;}
   };
   require(fence());
   const handle=Object.freeze({});owned.set(handle,{input,inputSha256:inputHash(input),reviewSha256,fence});prepared=handle;
   return handle;
  }finally{busy=false;}
 }
 function consume(handle,commit){
  const v=owned.get(handle);require(v&&typeof commit==="function");owned.delete(handle);prepared=null;require(v.fence());
  return commit(v.input,Object.freeze({inputSha256:v.inputSha256,reviewSha256:v.reviewSha256,assertCommit:v.fence}));
 }
 return Object.freeze({prepare,consume,dispose(){closed=true;}});
}
// Adapter owns exactly one existing canonical storage instance. Its legacy
// install method is private; only independently verified dynamic installation
// and separately reviewed creator capture are exposed. A real production
// caller must provide actual authoritative default-slot paths and custody.
export function createWorkshopAdmittedStorageOwner({createStorage,storageOptions,verifier,authorizeCreator}={}){
 require(typeof createStorage==="function"&&storageOptions&&exact(storageOptions,["root","profileId","assertExclusiveProfile"])&&[verifier?.prepare,verifier?.consume,verifier?.dispose,authorizeCreator].every(f=>typeof f==="function"),"INVALID_WORKSHOP_ADMITTED_STORAGE");
 const options=Object.freeze({...storageOptions});let active=null,busy=false,closed=false;
 const owner=createStorage({...options,workshopOnly:true,authorize(query,input){
  if(query.operation==="capture-creator")return !closed?authorizeCreator(query,input):null;
  if(query.operation!=="install-scenario"||closed||!active||query.profileId!==options.profileId||query.inputSha256!==active.inputSha256||inputHash(input)!==active.inputSha256||!active.assertCommit())return null;
  return {...query,reviewSha256:active.reviewSha256};
 }});
 require(["installScenario","captureCreator","dispose"].every(k=>typeof owner?.[k]==="function"),"INVALID_WORKSHOP_ADMITTED_STORAGE");
 async function installArchive(target,packet,isCurrent){
  require(!closed&&!busy&&typeof isCurrent==="function"&&live(isCurrent));busy=true;
  try{
   const handle=await verifier.prepare(target,packet,()=>!closed&&live(isCurrent));
   return verifier.consume(handle,(input,review)=>{
    active=review;
    try{
     const r=owner.installScenario(input,()=>!closed&&review.assertCommit()&&live(isCurrent));
     require(r?.localScenarioId==="workshop-"+input.receipt.requestId&&typeof r.replayed==="boolean","NATIVE_COMMUNITY_OUTCOME_UNKNOWN");
     return Object.freeze({localScenarioId:r.localScenarioId,replayed:r.replayed});
    }finally{active=null;}
   });
  }finally{busy=false;if(closed)owner.dispose();}
 }
 function captureCreator(id,isCurrent){require(!closed&&!busy&&typeof isCurrent==="function"&&live(isCurrent));busy=true;try{return owner.captureCreator(id,()=>!closed&&live(isCurrent));}finally{busy=false;if(closed)owner.dispose();}}
 return Object.freeze({installArchive,captureCreator,dispose(){if(!closed){closed=true;verifier.dispose();if(!busy)owner.dispose();}}});
}
