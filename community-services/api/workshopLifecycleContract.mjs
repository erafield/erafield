// Exact Workshop lifecycle vocabulary. No actor, policy receipt, object key,
// source path, provider ID or authorization claim is accepted from a caller.
import {exact,uuid,size,check} from './contentWriterContracts.mjs';
import {ordinaryListingDetails} from './ordinaryWorkshopContracts.mjs';
export const WORKSHOP_EDIT_BODY_LIMIT=128000;
export const actionPath='/v1/workshop/actions',reviewsPath='/v1/workshop/reviews';
const nullableId=v=>v===null||uuid(v);
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const rev=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
const clean=(v,max,multiline=false)=>typeof v==='string'&&[...v].length>=1&&[...v].length<=max&&v.trim().length>0&&!/[\x00-\x09\x0b-\x1f\x7f-\x9f\ud800-\udfff\ufffd\u202a-\u202e\u2066-\u2069]/u.test(v)&&(multiline||!v.includes('\n'));
const title=v=>clean(v,512);
const username=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_]{1,22}[A-Za-z0-9]$/.test(v);
const time=v=>typeof v==='string'&&v.length<=64&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v));
const rating=v=>int(v,1,5);
const page=v=>int(v,1,25);
const target=v=>uuid(v.scenarioId)&&uuid(v.versionId);
const base64=v=>typeof v==='string'&&v.length>=4&&v.length<=85336&&v.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(v);
export const coverProjection=v=>v===null||exact(v,['mediaType','sha256','width','height','base64'])&&v.mediaType==='image/jpeg'&&typeof v.sha256==='string'&&/^[a-f0-9]{64}$/.test(v.sha256)&&int(v.width,1,640)&&int(v.height,1,480)&&base64(v.base64);
const fields=Object.freeze({
 ownListing:['scenarioId','versionId'],
 editListing:['requestId','scenarioId','versionId','visibilityRevision','metadataRevision','title','description','categories','tags','coverMode','coverBase64','rightsAcknowledged'],
 state:['scenarioId','versionId'],
 rate:['scenarioId','versionId','stars'],
 download:['scenarioId','versionId','requestId','proof'],
 bookmark:['scenarioId','versionId','enabled'],
 removeBookmark:['scenarioId'],
 ownReview:['scenarioId'],
 writeReview:['requestId','scenarioId','versionId','expectedRevisionId','body'],
 reportReview:['requestId','scenarioId','versionId','revisionId','category','explanation'],
 savedScenarios:['afterId','limit'],
 ownPublications:['afterId','limit'],
 ownVersions:['scenarioId','beforeOrdinal','limit'],
 withdraw:['requestId','scenarioId','versionId','visibilityRevision']
});
export function actionInput(v){
 check(v&&Object.hasOwn(fields,v.operation)&&exact(v,['operation',...fields[v.operation]]),'INVALID_BODY');
 let ok=false;
 switch(v.operation){
 case 'ownListing':case 'state':ok=target(v);break;
 case 'rate':ok=target(v)&&rating(v.stars);break;
 case 'download':ok=target(v)&&uuid(v.requestId)&&typeof v.proof==='string'&&v.proof.length===64&&/^[a-f0-9]+$/.test(v.proof);break;
 case 'bookmark':ok=target(v)&&typeof v.enabled==='boolean';break;
 case 'removeBookmark':case 'ownReview':ok=uuid(v.scenarioId);break;
 case 'writeReview':ok=target(v)&&uuid(v.requestId)&&nullableId(v.expectedRevisionId)&&(v.body===null?v.expectedRevisionId!==null:clean(v.body,2000,true));break;
 case 'reportReview':ok=target(v)&&uuid(v.requestId)&&uuid(v.revisionId)&&['harassment','spam','content','other'].includes(v.category)&&clean(v.explanation,1000);break;
 case 'savedScenarios':case 'ownPublications':ok=nullableId(v.afterId)&&page(v.limit);break;
 case 'ownVersions':ok=uuid(v.scenarioId)&&(v.beforeOrdinal===null||int(v.beforeOrdinal,2,2147483647))&&page(v.limit);break;
 case 'editListing':ok=target(v)&&uuid(v.requestId)&&rev(v.visibilityRevision)&&rev(v.metadataRevision)&&BigInt(v.metadataRevision)<9223372036854775807n&&ordinaryListingDetails(v)&&['keep','remove','replace'].includes(v.coverMode)&&v.rightsAcknowledged===true&&(v.coverMode==='replace'?base64(v.coverBase64):v.coverBase64===null);break;
 case 'withdraw':ok=target(v)&&uuid(v.requestId)&&rev(v.visibilityRevision)&&BigInt(v.visibilityRevision)<9223372036854775807n;break;
 }
 check(ok,'INVALID_BODY');if(v.operation==='editListing')return Object.freeze({...Object.fromEntries(['operation',...fields.editListing].map(k=>[k,v[k]])),categories:Object.freeze([...v.categories].sort()),tags:Object.freeze([...v.tags].sort())});return Object.freeze({...v});
}
export function reviewQuery(u){
 const entries=[...u.searchParams];check(entries.length>=2&&entries.length<=4&&new Set(entries.map(([k])=>k)).size===entries.length&&entries.every(([k])=>['scenarioId','versionId','afterId','limit'].includes(k)),'INVALID_QUERY');
 for(const part of u.search.slice(1).split('&')){check(part.includes('='),'INVALID_QUERY');try{decodeURIComponent(part.replace(/\+/g,' '));}catch{throw Error('INVALID_QUERY');}}
 const p=Object.fromEntries(entries),v={scenarioId:p.scenarioId,versionId:p.versionId,afterId:p.afterId??null,limit:p.limit===undefined?24:Number(p.limit)};
 check(target(v)&&nullableId(v.afterId)&&page(v.limit)&&(p.limit===undefined||/^[1-9][0-9]?$/.test(p.limit)),'INVALID_QUERY');return Object.freeze(v);
}
const invalid='INVALID_WORKSHOP_RESULT';
const metrics=v=>exact(v,['ratingCount','averageRating','verifiedDownloadAccounts'])&&int(v.ratingCount,0,Number.MAX_SAFE_INTEGER)&&int(v.verifiedDownloadAccounts,0,Number.MAX_SAFE_INTEGER)&&(v.ratingCount===0?v.averageRating===null:typeof v.averageRating==='number'&&Number.isFinite(v.averageRating)&&v.averageRating>=1&&v.averageRating<=5);
function state(v,input){
 check(exact(v,['scenarioId','versionId','ownRating','bookmarked','canRate','metrics'])&&v.scenarioId===input.scenarioId&&v.versionId===input.versionId&&(v.ownRating===null||rating(v.ownRating))&&typeof v.bookmarked==='boolean'&&typeof v.canRate==='boolean'&&(v.canRate||v.ownRating===null)&&metrics(v.metrics),'INVALID_WORKSHOP_RESULT');
 if(input.operation==='rate')check(v.canRate&&v.ownRating===input.stars,invalid);
 if(input.operation==='bookmark')check(v.bookmarked===input.enabled,invalid);
 return v;
}
function paginated(rows,limit,key,valid){
 check(Array.isArray(rows)&&rows.length<=limit+1&&rows.every(valid)&&new Set(rows.map(r=>r[key])).size===rows.length,invalid);
 const items=rows.slice(0,limit);return {items,next:rows.length>limit?items.at(-1)[key]:null};
}
export function reviewPageProjection(rows,input){
 return paginated(rows,input.limit,'revisionId',v=>exact(v,['revisionId','reviewedVersionId','reviewedVersionOrdinal','authorUsername','body','createdAt'])&&uuid(v.revisionId)&&uuid(v.reviewedVersionId)&&int(v.reviewedVersionOrdinal,1,2147483647)&&username(v.authorUsername)&&clean(v.body,2000,true)&&time(v.createdAt));
}
// UUID byte order agrees with PostgreSQL uuid ordering for canonical lowercase IDs.
export function savedScenarioPage(rows,input){
 const keys=['scenarioId','availability','versionId','ordinal','title','creatorUsername','packageBytes'];
 let previous=input.afterId;
 return paginated(rows,input.limit,'scenarioId',x=>{
  const valid=exact(x,keys)&&uuid(x.scenarioId)&&(previous===null||x.scenarioId>previous)&&
   (x.availability==='available'?uuid(x.versionId)&&int(x.ordinal,1,2147483647)&&title(x.title)&&username(x.creatorUsername)&&size(x.packageBytes):x.availability==='unavailable'&&keys.slice(2).every(k=>x[k]===null));
  if(valid)previous=x.scenarioId;return valid;
 });
}
export function actionProjection(v,input){
 switch(input.operation){
 case 'state':case 'rate':case 'bookmark':return state(v,input);
 case 'download':check(v===true,invalid);return true;
 case 'removeBookmark':check(v===false,invalid);return {enabled:false};
 case 'ownReview':check(v===null||exact(v,['revisionId','reviewedVersionId','body','moderationHeld'])&&uuid(v.revisionId)&&uuid(v.reviewedVersionId)&&(v.body===null||clean(v.body,2000,true))&&typeof v.moderationHeld==='boolean',invalid);return {review:v};
 case 'writeReview':check(v===input.requestId,invalid);return {revisionId:v};
 case 'reportReview':check(uuid(v),invalid);return {reportId:v};
 case 'savedScenarios':return savedScenarioPage(v,input);
 case 'ownPublications':return paginated(v,input.limit,'scenarioId',x=>exact(x,['scenarioId','versionId','title','ordinal','visibility','visibilityRevision','distributable'])&&uuid(x.scenarioId)&&uuid(x.versionId)&&title(x.title)&&int(x.ordinal,1,2147483647)&&['published','unlisted','withdrawn'].includes(x.visibility)&&rev(x.visibilityRevision)&&typeof x.distributable==='boolean'&&(!x.distributable||x.visibility==='published'));
 case 'ownVersions':return paginated(v,input.limit,'ordinal',x=>exact(x,['versionId','ordinal','title','bytes','publishedAt','current'])&&uuid(x.versionId)&&int(x.ordinal,1,2147483647)&&title(x.title)&&size(x.bytes)&&time(x.publishedAt)&&typeof x.current==='boolean');
 case 'ownListing':check(exact(v,['scenarioId','versionId','visibilityRevision','metadataRevision','title','description','categories','tags','cover'])&&v.scenarioId===input.scenarioId&&v.versionId===input.versionId&&rev(v.visibilityRevision)&&rev(v.metadataRevision)&&ordinaryListingDetails(v)&&coverProjection(v.cover),invalid);return v;
 case 'editListing':check(exact(v,['requestId','scenarioId','versionId','metadataRevision'])&&v.requestId===input.requestId&&v.scenarioId===input.scenarioId&&v.versionId===input.versionId&&rev(v.metadataRevision)&&BigInt(v.metadataRevision)===BigInt(input.metadataRevision)+1n,invalid);return v;
 case 'withdraw':check(exact(v,['requestId','scenarioId','versionId','visibility','visibilityRevision'])&&v.requestId===input.requestId&&v.scenarioId===input.scenarioId&&v.versionId===input.versionId&&v.visibility==='withdrawn'&&rev(v.visibilityRevision)&&BigInt(v.visibilityRevision)===BigInt(input.visibilityRevision)+1n,invalid);return v;
 default:throw Error(invalid);
 }
}
export const mutation=v=>['download','rate','bookmark','removeBookmark','writeReview','reportReview','withdraw','editListing'].includes(v.operation);
export const knownErrors=Object.freeze({
 SELF_DOWNLOAD_SIGNAL_DENIED:403,INVALID_DOWNLOAD:400,SESSION_INVALID:401,SAVED_COLLECTION_NOT_ADMITTED:404,SELF_RATING_DENIED:403,SELF_REVIEW_DENIED:403,SELF_REPORT_DENIED:403,REVIEW_MODERATION_HOLD:403,
 SCENARIO_VERSION_NOT_PUBLIC:404,SCENARIO_NOT_PUBLIC:404,REVIEW_VERSION_UNAVAILABLE:404,REVIEW_NOT_PUBLIC:404,OWN_PUBLICATION_NOT_FOUND:404,REPORT_TARGET_NOT_PUBLIC:404,
 STALE_PUBLICATION_POINTER:409,STALE_REVIEW_HEAD:409,IDEMPOTENCY_CONFLICT:409,REVIEW_ALREADY_REPORTED:409,
 REVIEW_RATE_LIMIT:429,REPORT_RATE_LIMIT:429,INVALID_CATALOGUE_QUERY:400,INVALID_REVIEW_REQUEST:400,INVALID_REVIEW_WITHDRAWAL:400,INVALID_REVIEW_BODY:400,INVALID_WITHDRAWAL:400,INVALID_RATING:400,INVALID_BOOKMARK_STATE:400,INVALID_REPORT_TARGET:400,INVALID_CONTENT_METADATA:400,INVALID_COVER:400
});
