// CP66: trusted, synthetic-only public Workshop consent. No renderer routes,
// automatic license assignment, author-rights determination or approval writer.
import {createHash} from 'node:crypto';
import {isQaScenarioPublicationHarness} from './qaScenarioPublication.mjs';
import {createQaScenarioPublicationRequestHandler} from './qaScenarioPublicationHttp.mjs';
import {createQaCommunityClient} from './qaCommunityClient.mjs';
import {authorize} from '../contracts/authorization.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
const local=v=>typeof v==='string'&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v)&&!['default','modern-day-classic'].includes(v)&&!v.startsWith('workshop-');
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const text=(v,max)=>typeof v==='string'&&v.trim()===v&&v.length>=1&&[...v].length<=max&&![...v].some(c=>{const n=c.codePointAt(0);return n<32||n>=127&&n<=159||n>=0xd800&&n<=0xdfff;});
const freeze=v=>{if(v&&typeof v==='object'){for(const child of Object.values(v))freeze(child);Object.freeze(v);}return v;};
const keys=['reviewId','localScenarioId','reviewEvidenceSha256','sha256','packageBytes','bytes','licenseDeclarationSha256','licenseNoticeSha256','title','categories','tags','scenarioId','expectedVersionId'];
export async function createQaNativeWorkshopPublicationConsent({publication,store,bridge,registry,token,reviewedPackages}={}){
 check(isQaScenarioPublicationHarness(publication)&&typeof store?.assertQaCommunityStorageAvailable==='function'&&typeof store.exportScenarioBundle==='function'&&typeof bridge?.inspectReviewedWorkshopPackage==='function'&&Array.isArray(reviewedPackages)&&reviewedPackages.length<=16,'QA_PUBLICATION_CONSENT_CONFIG');
 store.assertQaCommunityStorageAvailable();
 const scope=(await registry.snapshot()).scope,session=publication.sessions.resolve(token);
 check(session,'SESSION_INVALID');check(session.accountId===scope.accountId,'QA_PORTAL_SCOPE');
 function guard(){store.assertQaCommunityStorageAvailable();check(publication.sessions.resolve(token)===session,'SESSION_INVALID');}
 async function current(review=null,verifyPointer=false){
  guard();const state=await registry.snapshot();check(state.scope.accountId===scope.accountId&&state.scope.profileId===scope.profileId,'QA_PORTAL_SCOPE');
  const a=(await publication.db.query('SELECT account_id AS "accountId",role,status,governance_revision::text AS "governanceRevision",coalesce(publishing_restricted_until>clock_timestamp(),false) AS "publishingRestricted",erafield_private.staff_discord_current(account_id) AS "discordMembershipCurrent" FROM erafield_private.accounts WHERE account_id=$1',[scope.accountId])).rows[0];
  check(a&&a.governanceRevision===session.governanceRevision,'SESSION_INVALID');
  const principal={...a,emailVerified:session.emailVerified,profileComplete:session.profileComplete,mfaSatisfied:session.mfaSatisfied,sessionCurrent:true};
  const decision=authorize(principal,'scenario.create');check(decision.allowed,decision.code);
  if(review?.scenarioId){
   const target=(await publication.db.query('SELECT owner_id AS "ownerId",visibility,current_version_id AS "currentVersionId" FROM erafield_private.scenarios WHERE scenario_id=$1',[review.scenarioId])).rows[0];
   const update=authorize(principal,'scenario.update',target?{kind:'scenario',scenarioId:review.scenarioId,ownerId:target.ownerId}:null);check(update.allowed,update.code);
   if(verifyPointer)check(target.visibility==='published'&&target.currentVersionId===review.expectedVersionId,'STALE_PUBLICATION_POINTER');
  }
  guard();return state;
 }
 await current();
 const reviews=new Map();let total=0;
 for(const v of reviewedPackages){
  check(exact(v,keys)&&uuid(v.reviewId)&&!reviews.has(v.reviewId)&&local(v.localScenarioId)&&[v.reviewEvidenceSha256,v.sha256,v.licenseDeclarationSha256,v.licenseNoticeSha256].every(digest)&&v.bytes instanceof Uint8Array&&Number.isSafeInteger(v.packageBytes)&&v.packageBytes>0&&v.packageBytes<=50_000_000&&v.bytes.byteLength===v.packageBytes&&total+v.packageBytes<=96_000_000&&hash(v.bytes)===v.sha256&&text(v.title,512)&&(v.scenarioId===null?v.expectedVersionId===null:uuid(v.scenarioId)&&uuid(v.expectedVersionId)),'QA_PUBLICATION_REVIEW_INVALID');
  check(Array.isArray(v.categories)&&v.categories.length>=1&&v.categories.length<=4&&new Set(v.categories).size===v.categories.length&&v.categories.every(x=>['historical','alternate-history','fictional','modern-day'].includes(x))&&Array.isArray(v.tags)&&v.tags.length<=10&&new Set(v.tags).size===v.tags.length&&v.tags.every(x=>typeof x==='string'&&x.length>=2&&x.length<=32&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x)),'QA_PUBLICATION_REVIEW_INVALID');
  total+=v.packageBytes;
  const {bytes,...meta}=v;
  reviews.set(v.reviewId,{meta:freeze({...meta,categories:[...meta.categories].sort(),tags:[...meta.tags].sort()}),bytes:Buffer.from(bytes)});
 }
 const client=createQaCommunityClient({request:createQaScenarioPublicationRequestHandler(publication),token});
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const matches=(a,r)=>a&&a.profileId===scope.profileId&&a.localScenarioId===r.localScenarioId&&a.reviewId===r.reviewId&&a.reviewEvidenceSha256===r.reviewEvidenceSha256&&a.licenseDeclarationSha256===r.licenseDeclarationSha256&&a.licenseNoticeSha256===r.licenseNoticeSha256&&a.sha256===r.sha256&&a.bytes===r.packageBytes&&a.title===r.title&&same(a.categories,r.categories)&&same(a.tags,r.tags)&&a.expectedVersionId===r.expectedVersionId&&(r.scenarioId===null?a.kind==='new':a.kind==='update'&&a.scenarioId===r.scenarioId);
 const sourceAllows=(source,r)=>!source?r.scenarioId===null:source.nativeSourceId===null&&source.currentVersionId===source.acceptedVersionId&&(source.currentVersionId===null?source.visibility==='draft'&&r.scenarioId===null:source.visibility==='published'&&r.scenarioId===source.scenarioId&&r.expectedVersionId===source.currentVersionId)&&!(source.latest.live&&!source.latest.finalized);
 const expectedOf=r=>({sha256:r.sha256,bytes:r.packageBytes,localScenarioId:r.localScenarioId,licenseDeclarationSha256:r.licenseDeclarationSha256,licenseNoticeSha256:r.licenseNoticeSha256});
 const previewOf=(id,review,proof)=>{
  check(proof.license?.id==='CC-BY-4.0'&&proof.license?.name==='Creative Commons Attribution 4.0 International'&&proof.license?.url==='https://creativecommons.org/licenses/by/4.0/','QA_PUBLICATION_STANDARD_LICENSE_REQUIRED');
  return freeze({schema:'erafield-qa-workshop-publication-preview/1',simulation:true,productionAdmissionAllowed:false,rightsVerified:false,audience:'public-workshop',requestId:id,...review,localProjectionSha256:proof.localProjectionSha256,license:proof.license,notice:proof.notice});
 };
 const proofOf=r=>({profileId:scope.profileId,localScenarioId:r.review.localScenarioId,reviewId:r.reviewId,reviewEvidenceSha256:r.review.reviewEvidenceSha256,localProjectionSha256:r.preview.localProjectionSha256,licenseDeclarationSha256:r.review.licenseDeclarationSha256,licenseNoticeSha256:r.review.licenseNoticeSha256});
 async function recoverRecord(m,entry,attempt){
  const review=entry.meta,state=await current(review);
  check(matches(attempt,review)&&(attempt.finalized||attempt.live),'QA_CREATOR_RECOVERY_REQUIRED');
  check(!state.scenarios.some(x=>x.localScenarioId===review.localScenarioId),'QA_PUBLICATION_IMPORTED_SCENARIO_HELD');
  // The committed attempt binds this precise consent and reservation in one
  // transaction. Recheck exact frozen bytes and stored projection;
  // never compare later edits to the earlier confirmed snapshot.
  const stage=await bridge.stageWorkshop(entry.bytes,{scenarioId:attempt.scenarioId,versionId:attempt.versionId,sha256:attempt.sha256,bytes:attempt.bytes});
  const proof=await bridge.inspectReviewedWorkshopPackage(entry.bytes,expectedOf(review),bridge.stagedScenarioBundle(stage));
  check(proof.localProjectionSha256===attempt.localProjectionSha256,'QA_CREATOR_SOURCE_CONFLICT');guard();
  return {reviewId:m.reviewId,review,preview:previewOf(m.requestId,review,proof),attempted:true,recovered:attempt};
 }
 const records=new Map(),claimed=new Map();let pending=null,busy=false;
 async function exclusive(run){check(!busy,'QA_TRANSFER_BUSY');busy=true;try{return await run();}finally{busy=false;}}
 async function prepare(input){
  check(exact(input,['requestId','reviewId'])&&uuid(input.requestId)&&uuid(input.reviewId),'QA_PUBLICATION_CONSENT_METADATA');
  const m={...input};
  return exclusive(async()=>{
   await current();const prior=records.get(m.requestId);
   if(prior){check(!prior.cancelled&&!prior.abandoned&&prior.reviewId===m.reviewId,'QA_TRANSFER_REQUEST_CONFLICT');await current(prior.review);return prior.preview;}
   check(!pending&&records.size<32&&!claimed.has(m.reviewId),'QA_TRANSFER_PENDING');
   const entry=reviews.get(m.reviewId);check(entry,'QA_PUBLICATION_REVIEW_REQUIRED');
   const review=entry.meta,attempt=await publication.creatorAttempt(token,scope.profileId,m.requestId);
   if(attempt){
    const recovered=await recoverRecord(m,entry,attempt);
    records.set(m.requestId,recovered);claimed.set(m.reviewId,m.requestId);pending=m.requestId;return recovered.preview;
   }
   const state=await current(review,true);
   const source=await publication.creatorState(token,scope.profileId,review.localScenarioId);
   check(sourceAllows(source,review),'QA_CREATOR_SOURCE_CONFLICT');
   // Initial seam deliberately excludes installed Workshop copies and local
   // scenario bindings. It cannot replace preserved imported provenance.
   check(!state.scenarios.some(x=>x.localScenarioId===review.localScenarioId),'QA_PUBLICATION_IMPORTED_SCENARIO_HELD');
   guard();const fresh=store.exportScenarioBundle(review.localScenarioId);
   const proof=await bridge.inspectReviewedWorkshopPackage(entry.bytes,expectedOf(review),fresh);
   guard();
   const preview=previewOf(m.requestId,review,proof);
   records.set(m.requestId,{reviewId:m.reviewId,review,preview,attempted:false});claimed.set(m.reviewId,m.requestId);pending=m.requestId;return preview;
  });
 }
 async function confirm(input){
  const fields=['requestId','reviewId','sha256','licenseDeclarationSha256','licenseNoticeSha256','acknowledge'];
  check(exact(input,fields)&&uuid(input.requestId)&&uuid(input.reviewId)&&[input.sha256,input.licenseDeclarationSha256,input.licenseNoticeSha256].every(digest)&&input.acknowledge==='public-workshop','QA_PUBLICATION_CONSENT_REQUIRED');
  const m={...input};
  return exclusive(async()=>{
   await current();let r=records.get(m.requestId);
   if(!r){
    check(!pending&&records.size<32&&!claimed.has(m.reviewId),'QA_TRANSFER_PENDING');
    const entry=reviews.get(m.reviewId),attempt=await publication.creatorAttempt(token,scope.profileId,m.requestId);
    check(entry&&attempt&&matches(attempt,entry.meta)&&['sha256','licenseDeclarationSha256','licenseNoticeSha256'].every(k=>entry.meta[k]===m[k]),'QA_PUBLICATION_CONSENT_MISMATCH');
    r=await recoverRecord(m,entry,attempt);
    records.set(m.requestId,r);claimed.set(m.reviewId,m.requestId);pending=m.requestId;
   }
   check(r&&!r.cancelled&&!r.abandoned&&r.reviewId===m.reviewId&&['sha256','licenseDeclarationSha256','licenseNoticeSha256'].every(k=>r.preview[k]===m[k]),'QA_PUBLICATION_CONSENT_MISMATCH');
   await current(r.review);
   if(r.result)return r.result;
   check(pending===m.requestId,'QA_TRANSFER_PENDING');
   const review=r.review,entry=reviews.get(r.reviewId);
   check(entry&&hash(entry.bytes)===review.sha256,'QA_PUBLICATION_REVIEW_INVALID');
   // Exact reviewed frozen bytes. The service independently verifies
   // policy, dependency bytes, ownership and the synthetic allowlist.
   r.attempted=true;guard();
   let reservation;
   try{reservation=await publication.reserveCreator(token,{requestId:m.requestId,scenarioId:review.scenarioId,expectedVersionId:review.expectedVersionId,title:review.title,categories:review.categories,tags:review.tags,sha256:review.sha256,bytes:review.packageBytes},proofOf(r));}
   catch(e){
    if(e.code==='23514'&&['SCENARIO_RESERVATION_ACTIVE','PUBLICATION_RATE_LIMIT','PUBLISHED_SCENARIO_LIMIT','RESERVATION_INACTIVE','STALE_PUBLICATION_POINTER'].includes(e.message))throw Object.assign(Error(e.message),{code:e.message});
    throw e;
   }
   guard();
   const receipt=await client.uploadPublication(reservation,entry.bytes);
   check(receipt.simulation===true&&receipt.productionAdmissionAllowed===false&&receipt.sha256===review.sha256&&receipt.bytes===review.packageBytes&&uuid(receipt.scenarioId)&&uuid(receipt.versionId)&&(review.scenarioId===null||receipt.scenarioId===review.scenarioId),'QA_PUBLICATION_RECEIPT');
   r.result=Object.freeze({simulation:true,productionAdmissionAllowed:false,publicQaAccepted:true,requestId:m.requestId,reviewId:r.reviewId,scenarioId:receipt.scenarioId,versionId:receipt.versionId,sha256:receipt.sha256,bytes:receipt.bytes,licenseDeclarationSha256:review.licenseDeclarationSha256,licenseNoticeSha256:review.licenseNoticeSha256});pending=null;return r.result;
  });
 }
 async function cancel(input){
  check(exact(input,['requestId'])&&uuid(input.requestId),'QA_PUBLICATION_CONSENT_METADATA');const id=input.requestId;
  return exclusive(async()=>{
   await current();let r=records.get(id);
   if(r?.cancelled)return r.cancelReceipt;
   if(!r){
    check(!await publication.creatorAttempt(token,scope.profileId,id),'QA_TRANSFER_CANNOT_CANCEL');
    check(records.size<32,'QA_TRANSFER_PENDING');r={};records.set(id,r);
   }
   else check(!r.attempted&&!r.abandoned&&pending===id,'QA_TRANSFER_CANNOT_CANCEL');
   if(r.reviewId)claimed.delete(r.reviewId);
   r.cancelled=true;if(pending===id)pending=null;
   r.cancelReceipt=Object.freeze({simulation:true,requestId:id,cancelled:true});return r.cancelReceipt;
  });
 }
 async function stopRetrying(input){
  check(exact(input,['requestId','acknowledge'])&&uuid(input.requestId)&&input.acknowledge==='no-rollback','QA_PUBLICATION_CONSENT_REQUIRED');const id=input.requestId;
  return exclusive(async()=>{
   await current();let r=records.get(id);if(r?.abandoned)return r.stopReceipt;
   if(!r){
    check(!pending&&records.size<32,'QA_TRANSFER_PENDING');
    const attempt=await publication.creatorAttempt(token,scope.profileId,id);
    check(attempt,'QA_TRANSFER_CANNOT_STOP');r={attempted:true,recovered:attempt};records.set(id,r);
   }
   check(r&&!r.cancelled&&(pending===id||r.result||r.recovered),'QA_TRANSFER_CANNOT_STOP');
   r.abandoned=true;if(pending===id)pending=null;
   const accepted=r.result??(r.recovered?.finalized?r.recovered:null);
   r.stopReceipt=Object.freeze({simulation:true,requestId:id,retriesStopped:true,publicQaAccepted:accepted?true:null,scenarioId:accepted?.scenarioId??null,versionId:accepted?.versionId??null,rollbackPerformed:false});return r.stopReceipt;
  });
 }
 async function listReviewed(){
  return exclusive(async()=>{
   const state=await current(),items=[];
   for(const [id,entry] of reviews){
    if(claimed.has(id)||state.scenarios.some(x=>x.localScenarioId===entry.meta.localScenarioId))continue;
    const m=entry.meta,source=await publication.creatorState(token,scope.profileId,m.localScenarioId);
    const recovery=source?.latest&&(source.latest.finalized||source.latest.live)&&matches(source.latest,m)?source.latest.requestId:null;
    if(!recovery&&!sourceAllows(source,m))continue;
    try{await current(m,!recovery);}catch(e){if(e.code==='STALE_PUBLICATION_POINTER')continue;throw e;}
    items.push({reviewId:id,localScenarioId:m.localScenarioId,title:m.title,categories:m.categories,tags:m.tags,scenarioId:m.scenarioId,expectedVersionId:m.expectedVersionId,packageBytes:m.packageBytes,sha256:m.sha256,licenseDeclarationSha256:m.licenseDeclarationSha256,licenseNoticeSha256:m.licenseNoticeSha256,reviewEvidenceSha256:m.reviewEvidenceSha256,...(recovery?{recoveryRequestId:recovery}:{})});
   }
   const collection=await publication.creatorCollection(token,scope.profileId);
   let localIds=null;
   if(typeof store.getScenarioCatalog==='function'){
    const rows=store.getScenarioCatalog().scenarios;
    check(Array.isArray(rows)&&rows.length<=4096,'QA_PORTAL_CATALOGUE');
    localIds=new Set(rows.filter(x=>x.missing!==true).map(x=>x.id));
   }
   const creations=collection.map(({nativeSourceId,...x})=>{
    let localAvailable=localIds===null?null:localIds.has(x.localScenarioId);
    if(localAvailable&&nativeSourceId){try{localAvailable=store.inspectQaCreatorSource(x.localScenarioId).sourceId===nativeSourceId;}catch{localAvailable=false;}}
    return {...x,localAvailable};
   });
   guard();return {simulation:true,rightsVerified:false,items,creations};
  });
 }
 return Object.freeze({prepare,confirm,cancel,stopRetrying,listReviewed});
}
