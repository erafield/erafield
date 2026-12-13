// Trusted session management. No provider token is ever returned to presentation.
import {randomUUID} from 'node:crypto';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {exact,uuid} from '../api/contentWriterContracts.mjs';
import {sessionControlPath,sessionControlCommand,sessionControlProjection,sessionControlConflicts} from '../api/sessionControlContract.mjs';
const phase=p=>Object.freeze({phase:p}),token=v=>typeof v==='string'&&v.length<=8192&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
async function body(r){
 if(!r.body)throw Error();const reader=r.body.getReader(),chunks=[];let n=0,done=false;
 try{for(;;){const c=await reader.read();if(c.done)break;if(!(c.value instanceof Uint8Array)||n+c.value.length>16384)throw Error();chunks.push(c.value);n+=c.value.length;}const result=strictJson(Buffer.concat(chunks),16384,'SESSION_CONTROL_LIMIT');done=true;return result;}finally{if(!done)void reader.cancel().catch(()=>{});reader.releaseLock();}
}
export function createSessionControlClient({origin,getSession,verify,getState,request,assertCurrent}={}){
 if(origin!=='https://api.erafield.net'||![getSession,verify,getState,request,assertCurrent].every(f=>typeof f==='function'))throw Error('INVALID_SESSION_CONTROL_CLIENT');
 let active=false,closed=false,generation=0,controller=null;const pendingByAccount=new Map();
 const invalidate=()=>{generation++;controller?.abort();controller=null;};
 const recovery=(requestId)=>Object.freeze({phase:'reconciliation_required',requestId});
 // An uncertain mutation is fenced to this account and request ID. Never
 // automatically replay revokeOthers with a later cutoff or another actor.
 async function run(command){
  if(closed||!assertCurrent())return phase('unavailable');if(active)return phase('busy');
  let c;try{c=sessionControlCommand(command);}catch{return phase('invalid_input');}
  const mutation=['revokeSession','revokeOthers'].includes(c.operation);
  active=true;const mine=generation,abort=new AbortController();controller=abort;let sent=false,pending=null,accountId=null;
  const current=()=>!closed&&generation===mine&&!abort.signal.aborted&&assertCurrent();
  try{
   const verified=await verify();if(!current()||verified?.phase!=='verified'||verified.account?.emailVerified!==true||verified.account?.profileComplete!==true||!uuid(verified.account.accountId)||getState()!==verified)return phase('session_invalid');
   accountId=verified.account.accountId;pending=pendingByAccount.get(accountId)??null;
   // Pending requests remain bound to the exact canonical account even if
   // another account signs in later. No old request ID is sent across accounts.
   if(mutation&&pending)return recovery(pending.requestId);
   if(mutation&&pendingByAccount.size>=8)return phase('unavailable');
   const session=await getSession(),access=session?.data?.session?.access_token;
   if(!current()||getState()!==verified||session?.error||!token(access))return phase('session_changed');
   const text=JSON.stringify(c),url=origin+sessionControlPath;
   if(mutation){pending={requestId:c.requestId,action:c.operation,targetSessionId:c.targetSessionId??null};pendingByAccount.set(accountId,pending);}
   sent=true;const response=await request(new Request(url,{method:'POST',headers:{Authorization:'Bearer '+access,Accept:'application/json','Content-Type':'application/json','Content-Length':String(Buffer.byteLength(text))},body:text,cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(15000)])}));
   if(!current()||getState()!==verified){void response?.body?.cancel().catch(()=>{});return mutation?recovery(c.requestId):phase('session_changed');}
   if(!(response instanceof Response)||response.redirected||response.url&&response.url!==url||response.headers.get('cache-control')!=='no-store'||response.headers.get('content-type')?.split(';')[0]!=='application/json')throw Error();
   const v=await body(response);if(!current()||getState()!==verified)return mutation?recovery(c.requestId):phase('session_changed');
   const code=exact(v,['error'])&&exact(v.error,['code'])?v.error.code:null;
   if(response.status===401&&code==='SESSION_INVALID'){if(mutation)pendingByAccount.delete(accountId);return phase('session_invalid');}
   if(response.status===409&&sessionControlConflicts.includes(code)){if(mutation)pendingByAccount.delete(accountId);return phase(code.toLowerCase());}
   if(response.status!==200)throw Error();
   const x=sessionControlProjection(v,accountId,c,{aal2:verified.account.mfaSatisfied});
   if(c.operation==='list'){const {accountId:_accountId,schemaVersion,operation,...data}=x;return Object.freeze({phase:'complete',...data});}
   if(pending?.requestId===c.requestId){
    if(x.outcome==='application_revoked'&&(x.action!==pending.action||x.targetSessionId!==pending.targetSessionId))throw Error();
    // A missing attempt is not proof no delayed transaction will commit;
    // remain fenced until explicit reconciliation with durable positive record.
    if(x.outcome==='not_recorded')return recovery(c.requestId);
    pendingByAccount.delete(accountId);
   }
   const {accountId:_accountId,schemaVersion,operation,...data}=x;return Object.freeze({phase:x.outcome,...data});
  }catch{return mutation&&sent?recovery(c.requestId):phase('unavailable');}
  finally{active=false;if(controller===abort)controller=null;}
 }
 return Object.freeze({list:(afterId=null,limit=25)=>run({operation:'list',afterId,limit}),revokeSession:targetSessionId=>run({operation:'revokeSession',targetSessionId,requestId:randomUUID()}),revokeOthers:()=>run({operation:'revokeOthers',requestId:randomUUID()}),attempt:requestId=>run({operation:'attempt',requestId}),invalidate,dispose(){closed=true;invalidate();pendingByAccount.clear();}});
}
