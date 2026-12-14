// Canonical account-scoped session controls. No provider token or device fingerprint.
import {exact,uuid,check} from './contentWriterContracts.mjs';
export const sessionControlPath='/v1/me/sessions';
export const sessionControlConflicts=Object.freeze(['SESSION_CURSOR_STALE','SESSION_REQUEST_CONFLICT','FRESH_SESSION_REQUIRED','SESSION_TARGET_UNAVAILABLE','SESSION_CONTROL_LIMIT','SESSION_REQUEST_ABANDONED']);
const epoch=v=>Number.isSafeInteger(v)&&v>0&&v<=9007199254740;
const cap=v=>Number.isSafeInteger(v)&&v>=0&&v<=100;
const actions=['revokeSession','revokeOthers'],fail='INVALID_SESSION_CONTROL_RESULT';
export function sessionControlCommand(v,recovery=false){
 const op=v?.operation;
 check(op==='list'?exact(v,['operation','afterId','limit'])&&(v.afterId===null||uuid(v.afterId))&&Number.isInteger(v.limit)&&v.limit>=1&&v.limit<=50:
 op==='revokeSession'?exact(v,['operation','requestId','targetSessionId'])&&uuid(v.requestId)&&uuid(v.targetSessionId):
 (['attempt','revokeOthers'].includes(op)||recovery===true&&op==='settle')&&exact(v,['operation','requestId'])&&uuid(v.requestId),'INVALID_SESSION_CONTROL');
 return Object.freeze({...v});
}
export function sessionControlProjection(v,accountId,command,{currentSessionId=null,aal2=null,recovery=false}={}){
 const c=sessionControlCommand(command,recovery);
 check(uuid(accountId)&&v?.schemaVersion===1&&v.accountId===accountId,fail);
 if(c.operation==='list'){
  check(exact(v,['schemaVersion','accountId','operation','sessions','nextAfterId','mfaSatisfied','verifiedTotpFactors','otherVerifiedFactors','canRevoke'])&&v.operation==='list'&&Array.isArray(v.sessions)&&v.sessions.length<=c.limit&&[v.mfaSatisfied,v.canRevoke].every(x=>typeof x==='boolean')&&(aal2===null||v.mfaSatisfied===aal2)&&cap(v.verifiedTotpFactors)&&cap(v.otherVerifiedFactors)&&(!v.mfaSatisfied||v.verifiedTotpFactors>0),fail);
  const seen=new Set(),rows=[];let last=Infinity,currentCount=0;
  for(const x of v.sessions){
   check(exact(x,['sessionId','createdEpoch','current','access'])&&uuid(x.sessionId)&&!seen.has(x.sessionId)&&x.sessionId!==c.afterId&&epoch(x.createdEpoch)&&x.createdEpoch<=last&&typeof x.current==='boolean'&&['eligible','blocked','application_revoked'].includes(x.access)&&(!x.current||x.access==='eligible')&&(currentSessionId===null||x.current===(currentSessionId===x.sessionId)),fail);
   seen.add(x.sessionId);last=x.createdEpoch;currentCount+=Number(x.current);rows.push(Object.freeze({...x}));
  }
  check(currentCount<=1&&(v.nextAfterId===null||rows.length===c.limit&&v.nextAfterId===rows.at(-1)?.sessionId),fail);
  return Object.freeze({...v,sessions:Object.freeze(rows)});
 }
 check(v.operation==='attempt'&&v.requestId===c.requestId,fail);
 if(v.outcome==='abandoned'){check(recovery===true&&['attempt','settle'].includes(c.operation)&&exact(v,['schemaVersion','accountId','operation','requestId','outcome']),fail);return Object.freeze({...v});}
 if(v.outcome==='not_recorded'){
  check(c.operation==='attempt'&&exact(v,['schemaVersion','accountId','operation','requestId','outcome']),fail);return Object.freeze({...v});
 }
 check(exact(v,['schemaVersion','accountId','operation','requestId','outcome','action','targetSessionId','cutoffEpoch'])&&v.outcome==='application_revoked'&&actions.includes(v.action)&&epoch(v.cutoffEpoch)&&(v.action==='revokeSession'?uuid(v.targetSessionId):v.targetSessionId===null)&&(c.operation==='attempt'||c.operation==='settle'||v.action===c.operation&&(c.operation!=='revokeSession'||v.targetSessionId===c.targetSessionId)),fail);
 return Object.freeze({...v});
}
