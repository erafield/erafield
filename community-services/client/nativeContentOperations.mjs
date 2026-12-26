// Trusted native-host workflow. Not renderer/HTTP authority. All archive
// decoding uses the existing native codec after the strict service envelope.
// Storage and outbound package reviews are independently admitted by the host.
import {createHash} from 'node:crypto';
import {exact,uuid,digest,size,workshopMetadata,cloudMetadata,check} from '../api/contentWriterContracts.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {isWorkshopDistributionPolicy,verifyWorkshopArchiveAdmission} from '../api/workshopDistributionAdmission.mjs';
import {inspectScenarioPackageNativeMapDependencies,inspectCloudSavePackage} from '../validation/zipEnvelope.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const project=b=>({schema:b.schema,version:b.version,mode:b.mode,scenario:b.scenario,data:b.data,assets:b.assets});
const local=v=>typeof v==='string'&&v.length>0&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v)&&!/[^a-z0-9-]/.test(v);
const result=(phase,extra={})=>Object.freeze({phase,...extra});
// Domain-separated deterministic UUIDv8 for the ordinary one-copy action.
// No random operation ID on retry. Version and profile (not mutable titles)
// own installation; account, revision and exact local dependency own restore.
export function nativeInstallRequestId(profileId,scenarioId,versionId){
 requireInput([profileId,scenarioId,versionId].every(uuid));
 return operationId(['erafield-native-install/1',profileId,scenarioId,versionId]);
}
export function nativeRestoreRequestId(profileId,accountId,revisionId,localScenarioId){
 requireInput([profileId,accountId,revisionId].every(uuid)&&local(localScenarioId));
 return operationId(['erafield-native-restore/1',profileId,accountId,revisionId,localScenarioId]);
}
function operationId(parts){
 const b=createHash('sha256').update(JSON.stringify(parts)).digest().subarray(0,16);
 b[6]=(b[6]&15)|128;b[8]=(b[8]&63)|128;
 const h=b.toString('hex');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
}
const requireInput=v=>check(v,'INVALID_NATIVE_CONTENT_INPUT');
const verify=(bytes,receipt,expected)=>{
 requireInput(Buffer.isBuffer(bytes)&&size(bytes.length)&&digest(receipt?.sha256)&&receipt.sha256===hash(bytes)&&receipt.bytes===bytes.length&&expected.bytes===bytes.length&&expected.sha256===receipt.sha256);
};
export function createNativeContentOperations({content,storage,profileId,getAccountState,zipBundle,unzipBundle,splitBundleFiles,restoreBundleFiles,reviewOutbound,workshopOnly=false,distributionPolicy=null}={}){
 requireInput(typeof workshopOnly==='boolean'&&(distributionPolicy===null||workshopOnly&&isWorkshopDistributionPolicy(distributionPolicy)&&typeof storage?.installAdmittedScenario==='function')&&uuid(profileId)&&['stageWorkshop','takeArchive','stageUpload',...(workshopOnly?[]:['stageCloud'])].every(k=>typeof content?.[k]==='function')&&
 [...(distributionPolicy===null?['installScenario']:[]),'captureCreator',...(workshopOnly?[]:['binding','restoreCampaign','captureCampaign'])].every(k=>typeof storage?.[k]==='function')&&
 [getAccountState,zipBundle,unzipBundle,splitBundleFiles,restoreBundleFiles,reviewOutbound].every(f=>typeof f==='function'));
 let busy=false,closed=false;
 const account=()=>{const x=getAccountState();return x?.phase==='verified'&&uuid(x.account?.accountId)&&x.account.emailVerified===true&&x.account.profileComplete===true?x:null;};
 async function run(fn){
  if(closed)return result('unavailable');if(busy)return result('busy');busy=true;
  try{return await fn();}catch(e){return result(['NATIVE_COMMUNITY_REVIEW_REQUIRED','NATIVE_COMMUNITY_BINDING_REQUIRED','NATIVE_COMMUNITY_BINDING_CHANGED','NATIVE_COMMUNITY_BINDING_MISMATCH','NATIVE_COMMUNITY_PENDING_TURN','NATIVE_COMMUNITY_SELECTION_REQUIRED','NATIVE_COMMUNITY_PROFILE_LOST'].includes(e?.code)?e.code.toLowerCase():'unavailable');}finally{busy=false;}
 }
 const live=(selected,privateOperation)=>!closed&&(!privateOperation||account()===selected);
 async function zip(files){const blob=await zipBundle(files);requireInput(blob instanceof Blob&&size(blob.size));return Buffer.from(await blob.arrayBuffer());}
 async function outbound(kind,selected,meta,inspection,captureReviewSha256){
  const query=Object.freeze({kind,profileId,accountId:selected.account.accountId,metadataSha256:hash(canonical(meta)),packageSha256:inspection.sha256,packageBytes:inspection.bytes,captureReviewSha256});
  const evidence=await reviewOutbound(query,inspection);
  requireInput(exact(evidence,['kind','profileId','accountId','metadataSha256','packageSha256','packageBytes','captureReviewSha256','reviewSha256'])&&Object.keys(query).every(k=>evidence[k]===query[k])&&digest(evidence.reviewSha256));
  return evidence.reviewSha256;
 }
 async function installWorkshop(input,requestId,isCurrent=()=>true){
  if(typeof isCurrent!=='function'||!exact(input,['scenarioId','versionId','packageBytes'])||!uuid(input.scenarioId)||!uuid(input.versionId)||!size(input.packageBytes)||!uuid(requestId))return result('invalid_input');
  const target=Object.freeze({...input});
  return run(async()=>{
   const r=await content.stageWorkshop(target);if(r.phase!=='verified_archive')return r;
   const entry=await content.takeArchive(r.handle);if(!entry||closed||!isCurrent())return result('selection_changed');
   const {bytes,inspection,receipt}=entry;
   requireInput(distributionPolicy===null?!entry.admission:!!entry.admission);
   requireInput(receipt.scenarioId===target.scenarioId&&receipt.versionId===target.versionId&&receipt.packageBytes===target.packageBytes);
   verify(bytes,inspection,{bytes:target.packageBytes,sha256:receipt.sha256});
   requireInput(inspection.dependencies?.tiled?.length===0&&inspection.dependencies?.unsupported?.length===0);
   const archive=await unzipBundle(bytes),raw=strictJson(Buffer.from(await archive.bytes('scenario.json')));
   const bundle=await restoreBundleFiles(raw,archive);
   for(const [slot,d] of Object.entries(raw.assets))if(d.mode==='file')requireInput(archive.has(d.file)&&bundle.assets[slot]?.mode==='embedded');
   const noticeBytes=await archive.bytes('LICENSE.txt');
   requireInput(noticeBytes instanceof Uint8Array&&noticeBytes.length>0&&noticeBytes.length<=65536);
   const notice=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(noticeBytes);
   requireInput(hash(Buffer.from(notice,'utf8'))===hash(noticeBytes));
   if(closed||!isCurrent())return result('selection_changed');
   // Public install is guest-capable. No fabricated canonical account.
   // Storage's independently reviewed decision binds the entire exact input.
   const install={bundle,notice,receipt:{requestId,accountId:null,profileId,scenarioId:target.scenarioId,versionId:target.versionId,packageSha256:inspection.sha256,packageBytes:inspection.bytes,noticeSha256:hash(noticeBytes)}};
   // Explicit successor contract on the SAME authoritative storage owner.
   // An old controlled-review storage adapter cannot silently accept dynamic proof.
   let installed;
   if(distributionPolicy!==null){
    const admission=verifyWorkshopArchiveAdmission(distributionPolicy,entry.admission,receipt,raw.license,noticeBytes);
    if(closed||!isCurrent())return result('selection_changed');
    try{
     installed=await storage.installAdmittedScenario({...install,admission:Object.freeze({proof:entry.admission.proof,nonce:entry.admission.nonce,...admission})},()=>!closed&&isCurrent());
     if(closed||!isCurrent()||installed?.localScenarioId!=='workshop-'+requestId||typeof installed.replayed!=='boolean')return result('outcome_unknown');
    }catch{return result('outcome_unknown');}
   }else installed=storage.installScenario(install);
   return result('installed',{localScenarioId:installed.localScenarioId,replayed:installed.replayed});
  });
 }
 async function restoreCloud(revision,localScenarioId,requestId,isCurrent=()=>true){
  if(typeof isCurrent!=='function'||!local(localScenarioId)||!uuid(requestId)||!revision||![revision.revisionId,revision.campaignId,revision.scenarioId,revision.scenarioVersionId].every(uuid)||!digest(revision.sha256)||!size(revision.bytes))return result('invalid_input');
  return run(async()=>{
   const selected=account();if(!selected)return result('sign_in_required');
   const binding=storage.binding(localScenarioId);
   if(binding.scenarioId!==revision.scenarioId||binding.versionId!==revision.scenarioVersionId)return result('dependency_mismatch');
   const r=await content.stageCloud(revision);if(r.phase!=='verified_archive')return r;
   const entry=content.takeArchive(r.handle);if(!entry||!live(selected,true)||!isCurrent())return result('session_changed');
   requireInput(entry.receipt===revision);
   const {bytes,inspection}=entry,m=inspection.structure;
   verify(bytes,inspection,revision);
   requireInput(m.campaignId===revision.campaignId&&m.baseRevisionId===revision.baseRevisionId&&m.dependency.kind==='workshop'&&m.dependency.scenarioId===binding.scenarioId&&m.dependency.scenarioVersionId===binding.versionId);
   const archive=await unzipBundle(bytes),bundle=strictJson(Buffer.from(await archive.bytes('game.json')),32_000_000,'CLOUD_GAME_LIMIT');
   const snapshots=archive.has('snapshots.json')?strictJson(Buffer.from(await archive.bytes('snapshots.json')),32_000_000,'CLOUD_SNAPSHOT_LIMIT'):[];
   bundle.scenarioRef={scenarioId:localScenarioId,scenarioName:bundle.scenarioRef.scenarioName};
   if(!live(selected,true)||!isCurrent())return result('session_changed');
   const fresh=storage.binding(localScenarioId);
   requireInput(canonical(fresh)===canonical(binding));if(!isCurrent())return result('selection_changed');
   const restored=storage.restoreCampaign({bundle,snapshots,receipt:{requestId,accountId:selected.account.accountId,profileId,campaignId:revision.campaignId,revisionId:revision.revisionId,baseRevisionId:revision.baseRevisionId,scenarioId:binding.scenarioId,versionId:binding.versionId,localScenarioId,scenarioPackageSha256:binding.packageSha256,scenarioLocalProjectionSha256:binding.localProjectionSha256,sha256:revision.sha256,bytes:revision.bytes}});
   return result('restored',{localGameId:restored.localGameId,replayed:restored.replayed});
  });
 }
 async function stageCloudUpload(gameId,metadata,isCurrent=()=>true){
  if(typeof isCurrent!=='function'||!local(gameId)||!exact(metadata,['requestId','campaignId','baseRevisionId','gameVersion'])||!uuid(metadata.requestId)||!uuid(metadata.campaignId)||!(metadata.baseRevisionId===null||uuid(metadata.baseRevisionId)))return result('invalid_input');
  const m=Object.freeze({...metadata});
  return run(async()=>{
   const selected=account();if(!selected)return result('sign_in_required');
   const c=storage.captureCampaign(gameId),b=c.binding,g=c.bundle;
   requireInput(b.profileId===profileId&&g.scenarioRef.scenarioId===b.localScenarioId&&g.scenarioRef.builtIn===false&&g.scenarioRef.missing===false&&!g.scenarioRef.hubOrigin&&digest(c.reviewSha256));
   const manifest={schema:'erafield-cloud-save/1',version:1,campaignId:m.campaignId,baseRevisionId:m.baseRevisionId,gameVersion:m.gameVersion,dependency:{kind:'workshop',scenarioId:b.scenarioId,scenarioVersionId:b.versionId}};
   const game={schema:g.schema,exportedAt:g.exportedAt,game:g.game,data:g.data,scenarioRef:{scenarioId:b.scenarioId,scenarioName:g.scenarioRef.scenarioName}};
   const bytes=await zip({'cloud.json':JSON.stringify(manifest),'game.json':JSON.stringify(game),'snapshots.json':c.snapshotsText});
   const inspection=await inspectCloudSavePackage(bytes);
   const meta=cloudMetadata({...m,saveSha256:inspection.sha256,saveBytes:inspection.bytes,saveSchemaVersion:1,dependencyKind:'workshop',scenarioId:b.scenarioId,scenarioVersionId:b.versionId});
   if(!live(selected,true))return result('session_changed');
   const outboundReviewSha256=await outbound('cloud',selected,meta,inspection,c.reviewSha256);
   if(!live(selected,true)||!isCurrent())return result('session_changed');
   return content.stageUpload('cloud',meta,bytes,{schema:'erafield-local-content-source/1',profileId,localId:gameId,captureReviewSha256:c.reviewSha256,outboundReviewSha256});
  });
 }
 async function stagePublication(localScenarioId,input,isCurrent=()=>true){
  if(typeof isCurrent!=='function'||!local(localScenarioId)||!exact(input,['requestId','scenarioId','expectedVersionId','title','categories','tags','license','notice','reviewId','submissionEvidenceSha256'])||!input.license||typeof input.notice!=='string'||!input.notice.trim()||Buffer.byteLength(input.notice)>65536)return result('invalid_input');
  return run(async()=>{
   const selected=account();if(!selected)return result('sign_in_required');
   const m=structuredClone(input),c=await storage.captureCreator(localScenarioId,()=>live(selected,true)&&isCurrent());
   if(!live(selected,true)||!isCurrent())return result('session_changed');
   requireInput(c.source.status==='candidate'&&uuid(c.source.sourceId)&&digest(c.reviewSha256)&&c.bundle.scenario.id===localScenarioId);
   const projectionSha256=hash(canonical(project(c.bundle))),bundle={...c.bundle,license:m.license};
   const split=await splitBundleFiles(bundle);
   const bytes=await zip({...split.files,'scenario.json':JSON.stringify(split.bundle),'LICENSE.txt':m.notice});
   const inspection=await inspectScenarioPackageNativeMapDependencies(bytes);
   const meta=workshopMetadata({requestId:m.requestId,scenarioId:m.scenarioId,expectedVersionId:m.expectedVersionId,title:m.title,sha256:inspection.sha256,bytes:inspection.bytes,categories:m.categories,tags:m.tags,profileId,localScenarioId,nativeSourceId:c.source.sourceId,reviewId:m.reviewId,localProjectionSha256:projectionSha256,licenseDeclarationSha256:hash(JSON.stringify(m.license)),licenseNoticeSha256:hash(Buffer.from(m.notice)),submissionEvidenceSha256:m.submissionEvidenceSha256});
   if(!live(selected,true))return result('session_changed');
   const outboundReviewSha256=await outbound('workshop',selected,meta,inspection,c.reviewSha256);
   if(!live(selected,true)||!isCurrent())return result('session_changed');
   return content.stageUpload('workshop',meta,bytes,{schema:'erafield-local-content-source/1',profileId,localId:localScenarioId,captureReviewSha256:c.reviewSha256,outboundReviewSha256});
  });
 }
 const installDefault=(input,isCurrent)=>{
  if(!input||!uuid(input.scenarioId)||!uuid(input.versionId))return Promise.resolve(result('invalid_input'));
  return installWorkshop(input,nativeInstallRequestId(profileId,input.scenarioId,input.versionId),isCurrent);
 };
 const restoreDefault=(revision,isCurrent)=>{
  const selected=account();if(!selected)return Promise.resolve(result('sign_in_required'));
  if(!revision||![revision.revisionId,revision.scenarioId,revision.scenarioVersionId].every(uuid))return Promise.resolve(result('invalid_input'));
  const localScenarioId='workshop-'+nativeInstallRequestId(profileId,revision.scenarioId,revision.scenarioVersionId);
  return restoreCloud(revision,localScenarioId,nativeRestoreRequestId(profileId,selected.account.accountId,revision.revisionId,localScenarioId),isCurrent);
 };
 return Object.freeze({installWorkshop,installDefault,stagePublication,...(workshopOnly?{}:{restoreCloud,restoreDefault,stageCloudUpload}),dispose(){closed=true;}});
}
