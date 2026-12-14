import {strictJson} from '../validation/scenarioManifest.mjs';
import {exact,contextArgs} from './contentWriterContracts.mjs';
import {privacyPath,privacyCommand,privacyProjection,privacyMaxResponse} from './accountPrivacyContract.mjs';
const json=(v,status=200,extra={})=>Response.json(v,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
const err=(code,status)=>json({error:{code}},status,status===401?{'WWW-Authenticate':'Bearer'}:{});
const bearer=v=>typeof v==='string'&&v.length<=8199&&/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)&&! /[^!-~ ]/.test(v);
async function read(r){
 const n=r.headers.get('content-length');if(!n||!/^[1-9][0-9]{0,3}$/.test(n)||Number(n)>4096||!r.body)throw Error();
 const reader=r.body.getReader(),out=Buffer.alloc(Number(n));let at=0,done=false;
 try{for(;;){if(r.signal.aborted)throw Error();const c=await reader.read();if(r.signal.aborted)throw Error();if(c.done)break;if(!(c.value instanceof Uint8Array)||at+c.value.length>out.length)throw Error();out.set(c.value,at);at+=c.value.length;}
 if(at!==out.length)throw Error();const v=privacyCommand(strictJson(out,4096,'INVALID_PRIVACY_EXPORT'));done=true;return v;}
 finally{if(!done)void reader.cancel().catch(()=>{});reader.releaseLock();}
}
export function createProductionAccountPrivacyService({origin,sessionAuthority,bridge}={}){
 if(origin!=='https://api.erafield.net'||!['resolve','currentWriteContext','isCurrent'].every(k=>typeof sessionAuthority?.[k]==='function')||typeof bridge?.transaction!=='function')throw Error('INVALID_ACCOUNT_PRIVACY_SERVICE');
 return async r=>{
  if(!(r instanceof Request))return err('INVALID_REQUEST',400);
  const u=new URL(r.url);
  if(u.origin!==origin||u.pathname!==privacyPath||u.search||u.hash||u.username||u.password||r.url.includes('?')||['cookie','transfer-encoding','content-encoding','range'].some(k=>r.headers.has(k))||r.headers.has('origin')&&r.headers.get('origin')!==origin)return err('INVALID_REQUEST',400);
  if(r.method!=='POST')return json({error:{code:'METHOD_NOT_ALLOWED'}},405,{Allow:'POST'});
  const header=r.headers.get('authorization');if(!bearer(header))return err('SESSION_INVALID',401);
  if(r.headers.get('content-type')!=='application/json')return err('UNSUPPORTED_MEDIA_TYPE',415);
  let c;try{c=await read(r);}catch{return err('INVALID_PRIVACY_EXPORT',400);}
  try{
   const token=header.slice(7),snapshot=await sessionAuthority.resolve(token);
   if(!snapshot||r.signal.aborted)return err('SESSION_INVALID',401);
   const ctx=await sessionAuthority.currentWriteContext(token,snapshot);if(!ctx||r.signal.aborted)return err('SESSION_INVALID',401);
   const v=await bridge.transaction(async tx=>{
    if(r.signal.aborted)throw Error();
    const {rows}=await tx.query('SELECT erafield_account_privacy.export_page($1::text,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6::boolean,$7::bigint,$8::text,$9::uuid,$10::int) AS result',[...contextArgs(ctx),c.section,c.afterId,c.limit]);
    if(r.signal.aborted||rows.length!==1||!exact(rows[0],['result']))throw Error();
    const result=privacyProjection(rows[0].result,ctx.accountId,c);if(Buffer.byteLength(JSON.stringify(result))>privacyMaxResponse)throw Error();return result;
   });
   if(r.signal.aborted||!await sessionAuthority.isCurrent(token,snapshot)||r.signal.aborted)return err('SESSION_INVALID',401);
   return json(v);
  }catch(e){if(e?.code==='23514'){if(e.message==='SESSION_INVALID')return err(e.message,401);if(e.message==='INVALID_PRIVACY_EXPORT')return err(e.message,400);if(['PRIVACY_CURSOR_STALE','PRIVACY_EXPORT_LIMIT'].includes(e.message))return err(e.message,409);}return err('COMMUNITY_UNAVAILABLE',503);}
 };
}
