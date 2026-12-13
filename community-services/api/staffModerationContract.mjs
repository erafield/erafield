// Shared bounded plain-data contract. No caller-supplied actor or authority.
import {check,exact,uuid} from './contentWriterContracts.mjs';
export const staffModerationPath='/v1/staff/moderation';
export const staffModerationErrors=Object.freeze({SESSION_INVALID:401,STAFF_MFA_REQUIRED:403,STAFF_REQUIRED:403,STAFF_DISCORD_REQUIRED:403,MODERATION_CONFLICT_OF_INTEREST:403,REPORT_NOT_FOUND:404,REPORT_ALREADY_DECIDED:409,STALE_MODERATION_TARGET:409,IDEMPOTENCY_CONFLICT:409,INVALID_MODERATION_DECISION:400,INVALID_MODERATION_QUERY:400});
const nullable=v=>v===null||uuid(v);
const kind=v=>['content','review'].includes(v);
const outcome=(k,v)=>['dismiss',k==='content'?'unlist':'hide'].includes(v);
const safe=(v,max,multiline=false)=>typeof v==='string'&&v.trim().length>0&&[...v].length<=max&&!/[\x00-\x09\x0b-\x1f\x7f-\x9f\ud800-\udfff\ufffd\u202a-\u202e\u2066-\u2069]/u.test(v)&&(multiline||!v.includes('\n'));
export function moderationInput(v){
 const common=v&&kind(v.kind);
 if(common&&v.operation==='page'&&exact(v,['operation','kind','afterId','limit'])&&nullable(v.afterId)&&Number.isSafeInteger(v.limit)&&v.limit>=1&&v.limit<=25)return Object.freeze({...v});
 if(common&&v.operation==='decide'&&exact(v,['operation','kind','requestId','reportId','outcome','reason'])&&uuid(v.requestId)&&uuid(v.reportId)&&outcome(v.kind,v.outcome)&&safe(v.reason,1000)&&v.reason.trim()===v.reason)return Object.freeze({...v});
 throw Error('INVALID_BODY');
}
function checkedRows(v,i,max){
 check(Array.isArray(v)&&v.length<=max,'INVALID_MODERATION_RESULT');let previous=i.afterId;
 return v.map(x=>{
 const common=['reportId','scenarioId','versionId','category','explanation','createdAt'];
 check(exact(x,[...common,...(i.kind==='content'?['flagId']:['revisionId','reviewBody'])])&&uuid(x.reportId)&&(!previous||x.reportId>previous)&&
 (i.kind==='content'?['rights','metadata','content','other']:['harassment','spam','content','other']).includes(x.category)&&safe(x.explanation,i.kind==='content'?2000:1000)&&typeof x.createdAt==='string'&&x.createdAt.length<=64&&Number.isFinite(Date.parse(x.createdAt)),'INVALID_MODERATION_RESULT');
 if(i.kind==='content')check((uuid(x.scenarioId)&&uuid(x.versionId)&&x.flagId===null)||(x.scenarioId===null&&x.versionId===null&&uuid(x.flagId)),'INVALID_MODERATION_RESULT');
 else check(uuid(x.scenarioId)&&uuid(x.versionId)&&uuid(x.revisionId)&&safe(x.reviewBody,2000,true),'INVALID_MODERATION_RESULT');
 previous=x.reportId;return Object.freeze({...x});
 });
}
export function moderationPage(v,i){
 const rows=checkedRows(v,i,i.limit+1),items=Object.freeze(rows.slice(0,i.limit));return Object.freeze({items,nextId:rows.length>i.limit?items.at(-1).reportId:null});
}
export function moderationResponse(v,i){
 check(exact(v,['schemaVersion','operation','kind','result'])&&v.schemaVersion===1&&v.operation===i.operation&&v.kind===i.kind,'INVALID_MODERATION_RESULT');
 const r=v.result;
 if(i.operation==='decide'){
 check(exact(r,['decisionId','requestId','reportId','outcome'])&&uuid(r.decisionId)&&r.requestId===i.requestId&&r.reportId===i.reportId&&r.outcome===i.outcome,'INVALID_MODERATION_RESULT');
 return Object.freeze({...r});
 }
 check(exact(r,['items','nextId'])&&nullable(r.nextId),'INVALID_MODERATION_RESULT');
 const items=Object.freeze(checkedRows(r.items,i,i.limit));
 check(r.nextId===null||items.length===i.limit&&r.nextId===items.at(-1).reportId,'INVALID_MODERATION_RESULT');
 return Object.freeze({items,nextId:r.nextId});
}
