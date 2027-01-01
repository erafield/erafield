// Trusted service client. Native host must admit the exact routes separately.
// No ambient fetch, renderer token, automatic retry or alternate account authority.
import {createAccountSessionClient} from './accountSessionClient.mjs';
import {actionPath,reviewsPath,actionInput,reviewQuery,actionProjection,reviewPageProjection,mutation,knownErrors,WORKSHOP_EDIT_BODY_LIMIT} from '../api/workshopLifecycleContract.mjs';
import {exact,uuid,check} from '../api/contentWriterContracts.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
const origin='https://api.erafield.net';
const fail=()=>Error('INVALID_WORKSHOP_RESPONSE');
const result=(phase,extra={})=>Object.freeze({phase,...extra});
const tokenShape=v=>typeof v==='string'&&v.length<=8192&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)&&!/[^\x21-\x7e]/.test(v);
function freeze(v){if(v&&typeof v==='object'){for(const x of Object.values(v))freeze(x);Object.freeze(v);}return v;}
function pageProjection(v,input,key,project){
 if(!exact(v,['items','next'])||!Array.isArray(v.items)||v.items.length>input.limit||v.next!==null&&(v.items.length!==input.limit||v.next!==v.items.at(-1)?.[key]))throw fail();
 const checked=project(v.items,input);return {items:checked.items,next:v.next};
}
function actionResult(v,input){
 if(!exact(v,['schemaVersion','operation','result'])||v.schemaVersion!==1||v.operation!==input.operation)throw fail();
 const r=v.result;
 switch(input.operation){
 case 'savedScenarios':case 'ownPublications':case 'ownVersions':return pageProjection(r,input,input.operation==='ownVersions'?'ordinal':'scenarioId',actionProjection);
 case 'removeBookmark':if(!exact(r,['enabled']))throw fail();return actionProjection(r.enabled,input);
 case 'ownReview':if(!exact(r,['review']))throw fail();return actionProjection(r.review,input);
 case 'writeReview':if(!exact(r,['revisionId']))throw fail();return actionProjection(r.revisionId,input);
 case 'reportReview':if(!exact(r,['reportId']))throw fail();return actionProjection(r.reportId,input);
 default:return actionProjection(r,input);
 }
}
async function read(r,url){
 if(!(r instanceof Response)||r.redirected||(r.url&&r.url!==url)||r.headers.get('cache-control')!=='no-store'||r.headers.get('content-type')?.split(';')[0]!=='application/json'||!r.body)throw fail();
 const max=r.status===200?256000:4096,declared=r.headers.get('content-length');
 if(declared!==null&&(!/^[1-9][0-9]{0,5}$/.test(declared)||Number(declared)>max))throw fail();
 const reader=r.body.getReader(),chunks=[];let total=0,done=false;
 try{for(;;){const x=await reader.read();if(x.done){done=true;break;}if(!(x.value instanceof Uint8Array)||total+x.value.byteLength>max)throw fail();chunks.push(x.value);total+=x.value.byteLength;}}
 finally{if(!done)void reader.cancel().catch(()=>{});reader.releaseLock();}
 if(declared!==null&&Number(declared)!==total)throw fail();
 return strictJson(Buffer.concat(chunks,total),max,'INVALID_WORKSHOP_RESPONSE');
}
export function createWorkshopLifecycleClient({getSession,request,getAccountState,savedScenarios=false,ordinaryWorkshop=false,verifiedReadToken=null}={}){
 check(typeof ordinaryWorkshop==='boolean'&&typeof savedScenarios==='boolean'&&[getSession,request,getAccountState].every(f=>typeof f==='function')&&
  (verifiedReadToken===null||ordinaryWorkshop&&typeof verifiedReadToken==='function'),'INVALID_WORKSHOP_CLIENT_CONFIGURATION');
 let generation=0,controller=null,busy=false,deniedState=null;
 function invalidate(){generation++;deniedState=null;controller?.abort();}
 async function run({path,input,guest,mut,project}){
  if(busy)return result('busy');
  let state=null;
  try{if(!guest)state=getAccountState();}catch{return result('unavailable');}
  if(!guest&&(state?.phase!=='verified'||!uuid(state.account?.accountId)))return result('sign_in_required');
  if(!guest&&(state.account.emailVerified!==true||state.account.profileComplete!==true))return result('account_incomplete');
  busy=true;const mine=generation,abort=new AbortController();controller=abort;let dispatched=false;
  const current=()=>{try{return mine===generation&&!abort.signal.aborted&&(guest||getAccountState()===state);}catch{return false;}};
  const stale=()=>result(dispatched&&mut?'outcome_unknown':'session_changed');
  const uncertain=()=>result(dispatched&&mut?'outcome_unknown':'unavailable');
  try{
   const headers={Accept:'application/json'};
   const verified=!guest&&!mut&&verifiedReadToken&&state!==deniedState?verifiedReadToken(state):null;
   if(verified!==null){
    if(!tokenShape(verified))return result('unavailable');
    headers.Authorization='Bearer '+verified;
   }else if(!guest){
    const session=await getSession();if(!current())return stale();
    if(session?.error)return result('unavailable');if(session?.data?.session===null)return result('sign_in_required');
    const token=session?.data?.session?.access_token;if(!tokenShape(token))return result('unavailable');
    const verifier=createAccountSessionClient({origin,getSession:async()=>({data:{session:{access_token:token}}}),request:r=>request(new Request(r,{signal:AbortSignal.any([r.signal,abort.signal])}))});
    const checked=await verifier.verify();if(!current())return stale();
    if(checked.phase==='session_invalid'){deniedState=state;return result('session_invalid');}
    if(checked.phase!=='verified')return result('unavailable');
    if(checked.account.accountId!==state.account.accountId)return result('session_changed');
    if(!checked.account.emailVerified||!checked.account.profileComplete)return result('account_incomplete');
    headers.Authorization='Bearer '+token;
   }
   const url=origin+path,body=guest?undefined:JSON.stringify(input);
   if(body!==undefined){const n=Buffer.byteLength(body);if(n>(ordinaryWorkshop&&input.operation==='editListing'?WORKSHOP_EDIT_BODY_LIMIT:16384))return result('invalid_input');headers['Content-Type']='application/json';headers['Content-Length']=String(n);}
   if(!current())return stale();
   const req=new Request(url,{method:guest?'GET':'POST',headers,body,credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(30000)])});
   dispatched=true;const response=await request(req);if(!current()){await response?.body?.cancel().catch(()=>{});return stale();}
   // A refusal retires the shortcut for this exact account snapshot. The
   // next read needs a fresh identity check. Never replay a refused command.
   if(!guest&&response.status===401)deniedState=state;
   const v=await read(response,url);if(!current())return stale();
   if(response.status!==200){
    const code=exact(v,['error'])&&exact(v.error,['code'])?v.error.code:null;
    if(typeof code==='string'&&Object.hasOwn(knownErrors,code)&&knownErrors[code]===response.status)return result(code==='SESSION_INVALID'?'session_invalid':'rejected',{code});
    return uncertain();
   }
   return result('accepted',{value:freeze(project(v,input))});
  }catch{return current()?uncertain():stale();}
  finally{busy=false;controller=null;}
 }
 return Object.freeze({invalidate,
  action(v){
   let input;try{input=actionInput(v);}catch{return Promise.resolve(result('invalid_input'));}
   if(['download','ownListing','editListing'].includes(input.operation)&&!ordinaryWorkshop)return Promise.resolve(result('invalid_input'));
   if(input.operation==='savedScenarios'&&!savedScenarios)return Promise.resolve(result('rejected',{code:'SAVED_COLLECTION_NOT_ADMITTED'}));
   return run({path:actionPath,input,guest:false,mut:mutation(input),project:actionResult});
  },
  reviews(v){
   let input,path;try{
    if(!exact(v,['scenarioId','versionId','afterId','limit']))throw fail();
    const u=new URL(origin+reviewsPath);u.searchParams.set('scenarioId',v.scenarioId);u.searchParams.set('versionId',v.versionId);
    if(v.afterId!==null)u.searchParams.set('afterId',v.afterId);u.searchParams.set('limit',v.limit);
    input=reviewQuery(u);if(Object.keys(input).some(k=>input[k]!==v[k]))throw fail();path=u.pathname+u.search;
   }catch{return Promise.resolve(result('invalid_input'));}
   return run({path,input,guest:true,mut:false,project:(r,x)=>{
    if(!exact(r,['schemaVersion','scenarioId','versionId','items','next'])||r.schemaVersion!==1||r.scenarioId!==x.scenarioId||r.versionId!==x.versionId)throw fail();
    return pageProjection({items:r.items,next:r.next},x,'revisionId',reviewPageProjection);
   }});
  }
 });
}
