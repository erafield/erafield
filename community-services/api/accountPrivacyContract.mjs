// Application-owned metadata only. No raw provider or operator export.
import {exact,uuid,digest,check} from './contentWriterContracts.mjs';
export const privacyPath='/v1/me/privacy';
const text=n=>v=>typeof v==='string'&&Buffer.byteLength(v)<=n*4&&[...v].length<=n;
const integer=(min,max)=>v=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const nullable=f=>v=>v===null||f(v),choice=(...values)=>v=>values.includes(v);
const time=v=>typeof v==='string'&&v.length<=40&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v));
const bool=v=>typeof v==='boolean',count=integer(1,2147483647),bytes=integer(1,50000000),uid=nullable(uuid),date=nullable(time);
const fields=Object.freeze({
 profile:{username:v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_]{1,22}[A-Za-z0-9]$/.test(v),createdAt:time,usernameChangedAt:date,status:choice('active'),role:choice('player','moderator','administrator'),publishingRestrictedUntil:date},
 publications:{scenarioId:uuid,title:text(512),ordinal:count,sha256:digest,bytes,createdAt:time,visibility:choice('draft','published','withdrawn','unlisted'),current:bool},
 campaigns:{headRevisionId:uid,createdAt:time,deletionRequested:bool},
 cloudRevisions:{campaignId:uuid,baseRevisionId:uid,sha256:digest,bytes,schemaVersion:count,gameVersion:text(128),dependencyKind:choice('workshop','embedded'),scenarioId:uid,scenarioVersionId:uid,reservedAt:time,outcome:choice(null,'advanced','conflict'),finalizedAt:date,reclamationReason:choice(null,'expired_pending','confirmed_revision','confirmed_campaign'),reclaimedAt:date},
 ratings:{stars:integer(1,5),createdAt:time,updatedAt:time},
 bookmarks:{createdAt:time},
 downloads:{scenarioId:uuid,versionId:uuid,recordedAt:time},
 reviews:{scenarioId:uuid,reviewedVersionId:uuid,previousRevisionId:uid,ordinal:count,body:nullable(text(2000)),createdAt:time},
 reports:{scenarioId:uid,versionId:uid,flagId:uid,category:choice('rights','metadata','content','other'),explanation:text(2000),createdAt:time},
 reviewReports:{revisionId:uuid,displayedVersionId:uuid,category:choice('harassment','spam','content','other'),explanation:text(1000),createdAt:time},
 flags:{subjectId:uuid,assetSha256:digest,title:text(160),classification:choice('historical','contemporary','alternate-history','fictional'),flagType:choice('national','state','military','naval','governmental','regional','dynastic','institutional','other'),governmentKey:nullable(text(64)),validFromYear:nullable(integer(1,9999)),validToYear:nullable(integer(1,9999)),tags:v=>Array.isArray(v)&&v.length>=3&&v.length<=12&&v.every(text(32)),attribution:text(1000),sourceReference:text(1000),licenseReference:text(200),publishedAt:time},
 sanctionAppeals:{sanctionEventId:uuid,sanctionRevision:v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n,explanation:text(2000),createdAt:time},
 sessionRevocations:{operation:choice('revokeSession','revokeOthers'),targetSessionId:uid,cutoff:time},
 sessionAbandonments:{abandonedAt:time}
});
export const privacySections=Object.freeze(Object.keys(fields));
export const privacyMaxResponse=524288;
export function privacyCommand(v){
 check(exact(v,['section','afterId','limit'])&&privacySections.includes(v.section)&&(v.afterId===null||uuid(v.afterId))&&integer(1,25)(v.limit)&&(v.section!=='profile'||v.afterId===null),'INVALID_PRIVACY_EXPORT');return Object.freeze({...v});
}
export function privacyProjection(v,accountId,command){
 const c=privacyCommand(command),fail='INVALID_PRIVACY_RESULT',validators=fields[c.section];
 check(uuid(accountId)&&exact(v,['schemaVersion','accountId','section','items','nextAfterId'])&&v.schemaVersion===1&&v.accountId===accountId&&v.section===c.section&&Array.isArray(v.items)&&v.items.length<=c.limit,fail);
 let last=c.afterId??'';const items=[];
 for(const item of v.items){
  check(exact(item,['id',...Object.keys(validators)])&&uuid(item.id)&&item.id>last&&Object.entries(validators).every(([k,f])=>f(item[k])),fail);
  if(c.section==='profile')check(item.id===accountId,fail);
  if(c.section==='cloudRevisions')check((item.outcome===null)===(item.finalizedAt===null)&&(item.dependencyKind==='workshop'?uuid(item.scenarioId)&&uuid(item.scenarioVersionId):item.scenarioId===null&&item.scenarioVersionId===null)&&(!item.reclaimedAt||item.reclamationReason!==null),fail);
  if(c.section==='reports')check(item.flagId===null?uuid(item.scenarioId)&&uuid(item.versionId):item.scenarioId===null&&item.versionId===null,fail);
  if(c.section==='sessionRevocations')check((item.operation==='revokeSession')===(item.targetSessionId!==null),fail);
  last=item.id;items.push(Object.freeze({...item,...(c.section==='flags'?{tags:Object.freeze([...item.tags])}:{})}));
 }
 check(v.nextAfterId===null||items.length===c.limit&&v.nextAfterId===items.at(-1)?.id,fail);
 if(c.section==='profile')check(items.length===1&&v.nextAfterId===null,fail);
 return Object.freeze({...v,items:Object.freeze(items)});
}
