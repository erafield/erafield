// Trusted writer input/result vocabulary. No request may supply actor identity,
// storage/admission receipts, provider context or arbitrary object keys.
export const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
export const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]{64}$/.test(v);
export const size=v=>Number.isSafeInteger(v)&&v>=1&&v<=50_000_000;
export const exact=(v,k)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
export const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
export const workshopKeys=Object.freeze(['requestId','scenarioId','expectedVersionId','title','sha256','bytes','categories','tags','profileId','localScenarioId','nativeSourceId','reviewId','localProjectionSha256','licenseDeclarationSha256','licenseNoticeSha256','submissionEvidenceSha256']);
export const cloudKeys=Object.freeze(['requestId','campaignId','baseRevisionId','saveSha256','saveBytes','saveSchemaVersion','gameVersion','dependencyKind','scenarioId','scenarioVersionId']);
const nullable=v=>v===null||uuid(v);
const text=(v,max)=>typeof v==='string'&&v.trim()===v&&v.length>0&&[...v].length<=max&&!/[\x00-\x1f\x7f-\x9f\ud800-\udfff\ufffd\u202a-\u202e\u2066-\u2069]/u.test(v);
const category=v=>['historical','alternate-history','fictional','modern-day'].includes(v);
const tag=v=>typeof v==='string'&&v.length>=2&&v.length<=32&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v)&&! /[^a-z0-9-]/.test(v);
const list=(v,min,max,each)=>Array.isArray(v)&&v.length>=min&&v.length<=max&&v.every(each)&&new Set(v).size===v.length;
const local=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v)&&!/[^a-z0-9-]/.test(v)&&!['default','modern-day-classic'].includes(v)&&!v.startsWith('workshop-');
const pick=(v,k)=>Object.fromEntries(k.map(x=>[x,v[x]]));
export function workshopMetadata(v){
 check(exact(v,workshopKeys)&&[v.requestId,v.profileId,v.nativeSourceId,v.reviewId].every(uuid)&&nullable(v.scenarioId)&&nullable(v.expectedVersionId)&&(v.scenarioId===null)===(v.expectedVersionId===null)&&text(v.title,512)&&local(v.localScenarioId)&&size(v.bytes)&&[v.sha256,v.localProjectionSha256,v.licenseDeclarationSha256,v.licenseNoticeSha256,v.submissionEvidenceSha256].every(digest)&&list(v.categories,1,4,category)&&list(v.tags,0,10,tag),'INVALID_CONTENT_METADATA');
 return Object.freeze({...pick(v,workshopKeys),categories:Object.freeze([...v.categories].sort()),tags:Object.freeze([...v.tags].sort())});
}
export function cloudMetadata(v){
 check(exact(v,cloudKeys)&&[v.requestId,v.campaignId,v.scenarioId,v.scenarioVersionId].every(uuid)&&nullable(v.baseRevisionId)&&size(v.saveBytes)&&digest(v.saveSha256)&&v.saveSchemaVersion===1&&v.dependencyKind==='workshop'&&text(v.gameVersion,128),'INVALID_CONTENT_METADATA');
 return Object.freeze(pick(v,cloudKeys));
}
export function workshopAttempt(v,owner){
 check(exact(v,[...workshopKeys,'ownerId','reservationId','versionId','kind','finalized','live','cancelled','visibility','currentVersionId'])&&uuid(owner)&&v.ownerId===owner&&[v.reservationId,v.scenarioId,v.versionId].every(uuid)&&['new','update'].includes(v.kind)&&nullable(v.currentVersionId)&&['draft','published','unlisted','withdrawn'].includes(v.visibility)&&[v.finalized,v.live,v.cancelled].every(x=>typeof x==='boolean')&&(!v.finalized||!v.live&&!v.cancelled)&&(!v.cancelled||!v.live),'INVALID_CONTENT_RESULT');
 const m=workshopMetadata({...pick(v,workshopKeys),scenarioId:v.kind==='new'?null:v.scenarioId});
 check((v.kind==='new')===(m.expectedVersionId===null),'INVALID_CONTENT_RESULT');
 return Object.freeze({...m,...pick(v,['ownerId','reservationId','scenarioId','versionId','kind','finalized','live','cancelled','visibility','currentVersionId'])});
}
export function cloudAttempt(v,owner){
 check(exact(v,[...cloudKeys,'ownerId','revisionId','expiresAt','live','available','outcome'])&&uuid(owner)&&v.ownerId===owner&&uuid(v.revisionId)&&Number.isSafeInteger(v.expiresAt)&&v.expiresAt>0&&typeof v.live==='boolean'&&typeof v.available==='boolean'&&[null,'advanced','conflict'].includes(v.outcome)&&(!v.live||v.available&&v.outcome===null),'INVALID_CONTENT_RESULT');
 return Object.freeze({...cloudMetadata(pick(v,cloudKeys)),...pick(v,['ownerId','revisionId','expiresAt','live','available','outcome'])});
}
export function workshopResult(v){
 return Object.freeze({schemaVersion:1,...pick(v,['requestId','reservationId','scenarioId','versionId','sha256','bytes','currentVersionId','visibility']),phase:v.finalized?'committed':v.live?'reserved':'unavailable'});
}
export function cloudResult(v){
 return Object.freeze({schemaVersion:1,...pick(v,['requestId','campaignId','revisionId','baseRevisionId','saveSha256','saveBytes','outcome','available']),phase:!v.available?'unavailable':v.outcome?'committed':v.live?'reserved':'unavailable'});
}
export function contextArgs(c){
 const keys=['issuer','subject','sessionId','accountId','governanceRevision','aal2','expiresEpoch'];
 check(exact(c,keys)&&c.issuer==='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1'&&[c.subject,c.sessionId,c.accountId].every(uuid)&&typeof c.governanceRevision==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(c.governanceRevision)&&! /[^0-9]/.test(c.governanceRevision)&&BigInt(c.governanceRevision)<=9223372036854775807n&&typeof c.aal2==='boolean'&&Number.isSafeInteger(c.expiresEpoch)&&c.expiresEpoch>0&&c.expiresEpoch<=9007199254740,'INVALID_CONTENT_CONTEXT');
 return keys.map(k=>c[k]);
}
export function dependencyProjection(v,r){
 check(exact(v,['scenarioId','versionId','sha256','bytes','base'])&&v.scenarioId===r.scenarioId&&v.versionId===r.scenarioVersionId&&digest(v.sha256)&&size(v.bytes),'INVALID_CONTENT_RESULT');
 const base=v.base===null?null:cloudAttempt(v.base,r.ownerId);
 check(r.baseRevisionId===null?base===null:base?.revisionId===r.baseRevisionId&&base.campaignId===r.campaignId&&base.scenarioId===r.scenarioId&&base.scenarioVersionId===r.scenarioVersionId&&base.available&&base.outcome!==null,'INVALID_CONTENT_RESULT');
 return Object.freeze({scenarioId:v.scenarioId,versionId:v.versionId,sha256:v.sha256,bytes:v.bytes,base});
}
