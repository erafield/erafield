// Trusted client only. Native host must separately admit this exact route.
import {createAccountSessionClient} from './accountSessionClient.mjs';
import {staffModerationPath,staffModerationErrors,moderationInput,moderationResponse} from '../api/staffModerationContract.mjs';
import {check,exact,uuid} from '../api/contentWriterContracts.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
const origin='https://api.erafield.net',url=origin+staffModerationPath;
const phase=(p,extra={})=>Object.freeze({phase:p,...extra});
const tokenShape=v=>typeof v==='string'&&v.length<=8192&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)&&! /[^\x21-\x7e]/.test(v);
async function read(r){
 check(r instanceof Response&&!r.redirected&&(!r.url||r.url===url)&&r.headers.get('cache-control')==='no-store'&&r.headers.get('content-type')?.split(';')[0]==='application/json'&&r.body,'INVALID_STAFF_RESPONSE');
 const max=r.status===200?512000:4096,declared=r.headers.get('content-length');
 check(declared===null||/^[1-9][0-9]{0,5}$/.test(declared)&&Number(declared)<=max,'INVALID_STAFF_RESPONSE');
 const reader=r.body.getReader(),chunks=[];let total=0,done=false;
 try{for(;;){const x=await reader.read();if(x.done){done=true;break;}check(x.value instanceof Uint8Array&&total+x.value.byteLength<=max,'INVALID_STAFF_RESPONSE');chunks.push(x.value);total+=x.value.byteLength;}}
 finally{if(!done)void reader.cancel().catch(()=>{});reader.releaseLock();}
 check(declared===null||Number(declared)===total,'INVALID_STAFF_RESPONSE');
 return strictJson(Buffer.concat(chunks,total),max,'INVALID_STAFF_RESPONSE');
}
export function createStaffModerationClient({getSession,getAccountState,request}={}){
 check([getSession,getAccountState,request].every(f=>typeof f==='function'),'INVALID_STAFF_CLIENT');
 let generation=0,controller=null,busy=false,closed=false;
 const invalidate=()=>{generation++;controller?.abort();};
 async function run(value){
 if(closed)return phase('unavailable');if(busy)return phase('busy');
 let i,state;try{i=moderationInput(value);}catch{return phase('invalid_input');}
 try{state=getAccountState();}catch{return phase('unavailable');}
 if(state?.phase!=='verified'||!uuid(state.account?.accountId))return phase('sign_in_required');
 if(state.account.emailVerified!==true||state.account.profileComplete!==true)return phase('account_incomplete');
 if(state.account.mfaSatisfied!==true)return phase('mfa_required');
 busy=true;const mine=generation,abort=new AbortController();controller=abort;let dispatched=false;
 const mut=i.operation==='decide',current=()=>{try{return !closed&&mine===generation&&!abort.signal.aborted&&getAccountState()===state;}catch{return false;}};
 const stale=()=>phase(dispatched&&mut?'outcome_unknown':'session_changed');
 const uncertain=()=>phase(dispatched&&mut?'outcome_unknown':'unavailable');
 try{
 const session=await getSession();if(!current())return stale();
 const token=session?.data?.session?.access_token;if(session?.error||!tokenShape(token))return phase('session_invalid');
 const verifier=createAccountSessionClient({origin,getSession:async()=>({data:{session:{access_token:token}}}),request:r=>request(new Request(r,{signal:AbortSignal.any([r.signal,abort.signal])}))});
 const verified=await verifier.verify();if(!current())return stale();
 if(verified.phase!=='verified')return phase(verified.phase==='session_invalid'?'session_invalid':'unavailable');
 if(verified.account.accountId!==state.account.accountId)return phase('session_changed');
 if(!verified.account.emailVerified||!verified.account.profileComplete||!verified.account.mfaSatisfied)return phase('mfa_required');
 const body=JSON.stringify(i);if(Buffer.byteLength(body)>8192)return phase('invalid_input');
 if(!current())return stale();
 const req=new Request(url,{method:'POST',headers:{Authorization:'Bearer '+token,Accept:'application/json','Content-Type':'application/json','Content-Length':String(Buffer.byteLength(body))},body,credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(30000)])});
 dispatched=true;const r=await request(req);if(!current()){void r?.body?.cancel().catch(()=>{});return stale();}
 const v=await read(r);if(!current())return stale();
 if(r.status!==200){
 const code=exact(v,['error'])&&exact(v.error,['code'])?v.error.code:null;
 if(typeof code==='string'&&Object.hasOwn(staffModerationErrors,code)&&staffModerationErrors[code]===r.status)return phase(code==='SESSION_INVALID'?'session_invalid':'rejected',{code});
 return uncertain();
 }
 return phase('accepted',{value:moderationResponse(v,i)});
 }catch{return current()?uncertain():stale();}
 finally{busy=false;controller=null;}
 }
 return Object.freeze({run,invalidate,dispose(){closed=true;invalidate();}});
}
