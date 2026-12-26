// Trusted package and Cabinet reader. Canonical verification is repeated
// around private delivery. A renderer cannot select actor, token or URL.
import {createPackageReadClient} from './packageReadClient.mjs';
import {createAccountSessionClient} from './accountSessionClient.mjs';
import {exact,uuid,digest,size} from '../api/contentWriterContracts.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
const result=(phase,extra={})=>Object.freeze({phase,...extra});
const check=v=>{if(!v)throw Error('INVALID_CONNECTED_READ');};
const nullable=v=>v===null||uuid(v);
function project(v){
 check(exact(v,['schemaVersion','quotaBytes','chargedBytes','campaigns','revisions'])&&v.schemaVersion===1&&v.quotaBytes===50_000_000&&Number.isSafeInteger(v.chargedBytes)&&v.chargedBytes>=0&&v.chargedBytes<=v.quotaBytes&&
 Array.isArray(v.campaigns)&&v.campaigns.length<=10000&&Array.isArray(v.revisions)&&v.revisions.length<=10000);
 const campaigns=new Map(),revisions=new Map();
 for(const c of v.campaigns){check(exact(c,['campaignId','headRevisionId'])&&uuid(c.campaignId)&&nullable(c.headRevisionId)&&!campaigns.has(c.campaignId));campaigns.set(c.campaignId,Object.freeze({...c}));}
 let bytes=0;
 for(const r of v.revisions){
  check(exact(r,['campaignId','revisionId','baseRevisionId','bytes','sha256','scenarioId','scenarioVersionId'])&&[r.campaignId,r.revisionId,r.scenarioId,r.scenarioVersionId].every(uuid)&&nullable(r.baseRevisionId)&&r.baseRevisionId!==r.revisionId&&size(r.bytes)&&digest(r.sha256)&&campaigns.has(r.campaignId)&&!revisions.has(r.revisionId));
  revisions.set(r.revisionId,Object.freeze({...r}));bytes+=r.bytes;check(bytes<=v.chargedBytes);
 }
 for(const c of campaigns.values())check(c.headRevisionId===null||revisions.get(c.headRevisionId)?.campaignId===c.campaignId);
 for(const r of revisions.values())check(!revisions.has(r.baseRevisionId)||revisions.get(r.baseRevisionId).campaignId===r.campaignId);
 return Object.freeze({schemaVersion:1,quotaBytes:v.quotaBytes,chargedBytes:v.chargedBytes,campaigns:Object.freeze([...campaigns.values()]),revisions:Object.freeze([...revisions.values()])});
}
async function json(response,url,signal){
 check(response instanceof Response&&!response.redirected&&(!response.url||response.url===url)&&response.headers.get('cache-control')==='no-store'&&!response.headers.has('content-encoding')&&!response.headers.has('set-cookie'));
 if(response.status!==200){void response.body?.cancel().catch(()=>{});return result(response.status===401?'session_invalid':'unavailable');}
 check(response.body&&response.headers.get('content-type')?.split(';')[0]==='application/json');
 const max=4_000_000,length=response.headers.get('content-length');
 check(length===null||/^[1-9][0-9]{0,6}$/.test(length)&&Number(length)<=max);
 const reader=response.body.getReader(),chunks=[];let total=0,done=false;
 const abort=()=>{void reader.cancel().catch(()=>{});};
 signal.addEventListener('abort',abort,{once:true});
 try{
  for(;;){check(!signal.aborted);const next=await reader.read();check(!signal.aborted);if(next.done)break;check(next.value instanceof Uint8Array&&total+next.value.length<=max);chunks.push(Buffer.from(next.value));total+=next.value.length;}
  check(total>0&&(length===null||total===Number(length)));
  const snapshot=project(strictJson(Buffer.concat(chunks,total),max,'CLOUD_LIST_LIMIT'));done=true;return result('available',{snapshot});
 }finally{signal.removeEventListener('abort',abort);if(!done)void reader.cancel().catch(()=>{});reader.releaseLock();}
}
export function createConnectedContentReader({origin,getSession,getAccountState,verifyRequest,contentRequest,distributionPolicy=null,ordinaryWorkshop=false}={}){
 let u;try{u=new URL(origin);}catch{throw Error('INVALID_CONNECTED_READER_CONFIG');}
 if(typeof ordinaryWorkshop!=='boolean'||ordinaryWorkshop&&distributionPolicy!==null||u.origin!==origin||u.protocol!=='https:'||![getSession,getAccountState,verifyRequest,contentRequest].every(f=>typeof f==='function'))throw Error('INVALID_CONNECTED_READER_CONFIG');
 let busy=false,closed=false,generation=0,active=null,selection=null;
 function invalidate(){generation++;active?.abort();selection=null;}
 async function run(kind,input){
  if(closed)return result('unavailable');if(busy)return result('busy');busy=true;
  const mine=generation,abort=new AbortController();active=abort;
  const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(60000)]);
  const live=()=>!closed&&mine===generation&&!signal.aborted;
  let reader=null,selected=null;
  try{
   if(kind==='workshop'){
    reader=createPackageReadClient({origin,distributionPolicy,ordinaryWorkshop,publicRequest:r=>contentRequest(new Request(r,{signal:AbortSignal.any([r.signal,signal])})),privateRequest:()=>{throw Error('PRIVATE_ROUTE_DENIED');}});
    const response=await reader.workshop(input);return live()?response:result('selection_changed');
   }
   if(ordinaryWorkshop)return result('invalid_input');
   if(kind==="list")selection=null;
   selected=getAccountState();
   const current=()=>live()&&getAccountState()===selected;
   if(selected?.phase!=='verified'||!uuid(selected.account?.accountId))return result('sign_in_required');
   if(!selected.account.emailVerified||!selected.account.profileComplete)return result('account_incomplete');
   if(kind==='cloud'&&(!selection||selection.selected!==selected||!selection.snapshot.revisions.some(r=>r===input)))return result('selection_required');
   const session=await getSession();if(!current())return result('session_changed');
   const token=session?.data?.session?.access_token;
   check(!session?.error&&typeof token==='string'&&token.length<=8192&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token));
   const verifier=createAccountSessionClient({origin,getSession:async()=>({data:{session:{access_token:token}}}),request:r=>verifyRequest(new Request(r,{signal:AbortSignal.any([r.signal,signal])}))});
   const verify=async()=>{
    const v=await verifier.verify();
    return current()&&v.phase==='verified'&&v.account.accountId===selected.account.accountId&&v.account.emailVerified&&v.account.profileComplete;
   };
   if(!await verify())return result(current()?'session_invalid':'session_changed');
   const privateRequest=r=>{
    check(current()&&!r.headers.has('authorization'));
    const headers=new Headers(r.headers);headers.set('Authorization','Bearer '+token);
    return contentRequest(new Request(r,{headers,signal:AbortSignal.any([r.signal,signal])}));
   };
   let response;
   if(kind==='list'){
    selection=null;const url=origin+'/v1/me/cloud/saves';
    response=await json(await privateRequest(new Request(url,{headers:{Accept:'application/json'},cache:'no-store',credentials:'omit',redirect:'error',signal})),url,signal);
   }else{
    reader=createPackageReadClient({origin,publicRequest:()=>{throw Error('PUBLIC_ROUTE_DENIED');},privateRequest});
    response=await reader.cloud(input);
   }
   if(!await verify())return result(current()?'session_invalid':'session_changed');
   if(kind==='list'&&response.phase==='available')selection={selected,snapshot:response.snapshot};
   return response;
  }catch{return result(live()?'unavailable':'session_changed');}
  finally{reader?.dispose();active=null;busy=false;}
 }
 return Object.freeze({workshop:input=>run('workshop',input),cloudList:()=>run('list'),cloud:input=>run('cloud',input),invalidate,dispose(){closed=true;invalidate();}});
}
