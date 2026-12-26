import {normalizeGameDate} from "./gameDates.js";
import {cloudUploadRecovery} from "./erafieldCloudUploadRecovery.js";
import {publicationCreations,publicationReviews,publicationPreview,publicationReceipt,publicationStopReceipt} from "./erafieldCommunityPublication.js";
import {creatorSources,creatorDescription,creatorSubmissionInput,creatorSubmissionPreview,creatorSubmissionReceipt,creatorSubmissionRecovery} from "./erafieldCreatorSubmission.js";
// UI state owner: trusted injected QA portal only. No ambient transport or credentials.
const uuid=v=>typeof v==="string"&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const local=v=>typeof v==="string"&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v);
const digest=v=>typeof v==="string"&&v.length===64&&/^[a-f0-9]+$/.test(v);
const bytes=v=>Number.isSafeInteger(v)&&v>0&&v<=50_000_000;
const bounded=(v,max)=>typeof v==="string"&&[...v].length<=max&&v.trim().length>0&&!Array.from(v).some(c=>{const n=c.codePointAt(0);return n<32||n>=127&&n<=159;});
const check=(v,code="COMMUNITY_VIEW_INVALID")=>{if(!v)throw Object.assign(Error(code),{code});};
const key=x=>x.scenarioId+"/"+x.versionId;
const freeze=v=>{if(v&&typeof v==="object"){for(const x of Object.values(v))freeze(x);Object.freeze(v);}return v;};
const uniq=(rows,k)=>new Set(rows.map(k)).size===rows.length;
const sorts=["new","updated","top_rated","trending","most_downloaded"];
const categories=["historical","alternate-history","fictional","modern-day"];
const project=(v,k)=>Object.fromEntries(k.map(x=>[x,v[x]]));
function queryOf(input){
 const q={q:"",sort:"new",category:"",limit:24,...input};
 check(Object.keys(q).length===4&&typeof q.q==="string"&&[...q.q].length<=128&&sorts.includes(q.sort)&&["",...categories].includes(q.category)&&q.limit===24,"COMMUNITY_QUERY_INVALID");
 return {q:q.q,sort:q.sort,...(q.category?{category:q.category}:{}),limit:q.limit};
}
const presentationText=(v,max,multiline=false)=>typeof v==="string"&&v.trim().length>0&&[...v].length<=max&&![...v].some(c=>{
 const n=c.codePointAt(0);return n<32&&!(multiline&&[9,10,13].includes(n))||n>=127&&n<=159||n>=0xd800&&n<=0xdfff;
});
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
function presentationOf(p){
 if(p===undefined||p===null)return null;
 check(exact(p,["description","startDate","cover"])&&(p.description===null||presentationText(p.description,4000,true))&&(p.startDate===null||presentationText(p.startDate,64)));
 let cover=null;
 if(p.cover!==null){
  const c=p.cover;
  check(exact(c,["sha256","bytes","width","height","base64","attribution","source","license"])&&digest(c.sha256)&&Number.isSafeInteger(c.bytes)&&c.bytes>=57&&c.bytes<=64000&&Number.isSafeInteger(c.width)&&c.width>0&&c.width<=1024&&Number.isSafeInteger(c.height)&&c.height>0&&c.height<=768&&[c.attribution,c.source,c.license].every(v=>presentationText(v,256))&&typeof c.base64==="string"&&c.base64.length===4*Math.ceil(c.bytes/3)&&/^[A-Za-z0-9+/]+={0,2}$/.test(c.base64));
  let raw;try{raw=atob(c.base64);}catch{check(false);}
  check(raw.length===c.bytes&&btoa(raw)===c.base64&&raw.slice(0,8)==="\x89PNG\r\n\x1a\n"&&raw.slice(12,16)==="IHDR");
  const dim=offset=>raw.charCodeAt(offset)*16777216+raw.charCodeAt(offset+1)*65536+raw.charCodeAt(offset+2)*256+raw.charCodeAt(offset+3);
  check(dim(16)===c.width&&dim(20)===c.height);
  cover={...c};
 }
 return {description:p.description,startDate:p.startDate===null?null:normalizeGameDate(p.startDate)||null,cover};
}
async function verifyPresentationCovers(rows){
 const seen=new Map();
 for(const row of rows){
  const c=row.presentation?.cover;if(!c)continue;
  if(seen.has(c.sha256)){check(seen.get(c.sha256)===c.base64);continue;}
  seen.set(c.sha256,c.base64);
  const bytes=Uint8Array.from(atob(c.base64),x=>x.charCodeAt(0));
  const digestBytes=await globalThis.crypto.subtle.digest("SHA-256",bytes);
  check([...new Uint8Array(digestBytes)].map(x=>x.toString(16).padStart(2,"0")).join("")===c.sha256);
 }
}
function workshopOf(rows){
 check(Array.isArray(rows)&&rows.length<=24&&uniq(rows,key));
 return freeze(rows.map(x=>{
  check(uuid(x.scenarioId)&&uuid(x.versionId)&&bytes(x.packageBytes)&&bounded(x.title,512)&&bounded(x.creatorUsername,128)&&Number.isSafeInteger(x.ordinal)&&x.ordinal>=1&&Array.isArray(x.categories)&&x.categories.length<=4&&x.categories.every(y=>categories.includes(y))&&Array.isArray(x.tags)&&x.tags.length<=10&&x.tags.every(y=>bounded(y,32))&&Number.isSafeInteger(x.ratingCount)&&x.ratingCount>=0&&(x.averageRating===null||Number.isFinite(x.averageRating)&&x.averageRating>=0&&x.averageRating<=5));
  check(x.verifiedDownloadAccounts===undefined||Number.isSafeInteger(x.verifiedDownloadAccounts)&&x.verifiedDownloadAccounts>=0);
  const ordinary=["sha256","mediaType","description"].some(k=>Object.hasOwn(x,k));
  check(!ordinary||digest(x.sha256)&&["application/json","application/zip"].includes(x.mediaType)&&typeof x.description==="string"&&[...x.description].length<=4000);
  const dated=typeof x.updatedAt==="string"&&Number.isFinite(Date.parse(x.updatedAt))&&new Date(x.updatedAt).toISOString()===x.updatedAt;
  return {...(dated?{updatedAt:x.updatedAt}:{}),...project(x,["scenarioId","versionId","title","creatorUsername","ordinal","packageBytes","ratingCount","averageRating",...(ordinary?["sha256","mediaType","description"]:[])]),verifiedDownloadAccounts:x.verifiedDownloadAccounts??null,presentation:presentationOf(x.presentation),categories:[...x.categories],tags:[...x.tags]};
 }));
}
function cabinetOf(v){
 if(v===undefined||v===null)return null;
 check(exact(v,["savedAt","outcome","versionOrdinal","dependencyStatus","presentation"])&&typeof v.savedAt==="string"&&Number.isFinite(Date.parse(v.savedAt))&&new Date(v.savedAt).toISOString()===v.savedAt&&["advanced","conflict"].includes(v.outcome)&&Number.isSafeInteger(v.versionOrdinal)&&v.versionOrdinal>=1&&["current","historical","unavailable"].includes(v.dependencyStatus));
 const p=v.presentation;
 const safe=(x,max)=>presentationText(x,max)&&![...x].some(c=>{const n=c.codePointAt(0);return n===0xfffd||n>=0x202a&&n<=0x202e||n>=0x2066&&n<=0x2069;});
 check(p===null||exact(p,["name","scenarioName","gameDate","round"])&&["name","scenarioName","gameDate"].every(k=>p[k]===null||safe(p[k],k==="gameDate"?64:512))&&(p.round===null||Number.isSafeInteger(p.round)&&p.round>=1));
 return {...v,presentation:p===null?null:{...p,gameDate:normalizeGameDate(p.gameDate) || null}};
}
export const cloudSnapshotTitle=row=>row?.cabinet?.presentation?.name??"Unnamed cloud snapshot";
export const cloudRestoreAvailable=row=>!!row&&(!row.cabinet||row.cabinet.dependencyStatus==="current");
function cloudOf(v,allowUpload=false){
 check(v?.simulation===true&&v.quotaBytes===50_000_000&&Number.isSafeInteger(v.chargedBytes)&&v.chargedBytes>=0&&v.chargedBytes<=v.quotaBytes&&Array.isArray(v.campaigns)&&v.campaigns.length<=10000&&Array.isArray(v.revisions)&&v.revisions.length<=10000&&Array.isArray(v.localScenarioCandidates)&&v.localScenarioCandidates.length<=4096);
 const campaigns=v.campaigns.map(x=>{check(uuid(x.campaignId)&&(x.headRevisionId===null||uuid(x.headRevisionId)));return project(x,["campaignId","headRevisionId"]);});
 const revisions=v.revisions.map(x=>{check([x.campaignId,x.revisionId,x.scenarioId,x.scenarioVersionId].every(uuid)&&(x.baseRevisionId===null||uuid(x.baseRevisionId))&&x.baseRevisionId!==x.revisionId&&bytes(x.bytes)&&digest(x.sha256));return {...project(x,["campaignId","revisionId","baseRevisionId","scenarioId","scenarioVersionId","bytes","sha256"]),...(x.cabinet===undefined?{}:{cabinet:cabinetOf(x.cabinet)})};});
 const candidates=v.localScenarioCandidates.map(x=>{check(local(x.localScenarioId)&&uuid(x.scenarioId)&&uuid(x.versionId));check(x.name===undefined||x.name===null||presentationText(x.name,512));return {...project(x,["localScenarioId","scenarioId","versionId"]),...(x.name===undefined?{}:{name:x.name})};});
 const cm=new Map(campaigns.map(x=>[x.campaignId,x])),rm=new Map(revisions.map(x=>[x.revisionId,x]));
 check(cm.size===campaigns.length&&rm.size===revisions.length&&uniq(candidates,x=>x.localScenarioId)&&campaigns.every(x=>x.headRevisionId===null||rm.get(x.headRevisionId)?.campaignId===x.campaignId)&&revisions.every(x=>cm.has(x.campaignId)&&(!rm.has(x.baseRevisionId)||rm.get(x.baseRevisionId).campaignId===x.campaignId))&&revisions.reduce((n,x)=>n+x.bytes,0)<=v.chargedBytes);
 const uploadCandidates=allowUpload?(v.uploadCandidates??[]):[];
 check(Array.isArray(uploadCandidates)&&uploadCandidates.length<=4096&&uniq(uploadCandidates,x=>x.localGameId));
 const uploads=uploadCandidates.map(x=>{
  check(local(x.localGameId)&&bounded(x.name,512)&&local(x.localScenarioId)&&uuid(x.scenarioId)&&uuid(x.versionId)&&typeof x.newCampaign==="boolean"&&(x.newCampaign?x.campaignId===null&&x.baseRevisionId===null:uuid(x.campaignId)&&uuid(x.baseRevisionId))&&candidates.some(c=>c.localScenarioId===x.localScenarioId&&c.scenarioId===x.scenarioId&&c.versionId===x.versionId));
  return project(x,["localGameId","name","localScenarioId","scenarioId","versionId","campaignId","baseRevisionId","newCampaign"]);
 });
 const links=v.libraryLinks===undefined?null:v.libraryLinks;
 check(links===null||Array.isArray(links)&&links.length<=4096&&links.every(x=>exact(x,["scenarioId","versionId"])&&uuid(x.scenarioId)&&uuid(x.versionId)&&candidates.some(c=>c.scenarioId===x.scenarioId&&c.versionId===x.versionId))&&uniq(links,key));
 return freeze({quotaBytes:v.quotaBytes,chargedBytes:v.chargedBytes,campaigns,revisions,localScenarioCandidates:candidates,uploadCandidates:uploads,libraryLinks:links?.map(x=>({...x}))??null});
}
const initial=()=>freeze({writtenReviewsEnabled:false,writtenReviews:null,ownReview:null,writtenReviewError:null,reviewPending:null,reviewNotice:null,socialEnabled:false,social:null,creatorProfile:null,bookmarks:null,socialError:null,phase:"idle",busy:null,featured:[],workshop:null,workshopQuery:null,cloud:null,workshopError:null,cloudError:null,capabilityError:null,privateBlocked:false,uploadEnabled:false,uploadRecoveryEnabled:false,cloudRecoveryNotice:null,publishEnabled:false,submissionEnabled:false,submissionSources:null,submissionSource:null,submissionError:null,reviews:null,creations:null,reviewError:null,intent:null,result:null});
export function communityLibraryStatus(state,row){
 const links=state.privateBlocked?null:state.cloud?.libraryLinks;
 if(!links)return null;
 if(links.some(x=>x.scenarioId===row.scenarioId&&x.versionId===row.versionId))return "linked";
 return links.some(x=>x.scenarioId===row.scenarioId)?"different-version":"not-linked";
}
const messages=Object.freeze({
 SESSION_INVALID:"The session is no longer available. The private listing has been cleared.",
 QA_PORTAL_SCOPE:"This account is not authorized for the current local profile.",
 EMAIL_VERIFICATION_REQUIRED:"A verified account is required for this operation.",
 PROFILE_REQUIRED:"Complete your account profile first.",
 ACCOUNT_INACTIVE:"This account is not currently active.",
 REVIEW_VERSION_UNAVAILABLE:"This scenario version is no longer available. Refresh Workshop before writing a review.",
 STALE_REVIEW_HEAD:"Your review changed in another session. Load it again before editing.",
 REVIEW_MODERATION_HOLD:"Writing new revisions is held following a moderation decision. You can still withdraw your review.",
 SELF_REVIEW_DENIED:"You cannot review your own scenario.",
 SELF_REPORT_DENIED:"You cannot report your own review.",
 REVIEW_ALREADY_REPORTED:"You have already reported this exact review.",
 REVIEW_NOT_PUBLIC:"This review is no longer public. Refresh the reviews.",
 INVALID_REVIEW_METADATA:"Check your review or report text.",
 INVALID_REVIEW_BODY:"Check your review text.",
 REVIEW_RATE_LIMIT:"The review submission limit has been reached.",
 REPORT_RATE_LIMIT:"The report limit has been reached.",
 REVIEW_RETRY_STOPPED:"Retrying stopped. Earlier acceptance may still exist; reload your review or report status before a new operation.",
 QA_SOCIAL_VERSION_UNAVAILABLE:"This scenario version is no longer available. Return to Workshop and refresh before trying again.",
 SELF_RATING_DENIED:"You cannot rate your own scenario.",
 QA_PORTAL_VERSION_NOT_LISTED:"That exact version is no longer in the observed catalogue. Refresh Workshop before retrying.",
 QA_PORTAL_SCENARIO_NOT_BOUND:"The selected scenario copy is no longer bound to this profile.",
 QA_PORTAL_DEPENDENCY_MISMATCH:"The local scenario is not the exact version required by this revision.",
 CLOUD_DEPENDENCY_UNAVAILABLE:"The exact scenario dependency is unavailable. Nothing will be substituted.",
 STALE_CLOUD_HEAD:"The current cloud revision changed. Refresh cloud saves and review the selection.",
 QA_NATIVE_SCENARIO_ROUNDTRIP_MISMATCH:"The local scenario differs from the downloaded version.",
 QA_NATIVE_LOCAL_SCENARIO_CHANGED:"The local scenario changed. Its contents were not replaced.",
 QA_SYNC_BUSY:"Local metadata is busy. The completed copy may need reconciliation.",
 QA_WORKFLOW_BUSY:"Another Community operation is in progress.",
 QA_PORTAL_BUSY:"Another Community operation is in progress.",
 QA_PUBLICATION_STANDARD_LICENSE_REQUIRED:"This scenario must use the standard CC BY 4.0 publication license. Existing third-party terms must be preserved.",
 QA_PUBLICATION_REVIEW_REQUIRED:"This reviewed package is no longer available.",
 QA_PUBLICATION_CONSENT_MISMATCH:"The exact public package and license notice could not be matched.",
 QA_NATIVE_REVIEW_LICENSE_MISMATCH:"The reviewed declaration or notice does not match the package.",
 QA_PUBLICATION_IMPORTED_SCENARIO_HELD:"Imported scenario republication remains unavailable.",
 QA_CREATOR_SOURCE_CONFLICT:"This local scenario already has a Workshop identity or a pending publication. Refresh the creator collection before publishing again.",
 QA_CREATOR_POINTER_UNTRACKED:"The current Workshop version is not linked to this creator source. No replacement was made.",
 QA_CREATOR_RECOVERY_REQUIRED:"The earlier confirmed publication could not be recovered. No new entry was created.",
 QA_CREATOR_NO_RECOVERY:"No recoverable creator submission is recorded.",
 QA_CREATOR_RECOVERED_CONFIRMATION:"An earlier confirmed snapshot was recovered. Retry only this exact submission or stop without rollback." ,
 QA_CREATOR_PROVENANCE_HELD:"This source or its declared credits are held. No publication is permitted until the unresolved provenance is addressed.",
 QA_CREATOR_SOURCE_REQUIRED:"The local scenario is no longer available.",
 QA_CREATOR_SOURCE_STALE:"The source changed after it was selected. Cancel the draft and select the current source again.",
 QA_CREATOR_JOURNAL_INVALID:"The stored submission could not be verified. No replacement was created.",
 QA_CREATOR_JOURNAL_SCOPE:"The stored submission does not belong to this profile.",
 QA_CREATOR_JOURNAL_LIMIT:"The isolated submission journal reached its storage limit.",
 QA_CREATOR_SOURCE_INVALID:"The source identity could not be verified.",
 QA_CREATOR_DECLARATION_REQUIRED:"Complete the creator declaration and required attribution fields.",
 QA_CREATOR_CREDITS_INVALID:"Check the asset credits and license terms.",
 QA_CREATOR_CREDITS_INCOMPLETE:"The snapshot contains assets not covered by the supplied credits. Refresh the source and review again.",
 QA_CREATOR_SUBMISSION_CONSENT:"The exact creator submission could not be matched.",
 PUBLICATION_POLICY_BLOCKED:"Independent publication policy has withheld this package. No public admission occurred.",
 SCENARIO_RESERVATION_ACTIVE:"Another publication is already reserved for this scenario. Resume the exact earlier operation.",
 RESERVATION_INACTIVE:"That reservation is no longer active. Refresh the creator collection before trying again.",
 PUBLICATION_RATE_LIMIT:"The publication rate limit has been reached.",
 PUBLISHED_SCENARIO_LIMIT:"The published scenario limit has been reached.",
 QA_SYNTHETIC_PACKAGE_NOT_APPROVED:"This synthetic package has not passed independent admission. A pending reservation may exist.",
 STALE_PUBLICATION_POINTER:"The current Workshop version changed. A new review is required; no version was substituted.",
 PUBLISHING_RESTRICTED:"This account is restricted from publication.",
 QA_SYNTHETIC_SAVE_NOT_APPROVED:"The synthetic package still requires independent admission. A pending reservation may exist; retry only the same operation.",
 QA_TRANSFER_PENDING:"A prepared transfer is already outstanding or the QA stage limit was reached. Check upload recovery before preparing a replacement.",
 QA_CLOUD_NO_RECOVERY:"No recoverable private upload is recorded.",
 QA_CLOUD_RECOVERED_CONFIRMATION:"An earlier confirmed snapshot was recovered. Retry only this exact upload or stop without rollback.",
 QA_CLOUD_RECOVERY_REQUIRED:"The earlier upload cannot be safely resumed. No replacement snapshot or campaign was created. Stop retries without assuming a remote rollback.",
 QA_CLOUD_JOURNAL_INVALID:"The stored private snapshot could not be verified. No replacement was created.",
 QA_CLOUD_JOURNAL_SCOPE:"The saved upload does not belong to this profile.",
 QA_CLOUD_JOURNAL_LIMIT:"The isolated cloud upload journal reached its storage limit.",
 QA_TRANSFER_REQUEST_CONFLICT:"This request cannot be reused with different metadata.",
 QA_TRANSFER_CONSENT_MISMATCH:"The exact prepared package could not be matched.",
 QA_TRANSFER_CANNOT_CANCEL:"Cancellation was not verified. Do not start a replacement upload.",
 QA_TRANSFER_CANNOT_STOP:"Stopping retries was not verified.",
 QA_WORKFLOW_CAMPAIGN_CURSOR:"The local campaign binding changed. Review the current save before preparing again.",
 QA_WORKFLOW_STALE_CURSOR:"The local branch cursor changed; the upload was not automatically rebased.",
 QA_NATIVE_LOCAL_GAME_CHANGED:"The remote snapshot was accepted, but the local campaign changed and was not marked synchronized.",
 QA_COMMUNITY_RUNTIME_STATE_PENDING:"Finish the pending local turn before preparing an upload.",
 COMMUNITY_VIEW_INVALID:"The service returned invalid or inconsistent records.",
 COMMUNITY_QUERY_INVALID:"Check the search filters and try again.",
 QA_PORTAL_UNAVAILABLE:"The isolated Community service is unavailable.",
});
const codeOf=e=>typeof e?.code==="string"&&Object.hasOwn(messages,e.code)?e.code:"COMMUNITY_UNAVAILABLE";
export const communityMessage=code=>messages[code]??"The operation could not be verified. No automatic retry was made.";
const privateDenied=e=>[401,403].includes(e?.status)||["SESSION_INVALID","QA_PORTAL_SCOPE","EMAIL_VERIFICATION_REQUIRED","PROFILE_REQUIRED","ACCOUNT_INACTIVE","STAFF_MFA_REQUIRED"].includes(e?.code);
export function createCommunityWorkbench({portal,requestId=()=>globalThis.crypto.randomUUID()}={}){
 check(portal&&["capabilities","searchWorkshop","installWorkshop","listSaves","restoreSave","resolveSave"].every(k=>typeof portal[k]==="function")&&typeof requestId==="function");
 let state=initial(),disposed=false;
 const listeners=new Set();
 const update=p=>{if(disposed)return;state=freeze({...state,...p,...(p.privateBlocked===true?{reviews:null,creations:null,submissionSources:null,submissionSource:null,social:null,bookmarks:null,ownReview:null,reviewPending:null,reviewNotice:null}:{})});for(const fn of [...listeners])fn();};
 const idle=()=>check(!disposed&&!state.busy,"QA_PORTAL_BUSY");
 const ready=()=>{idle();check(state.phase==="ready","QA_PORTAL_UNAVAILABLE");};
 const privateReady=()=>{ready();check(!state.privateBlocked,"SESSION_INVALID");};
 async function run(kind,fn){idle();update({busy:kind});try{return await fn();}finally{update({busy:null});}}
 async function connect(){
  idle();check(!state.intent&&!state.reviewPending,"COMMUNITY_INTENT_PENDING");
  return run("connect",async()=>{
   update({phase:"connecting",writtenReviewsEnabled:false,writtenReviews:null,ownReview:null,writtenReviewError:null,reviewPending:null,reviewNotice:null,socialEnabled:false,social:null,creatorProfile:null,bookmarks:null,socialError:null,featured:[],workshop:null,workshopQuery:null,cloud:null,reviews:null,creations:null,reviewError:null,publishEnabled:false,submissionEnabled:false,submissionSources:null,submissionSource:null,submissionError:null,uploadEnabled:false,uploadRecoveryEnabled:false,cloudRecoveryNotice:null,capabilityError:null,workshopError:null,cloudError:null,privateBlocked:false,result:null});
   try{
    const c=await portal.capabilities();
    check(c?.mode==="isolated-qa"&&c.productionReady===false&&c.operations?.workshopBrowse===true&&c.operations?.workshopInstall===true&&c.operations?.cloudList===true&&c.operations?.cloudRestore===true&&c.operations?.cloudResolve===true&&typeof c.operations?.workshopPublish==="boolean"&&(!c.operations.workshopPublish||["listReviewed","preparePublication","confirmPublication","cancelPublication","stopPublication"].every(k=>typeof portal[k]==="function"))&&typeof c.operations?.cloudUpload==="boolean"&&(!c.operations.cloudUpload||["prepareUpload","confirmUpload","cancelUpload","stopUpload"].every(k=>typeof portal[k]==="function")));
    check(c.creatorSubmission===undefined||c.creatorSubmission===true&&c.operations.workshopPublish&&["listCreatorSources","describeCreatorSource","prepareSubmission","confirmSubmission","cancelSubmission","stopSubmission","recoverSubmission"].every(k=>typeof portal[k]==="function"));
    check(c.workshopSocial===undefined||c.workshopSocial===true&&["loadCreator","loadSocial","rateScenario","bookmarkScenario","loadBookmarks"].every(k=>typeof portal[k]==="function"));
    check(c.workshopReviews===undefined||c.workshopReviews===true&&c.workshopSocial===true&&["listWrittenReviews","loadOwnReview","writeReview","reportReview"].every(k=>typeof portal[k]==="function"));
    update({phase:"ready",writtenReviewsEnabled:c.workshopReviews===true,socialEnabled:c.workshopSocial===true,uploadEnabled:c.operations.cloudUpload,uploadRecoveryEnabled:c.operations.cloudUpload&&typeof portal.recoverUpload==="function",publishEnabled:c.operations.workshopPublish,submissionEnabled:c.creatorSubmission===true});return true;
   }catch(e){update({phase:"unavailable",capabilityError:codeOf(e)});return false;}
  });
 }
 async function search(input={}){
  ready();return run("workshop",async()=>{
   update({workshop:null,featured:[],workshopError:null,creatorProfile:null,bookmarks:null,social:null,socialError:null,writtenReviews:null,ownReview:null,writtenReviewError:null,reviewNotice:null});
   try{
    const query=queryOf(input);update({workshopQuery:query});
    const result=typeof portal.discoverWorkshop==="function"?await portal.discoverWorkshop(query):{items:await portal.searchWorkshop(query),featured:[]};
    check(Array.isArray(result.featured)&&result.featured.length<=5&&uniq(result.featured,x=>x.featuredSlot)&&result.featured.every(x=>Number.isSafeInteger(x.featuredSlot)&&x.featuredSlot>=1&&x.featuredSlot<=5));
    const featured=workshopOf([...result.featured].sort((a,b)=>a.featuredSlot-b.featuredSlot));
    const workshop=workshopOf(result.items);await verifyPresentationCovers([...featured,...workshop]);
    update({workshop,featured});return true;
   }
   catch(e){update({workshopError:codeOf(e)});return false;}
  });
 }
 function visibleRows(){return [...(state.workshop??[]),...state.featured,...(state.creatorProfile?.items??[]),...(state.privateBlocked?[]:state.bookmarks??[])];}
 function socialTarget(scenarioId,versionId){ready();check(state.socialEnabled&&!state.intent&&visibleRows().some(x=>x.scenarioId===scenarioId&&x.versionId===versionId),"QA_SOCIAL_VERSION_UNAVAILABLE");return {scenarioId,versionId};}
 const nonneg=v=>Number.isSafeInteger(v)&&v>=0;
 function socialMetrics(v){check(exact(v,["ratingCount","averageRating","verifiedDownloadAccounts"])&&nonneg(v.ratingCount)&&nonneg(v.verifiedDownloadAccounts)&&(v.ratingCount===0?v.averageRating===null:Number.isFinite(v.averageRating)&&v.averageRating>=1&&v.averageRating<=5));return {...v};}
 function socialOf(v,m){
  check(exact(v,["simulation","scenarioId","versionId","ownRating","bookmarked","canRate","metrics"])&&v.simulation===true&&key(v)===key(m)&&(v.ownRating===null||Number.isInteger(v.ownRating)&&v.ownRating>=1&&v.ownRating<=5)&&typeof v.bookmarked==="boolean"&&typeof v.canRate==="boolean"&&(v.canRate||v.ownRating===null));
  return {...v,metrics:socialMetrics(v.metrics)};
 }
 function replaceMetrics(list,m){return list?.map(x=>key(x)===key(m)?{...x,...m.metrics}:x)??null;}
 async function personalSocial(method,scenarioId,versionId,extra={}){
  const m=socialTarget(scenarioId,versionId);if(method!=="loadSocial"){privateReady();check(state.social&&key(state.social)===key(m)&&(method!=="rateScenario"||state.social.canRate));}
  return run("social",async()=>{
   update({social:null,socialError:null});
   try{
    const v=socialOf(await portal[method]({...m,...extra}),m);
    check(method!=="rateScenario"||v.ownRating===extra.stars);check(method!=="bookmarkScenario"||v.bookmarked===extra.enabled);
    const profile=state.creatorProfile,items=replaceMetrics(profile?.items,v);
    // Creator totals are a separate authoritative read, not reconstructed from a partial list.
    const stale=profile?.stale||!!profile?.items.some(x=>key(x)===key(v)&&Object.keys(v.metrics).some(k=>x[k]!==v.metrics[k]));
    let bookmarks=replaceMetrics(state.bookmarks,v);
    if(method==="bookmarkScenario"&&bookmarks&&!v.bookmarked)bookmarks=bookmarks.filter(x=>x.scenarioId!==v.scenarioId);
    // Keep an existing bookmark shelf as a bounded last-read snapshot; new saves
    // are listed after an explicit refresh, never inferred from partial data.
    update({social:v,privateBlocked:false,workshop:replaceMetrics(state.workshop,v),featured:replaceMetrics(state.featured,v),bookmarks,creatorProfile:profile?{...profile,items,stale}:null});return true;
   }catch(e){update({socialError:codeOf(e),bookmarks:null,...(privateDenied(e)?{privateBlocked:true,cloud:null,cloudError:codeOf(e)}:{})});return false;}
  });
 }
 const loadSocial=(a,b)=>personalSocial("loadSocial",a,b);
 const rateScenario=(a,b,stars)=>{check(Number.isInteger(stars)&&stars>=1&&stars<=5);return personalSocial("rateScenario",a,b,{stars});};
 const bookmarkScenario=(a,b,enabled)=>{check(typeof enabled==="boolean");return personalSocial("bookmarkScenario",a,b,{enabled});};
 async function loadCreator(scenarioId,versionId){
  const m=socialTarget(scenarioId,versionId);
  return run("creator-profile",async()=>{
   update({creatorProfile:null,socialError:null});
   try{
    const v=await portal.loadCreator(m);check(exact(v,["simulation","scenarioId","versionId","creatorUsername","scenarioCount","ratingCount","scenarioDownloadSignals","items"])&&v.simulation===true&&key(v)===key(m)&&bounded(v.creatorUsername,24)&&nonneg(v.scenarioCount)&&nonneg(v.ratingCount)&&nonneg(v.scenarioDownloadSignals));
    const items=workshopOf(v.items);check(v.scenarioCount>=items.length&&items.every(x=>x.creatorUsername===v.creatorUsername)&&items.reduce((n,x)=>n+x.ratingCount,0)<=v.ratingCount&&items.reduce((n,x)=>n+(x.verifiedDownloadAccounts??0),0)<=v.scenarioDownloadSignals);await verifyPresentationCovers(items);
    update({creatorProfile:{...v,items,stale:false}});return true;
   }catch(e){update({socialError:codeOf(e)});return false;}
  });
 }
 async function loadBookmarks(){
  ready();check(state.socialEnabled&&!state.intent,"QA_PORTAL_UNAVAILABLE");
  return run("bookmarks",async()=>{
   update({bookmarks:null,social:null,socialError:null});
   try{const v=await portal.loadBookmarks();check(exact(v,["simulation","items"])&&v.simulation===true);const items=workshopOf(v.items);await verifyPresentationCovers(items);update({bookmarks:items,privateBlocked:false});return true;}
   catch(e){update({socialError:codeOf(e),...(privateDenied(e)?{privateBlocked:true,cloud:null,cloudError:codeOf(e)}:{})});return false;}
  });
 }
 function writtenTarget(scenarioId,versionId){const m=socialTarget(scenarioId,versionId);check(state.writtenReviewsEnabled,"QA_PORTAL_UNAVAILABLE");return m;}
 function reviewBody(v,max,multiline=false){return typeof v==="string"&&v.trim()!==""&&[...v].length<=max&&![...v].some(c=>{const n=c.codePointAt(0);return n<32&&!(multiline&&n===10)||n>=127&&n<=159||n>=0xd800&&n<=0xdfff||n===0xfffd||n>=0x202a&&n<=0x202e||n>=0x2066&&n<=0x2069;});}
 function reviewEntry(v,personal=false){
  check(exact(v,["revisionId","reviewedVersionId","reviewedVersionOrdinal","body","createdAt",...(personal?[]:["authorUsername"])])&&uuid(v.revisionId)&&uuid(v.reviewedVersionId)&&Number.isSafeInteger(v.reviewedVersionOrdinal)&&v.reviewedVersionOrdinal>=1&&(personal&&v.body===null||reviewBody(v.body,2000,true))&&typeof v.createdAt==="string"&&Number.isFinite(Date.parse(v.createdAt))&&new Date(v.createdAt).toISOString()===v.createdAt&&(personal||bounded(v.authorUsername,24)));
  return {...v};
 }
 function reviewListOf(v,m){
  check(exact(v,["simulation","scenarioId","versionId","total","items"])&&v.simulation===true&&key(v)===key(m)&&Number.isSafeInteger(v.total)&&v.total>=0&&Array.isArray(v.items)&&v.items.length===Math.min(v.total,24)&&uniq(v.items,x=>x.revisionId));
  return {...v,items:v.items.map(x=>reviewEntry(x))};
 }
 function ownReviewOf(v,m,write=false){
  check(exact(v,["simulation","scenarioId","head","held","canWrite",...(write?["revisionId"]:[])])&&v.simulation===true&&v.scenarioId===m.scenarioId&&typeof v.held==="boolean"&&typeof v.canWrite==="boolean"&&(!v.held||!v.canWrite)&&(!write||v.revisionId===m.requestId));
  return {...v,head:v.head===null?null:reviewEntry(v.head,true)};
 }
 async function listWrittenReviews(scenarioId,versionId){
  const m=writtenTarget(scenarioId,versionId);
  return run("written-reviews",async()=>{update({writtenReviews:null,writtenReviewError:null});try{update({writtenReviews:reviewListOf(await portal.listWrittenReviews(m),m)});return true;}catch(e){update({writtenReviewError:codeOf(e)});return false;}});
 }
 async function loadOwnReview(scenarioId,versionId){
  const m=writtenTarget(scenarioId,versionId);
  return run("own-review",async()=>{update({ownReview:null,writtenReviewError:null});try{update({ownReview:ownReviewOf(await portal.loadOwnReview({scenarioId}),m),privateBlocked:false});return true;}catch(e){update({writtenReviewError:codeOf(e),...(privateDenied(e)?{privateBlocked:true,cloud:null,cloudError:codeOf(e)}:{})});return false;}});
 }
 async function submitReviewOperation(op,input,anchor){
  privateReady();check(!state.intent&&!state.reviewPending,"COMMUNITY_INTENT_PENDING");
  update({reviewPending:{op,input,anchor},writtenReviewError:null,reviewNotice:null});
  return retryReview();
 }
 async function retryReview(){
  privateReady();check(!state.intent&&state.writtenReviewsEnabled&&state.reviewPending,"QA_PORTAL_UNAVAILABLE");
  const pending=state.reviewPending,m=pending.input;
  return run("review-mutation",async()=>{
   update({writtenReviewError:null,reviewNotice:null});
   try{
    const v=await portal[pending.op](m);
    if(pending.op==="writeReview"){
     const own=ownReviewOf(v,m,true);
     if(own.head?.revisionId===m.requestId)check(own.head.body===m.body&&own.head.reviewedVersionId===m.versionId);
     check(own.head!==null);
     update({ownReview:own,reviewPending:null,reviewNotice:{scenarioId:m.scenarioId,text:m.body===null?"Your review was withdrawn.":"Your review operation was accepted."},writtenReviews:null});
     // The receipt is authoritative; a failed refresh must not cause another write.
     try{update({writtenReviews:reviewListOf(await portal.listWrittenReviews(pending.anchor),pending.anchor)});}catch(e){update({writtenReviewError:codeOf(e)});}
    }else{
     check(exact(v,["simulation","revisionId","reportId"])&&v.simulation===true&&v.revisionId===m.revisionId&&uuid(v.reportId));
     update({reviewPending:null,reviewNotice:{scenarioId:m.scenarioId,text:"Your report was received for independent review."}});
    }
    return true;
   }catch(e){
    // Known 4xx responses are explicit refusal. Unverified/network replies retain
    // the same operation for explicit replay, never invent a second request.
    const definitive=Number.isInteger(e?.status)&&e.status>=400&&e.status<500;
    update({writtenReviewError:codeOf(e),ownReview:null,writtenReviews:null,...(definitive?{reviewPending:null}:{}),...(privateDenied(e)?{privateBlocked:true,cloud:null,cloudError:codeOf(e)}:{})});return false;
   }
  });
 }
 function stopReviewRetry(){ready();check(state.reviewPending);update({reviewPending:null,ownReview:null,writtenReviews:null,reviewNotice:null,writtenReviewError:"REVIEW_RETRY_STOPPED"});}
 function submitWrittenReview(scenarioId,versionId,body){
  const anchor=writtenTarget(scenarioId,versionId);privateReady();
  const own=state.ownReview;check(own?.scenarioId===scenarioId&&own.canWrite&&reviewBody(body,2000,true));
  const id=requestId();check(uuid(id));
  return submitReviewOperation("writeReview",{requestId:id,...anchor,expectedRevisionId:own.head?.revisionId??null,body},anchor);
 }
 function withdrawWrittenReview(scenarioId,versionId){
  const anchor=writtenTarget(scenarioId,versionId);privateReady();
  const own=state.ownReview;check(own?.scenarioId===scenarioId&&own.head?.body!==null&&own.head);
  const id=requestId();check(uuid(id));
  return submitReviewOperation("writeReview",{requestId:id,scenarioId,versionId:own.head.reviewedVersionId,expectedRevisionId:own.head.revisionId,body:null},anchor);
 }
 function submitReviewReport(scenarioId,versionId,revisionId,category,explanation){
  const anchor=writtenTarget(scenarioId,versionId);privateReady();
  check(state.writtenReviews&&key(state.writtenReviews)===key(anchor)&&state.writtenReviews.items.some(x=>x.revisionId===revisionId)&&["harassment","spam","content","other"].includes(category)&&reviewBody(explanation,1000));
  const id=requestId();check(uuid(id));
  return submitReviewOperation("reportReview",{requestId:id,...anchor,revisionId,category,explanation},anchor);
 }
 async function refreshCloud(){
  ready();return run("cloud",async()=>{
   update({cloud:null,cloudError:null,cloudRecoveryNotice:null});
   try{update({cloud:cloudOf(await portal.listSaves(),state.uploadEnabled),privateBlocked:false});return true;}
   catch(e){update({cloudError:codeOf(e),...(privateDenied(e)?{privateBlocked:true}:{})});return false;}
  });
 }
 function propose(kind,input,label){
  privateReady();check(!state.intent,"COMMUNITY_INTENT_PENDING");
  const id=requestId();check(uuid(id));update({intent:{kind,input:{requestId:id,...input},label,phase:"confirm"},result:null});
 }
 function proposeInstall(scenarioId,versionId){
  ready();const row=visibleRows().find(x=>x.scenarioId===scenarioId&&x.versionId===versionId);check(row);
  propose("install",{scenarioId,versionId},row.title+" / version "+row.ordinal);
 }
 function proposeRestore(revisionId,localScenarioId){
  ready();const row=state.cloud?.revisions.find(x=>x.revisionId===revisionId),copy=state.cloud?.localScenarioCandidates.find(x=>x.localScenarioId===localScenarioId);
  check(row&&copy&&copy.scenarioId===row.scenarioId&&copy.versionId===row.scenarioVersionId&&cloudRestoreAvailable(row));
  propose("restore",{revisionId,localScenarioId},row.cabinet?cloudSnapshotTitle(row)+" / version "+row.cabinet.versionOrdinal+" / "+(copy.name??"Exact local scenario copy"):"Revision "+revisionId+" using local scenario "+localScenarioId);
 }
 function proposeHead(campaignId,alternateRevision){
  ready();const c=state.cloud?.campaigns.find(x=>x.campaignId===campaignId),r=state.cloud?.revisions.find(x=>x.revisionId===alternateRevision&&x.campaignId===campaignId);
  check(c&&r&&c.headRevisionId&&c.headRevisionId!==alternateRevision);
  const prior=state.cloud.revisions.find(x=>x.revisionId===c.headRevisionId);
  propose("head",{campaignId,expectedHead:c.headRevisionId,alternateRevision,selectedRevision:alternateRevision},r.cabinet&&prior?.cabinet?cloudSnapshotTitle(prior)+" ("+prior.cabinet.savedAt+") to "+cloudSnapshotTitle(r)+" ("+r.cabinet.savedAt+")":"Current "+c.headRevisionId+" to "+alternateRevision);
 }
 async function previewUpload(intent){
  privateReady();
  return run("upload-preview",async()=>{
   update({intent:{...intent,phase:"preparing"},result:null});
   try{
    const p=await portal.prepareUpload(intent.input),candidate=intent.candidate;
    check(p?.schema==="erafield-qa-cloud-upload-preview/1"&&p.simulation===true&&p.productionSyncVerified===false&&p.audience==="private-account"&&p.requestId===intent.input.requestId&&p.localGameId===candidate.localGameId&&p.newCampaign===candidate.newCampaign&&uuid(p.campaignId)&&p.baseRevisionId===candidate.baseRevisionId&&(candidate.newCampaign||p.campaignId===candidate.campaignId)&&p.scenarioId===candidate.scenarioId&&p.versionId===candidate.versionId&&digest(p.sha256)&&bytes(p.bytes));
    update({intent:{...intent,preview:project(p,["campaignId","baseRevisionId","scenarioId","versionId","sha256","bytes","audience"]),phase:"confirm"}});return true;
   }catch(e){update({intent:{...intent,phase:"prepare-uncertain"},result:{kind:"upload",status:"uncertain",code:codeOf(e)},...(privateDenied(e)?{privateBlocked:true,cloud:null,cloudError:codeOf(e)}:{})});return false;}
  });
 }
 async function recoverUpload(){
  ready();check(state.uploadRecoveryEnabled&&!state.intent,"COMMUNITY_INTENT_PENDING");
  return run("upload-recovery",async()=>{
   update({cloud:null,cloudError:null,cloudRecoveryNotice:null,result:null});
   try{
    const recovery=cloudUploadRecovery(await portal.recoverUpload());check(recovery!==null);
    const p=recovery.pending;
    if(!p){update({privateBlocked:false,cloudRecoveryNotice:"QA_CLOUD_NO_RECOVERY"});return true;}
    if(p.phase==="accepted"){
     update({privateBlocked:false,result:{kind:"upload",status:"complete",remoteAccepted:true,revisionId:p.receipt.revisionId,outcome:p.receipt.outcome}});return true;
    }
    const candidate={localGameId:p.request.localGameId,newCampaign:p.request.newCampaign};
    const preview=project(p.preview,["campaignId","baseRevisionId","scenarioId","versionId","sha256","bytes","audience"]);
    const confirmed=p.phase==="confirmed",known=p.remoteAccepted===true;
    update({privateBlocked:false,intent:{kind:"upload",input:p.request,candidate,label:p.name??"Unnamed private snapshot",preview,phase:confirmed?(known?"partial":"uncertain"):"confirm",recovered:true,retryAllowed:confirmed?p.canRetry:true},result:confirmed?{kind:"upload",status:known?"partial":"uncertain",...(known?{remoteAccepted:true,revisionId:p.revisionId,outcome:p.outcome}:{}),code:p.canRetry?"QA_CLOUD_RECOVERED_CONFIRMATION":"QA_CLOUD_RECOVERY_REQUIRED"}:null});
    return true;
   }catch(e){update({cloudError:codeOf(e),...(privateDenied(e)?{privateBlocked:true}:{})});return false;}
  });
 }
 function proposeUpload(localGameId){
  privateReady();check(state.uploadEnabled&&!state.intent,"COMMUNITY_INTENT_PENDING");
  const candidate=state.cloud?.uploadCandidates.find(x=>x.localGameId===localGameId);check(candidate);
  const id=requestId();check(uuid(id));
  return previewUpload({kind:"upload",input:{requestId:id,localGameId,newCampaign:candidate.newCampaign},candidate,label:candidate.name});
 }
 async function finishUploadIntent(action){
  privateReady();const intent=state.intent,previous=state.result;
  check(intent?.kind==="upload"&&(action==="cancel"?["confirm","prepare-uncertain","cancel-uncertain"].includes(intent.phase):["partial","uncertain","stop-uncertain"].includes(intent.phase)));
  return run("upload-"+action,async()=>{
   update({intent:{...intent,phase:"working"}});
   try{
    const r=action==="cancel"?await portal.cancelUpload({requestId:intent.input.requestId}):await portal.stopUpload({requestId:intent.input.requestId,acknowledge:"no-rollback"});
    check(r?.simulation===true&&r.requestId===intent.input.requestId&&(action==="cancel"?r.cancelled===true:r.retriesStopped===true&&r.rollbackPerformed===false&&(r.remoteAccepted===true?uuid(r.revisionId):r.remoteAccepted===null&&r.revisionId===null)));
    if(action==="stop"&&previous?.remoteAccepted===true)check(r.remoteAccepted===true&&r.revisionId===previous.revisionId);
    update({intent:null,cloud:null,cloudError:null,result:{kind:"upload",status:action==="cancel"?"cancelled":"abandoned",...(action==="stop"?{remoteAccepted:r.remoteAccepted,revisionId:r.revisionId}:{})}});return true;
   }catch(e){update({intent:{...intent,phase:action+"-uncertain"},result:{...previous,kind:"upload",status:previous?.status==="partial"?"partial":"uncertain",code:codeOf(e)},...(privateDenied(e)?{privateBlocked:true,cloud:null,cloudError:codeOf(e)}:{})});return false;}
  });
 }
 async function recoverSubmission(){
  ready();check(state.submissionEnabled&&!state.intent,"COMMUNITY_INTENT_PENDING");
  return run("creator-recovery",async()=>{
   update({submissionSources:null,submissionSource:null,submissionError:null,result:null});
   try{
    const recovery=creatorSubmissionRecovery(await portal.recoverSubmission());check(recovery!==null);
    const p=recovery.pending;
    if(!p){update({privateBlocked:false,submissionError:"QA_CREATOR_NO_RECOVERY"});return true;}
    const candidate={scenarioId:p.preview.scenarioId,expectedVersionId:p.preview.expectedVersionId};
    if(p.phase==="accepted"){
     update({privateBlocked:false,creations:null,reviews:null,featured:[],workshop:null,result:{kind:"submission",status:"complete",title:p.preview.title,publicQaAccepted:true,scenarioId:p.receipt.scenarioId,versionId:p.receipt.versionId,updated:p.preview.scenarioId!==null}});return true;
    }
    update({privateBlocked:false,intent:{kind:"submission",input:p.request,candidate,label:p.preview.title,preview:p.preview,phase:p.phase==="prepared"?"confirm":"uncertain",recovered:true},result:p.phase==="confirmed"?{kind:"submission",status:"uncertain",code:"QA_CREATOR_RECOVERED_CONFIRMATION"}:null});
    return true;
   }catch(e){update({submissionError:codeOf(e),...(privateDenied(e)?{privateBlocked:true,cloud:null,cloudError:codeOf(e)}:{})});return false;}
  });
 }
 async function refreshCreatorSources(){
  ready();check(state.submissionEnabled&&!state.intent,"COMMUNITY_INTENT_PENDING");
  return run("creator-sources",async()=>{
   update({submissionSources:null,submissionSource:null,submissionError:null});
   try{const rows=creatorSources(await portal.listCreatorSources());check(rows!==null);update({submissionSources:rows,privateBlocked:false});return true;}
   catch(e){update({submissionError:codeOf(e),...(privateDenied(e)?{privateBlocked:true,cloud:null,cloudError:codeOf(e)}:{})});return false;}
  });
 }
 async function chooseCreatorSource(id){
  privateReady();check(state.submissionEnabled&&!state.intent&&state.submissionSources?.some(x=>x.localScenarioId===id&&x.status==="candidate"));
  return run("creator-describe",async()=>{
   update({submissionSource:null,submissionError:null});
   try{const source=creatorDescription(await portal.describeCreatorSource(id),id);check(source!==null);update({submissionSource:source});return true;}
   catch(e){update({submissionError:codeOf(e),...(privateDenied(e)?{privateBlocked:true,cloud:null,cloudError:codeOf(e)}:{})});return false;}
  });
 }
 async function previewSubmission(intent){
  privateReady();return run("creator-prepare",async()=>{
   update({intent:{...intent,phase:"preparing"},result:null});
   try{const preview=creatorSubmissionPreview(await portal.prepareSubmission(intent.input),intent.input,intent.candidate);check(preview!==null);update({intent:{...intent,preview,phase:"confirm"}});return true;}
   catch(e){update({intent:{...intent,phase:"prepare-uncertain"},result:{kind:"submission",status:"uncertain",code:codeOf(e)},...(privateDenied(e)?{privateBlocked:true,cloud:null,cloudError:codeOf(e)}:{})});return false;}
  });
 }
 function proposeSubmission(input){
  privateReady();check(state.submissionEnabled&&!state.intent&&state.submissionSource,"COMMUNITY_INTENT_PENDING");
  const candidate=state.submissionSource,id=requestId();check(uuid(id));
  check(input&&exact(input,["title","categories","tags","author","credits","acknowledge"]));
  const m=creatorSubmissionInput({...input,requestId:id,localScenarioId:candidate.localScenarioId,sourceSnapshotSha256:candidate.sourceSnapshotSha256},candidate);check(m!==null,"QA_CREATOR_DECLARATION_REQUIRED");
  return previewSubmission({kind:"submission",input:m,candidate,label:m.title});
 }
 async function finishSubmissionIntent(action){
  privateReady();const intent=state.intent,previous=state.result;
  check(intent?.kind==="submission"&&(action==="cancel"?["confirm","prepare-uncertain","cancel-uncertain"].includes(intent.phase):["uncertain","stop-uncertain"].includes(intent.phase)));
  return run("creator-"+action,async()=>{
   update({intent:{...intent,phase:"working"},creations:null});
   try{
    const r=action==="cancel"?await portal.cancelSubmission({requestId:intent.input.requestId}):await portal.stopSubmission({requestId:intent.input.requestId,acknowledge:"no-rollback"});
    check(action==="cancel"?exact(r,["simulation","requestId","cancelled"])&&r.simulation===true&&r.requestId===intent.input.requestId&&r.cancelled===true:publicationStopReceipt(r,intent.input.requestId));
    if(action==="stop"&&r.publicQaAccepted===true&&intent.candidate.scenarioId!==null)check(r.scenarioId===intent.candidate.scenarioId&&r.versionId!==intent.candidate.expectedVersionId);
    update({intent:null,reviews:null,submissionSources:null,submissionSource:null,submissionError:null,featured:action==="stop"?[]:state.featured,workshop:action==="stop"?null:state.workshop,result:{kind:"submission",status:action==="cancel"?"cancelled":"abandoned",title:intent.label,...(action==="stop"?{publicQaAccepted:r.publicQaAccepted,scenarioId:r.scenarioId,versionId:r.versionId}:{})}});return true;
   }catch(e){update({intent:{...intent,phase:action+"-uncertain"},result:{...previous,kind:"submission",status:"uncertain",code:codeOf(e)},...(privateDenied(e)?{privateBlocked:true,cloud:null,cloudError:codeOf(e)}:{})});return false;}
  });
 }
 async function refreshReviewed(){
  ready();check(state.publishEnabled,"QA_PORTAL_UNAVAILABLE");
  return run("publication-list",async()=>{
   update({reviews:null,creations:null,reviewError:null});
   try{
    const response=await portal.listReviewed(),rows=publicationReviews(response);check(rows!==null);
    update({reviews:rows,creations:publicationCreations(response),privateBlocked:false});return true;
   }catch(e){update({reviewError:codeOf(e),...(privateDenied(e)?{privateBlocked:true,cloud:null,cloudError:codeOf(e)}:{})});return false;}
  });
 }
 async function previewPublication(intent){
  privateReady();
  return run("publication-preview",async()=>{
   update({intent:{...intent,phase:"preparing"},result:null});
   try{
    const preview=publicationPreview(await portal.preparePublication(intent.input),intent.input,intent.candidate);
    check(preview!==null);update({intent:{...intent,preview,phase:"confirm"}});return true;
   }catch(e){update({intent:{...intent,phase:"prepare-uncertain"},result:{kind:"publication",status:"uncertain",code:codeOf(e)},...(privateDenied(e)?{privateBlocked:true,cloud:null,cloudError:codeOf(e)}:{})});return false;}
  });
 }
 function proposePublication(reviewId){
  privateReady();check(state.publishEnabled&&!state.intent,"COMMUNITY_INTENT_PENDING");
  const candidate=state.reviews?.find(x=>x.reviewId===reviewId);check(candidate);
  const id=candidate.recoveryRequestId??requestId();check(uuid(id));
  return previewPublication({kind:"publication",input:{requestId:id,reviewId},candidate,label:candidate.title});
 }
 async function finishPublicationIntent(action){
  privateReady();const intent=state.intent,previous=state.result;
  check(intent?.kind==="publication"&&(action==="cancel"?["confirm","prepare-uncertain","cancel-uncertain"].includes(intent.phase):["uncertain","stop-uncertain"].includes(intent.phase)||intent.phase==="confirm"&&!!intent.candidate?.recoveryRequestId));
  return run("publication-"+action,async()=>{
   update({intent:{...intent,phase:"working"},creations:null});
   try{
    const r=action==="cancel"?await portal.cancelPublication({requestId:intent.input.requestId}):await portal.stopPublication({requestId:intent.input.requestId,acknowledge:"no-rollback"});
    check(action==="cancel"?r?.simulation===true&&r.requestId===intent.input.requestId&&r.cancelled===true:publicationStopReceipt(r,intent.input.requestId));
    if(action==="stop"&&r.publicQaAccepted===true&&intent.candidate.scenarioId!==null)check(r.scenarioId===intent.candidate.scenarioId&&r.versionId!==intent.candidate.expectedVersionId);
    update({intent:null,reviews:null,reviewError:null,featured:action==="stop"?[]:state.featured,workshop:action==="stop"?null:state.workshop,result:{kind:"publication",status:action==="cancel"?"cancelled":"abandoned",title:intent.label,...(action==="stop"?{publicQaAccepted:r.publicQaAccepted,scenarioId:r.scenarioId,versionId:r.versionId}:{})}});return true;
   }catch(e){update({intent:{...intent,phase:action+"-uncertain"},result:{...previous,kind:"publication",status:"uncertain",code:codeOf(e)},...(privateDenied(e)?{privateBlocked:true,cloud:null,cloudError:codeOf(e)}:{})});return false;}
  });
 }
 function retryAction(){
  const intent=state.intent;
  if(intent?.kind==="upload"&&intent.retryAllowed===false&&["partial","uncertain"].includes(intent.phase))check(false,"QA_CLOUD_RECOVERY_REQUIRED");
  if(intent?.kind==="submission"){
   if(intent.phase==="prepare-uncertain")return previewSubmission(intent);
   if(intent.phase==="cancel-uncertain")return finishSubmissionIntent("cancel");
   if(intent.phase==="stop-uncertain")return finishSubmissionIntent("stop");
  }
  if(intent?.kind==="publication"){
   if(intent.phase==="prepare-uncertain")return previewPublication(intent);
   if(intent.phase==="cancel-uncertain")return finishPublicationIntent("cancel");
   if(intent.phase==="stop-uncertain")return finishPublicationIntent("stop");
  }
  if(intent?.kind==="upload"){
   if(intent.phase==="prepare-uncertain")return previewUpload(intent);
   if(intent.phase==="cancel-uncertain")return finishUploadIntent("cancel");
   if(intent.phase==="stop-uncertain")return finishUploadIntent("stop");
  }
  return commit(true);
 }
 function cancel(){if(state.intent?.kind==="submission")return finishSubmissionIntent("cancel");if(state.intent?.kind==="publication")return finishPublicationIntent("cancel");if(state.intent?.kind==="upload")return finishUploadIntent("cancel");ready();check(state.intent?.phase==="confirm");update({intent:null,result:null});}
 async function commit(retry=false){
  privateReady();const intent=state.intent,previous=state.result;check(intent&&(retry?["partial","uncertain"].includes(intent.phase):intent.phase==="confirm"));
  const m=intent.input,kind=intent.kind;
  return run("mutation",async()=>{
   update({intent:{...intent,phase:"working"},result:null,...(["publication","submission"].includes(kind)?{creations:null,submissionSources:null,submissionSource:null}:{})});
   try{
    if(kind==="submission"){
     const preview=intent.preview,consent={requestId:m.requestId,sha256:preview.sha256,submissionEvidenceSha256:preview.submissionEvidenceSha256,acknowledge:"public-workshop"};
     check(!preview.held,"QA_CREATOR_PROVENANCE_HELD");
     const receipt=await portal.confirmSubmission(consent);check(creatorSubmissionReceipt(receipt,consent,preview));
     update({intent:null,reviews:null,creations:null,submissionSources:null,submissionSource:null,submissionError:null,featured:[],workshop:null,result:{kind,status:"complete",title:intent.label,publicQaAccepted:true,scenarioId:receipt.scenarioId,versionId:receipt.versionId,updated:preview.scenarioId!==null}});
     return true;
    }
    if(kind==="publication"){
     const preview=intent.preview,consent={...m,sha256:preview.sha256,licenseDeclarationSha256:preview.licenseDeclarationSha256,licenseNoticeSha256:preview.licenseNoticeSha256,acknowledge:"public-workshop"};
     const receipt=await portal.confirmPublication(consent);check(publicationReceipt(receipt,consent,preview));
     update({intent:null,reviews:null,reviewError:null,featured:[],workshop:null,result:{kind,status:"complete",title:intent.label,publicQaAccepted:true,scenarioId:receipt.scenarioId,versionId:receipt.versionId,updated:preview.scenarioId!==null}});
     return true;
    }
    const response=await (kind==="upload"?portal.confirmUpload({requestId:m.requestId,sha256:intent.preview.sha256,acknowledge:"private-account"}):kind==="install"?portal.installWorkshop(m):kind==="restore"?portal.restoreSave(m):portal.resolveSave(m));
    if(kind==="upload"){
     check(response?.simulation===true&&response.productionSyncVerified===false&&response.remoteAccepted===true&&response.requestId===m.requestId&&response.sha256===intent.preview.sha256&&uuid(response.revisionId)&&["advanced","conflict"].includes(response.outcome)&&typeof response.registryRecorded==="boolean"&&(!previous?.remoteAccepted||previous.revisionId===response.revisionId));
     const complete=response.registryRecorded;
     update({cloud:null,cloudError:null,intent:complete?null:{...intent,phase:"partial"},result:{kind,status:complete?"complete":"partial",remoteAccepted:true,revisionId:response.revisionId,outcome:response.outcome,...(!complete?{code:codeOf({code:response.localError})}:{})}});
    }else if(kind==="head"){
     check(response?.simulation===true&&response.campaignId===m.campaignId&&response.selectedRevisionId===m.selectedRevision);
     update({cloud:null,cloudError:null,intent:null,result:{kind,status:"complete",revisionId:response.selectedRevisionId}});
    }else{
     const id=kind==="install"?response?.localScenarioId:response?.localGameId;
     check(response?.simulation===true&&response.productionSyncVerified===false&&response.localImportCommitted===true&&id===(kind==="install"?"workshop-":"cloud-")+m.requestId&&typeof response.registryRecorded==="boolean"&&(kind==="install"?response.scenarioId===m.scenarioId&&response.versionId===m.versionId:response.revisionId===m.revisionId));
     const complete=response.registryRecorded;
     update({cloud:null,cloudError:null,intent:complete?null:{...intent,phase:"partial"},result:{kind,status:complete?"complete":"partial",localId:id,...(!complete?{code:codeOf({code:response.localError})}:{})}});
    }
    return true;
   }catch(e){
    // A thrown response can follow a local or remote commit. Preserve exact
    // request identity; do not generate another operation automatically.
    const known=previous?.status==="partial";
    update({...(privateDenied(e)||kind!=="install"?{cloud:null,cloudError:privateDenied(e)?codeOf(e):null}:{}),...(privateDenied(e)?{privateBlocked:true}:{}),intent:{...intent,phase:known?"partial":"uncertain",...(kind==="upload"&&codeOf(e)==="QA_CLOUD_RECOVERY_REQUIRED"?{retryAllowed:false}:{})},result:{kind,status:known?"partial":"uncertain",...(known?kind==="upload"?{remoteAccepted:true,revisionId:previous.revisionId,outcome:previous.outcome}:{localId:previous.localId}:{}),code:codeOf(e)}});
    return false;
   }
  });
 }
 function stopRetrying(){if(state.intent?.kind==="submission")return finishSubmissionIntent("stop");if(state.intent?.kind==="publication")return finishPublicationIntent("stop");if(state.intent?.kind==="upload")return finishUploadIntent("stop");ready();check(state.intent&&["partial","uncertain"].includes(state.intent.phase));update({intent:null,result:{kind:state.intent.kind,status:"abandoned",...(state.result?.localId?{localId:state.result.localId}:{})}});}
 function clearResult(){idle();check(!state.intent);update({result:null});}
 function dispose(){disposed=true;state=initial();for(const fn of [...listeners])fn();listeners.clear();}
 return Object.freeze({listWrittenReviews,loadOwnReview,submitWrittenReview,withdrawWrittenReview,submitReviewReport,retryReview,stopReviewRetry,loadCreator,loadSocial,rateScenario,bookmarkScenario,loadBookmarks,getSnapshot:()=>state,subscribe(fn){check(!disposed&&typeof fn==="function");listeners.add(fn);return()=>listeners.delete(fn);},connect,search,refreshCloud,recoverUpload,proposeInstall,proposeRestore,proposeHead,proposeUpload,refreshReviewed,proposePublication,refreshCreatorSources,chooseCreatorSource,proposeSubmission,recoverSubmission,cancel,confirm:()=>commit(false),retry:retryAction,stopRetrying,clearResult,dispose});
}
export function localCandidates(cloud,revision){return cloud?.localScenarioCandidates.filter(x=>x.scenarioId===revision.scenarioId&&x.versionId===revision.scenarioVersionId)??[];}
export function formatCommunityBytes(n){return n<1000?n+" B":n<1_000_000?(n/1000).toFixed(1)+" kB":(n/1_000_000).toFixed(2)+" MB";}
