// Trusted process only. No renderer token, arbitrary URL, automatic retry,
// persistence, native save mutation or grant to publish from local state.
import {createHash} from 'node:crypto';
import {createAccountSessionClient} from './accountSessionClient.mjs';
import {workshopMetadata,cloudMetadata,uuid,exact,digest} from '../api/contentWriterContracts.mjs';
import {ordinaryMetadata,WORKSHOP_ARTWORK_RESERVE_LIMIT} from '../api/ordinaryWorkshopContracts.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
const prefixes=Object.freeze({workshop:'/v1/workshop/publications',cloud:'/v1/me/cloud/revisions'});
const tokenShape=v=>typeof v==='string'&&v.length<=8192&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)&&! /[^A-Za-z0-9_.-]/.test(v);
const hash=v=>createHash('sha256').update(v).digest('hex');
const result=(phase,extra={})=>Object.freeze({phase,...extra});
const fail=()=>Error('INVALID_CONTENT_CLIENT_RESPONSE');
const assert=v=>{if(!v)throw fail();};
const nullable=v=>v===null||uuid(v);
const known=Object.freeze({
 SESSION_INVALID:401,INVALID_CONTENT_METADATA:400,INVALID_CONTENT_TARGET:400,INVALID_CONTENT_BYTES:400,
 INVALID_SCENARIO_FILE:400,INVALID_BODY:400,BODY_LIMIT:413,LENGTH_REQUIRED:411,UNSUPPORTED_MEDIA_TYPE:415,
 RESERVATION_NOT_FOUND:404,CLOUD_REVISION_NOT_FOUND:404,NOT_OWNER:404,NOT_FOUND:404,
 PACKAGE_IDENTITY_MISMATCH:409,CLOUD_INTEGRITY_MISMATCH:409,CLOUD_RESERVATION_MISMATCH:409,
 RESERVATION_CHANGED:409,RESERVATION_INACTIVE:409,CLOUD_RESERVATION_EXPIRED:409,
 CLOUD_REVISION_UNAVAILABLE:409,CLOUD_CAMPAIGN_DELETED:409,CLOUD_BASE_DEPENDENCY_MISMATCH:409,
 CLOUD_DEPENDENCY_UNAVAILABLE:409,IDEMPOTENCY_CONFLICT:409,CREATOR_SOURCE_CONFLICT:409,
 SCENARIO_RESERVATION_ACTIVE:409,STALE_PUBLICATION_POINTER:409,ADMISSION_RECEIPT_CONFLICT:409,
 PUBLISHING_RESTRICTED:403,ACCOUNT_INACTIVE:403,PUBLICATION_POLICY_BLOCKED:403,WORKSHOP_ASSET_HELD:403,
 WORKSHOP_LICENSE_MISMATCH:403,WORKSHOP_ADMISSION_UNVERIFIED:403,CLOUD_ADMISSION_UNVERIFIED:403,
 DEPENDENCY_REVOKED:409,DEPENDENCY_REGISTRY_CHANGED:409,
 CLOUD_QUOTA_EXCEEDED:409,PUBLISHED_SCENARIO_LIMIT:409,PUBLICATION_RATE_LIMIT:429
});
export function projectContentReceipt(v,kind,m,prior){
 const phases=['reserved','committed','unavailable'],ordinary=kind==='workshop'&&Object.hasOwn(m,'mediaType');
 assert(v?.schemaVersion===1&&v.requestId===m.requestId&&phases.includes(v.phase));
 if(kind==='workshop'){
  assert(exact(v,['schemaVersion','requestId','reservationId','scenarioId','versionId','sha256','bytes','currentVersionId','visibility','phase',...(ordinary?['mediaType']:[])])&&(!ordinary||v.mediaType===m.mediaType)&&
   [v.reservationId,v.scenarioId,v.versionId].every(uuid)&&v.sha256===m.sha256&&v.bytes===m.bytes&&nullable(v.currentVersionId)&&
   ['draft','published','unlisted','withdrawn'].includes(v.visibility)&&(m.scenarioId===null||m.scenarioId===v.scenarioId)&&
   (m.expectedVersionId===null||m.expectedVersionId!==v.versionId));
  if(v.phase==='reserved')assert(v.currentVersionId===m.expectedVersionId&&v.visibility===(m.expectedVersionId===null?'draft':'published'));
  if(prior)assert(['reservationId','scenarioId','versionId'].every(k=>v[k]===prior[k]));
 }else{
  assert(exact(v,['schemaVersion','requestId','campaignId','revisionId','baseRevisionId','saveSha256','saveBytes','outcome','available','phase'])&&
   v.campaignId===m.campaignId&&uuid(v.revisionId)&&v.baseRevisionId===m.baseRevisionId&&v.revisionId!==v.baseRevisionId&&v.saveSha256===m.saveSha256&&v.saveBytes===m.saveBytes&&
   typeof v.available==='boolean'&&[null,'advanced','conflict'].includes(v.outcome));
  if(v.phase==='reserved')assert(v.available&&v.outcome===null);
  if(v.phase==='committed')assert(v.available&&v.outcome!==null);
  if(v.phase==='unavailable')assert(!v.available||v.outcome===null);
  if(prior)assert(v.revisionId===prior.revisionId);
 }
 // A historical commit need not still be public or the current head.
 if(prior?.phase==='committed')assert(v.phase!=='reserved');
 return Object.freeze({...v});
}
async function read(r,url,signal){
 let reader,complete=false;
 try{
  assert(r instanceof Response&&!r.redirected&&(!r.url||r.url===url)&&r.headers.get('cache-control')==='no-store'&&r.headers.get('content-type')?.split(';')[0]==='application/json'&&!r.headers.has('content-encoding')&&!r.headers.has('set-cookie')&&r.body&&!signal.aborted);
  const declared=r.headers.get('content-length');
  assert(declared===null||/^[1-9][0-9]{0,3}$/.test(declared)&&Number(declared)<=4096);
  reader=r.body.getReader();
  const cancel=()=>{void reader.cancel().catch(()=>{});};
  signal.addEventListener('abort',cancel,{once:true});
  try{
   const bytes=new Uint8Array(4096);let total=0;
   for(;;){
    const {done,value}=await reader.read();assert(!signal.aborted);
    if(done)break;
    assert(value instanceof Uint8Array&&total+value.length<=bytes.length);
    bytes.set(value,total);total+=value.length;
   }
   assert(total>0&&(declared===null||total===Number(declared)));
   const v=strictJson(bytes.subarray(0,total),4096,'CONTENT_RESPONSE_LIMIT');complete=true;return v;
  }finally{signal.removeEventListener('abort',cancel);}
 }finally{
  if(reader){if(!complete)void reader.cancel().catch(()=>{});reader.releaseLock();}
  else if(r instanceof Response)void r.body?.cancel().catch(()=>{});
 }
}
export function createContentWriterClient({origin,getSession,getAccountState,verifyRequest,writeRequest,ordinaryWorkshop=false}={}){
 let u;try{u=new URL(origin);}catch{throw Error('INVALID_CONTENT_CLIENT_CONFIG');}
 if(typeof ordinaryWorkshop!=='boolean'||u.protocol!=='https:'||u.origin!==origin||![getSession,getAccountState,verifyRequest,writeRequest].every(f=>typeof f==='function'))throw Error('INVALID_CONTENT_CLIENT_CONFIG');
 let busy=false,closed=false,generation=0,controller=null;
 const intents=new WeakMap();
 function invalidate(){generation++;controller?.abort();}
 function prepare(kind,ownerId,metadata){
  if(closed||!Object.hasOwn(prefixes,kind)||!uuid(ownerId))throw Error('INVALID_CONTENT_INTENT');
  if(ordinaryWorkshop&&kind!=='workshop')throw Error('INVALID_CONTENT_INTENT');
  const m=kind==='workshop'?(ordinaryWorkshop?ordinaryMetadata(metadata):workshopMetadata(metadata)):cloudMetadata(metadata);
  const intent=Object.freeze({kind,ownerId,metadata:m});
  intents.set(intent,{m,kind,ownerId,prior:null,committed:false,grant:null,uncertain:false});return intent;
 }
 // Trusted durable journal reconstruction. A receipt is historical evidence,
 // never a restored upload grant or current account authority.
 function restore(kind,ownerId,metadata,recovery){
  if(!exact(recovery,['receipt','committed'])||typeof recovery.committed!=='boolean')throw Error('INVALID_CONTENT_RECOVERY');
  const intent=prepare(kind,ownerId,metadata),entry=intents.get(intent);
  const prior=recovery.receipt===null?null:projectContentReceipt(recovery.receipt,kind,entry.m,null);
  if(recovery.committed&&(!prior||prior.phase==='reserved')||prior?.phase==='committed'&&!recovery.committed||kind==='cloud'&&prior?.outcome!=null&&!recovery.committed)throw Error('INVALID_CONTENT_RECOVERY');
  entry.prior=prior;entry.committed=recovery.committed;
  return intent;
 }
 async function run(intent,op,input,dispatchFence=()=>true){
  const entry=intents.get(intent);
  if(closed||!entry||typeof dispatchFence!=='function')return result('invalid_input');
  if(busy)return result('busy');
  const {kind,m,ownerId}=entry,requestId=m.requestId,mutation=op!=='attempt';
  const base={requestId};
  if(mutation&&entry.uncertain)return result('reconciliation_required',base);
  let body,route=prefixes[kind],method='GET',grant=null;
  if(op==='upload'){
   grant=entry.grant;
   if(!grant||grant.generation!==generation)return result('reserve_required',base);
   const length=kind==='workshop'?m.bytes:m.saveBytes,sha=kind==='workshop'?m.sha256:m.saveSha256;
   if(!(input instanceof Uint8Array)||input.byteLength!==length)return result('invalid_input',base);
   body=Buffer.from(input);if(hash(body)!==sha)return result('invalid_input',base);
   route+='/'+(kind==='workshop'?grant.receipt.reservationId:grant.receipt.revisionId)+'/package';method='PUT';
  }else if(op==='reserve'){body=Buffer.from(JSON.stringify(m),'utf8');const artwork=ordinaryWorkshop&&kind==='workshop'&&Object.hasOwn(m,'coverBase64');if(body.length>(artwork?WORKSHOP_ARTWORK_RESERVE_LIMIT:16384))return result('invalid_input',base);route+=artwork?'/reserve-artwork':'/reserve';method='POST';}
  else route+='/attempts/'+requestId;
  let selected;try{selected=getAccountState();}catch{return result('unavailable',base);}
  if(selected?.phase!=='verified'||selected.account?.accountId!==ownerId)return result('sign_in_required',base);
  if(selected.account.emailVerified!==true||selected.account.profileComplete!==true)return result('account_incomplete',base);
  busy=true;entry.grant=null;
  const mine=generation,abort=new AbortController();controller=abort;let dispatched=false;
  const current=()=>{try{return !closed&&mine===generation&&!abort.signal.aborted&&getAccountState()===selected&&dispatchFence()===true;}catch{return false;}};
  const unknown=()=>{if(mutation&&dispatched){entry.uncertain=true;return result('outcome_unknown',base);}return result(current()?'unavailable':'session_changed',base);};
  try{
   const session=await getSession();
   if(!current())return unknown();
   if(session?.error)return result('unavailable',base);
   if(session?.data?.session===null)return result('sign_in_required',base);
   const token=session?.data?.session?.access_token;
   if(!tokenShape(token))return result('unavailable',base);
   // Exact same captured token for canonical identity verification and
   // operation. A local SDK session or cached UI status is not authority.
   const verifier=createAccountSessionClient({origin,getSession:async()=>({data:{session:{access_token:token}}}),
    request:r=>verifyRequest(new Request(r,{signal:AbortSignal.any([r.signal,abort.signal])}))});
   const checked=await verifier.verify();
   if(!current())return unknown();
   if(checked.phase!=='verified')return result(checked.phase==='session_invalid'?'session_invalid':'unavailable',base);
   if(checked.account.accountId!==ownerId)return result('session_changed',base);
   if(!checked.account.emailVerified||!checked.account.profileComplete)return result('account_incomplete',base);
   const url=origin+route,signal=AbortSignal.any([abort.signal,AbortSignal.timeout(60000)]);
   const headers={Authorization:'Bearer '+token,Accept:'application/json'};
   if(body){headers['Content-Type']=op==='upload'?(kind==='workshop'&&ordinaryWorkshop?m.mediaType:'application/zip'):'application/json';headers['Content-Length']=String(body.length);}
   const request=new Request(url,{method,headers,body,cache:'no-store',credentials:'omit',redirect:'error',signal});
   if(!current())return unknown();
   dispatched=true;
   const response=await writeRequest(request);
   if(!current()||signal.aborted){void response?.body?.cancel().catch(()=>{});return unknown();}
   const v=await read(response,url,signal);
   if(!current()||signal.aborted)return unknown();
   if(response.status!==200){
    const code=exact(v,['error'])&&exact(v.error,['code'])?v.error.code:null;
    if(response.status===404&&code==='NOT_FOUND'&&op==='attempt'){
     // Previously observed IDs/commits must not disappear as a new intent.
     if(entry.prior)return result('unavailable',base);
     entry.uncertain=false;return result('not_found',base);
    }
    if(typeof code==='string'&&Object.hasOwn(known,code)&&known[code]===response.status)return result(code==='SESSION_INVALID'?'session_invalid':'rejected',{...base,code});
    return unknown();
   }
   const receipt=projectContentReceipt(v,kind,m,entry.prior);
   if(entry.committed&&receipt.phase==='reserved')return unknown();
   if(kind==='cloud'&&entry.prior?.outcome!==null&&entry.prior?.outcome!==undefined&&receipt.outcome!==entry.prior.outcome)return unknown();
   if(op==='upload'&&receipt.phase!=='committed')return unknown();
   entry.prior=receipt;entry.committed ||= receipt.phase==="committed";entry.uncertain=false;
   // Only an exact metadata reserve (including replay checked by SQL)
   // creates an upload capability. Read-only attempt projection is not
   // full metadata proof and never authorizes upload.
   if(op==='reserve'&&receipt.phase==='reserved')entry.grant={generation:mine,receipt};
   return result(receipt.phase,{...base,receipt});
  }catch{return unknown();}
  finally{busy=false;controller=null;}
 }
 return Object.freeze({prepare,restore,reserve:(intent,current)=>run(intent,'reserve',undefined,current),upload:(intent,bytes,current)=>run(intent,'upload',bytes,current),reconcile:(intent,current)=>run(intent,'attempt',undefined,current),invalidate,dispose(){closed=true;invalidate();}});
}
