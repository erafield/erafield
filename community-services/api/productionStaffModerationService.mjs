// Candidate staff-only adapter. Explicit deployment v4 opt-in only.
import {strictJson} from '../validation/scenarioManifest.mjs';
import {createProductionBridge} from './productionBridge.mjs';
import {check,exact,uuid,contextArgs} from './contentWriterContracts.mjs';
import {staffModerationPath,staffModerationErrors as errors,moderationInput,moderationPage} from './staffModerationContract.mjs';
export {staffModerationPath};
const types=['text','uuid','uuid','uuid','bigint','boolean','bigint'];
const json=(v,status=200,extra={})=>Response.json(v,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
const err=(code,status)=>json({error:{code}},status,status===401?{'WWW-Authenticate':'Bearer'}:{});
async function body(r){
 if(r.headers.get('content-type')!=='application/json')throw Error('UNSUPPORTED_MEDIA_TYPE');
 const n=r.headers.get('content-length');if(!n||!/^[1-9][0-9]{0,3}$/.test(n)||Number(n)>8192||!r.body)throw Error('INVALID_BODY');
 const out=Buffer.alloc(Number(n)),reader=r.body.getReader();let at=0,complete=false;
 try{for(;;){if(r.signal.aborted)throw Error();const x=await reader.read();if(x.done)break;if(!(x.value instanceof Uint8Array)||at+x.value.length>out.length)throw Error();out.set(x.value,at);at+=x.value.length;}if(at!==out.length||r.signal.aborted)throw Error();const v=moderationInput(strictJson(out,8192,'INVALID_BODY'));complete=true;return v;}
 finally{if(!complete)void reader.cancel().catch(()=>{});reader.releaseLock();}
}
export function createProductionStaffModerationService({origin,sessionAuthority,pool}={}){
 check(origin==='https://api.erafield.net'&&['resolve','currentWriteContext','isCurrent'].every(k=>typeof sessionAuthority?.[k]==='function'),'INVALID_STAFF_SERVICE');
 const bridge=createProductionBridge(pool,'staff');
 async function handle(r){
 if(!(r instanceof Request))return err('INVALID_REQUEST',400);
 const u=new URL(r.url);
 if(u.origin!==origin||u.pathname!==staffModerationPath||u.hash||u.username||u.password||r.url.includes('?')||['cookie','range','transfer-encoding','content-encoding'].some(k=>r.headers.has(k))||r.headers.has('origin')&&r.headers.get('origin')!==origin)return err('INVALID_REQUEST',400);
 if(r.method!=='POST')return json({error:{code:'METHOD_NOT_ALLOWED'}},405,{Allow:'POST'});
 const auth=r.headers.get('authorization');if(!auth||auth.length>8199||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(auth))return err('SESSION_INVALID',401);
 let i;try{i=await body(r);}catch(e){return err(e.message==='UNSUPPORTED_MEDIA_TYPE'?'UNSUPPORTED_MEDIA_TYPE':'INVALID_BODY',e.message==='UNSUPPORTED_MEDIA_TYPE'?415:400);}
 try{
 const token=auth.slice(7),snapshot=await sessionAuthority.resolve(token);
 if(!snapshot||r.signal.aborted)return err('SESSION_INVALID',401);
 const c=await sessionAuthority.currentWriteContext(token,snapshot);
 if(!c||c.accountId!==snapshot.accountId||c.governanceRevision!==snapshot.governanceRevision||r.signal.aborted)return err('SESSION_INVALID',401);
 if(c.aal2!==true)return err('STAFF_MFA_REQUIRED',403);
 const prefix=contextArgs(c),mut=i.operation==='decide';
 const current=async()=>!r.signal.aborted&&await sessionAuthority.isCurrent(token,snapshot)===true&&!r.signal.aborted;
 let ran=false,result;
 try{result=await bridge.transaction(async tx=>{
 const name=mut?'decide_report':'report_page',extra=mut?['text','uuid','uuid','text','text']:['text','uuid','integer'];
 const sql='SELECT erafield_staff_bridge.'+name+'('+types.concat(extra).map((t,n)=>'$'+(n+1)+'::'+t).join(',')+') AS result';
 const values=mut?[i.kind,i.requestId,i.reportId,i.outcome,i.reason]:[i.kind,i.afterId,i.limit];
 const {rows}=await tx.query(sql,prefix.concat(values));check(rows.length===1&&exact(rows[0],['result']),'INVALID_MODERATION_RESULT');
 const v=rows[0].result;if(mut)check(uuid(v),'INVALID_MODERATION_RESULT');
 const result=mut?{decisionId:v,requestId:i.requestId,reportId:i.reportId,outcome:i.outcome}:moderationPage(v,i);
 if(!await current())throw Object.assign(Error('SESSION_INVALID'),{code:'23514'});ran=true;return result;
 });}catch(e){if(mut&&ran)return err('WRITE_RECONCILIATION_REQUIRED',503);throw e;}
 try{if(!await current())return err(mut?'WRITE_RECONCILIATION_REQUIRED':'SESSION_INVALID',mut?503:401);}catch(e){if(mut)return err('WRITE_RECONCILIATION_REQUIRED',503);throw e;}
 return json({schemaVersion:1,operation:i.operation,kind:i.kind,result});
 }catch(e){if(e.code==='23514'&&Object.hasOwn(errors,e.message))return err(e.message,errors[e.message]);return err('COMMUNITY_UNAVAILABLE',503);}
 }
 return Object.freeze({handle,probe:bridge.probe});
}
