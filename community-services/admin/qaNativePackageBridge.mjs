// CP53: native codec QA projection, exact version/local-copy binding and
// staged restore preparation. No native mutation or default network access.
// Only trusted disposable native exports and previously bounded ZIP bytes.
import {createHash} from 'node:crypto';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {inspectScenarioPackageNativeMapDependencies,inspectCloudSavePackage} from '../validation/zipEnvelope.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const localId=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v)&&!['default','modern-day-classic'].includes(v);
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const dataLimit=96_000_000;
const ownSnapshot=v=>strictJson(Buffer.from(JSON.stringify(v)),dataLimit,'QA_NATIVE_PROJECTION_LIMIT');
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const same=(a,b)=>canonical(a)===canonical(b);
const gameKeys=['schema','exportedAt','game','data','scenarioRef'];
const cloudMetaKeys=['campaignId','baseRevisionId','gameVersion'];
const project=(b)=>({schema:b.schema,version:b.version,mode:b.mode,scenario:b.scenario,data:b.data,assets:b.assets});
function snapshotScenario(b){
 const v=ownSnapshot(b);
 check(v.schema==='open-historia-scenario-bundle/2'&&v.version===2&&v.mode==='full'&&localId(v.scenario?.id)&&v.data&&v.assets,'QA_NATIVE_SCENARIO_SCHEMA');
 return v;
}
const scenarioDigest=b=>hash(canonical(project(b)));
function verifiedBytes(input,expected){
 check(input instanceof Uint8Array&&input.byteLength>=1&&input.byteLength<=50_000_000,'QA_NATIVE_PACKAGE_LIMIT');
 const b=Buffer.from(input);
 check(digest(expected?.sha256)&&expected.bytes===b.length&&hash(b)===expected.sha256,'QA_NATIVE_PACKAGE_IDENTITY');
 return b;
}
export function createQaNativePackageBridge({zipBundle,unzipBundle,splitBundleFiles,restoreBundleFiles}={}){
 check([zipBundle,unzipBundle,splitBundleFiles,restoreBundleFiles].every(x=>typeof x==='function'),'QA_NATIVE_CODEC_REQUIRED');
 const stages=new WeakMap(),bindings=new WeakMap(),cloudStages=new WeakMap();
 async function zip(files){
  const blob=await zipBundle(files);check(blob instanceof Blob&&blob.size>=1&&blob.size<=50_000_000,'QA_NATIVE_PACKAGE_LIMIT');
  return Buffer.from(await blob.arrayBuffer());
 }
 async function buildWorkshopPackage(bundle,licenseText){
  // Preserve declaration/notice exactly. No inherited license auto-assignment.
  const snapshot=snapshotScenario(bundle);
  check(snapshot.license&&typeof licenseText==='string'&&Buffer.byteLength(licenseText)<=65536&&licenseText.trim(),'QA_NATIVE_LICENSE_REQUIRED');
  const split=splitBundleFiles(snapshot);
  const bytes=await zip({...split.files,'scenario.json':JSON.stringify(split.bundle),'LICENSE.txt':licenseText});
  const inspection=await inspectScenarioPackageNativeMapDependencies(bytes);
  return {bytes,sha256:inspection.sha256,packageBytes:inspection.bytes,productionAdmissionAllowed:false};
 }
 async function readWorkshop(input,key){
  const b=verifiedBytes(input,key);
  const receipt=await inspectScenarioPackageNativeMapDependencies(b);
  // First native stage supports no registry-tiled install or music fetch.
  // Default dependencies remain independent and are NOT certified here.
  check(receipt.dependencies.tiled.length===0&&receipt.dependencies.unsupported.length===0,'QA_NATIVE_DEPENDENCY_INSTALL_REQUIRED');
  const archive=await unzipBundle(b),raw=strictJson(Buffer.from(await archive.text('scenario.json')));
  const restored=await restoreBundleFiles(raw,archive);
  for(const [slot,d] of Object.entries(raw.assets))if(d.mode==='file')check(archive.has(d.file)&&restored.assets[slot]?.mode==='embedded','QA_NATIVE_LIFTED_ASSET_MISSING');
  const bundle=snapshotScenario(restored);
  const noticeBytes=await archive.bytes('LICENSE.txt');
  check(noticeBytes instanceof Uint8Array&&noticeBytes.byteLength>0&&noticeBytes.byteLength<=65536,'QA_NATIVE_LICENSE_REQUIRED');
  const notice=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(noticeBytes);
  return {bundle,notice,noticeSha256:hash(noticeBytes),declarationSha256:hash(JSON.stringify(raw.license))};
 }
 async function stageWorkshop(input,expected){
  check(uuid(expected?.scenarioId)&&uuid(expected?.versionId),'QA_NATIVE_VERSION_ID');
  const key={scenarioId:expected.scenarioId,versionId:expected.versionId,sha256:expected.sha256,bytes:expected.bytes};
  const source=await readWorkshop(input,key);
  const stage=Object.freeze({...key,staged:true,simulation:true,dependenciesVerified:false,productionAdmissionAllowed:false});
  stages.set(stage,source);
  return stage;
 }
 // Publication review is unbound to a remote version until reservation.
 // Do not fabricate remote IDs or reuse an install receipt as admission.
 async function inspectReviewedWorkshopPackage(input,expected,localExport){
  check(exact(expected,['sha256','bytes','localScenarioId','licenseDeclarationSha256','licenseNoticeSha256'])&&localId(expected.localScenarioId)&&digest(expected.licenseDeclarationSha256)&&digest(expected.licenseNoticeSha256),'QA_NATIVE_REVIEW_IDENTITY');
  const source=await readWorkshop(input,expected),fresh=snapshotScenario(localExport);
  check(source.bundle.scenario.id===expected.localScenarioId&&fresh.scenario.id===expected.localScenarioId&&same(project(source.bundle),project(fresh)),'QA_NATIVE_LOCAL_SCENARIO_CHANGED');
  check(source.declarationSha256===expected.licenseDeclarationSha256&&source.noticeSha256===expected.licenseNoticeSha256,'QA_NATIVE_REVIEW_LICENSE_MISMATCH');
  return {simulation:true,productionAdmissionAllowed:false,localScenarioId:fresh.scenario.id,localProjectionSha256:scenarioDigest(fresh),license:structuredClone(source.bundle.license),notice:source.notice,licenseDeclarationSha256:source.declarationSha256,licenseNoticeSha256:source.noticeSha256};
 }
 function stagedScenarioBundle(stage){
  const s=stages.get(stage);check(s,'QA_NATIVE_STAGE_REQUIRED');return structuredClone(s.bundle);
 }
 function stagedScenarioInstall(stage,scope,requestId){
  const s=stages.get(stage);check(s,'QA_NATIVE_STAGE_REQUIRED');
  check(exact(scope,['accountId','profileId'])&&uuid(scope.accountId)&&uuid(scope.profileId)&&uuid(requestId),'QA_NATIVE_INSTALL_SCOPE');
  return {bundle:structuredClone(s.bundle),notice:s.notice,receipt:Object.freeze({requestId,accountId:scope.accountId,profileId:scope.profileId,scenarioId:stage.scenarioId,versionId:stage.versionId,packageSha256:stage.sha256,packageBytes:stage.bytes,noticeSha256:s.noticeSha256})};
 }
 function bindScenario(stage,exported){
  const s=stages.get(stage);check(s,'QA_NATIVE_STAGE_REQUIRED');
  const fresh=snapshotScenario(exported),expected=structuredClone(s.bundle);
  // Local name-based IDs may be remapped. Every other serialized scenario
  // field and asset must match exactly as a JSON value, including binary data.
  expected.scenario.id=fresh.scenario.id;
  check(same(project(expected),project(fresh)),'QA_NATIVE_SCENARIO_ROUNDTRIP_MISMATCH');
  const binding=Object.freeze({simulation:true,localScenarioId:fresh.scenario.id,scenarioId:stage.scenarioId,versionId:stage.versionId,packageSha256:stage.sha256,localProjectionSha256:scenarioDigest(fresh),nativeRuntimeVerified:false});
  bindings.set(binding,{stage,scenarioName:fresh.scenario.name});
  return binding;
 }
 function requireBinding(binding,localExport){
  const b=bindings.get(binding);check(b,'QA_NATIVE_BINDING_REQUIRED');
  const fresh=snapshotScenario(localExport);
  check(fresh.scenario.id===binding.localScenarioId&&scenarioDigest(fresh)===binding.localProjectionSha256,'QA_NATIVE_LOCAL_SCENARIO_CHANGED');
  return b;
 }
 async function buildCloudPackage({gameBundle,snapshotsText,binding,localScenarioExport,metadata}){
  const m=ownSnapshot(metadata);
  check(exact(m,cloudMetaKeys)&&uuid(m.campaignId)&&(m.baseRevisionId===null||uuid(m.baseRevisionId))&&typeof m.gameVersion==='string'&&m.gameVersion.trim()===m.gameVersion&&m.gameVersion.length>=1&&m.gameVersion.length<=128,'QA_NATIVE_CLOUD_METADATA');
  const source=requireBinding(binding,localScenarioExport);
  const game=ownSnapshot(gameBundle);
  check(exact(game,gameKeys)&&game.schema==='open-historia-game-bundle/1'&&game.scenarioRef?.scenarioId===binding.localScenarioId&&game.scenarioRef.builtIn===false&&game.scenarioRef.missing===false&&!game.scenarioRef.hubOrigin,'QA_NATIVE_GAME_DEPENDENCY');
  check(snapshotsText===null||typeof snapshotsText==='string','QA_NATIVE_SNAPSHOT_EXPLICIT');
  // Do not call native buildGameZipBlob, which includes diagnostics/settings.
  const cloud={schema:'erafield-cloud-save/1',version:1,...m,dependency:{kind:'workshop',scenarioId:binding.scenarioId,scenarioVersionId:binding.versionId}};
  const projected={schema:game.schema,exportedAt:game.exportedAt,game:game.game,data:game.data,scenarioRef:{scenarioId:binding.scenarioId,scenarioName:source.scenarioName}};
  const files={'cloud.json':JSON.stringify(cloud),'game.json':JSON.stringify(projected)};
  if(snapshotsText!==null){
   check(Buffer.byteLength(snapshotsText)<=32_000_000,'QA_NATIVE_SNAPSHOT_LIMIT');
   const snapshots=strictJson(Buffer.from(snapshotsText),32_000_000,'QA_NATIVE_SNAPSHOT_LIMIT');
   check(Array.isArray(snapshots),'QA_NATIVE_SNAPSHOT_FORMAT');files['snapshots.json']=snapshotsText;
  }
  const bytes=await zip(files),r=await inspectCloudSavePackage(bytes);
  return {bytes,sha256:r.sha256,saveBytes:r.bytes,metadata:Object.freeze({campaignId:m.campaignId,baseRevisionId:m.baseRevisionId,saveSchemaVersion:1,gameVersion:m.gameVersion,dependencyKind:'workshop',scenarioId:binding.scenarioId,scenarioVersionId:binding.versionId}),credentialExclusionVerified:false,nativeImportVerified:false};
 }
 async function stageCloud(input,expected,binding,localScenarioExport){
  check(uuid(expected?.revisionId)&&uuid(expected?.campaignId)&&(expected.baseRevisionId===null||uuid(expected.baseRevisionId)),'QA_NATIVE_CLOUD_METADATA');
  const key={revisionId:expected.revisionId,campaignId:expected.campaignId,baseRevisionId:expected.baseRevisionId,sha256:expected.sha256,bytes:expected.bytes};
  const source=requireBinding(binding,localScenarioExport);
  const bytes=verifiedBytes(input,key),r=await inspectCloudSavePackage(bytes),m=r.structure;
  check(m.campaignId===key.campaignId&&m.baseRevisionId===key.baseRevisionId&&m.dependency.scenarioId===binding.scenarioId&&m.dependency.scenarioVersionId===binding.versionId,'QA_NATIVE_CLOUD_PIN_MISMATCH');
  const archive=await unzipBundle(bytes),game=strictJson(Buffer.from(await archive.text('game.json')));
  // Only rebuild the local reference after the exact version/local copy check.
  game.scenarioRef={scenarioId:binding.localScenarioId,scenarioName:source.scenarioName};
  const snapshotsText=await archive.text('snapshots.json');
  const stage=Object.freeze({...key,scenarioId:binding.scenarioId,versionId:binding.versionId,localScenarioId:binding.localScenarioId,staged:true,simulation:true,nativeImportVerified:false,credentialExclusionVerified:false});
  cloudStages.set(stage,{game,snapshotsText,binding});
  return stage;
 }
 function stagedCloudBundle(stage,localScenarioExport){
  const s=cloudStages.get(stage);check(s,'QA_NATIVE_STAGE_REQUIRED');
  requireBinding(s.binding,localScenarioExport);
  return {bundle:structuredClone(s.game),snapshotsText:s.snapshotsText};
 }

 function describeScenarioBinding(binding,localExport){
  const b=requireBinding(binding,localExport);
  return Object.freeze({...binding,packageBytes:b.stage.bytes});
 }
 function verifyCloudLocalProjection(stage,localScenarioExport,gameBundle,snapshotsText){
  const s=cloudStages.get(stage);check(s,'QA_NATIVE_STAGE_REQUIRED');
  requireBinding(s.binding,localScenarioExport);
  const local=ownSnapshot(gameBundle);
  check(exact(local,gameKeys)&&local.schema===s.game.schema&&local.scenarioRef?.scenarioId===stage.localScenarioId&&local.scenarioRef.builtIn===false&&local.scenarioRef.missing===false&&!local.scenarioRef.hubOrigin,'QA_NATIVE_GAME_DEPENDENCY');
  const parseSnapshots=t=>{
   check(typeof t==='string'&&Buffer.byteLength(t)<=32_000_000,'QA_NATIVE_SNAPSHOT_EXPLICIT');
   const a=strictJson(Buffer.from(t),32_000_000,'QA_NATIVE_SNAPSHOT_LIMIT');check(Array.isArray(a),'QA_NATIVE_SNAPSHOT_FORMAT');return a;
  };
  // Explicit read required; absent archived snapshots mean an empty native list.
  const current=parseSnapshots(snapshotsText),expected=s.snapshotsText===null?[]:parseSnapshots(s.snapshotsText);
  check(same(local.data,s.game.data)&&same(current,expected),'QA_NATIVE_LOCAL_GAME_CHANGED');
  return Object.freeze({...stage,scenarioPackageSha256:s.binding.packageSha256,scenarioLocalProjectionSha256:s.binding.localProjectionSha256,localContentSha256:hash(canonical({scenarioId:stage.localScenarioId,data:local.data,snapshots:current}))});
 }
 const describeCreatorProjection=localExport=>scenarioDigest(snapshotScenario(localExport));
 return Object.freeze({buildWorkshopPackage,describeCreatorProjection,stageWorkshop,inspectReviewedWorkshopPackage,stagedScenarioBundle,stagedScenarioInstall,bindScenario,buildCloudPackage,stageCloud,stagedCloudBundle,describeScenarioBinding,verifyCloudLocalProjection});
}
