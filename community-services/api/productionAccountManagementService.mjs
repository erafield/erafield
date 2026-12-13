// Exact authenticated self-management route, never an administrative account API.
import {strictJson} from '../validation/scenarioManifest.mjs';
import {exact,contextArgs} from './contentWriterContracts.mjs';
import {accountManagementPath,validRename,managementProjection,managementConflicts} from './accountManagementContract.mjs';
const json=(v,status=200,extra={})=>Response.json(v,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
const err=(code,status)=>json({error:{code}},status,status===401?{'WWW-Authenticate':'Bearer'}:{});
const bearer=v=>typeof v==='string'&&v.length<=8199&&/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)&&! /[^!-~ ]/.test(v);
async function readRename(r){
 const n=r.headers.get('content-length');if(!n||!/^[1-9][0-9]{0,3}$/.test(n)||Number(n)>4096||!r.body)throw Error('INVALID_BODY');
 const reader=r.body.getReader(),out=Buffer.alloc(Number(n));let at=0,done=false;
 try{
  for(;;){if(r.signal.aborted)throw Error('INVALID_BODY');const c=await reader.read();if(r.signal.aborted)throw Error('INVALID_BODY');if(c.done)break;if(!(c.value instanceof Uint8Array)||at+c.value.length>out.length)throw Error('INVALID_BODY');out.set(c.value,at);at+=c.value.length;}
  if(at!==out.length)throw Error('INVALID_BODY');
  const v=strictJson(out,4096,'INVALID_BODY');if(!validRename(v))throw Error('INVALID_USERNAME');done=true;return v;
 }finally{if(!done)void reader.cancel().catch(()=>{});reader.releaseLock();}
}
export function createProductionAccountManagementService({origin,sessionAuthority,bridge}={}){
 if(origin!=='https://api.erafield.net'||typeof sessionAuthority?.resolve!=='function'||typeof sessionAuthority?.currentWriteContext!=='function'||typeof bridge?.transaction!=='function')throw Error('INVALID_ACCOUNT_MANAGEMENT_SERVICE');
 return async r=>{
  if(!(r instanceof Request))return err('INVALID_REQUEST',400);
  const u=new URL(r.url);
  if(u.origin!==origin||u.pathname!==accountManagementPath||u.search||u.hash||u.username||u.password||r.url.includes('?')||['cookie','transfer-encoding','content-encoding','range'].some(k=>r.headers.has(k))||r.headers.has('origin')&&r.headers.get('origin')!==origin)return err('INVALID_REQUEST',400);
  if(!['GET','POST'].includes(r.method))return json({error:{code:'METHOD_NOT_ALLOWED'}},405,{Allow:'GET, POST'});
  const header=r.headers.get('authorization');if(!bearer(header))return err('SESSION_INVALID',401);
  let rename=null;
  try{if(r.method==='POST'){if(r.headers.get('content-type')!=='application/json')return err('UNSUPPORTED_MEDIA_TYPE',415);rename=await readRename(r);}else if(r.body||r.headers.has('content-length')&&r.headers.get('content-length')!=='0'||r.headers.has('content-type'))return err('INVALID_BODY',400);}catch(e){return err(e.message==='INVALID_USERNAME'?'INVALID_USERNAME':'INVALID_BODY',400);}
  try{
   const token=header.slice(7),snapshot=await sessionAuthority.resolve(token);
   if(!snapshot||r.signal.aborted)return err('SESSION_INVALID',401);
   const c=await sessionAuthority.currentWriteContext(token,snapshot);if(!c||r.signal.aborted)return err('SESSION_INVALID',401);
   const args=contextArgs(c);
   const result=await bridge.transaction(async tx=>{
    if(r.signal.aborted)throw Error('ACCOUNT_MANAGEMENT_UNAVAILABLE');
    const {rows}=await tx.query('SELECT erafield_production_account.manage($1::text,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6::boolean,$7::bigint,$8::text,$9::text) AS result',[...args,rename?.expectedUsername??null,rename?.username??null]);
    if(r.signal.aborted||rows.length!==1||!exact(rows[0],['result']))throw Error('ACCOUNT_MANAGEMENT_UNAVAILABLE');
    const v=managementProjection(rows[0].result,c.accountId);
    if(v.mfaSatisfied!==c.aal2||rename&&v.username!==rename.username)throw Error('ACCOUNT_MANAGEMENT_UNAVAILABLE');
    return v;
   });
   return r.signal.aborted?err('COMMUNITY_UNAVAILABLE',503):json(result);
  }catch(e){if(e.code==='23514'){if(e.message==='SESSION_INVALID')return err(e.message,401);if(e.message==='INVALID_USERNAME')return err(e.message,400);if(managementConflicts.includes(e.message))return err(e.message,409);}return err('COMMUNITY_UNAVAILABLE',503);}
 };
}
