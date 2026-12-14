// Trusted account management client; canonical account identity stays inside main.
import {strictJson} from '../validation/scenarioManifest.mjs';
import {exact,uuid} from '../api/contentWriterContracts.mjs';
import {accountManagementPath,validRename,managementProjection,managementConflicts} from '../api/accountManagementContract.mjs';
const phase=p=>Object.freeze({phase:p});
const token=v=>typeof v==='string'&&v.length<=8192&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
async function body(r){
 if(!r.body)throw Error();const reader=r.body.getReader(),chunks=[];let n=0,done=false;
 try{for(;;){const c=await reader.read();if(c.done)break;if(!(c.value instanceof Uint8Array)||n+c.value.length>4096)throw Error();chunks.push(c.value);n+=c.value.length;}const result=strictJson(Buffer.concat(chunks),4096,'ACCOUNT_MANAGEMENT_LIMIT');done=true;return result;}finally{if(!done)void reader.cancel().catch(()=>{});reader.releaseLock();}
}
export function createAccountManagementClient({origin,getSession,verify,getState,request,assertCurrent,onSessionInvalid=null}={}){
 if(origin!=='https://api.erafield.net'||![getSession,verify,getState,request,assertCurrent].every(f=>typeof f==='function')||onSessionInvalid!==null&&typeof onSessionInvalid!=='function')throw Error('INVALID_ACCOUNT_MANAGEMENT_CLIENT');
 let active=false,closed=false,generation=0,controller=null;
 const invalidate=()=>{generation++;controller?.abort();controller=null;};
 async function run(rename=null){
  if(closed||!assertCurrent())return phase('unavailable');if(active)return phase('busy');if(rename!==null&&!validRename(rename))return phase('invalid_input');
  active=true;const mine=generation,abort=new AbortController();controller=abort;
  const current=()=>!closed&&generation===mine&&!abort.signal.aborted&&assertCurrent();
  try{
   const verified=await verify();if(!current()||verified?.phase!=='verified'||verified.account?.emailVerified!==true||verified.account?.profileComplete!==true||!uuid(verified.account.accountId)||getState()!==verified)return phase('session_invalid');
   const session=await getSession(verified),access=session?.data?.session?.access_token;
   if(!current()||getState()!==verified||session?.error||!token(access))return phase('session_changed');
   const text=rename===null?null:JSON.stringify(rename),url=origin+accountManagementPath;
   const response=await request(new Request(url,{method:text===null?'GET':'POST',headers:{Authorization:'Bearer '+access,Accept:'application/json',...(text===null?{}:{'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(text))})},...(text===null?{}:{body:text}),cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(10000)])}));
   if(!current()||getState()!==verified){void response?.body?.cancel().catch(()=>{});return phase('session_changed');}
   if(!(response instanceof Response)||response.redirected||response.url&&response.url!==url||response.headers.get('cache-control')!=='no-store'||response.headers.get('content-type')?.split(';')[0]!=='application/json')throw Error();
   const v=await body(response);
   if(!current()||getState()!==verified)return phase('session_changed');
   if(response.status===401){onSessionInvalid?.();return phase('session_invalid');}
   if(response.status===409&&exact(v,['error'])&&exact(v.error,['code'])&&managementConflicts.includes(v.error.code))return phase(v.error.code.toLowerCase());
   if(response.status!==200)throw Error();
   const x=managementProjection(v,verified.account.accountId);if(x.mfaSatisfied!==verified.account.mfaSatisfied||rename&&x.username!==rename.username)throw Error();
   return Object.freeze({phase:'complete',username:x.username,nextRenameEpoch:x.nextRenameEpoch,linkedProviders:x.linkedProviders,mfaSatisfied:x.mfaSatisfied});
  }catch{return phase('unavailable');}finally{active=false;if(controller===abort)controller=null;}
 }
 return Object.freeze({status:()=>run(),rename:v=>run(v),invalidate,dispose(){closed=true;invalidate();}});
}
