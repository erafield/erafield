// Trusted host only. Explicit single-page export; no automatic download,
// renderer bearer, arbitrary destination, or persistent plaintext copy.
import {strictJson} from '../validation/scenarioManifest.mjs';
import {exact,uuid} from '../api/contentWriterContracts.mjs';
import {privacyCommand,privacyProjection,privacyPath,privacyMaxResponse} from '../api/accountPrivacyContract.mjs';
const phase=p=>Object.freeze({phase:p}),token=v=>typeof v==='string'&&v.length<=8192&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
async function read(r){
 if(!r.body)throw Error();const reader=r.body.getReader(),chunks=[];let n=0,done=false;
 try{for(;;){const c=await reader.read();if(c.done)break;if(!(c.value instanceof Uint8Array)||n+c.value.length>privacyMaxResponse)throw Error();chunks.push(c.value);n+=c.value.length;}const v=strictJson(Buffer.concat(chunks),privacyMaxResponse,'PRIVACY_EXPORT_LIMIT');done=true;return v;}
 finally{if(!done)void reader.cancel().catch(()=>{});reader.releaseLock();}
}
export function createAccountPrivacyClient({origin,getSession,verify,getState,request,assertCurrent}={}){
 if(origin!=='https://api.erafield.net'||![getSession,verify,getState,request,assertCurrent].every(f=>typeof f==='function'))throw Error('INVALID_ACCOUNT_PRIVACY_CLIENT');
 let active=false,closed=false,generation=0,controller=null;
 const invalidate=()=>{generation++;controller?.abort();controller=null;};
 async function page(command){
  if(closed||!assertCurrent())return phase('unavailable');if(active)return phase('busy');
  let c;try{c=privacyCommand(command);}catch{return phase('invalid_input');}
  active=true;const mine=generation,abort=new AbortController();controller=abort;
  const current=()=>!closed&&generation===mine&&!abort.signal.aborted&&assertCurrent();
  try{
   const s=await verify();if(!current()||s?.phase!=='verified'||s.account?.emailVerified!==true||s.account?.profileComplete!==true||!uuid(s.account.accountId)||getState()!==s)return phase('session_invalid');
   const session=await getSession(),access=session?.data?.session?.access_token;
   if(!current()||getState()!==s||session?.error||!token(access))return phase('session_changed');
   const b=JSON.stringify(c),url=origin+privacyPath;
   const response=await request(new Request(url,{method:'POST',headers:{Authorization:'Bearer '+access,Accept:'application/json','Content-Type':'application/json','Content-Length':String(Buffer.byteLength(b))},body:b,cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(15000)])}));
   if(!current()||getState()!==s){void response?.body?.cancel().catch(()=>{});return phase('session_changed');}
   if(!(response instanceof Response)||response.redirected||response.url&&response.url!==url||response.headers.get('cache-control')!=='no-store'||response.headers.get('content-type')?.split(';')[0]!=='application/json')throw Error();
   const v=await read(response);if(!current()||getState()!==s)return phase('session_changed');
   const code=exact(v,['error'])&&exact(v.error,['code'])?v.error.code:null;
   if(response.status===401&&code==='SESSION_INVALID')return phase('session_invalid');
   if(response.status===409&&['PRIVACY_CURSOR_STALE','PRIVACY_EXPORT_LIMIT'].includes(code))return phase(code.toLowerCase());
   if(response.status!==200)throw Error();
   const result=privacyProjection(v,s.account.accountId,c);
   // Exact account is rechecked by the service; the verified local state and
   // same bearer must still be current before returning sensitive data.
   const end=await getSession();if(!current()||getState()!==s||end?.error||end?.data?.session?.access_token!==access)return phase('session_changed');
   return Object.freeze({phase:'complete',page:result});
  }catch{return phase('unavailable');}finally{active=false;if(controller===abort)controller=null;}
 }
 return Object.freeze({page,invalidate,dispose(){closed=true;invalidate();}});
}
