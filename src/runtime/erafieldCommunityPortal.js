// Explicit in-process QA portal transport. Not used by the normal renderer.
// It receives a trusted Request adapter; never a bearer, URL or native path.
import { COMMUNITY_ROOT, COMMUNITY_SCHEMA, COMMUNITY_OPERATIONS } from "./erafieldCommunityContract.js";
import {publicationReviews,publicationPreview,publicationReceipt,publicationStopReceipt} from "./erafieldCommunityPublication.js";
import {creatorSources,creatorDescription,creatorSubmissionInput,creatorSubmissionPreview,creatorSubmissionReceipt,creatorSubmissionRecovery} from "./erafieldCreatorSubmission.js";
import {cloudUploadRecovery} from "./erafieldCloudUploadRecovery.js";
const origin="http://127.0.0.1:4180";
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const uuid=v=>typeof v==="string"&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const digest=v=>typeof v==="string"&&v.length===64&&/^[a-f0-9]+$/.test(v);
const local=v=>typeof v==="string"&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v);
const size=v=>Number.isSafeInteger(v)&&v>0&&v<=50_000_000;
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const enabled=["workshopBrowse","workshopInstall","cloudList","cloudRestore","cloudResolve"];
async function read(response,limit){
 check(response instanceof Response&&!response.redirected&&(!response.url||new URL(response.url).origin===origin)&&response.headers.get("content-type")?.split(";")[0]==="application/json"&&response.body,"QA_PORTAL_RESPONSE");
 const reader=response.body.getReader(),chunks=[];let total=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;if(!(value instanceof Uint8Array)||total+value.byteLength>limit){await reader.cancel();check(false,"QA_PORTAL_RESPONSE_LIMIT");}chunks.push(value);total+=value.byteLength;}
 }finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.byteLength;}
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
export function createQaCommunityPortal({request,allowCloudUpload=false,allowWorkshopPublish=false,allowCreatorSubmission=false,allowWorkshopSocial=false,allowWorkshopReviews=false}={}){
 check(typeof request==="function"&&typeof allowCloudUpload==="boolean"&&typeof allowWorkshopPublish==="boolean"&&typeof allowCreatorSubmission==="boolean"&&typeof allowWorkshopSocial==="boolean"&&typeof allowWorkshopReviews==="boolean"&&(!allowWorkshopReviews||allowWorkshopSocial)&&(!allowCreatorSubmission||allowWorkshopPublish),"QA_PORTAL_TRANSPORT");
 let ready=false;
 async function call(path,method="GET",input=null){
  const body=input===null?null:JSON.stringify(input);
  if(body!==null)check(new TextEncoder().encode(body).length<=16384,"QA_PORTAL_METADATA_LIMIT");
  const res=await request(new Request(origin+COMMUNITY_ROOT+path,{method,cache:"no-store",redirect:"error",...(body===null?{}:{headers:{"Content-Type":"application/json"},body})}));
  const r=await read(res,res.ok?8_000_000:8192);
  if(!res.ok){const code=typeof r?.error?.code==="string"&&/^[A-Z][A-Z0-9_]{0,79}$/.test(r.error.code)?r.error.code:"COMMUNITY_UNAVAILABLE";throw Object.assign(Error(code),{code,status:res.status});}
  check(res.status===200,"QA_PORTAL_RESPONSE");return r;
 }
 async function capabilities(){
  ready=false;const c=await call("/capabilities");
  check(exact(c,["schema","mode","reason","operations","productionReady",...(allowCreatorSubmission?["creatorSubmission"]:[]),...(allowWorkshopSocial?["workshopSocial"]:[]),...(allowWorkshopReviews?["workshopReviews"]:[])])&&(!allowWorkshopReviews||c.workshopReviews===true)&&(!allowWorkshopSocial||c.workshopSocial===true)&&(!allowCreatorSubmission||c.creatorSubmission===true)&&c.schema===COMMUNITY_SCHEMA&&c.mode==="isolated-qa"&&c.reason==="DISPOSABLE_SYNTHETIC_SERVICE"&&c.productionReady===false&&exact(c.operations,COMMUNITY_OPERATIONS)&&COMMUNITY_OPERATIONS.every(k=>c.operations[k]===(enabled.includes(k)||(k==="cloudUpload"&&allowCloudUpload)||(k==="workshopPublish"&&allowWorkshopPublish))),"QA_PORTAL_UNAVAILABLE");
  ready=true;return c;
 }
 async function discoverWorkshop(query={}){
  check(ready,"QA_PORTAL_UNAVAILABLE");check(query&&typeof query==="object"&&!Array.isArray(query)&&Object.keys(query).every(k=>["sort","q","category","tag","limit"].includes(k)),"QA_PORTAL_METADATA");
  const params=new URLSearchParams(Object.entries(query).map(([k,v])=>[k,String(v)]));
  const r=await call("/workshop"+(params.size?"?"+params:""));
  check(r.simulation===true&&Array.isArray(r.items)&&r.items.length<=50&&r.items.every(x=>uuid(x.scenarioId)&&uuid(x.versionId)&&size(x.packageBytes)),"QA_PORTAL_RESPONSE");
  check(r.featured===undefined||Array.isArray(r.featured)&&r.featured.length<=5&&r.featured.every(x=>uuid(x.scenarioId)&&uuid(x.versionId)&&size(x.packageBytes)),"QA_PORTAL_RESPONSE");
  return {items:r.items,featured:r.featured??[]};
 }
 async function searchWorkshop(query={}){return (await discoverWorkshop(query)).items;}
 async function installWorkshop(m){
  check(ready,"QA_PORTAL_UNAVAILABLE");check(exact(m,["requestId","scenarioId","versionId"])&&Object.values(m).every(uuid),"QA_PORTAL_METADATA");
  const wanted={...m},r=await call("/workshop/install","POST",wanted);
  check(r.simulation===true&&r.productionSyncVerified===false&&r.localImportCommitted===true&&r.localScenarioId==="workshop-"+wanted.requestId&&r.scenarioId===wanted.scenarioId&&r.versionId===wanted.versionId&&digest(r.packageSha256)&&size(r.packageBytes)&&typeof r.registryRecorded==="boolean"&&typeof r.replayed==="boolean","QA_PORTAL_RESPONSE");return r;
 }
 async function listSaves(){
  check(ready,"QA_PORTAL_UNAVAILABLE");const r=await call("/cloud/saves");
  check(r.simulation===true&&r.quotaBytes===50_000_000&&Number.isSafeInteger(r.chargedBytes)&&r.chargedBytes>=0&&r.chargedBytes<=r.quotaBytes&&Array.isArray(r.campaigns)&&Array.isArray(r.revisions)&&Array.isArray(r.localScenarioCandidates)&&r.campaigns.length<=10000&&r.revisions.length<=10000&&r.localScenarioCandidates.length<=4096&&r.revisions.every(x=>[x.campaignId,x.revisionId,x.scenarioId,x.scenarioVersionId].every(uuid)&&size(x.bytes)&&digest(x.sha256)),"QA_PORTAL_RESPONSE");return r;
 }
 async function restoreSave(m){
  check(ready,"QA_PORTAL_UNAVAILABLE");check(exact(m,["requestId","revisionId","localScenarioId"])&&uuid(m.requestId)&&uuid(m.revisionId)&&typeof m.localScenarioId==="string"&&m.localScenarioId.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(m.localScenarioId),"QA_PORTAL_METADATA");
  const wanted={...m},r=await call("/cloud/restore","POST",wanted);
  check(r.simulation===true&&r.productionSyncVerified===false&&r.localImportCommitted===true&&r.localGameId==="cloud-"+wanted.requestId&&r.revisionId===wanted.revisionId&&typeof r.registryRecorded==="boolean"&&typeof r.replayed==="boolean","QA_PORTAL_RESPONSE");return r;
 }
 async function resolveSave(m){
  check(ready,"QA_PORTAL_UNAVAILABLE");check(exact(m,["requestId","campaignId","expectedHead","alternateRevision","selectedRevision"])&&Object.values(m).every(uuid),"QA_PORTAL_METADATA");
  const wanted={...m},r=await call("/cloud/resolve","POST",wanted);
  check(r.simulation===true&&r.campaignId===wanted.campaignId&&r.selectedRevisionId===wanted.selectedRevision,"QA_PORTAL_RESPONSE");return r;
 }
 function uploadReady(){check(ready&&allowCloudUpload,"QA_PORTAL_UNAVAILABLE");}
 async function recoverUpload(){uploadReady();const r=await call("/cloud/upload/recover");check(cloudUploadRecovery(r)!==null,"QA_PORTAL_RESPONSE");return r;}
 async function prepareUpload(m){
  uploadReady();check(exact(m,["requestId","localGameId","newCampaign"])&&uuid(m.requestId)&&local(m.localGameId)&&typeof m.newCampaign==="boolean","QA_PORTAL_METADATA");
  const wanted={...m},r=await call("/cloud/upload/prepare","POST",wanted);
  check(exact(r,["schema","simulation","productionSyncVerified","audience","requestId","localGameId","campaignId","baseRevisionId","scenarioId","versionId","sha256","bytes","newCampaign"])&&r.schema==="erafield-qa-cloud-upload-preview/1"&&r.simulation===true&&r.productionSyncVerified===false&&r.audience==="private-account"&&r.requestId===wanted.requestId&&r.localGameId===wanted.localGameId&&r.newCampaign===wanted.newCampaign&&[r.campaignId,r.scenarioId,r.versionId].every(uuid)&&(r.newCampaign?r.baseRevisionId===null:uuid(r.baseRevisionId))&&digest(r.sha256)&&size(r.bytes),"QA_PORTAL_RESPONSE");return r;
 }
 async function confirmUpload(m){
  uploadReady();check(exact(m,["requestId","sha256","acknowledge"])&&uuid(m.requestId)&&digest(m.sha256)&&m.acknowledge==="private-account","QA_PORTAL_METADATA");
  const wanted={...m},r=await call("/cloud/upload/confirm","POST",wanted);
  check(r.simulation===true&&r.remoteAccepted===true&&r.productionSyncVerified===false&&r.requestId===wanted.requestId&&r.sha256===wanted.sha256&&uuid(r.revisionId)&&["advanced","conflict"].includes(r.outcome)&&typeof r.registryRecorded==="boolean","QA_PORTAL_RESPONSE");return r;
 }
 async function cancelUpload(m){
  uploadReady();check(exact(m,["requestId"])&&uuid(m.requestId),"QA_PORTAL_METADATA");
  const wanted={...m},r=await call("/cloud/upload/cancel","POST",wanted);
  check(exact(r,["simulation","requestId","cancelled"])&&r.simulation===true&&r.requestId===wanted.requestId&&r.cancelled===true,"QA_PORTAL_RESPONSE");return r;
 }
 async function stopUpload(m){
  uploadReady();check(exact(m,["requestId","acknowledge"])&&uuid(m.requestId)&&m.acknowledge==="no-rollback","QA_PORTAL_METADATA");
  const wanted={...m},r=await call("/cloud/upload/stop","POST",wanted);
  check(exact(r,["simulation","requestId","retriesStopped","remoteAccepted","revisionId","rollbackPerformed"])&&r.simulation===true&&r.requestId===wanted.requestId&&r.retriesStopped===true&&r.rollbackPerformed===false&&(r.remoteAccepted===true?uuid(r.revisionId):r.remoteAccepted===null&&r.revisionId===null),"QA_PORTAL_RESPONSE");return r;
 }
 function publishReady(){check(ready&&allowWorkshopPublish,"QA_PORTAL_UNAVAILABLE");}
 async function listReviewed(){
  publishReady();const r=await call("/workshop/publish/reviews");
  check(publicationReviews(r)!==null,"QA_PORTAL_RESPONSE");return r;
 }
 async function preparePublication(m){
  publishReady();check(exact(m,["requestId","reviewId"])&&Object.values(m).every(uuid),"QA_PORTAL_METADATA");
  const wanted={...m},r=await call("/workshop/publish/prepare","POST",wanted);
  check(publicationPreview(r,wanted)!==null,"QA_PORTAL_RESPONSE");return r;
 }
 async function confirmPublication(m){
  publishReady();check(exact(m,["requestId","reviewId","sha256","licenseDeclarationSha256","licenseNoticeSha256","acknowledge"])&&uuid(m.requestId)&&uuid(m.reviewId)&&[m.sha256,m.licenseDeclarationSha256,m.licenseNoticeSha256].every(digest)&&m.acknowledge==="public-workshop","QA_PORTAL_METADATA");
  const wanted={...m},r=await call("/workshop/publish/confirm","POST",wanted);
  check(publicationReceipt(r,wanted),"QA_PORTAL_RESPONSE");return r;
 }
 async function cancelPublication(m){
  publishReady();check(exact(m,["requestId"])&&uuid(m.requestId),"QA_PORTAL_METADATA");
  const wanted={...m},r=await call("/workshop/publish/cancel","POST",wanted);
  check(exact(r,["simulation","requestId","cancelled"])&&r.simulation===true&&r.requestId===wanted.requestId&&r.cancelled===true,"QA_PORTAL_RESPONSE");return r;
 }
 async function stopPublication(m){
  publishReady();check(exact(m,["requestId","acknowledge"])&&uuid(m.requestId)&&m.acknowledge==="no-rollback","QA_PORTAL_METADATA");
  const wanted={...m},r=await call("/workshop/publish/stop","POST",wanted);
  check(publicationStopReceipt(r,wanted.requestId),"QA_PORTAL_RESPONSE");return r;
 }
 function creatorReady(){check(ready&&allowCreatorSubmission,"QA_PORTAL_UNAVAILABLE");}
 async function recoverSubmission(){
  creatorReady();const r=await call("/workshop/creator/recover");check(creatorSubmissionRecovery(r)!==null,"QA_PORTAL_RESPONSE");return r;
 }
 async function listCreatorSources(){
  creatorReady();const r=await call("/workshop/creator/sources");check(creatorSources(r)!==null,"QA_PORTAL_RESPONSE");return r;
 }
 async function describeCreatorSource(localScenarioId){
  creatorReady();check(local(localScenarioId),"QA_PORTAL_METADATA");const r=await call("/workshop/creator/describe","POST",{localScenarioId});check(creatorDescription(r,localScenarioId)!==null,"QA_PORTAL_RESPONSE");return r;
 }
 async function prepareSubmission(m){
  creatorReady();const wanted=creatorSubmissionInput(m);check(wanted!==null,"QA_PORTAL_METADATA");const r=await call("/workshop/creator/prepare","POST",wanted);check(creatorSubmissionPreview(r,wanted)!==null,"QA_PORTAL_RESPONSE");return r;
 }
 async function confirmSubmission(m){
  creatorReady();check(exact(m,["requestId","sha256","submissionEvidenceSha256","acknowledge"])&&uuid(m.requestId)&&digest(m.sha256)&&digest(m.submissionEvidenceSha256)&&m.acknowledge==="public-workshop","QA_PORTAL_METADATA");const wanted={...m},r=await call("/workshop/creator/confirm","POST",wanted);check(creatorSubmissionReceipt(r,wanted),"QA_PORTAL_RESPONSE");return r;
 }
 async function cancelSubmission(m){
  creatorReady();check(exact(m,["requestId"])&&uuid(m.requestId),"QA_PORTAL_METADATA");const r=await call("/workshop/creator/cancel","POST",{...m});check(exact(r,["simulation","requestId","cancelled"])&&r.simulation===true&&r.requestId===m.requestId&&r.cancelled===true,"QA_PORTAL_RESPONSE");return r;
 }
 async function stopSubmission(m){
  creatorReady();check(exact(m,["requestId","acknowledge"])&&uuid(m.requestId)&&m.acknowledge==="no-rollback","QA_PORTAL_METADATA");const r=await call("/workshop/creator/stop","POST",{...m});check(publicationStopReceipt(r,m.requestId),"QA_PORTAL_RESPONSE");return r;
 }
 function socialReady(){check(ready&&allowWorkshopSocial,"QA_PORTAL_UNAVAILABLE");}
 async function socialCall(path,m,extra=[]){
  socialReady();check(exact(m,["scenarioId","versionId",...extra])&&uuid(m.scenarioId)&&uuid(m.versionId),"QA_PORTAL_METADATA");
  if(extra.includes("stars"))check(Number.isInteger(m.stars)&&m.stars>=1&&m.stars<=5,"QA_PORTAL_METADATA");
  if(extra.includes("enabled"))check(typeof m.enabled==="boolean","QA_PORTAL_METADATA");
  const r=await call("/workshop/social/"+path,"POST",{...m});check(r.simulation===true&&r.scenarioId===m.scenarioId&&r.versionId===m.versionId,"QA_PORTAL_RESPONSE");return r;
 }
 const loadCreator=m=>socialCall("creator",m);
 const loadSocial=m=>socialCall("state",m);
 const rateScenario=m=>socialCall("rate",m,["stars"]);
 const bookmarkScenario=m=>socialCall("bookmark",m,["enabled"]);
 async function loadBookmarks(){socialReady();const r=await call("/workshop/social/bookmarks");check(exact(r,["simulation","items"])&&r.simulation===true&&Array.isArray(r.items)&&r.items.length<=24,"QA_PORTAL_RESPONSE");return r;}
 function reviewReady(){check(ready&&allowWorkshopReviews,"QA_PORTAL_UNAVAILABLE");}
 async function reviewCall(path,m,fields){reviewReady();check(exact(m,fields)&&fields.filter(k=>k.endsWith("Id")&&k!=="expectedRevisionId").every(k=>uuid(m[k])),"QA_PORTAL_METADATA");if(fields.includes("expectedRevisionId"))check((m.expectedRevisionId===null||uuid(m.expectedRevisionId))&&(m.body===null||typeof m.body==="string"&&[...m.body].length<=2000),"QA_PORTAL_METADATA");if(path==="report")check(["harassment","spam","content","other"].includes(m.category)&&typeof m.explanation==="string"&&[...m.explanation].length<=1000,"QA_PORTAL_METADATA");const r=await call("/workshop/reviews/"+path,"POST",{...m});check(r.simulation===true,"QA_PORTAL_RESPONSE");return r;}
 const listWrittenReviews=m=>reviewCall("list",m,["scenarioId","versionId"]);
 const loadOwnReview=m=>reviewCall("own",m,["scenarioId"]);
 const writeReview=m=>reviewCall("write",m,["requestId","scenarioId","versionId","expectedRevisionId","body"]);
 const reportReview=m=>reviewCall("report",m,["requestId","scenarioId","versionId","revisionId","category","explanation"]);
 return Object.freeze({listWrittenReviews,loadOwnReview,writeReview,reportReview,loadCreator,loadSocial,rateScenario,bookmarkScenario,loadBookmarks,capabilities,searchWorkshop,discoverWorkshop,installWorkshop,listSaves,restoreSave,resolveSave,recoverUpload,prepareUpload,confirmUpload,cancelUpload,stopUpload,listReviewed,preparePublication,confirmPublication,cancelPublication,stopPublication,listCreatorSources,describeCreatorSource,prepareSubmission,confirmSubmission,cancelSubmission,stopSubmission,recoverSubmission});
}
