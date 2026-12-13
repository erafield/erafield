// CP52 isolated client contract. Not a browser fetch wrapper or live API.
// Inject only the disposable in-process Request handler. No default fetch.
import {createHash} from 'node:crypto';
import {strictJson} from '../validation/scenarioManifest.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const size=v=>Number.isSafeInteger(v)&&v>=1&&v<=50_000_000;
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const fixedOrigin='http://127.0.0.1';
const wp='/v1/qa/workshop/publications',cp='/v1/qa/cloud';
const id=v=>{check(uuid(v),'CLIENT_INVALID_ID');return v;};
const bytesCopy=v=>{check(v instanceof Uint8Array&&size(v.byteLength),'CLIENT_PACKAGE_LIMIT');return Buffer.from(v);};
const snapshot=v=>strictJson(Buffer.from(JSON.stringify(v)),16384,'CLIENT_METADATA_LIMIT');
const same=(a,b,keys)=>keys.every(k=>a[k]===b[k]);
async function readBound(response,limit,exact=null){
 check(response instanceof Response&&response.body,'CLIENT_INVALID_RESPONSE');
 const reader=response.body.getReader(),chunks=[];let total=0;
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   if(!(value instanceof Uint8Array)||value.byteLength>limit-total){await reader.cancel();check(false,'CLIENT_RESPONSE_LIMIT');}
   chunks.push(Buffer.from(value));total+=value.byteLength;
  }
 }finally{reader.releaseLock();}
 check(exact===null||total===exact,'CLIENT_RESPONSE_LENGTH');
 return Buffer.concat(chunks,total);
}
const cloudKeys=['campaignId','baseRevisionId','saveSha256','saveBytes','saveSchemaVersion','gameVersion','dependencyKind','scenarioId','scenarioVersionId'];
export function createQaCommunityClient({request,token=null}={}){
 check(typeof request==='function'&&(token===null||typeof token==='string'&&token.length>=1&&token.length<=512&&!/[\x00-\x20\x7f]/.test(token)),'CLIENT_INVALID_TRANSPORT');
 async function send(path,method='GET',body=null,type=null,privateRoute=false){
  check(!privateRoute||token!==null,'CLIENT_AUTH_REQUIRED');
  const headers={...(privateRoute?{Authorization:'Bearer '+token}:{}),...(body===null?{}:{'Content-Type':type,'Content-Length':String(body.length)})};
  const r=await request(new Request(fixedOrigin+path,{method,headers,cache:'no-store',redirect:'error',...(body===null?{}:{body})}));
  check(r instanceof Response&&!r.redirected&&(!r.url||new URL(r.url).origin===fixedOrigin),'CLIENT_INVALID_RESPONSE');
  if(!r.ok){
   let code='COMMUNITY_UNAVAILABLE';
   try{const b=await readBound(r,4096);const e=strictJson(b,4096,'CLIENT_ERROR_LIMIT');if(typeof e?.error?.code==='string'&&/^[A-Z][A-Z0-9_]{0,79}$/.test(e.error.code))code=e.error.code;}catch{}
   throw Object.assign(Error(code),{code,status:r.status});
  }
  check(r.status===200,'CLIENT_INVALID_STATUS');return r;
 }
 async function json(path,method='GET',data=null,auth=false,raw=null){
  const b=raw??(data===null?null:Buffer.from(JSON.stringify(data)));
  const r=await send(path,method,b,raw===null?'application/json':'application/zip',auth);
  check(r.headers.get('content-type')?.split(';')[0]==='application/json','CLIENT_RESPONSE_TYPE');
  return strictJson(await readBound(r,8_000_000),8_000_000,'CLIENT_RESPONSE_LIMIT');
 }
 async function download(path,expected,auth=false){
  check(size(expected.bytes)&&(expected.sha256===undefined||digest(expected.sha256)),'CLIENT_INVALID_DOWNLOAD_EXPECTATION');
  const r=await send(path,'GET',null,null,auth),d=r.headers.get('x-content-sha256');
  check(r.headers.get('content-type')==='application/zip'&&r.headers.get('content-length')===String(expected.bytes)&&digest(d)&&(expected.sha256===undefined||d===expected.sha256),'CLIENT_DOWNLOAD_HEADERS');
  const bytes=await readBound(r,expected.bytes,expected.bytes);
  check(hash(bytes)===d,'CLIENT_DOWNLOAD_DIGEST');
  return {bytes,sha256:d};
 }
 async function searchWorkshop(query={}){
  check(object(query)&&Object.keys(query).every(k=>['sort','q','category','tag','limit'].includes(k)),'CLIENT_INVALID_QUERY');
  const params=new URLSearchParams(Object.entries(query).map(([k,v])=>[k,String(v)]));
  const r=await json('/v1/workshop'+(params.size?'?'+params:''));
  check(r.schemaVersion===1&&Array.isArray(r.items)&&r.items.length<=50&&r.items.every(x=>uuid(x.scenarioId)&&uuid(x.versionId)&&size(x.packageBytes)),'CLIENT_INVALID_CATALOGUE');return r.items;
 }
 async function reservePublication(meta,input){
  const m=snapshot(meta),bytes=bytesCopy(input);
  check(m.sha256===undefined&&m.bytes===undefined,'CLIENT_DERIVED_FIELDS');
  const r=await json(wp+'/reserve','POST',{...m,sha256:hash(bytes),bytes:bytes.length},true);
  check(r.simulation===true&&uuid(r.reservationId)&&uuid(r.scenarioId)&&uuid(r.versionId)&&r.sha256===hash(bytes)&&r.bytes===bytes.length&&(m.scenarioId===null||m.scenarioId===r.scenarioId),'CLIENT_RESERVATION_MISMATCH');
  return Object.freeze({...r});
 }
 async function uploadPublication(r,input){
  const bytes=bytesCopy(input),expected=snapshot(r);
  check(uuid(expected.reservationId)&&uuid(expected.scenarioId)&&uuid(expected.versionId)&&expected.sha256===hash(bytes)&&expected.bytes===bytes.length,'CLIENT_RESERVATION_MISMATCH');
  const result=await json(wp+'/'+id(expected.reservationId)+'/package','PUT',null,true,bytes);
  check(result.simulation===true&&result.productionAdmissionAllowed===false&&same(result,expected,['reservationId','scenarioId','versionId','sha256','bytes']),'CLIENT_PUBLICATION_MISMATCH');
  return result;
 }
 async function cancelPublication(r){
  const key=id(r.reservationId),result=await json(wp+'/'+key+'/cancel','POST',null,true);
  check(result.simulation===true&&result.reservationId===key&&result.cancelled===true,'CLIENT_CANCEL_MISMATCH');return result;
 }
 async function downloadScenario(row){
  const scenarioId=id(row.scenarioId),versionId=id(row.versionId),expected={bytes:row.packageBytes??row.bytes,sha256:row.sha256};
  const r=await download('/v1/workshop/'+scenarioId+'/versions/'+versionId+'/package',expected);
  return {...r,scenarioId,versionId};
 }
 async function listSaves(){
  const r=await json(cp+'/saves','GET',null,true);
  check(r.simulation===true&&r.quotaBytes===50_000_000&&Number.isSafeInteger(r.chargedBytes)&&r.chargedBytes>=0&&r.chargedBytes<=r.quotaBytes&&Array.isArray(r.campaigns)&&Array.isArray(r.revisions)&&r.campaigns.length<=10000&&r.revisions.length<=10000&&r.campaigns.every(x=>uuid(x.campaignId)&&(x.headRevisionId===null||uuid(x.headRevisionId)))&&r.revisions.every(x=>uuid(x.campaignId)&&uuid(x.revisionId)&&(x.baseRevisionId===null||uuid(x.baseRevisionId))&&size(x.bytes)&&digest(x.sha256)),'CLIENT_INVALID_CLOUD_LIST');
  const campaigns=new Map(r.campaigns.map(x=>[x.campaignId,x])),revisions=new Map(r.revisions.map(x=>[x.revisionId,x]));
  check(campaigns.size===r.campaigns.length&&revisions.size===r.revisions.length&&r.revisions.every(x=>campaigns.has(x.campaignId))&&r.campaigns.every(x=>x.headRevisionId===null||revisions.get(x.headRevisionId)?.campaignId===x.campaignId)&&r.revisions.reduce((n,x)=>n+x.bytes,0)<=r.chargedBytes,'CLIENT_INVALID_CLOUD_LIST');return r;
 }
 async function reserveSave(meta,input){
  const m=snapshot(meta),bytes=bytesCopy(input);check(m.saveSha256===undefined&&m.saveBytes===undefined,'CLIENT_DERIVED_FIELDS');
  const wanted={...m,saveSha256:hash(bytes),saveBytes:bytes.length};
  const r=await json(cp+'/revisions/reserve','POST',wanted,true);
  check(r.simulation===true&&uuid(r.revisionId)&&same(r,wanted,cloudKeys),'CLIENT_RESERVATION_MISMATCH');return Object.freeze({...r});
 }
 async function uploadSave(r,input){
  const bytes=bytesCopy(input),expected=snapshot(r);check(uuid(expected.revisionId)&&expected.saveSha256===hash(bytes)&&expected.saveBytes===bytes.length,'CLIENT_RESERVATION_MISMATCH');
  const result=await json(cp+'/revisions/'+id(expected.revisionId)+'/package','PUT',null,true,bytes);
  check(result.simulation===true&&result.productionAdmissionAllowed===false&&result.revisionId===expected.revisionId&&same(result,expected,cloudKeys)&&['advanced','conflict'].includes(result.outcome),'CLIENT_SAVE_MISMATCH');return result;
 }
 async function downloadSave(row){
  const revisionId=id(row.revisionId),campaignId=id(row.campaignId),expected={bytes:row.bytes??row.saveBytes,sha256:row.sha256??row.saveSha256};check(digest(expected.sha256),'CLIENT_INVALID_DOWNLOAD_EXPECTATION');
  const r=await download(cp+'/revisions/'+revisionId+'/package',expected,true);return {...r,revisionId,campaignId};
 }
 async function resolveSave(meta){
  const m=snapshot(meta),r=await json(cp+'/resolve','POST',m,true);
  check(r.simulation===true&&r.campaignId===m.campaignId&&r.selectedRevisionId===m.selectedRevision,'CLIENT_RESOLUTION_MISMATCH');return r;
 }
 return Object.freeze({searchWorkshop,reservePublication,uploadPublication,cancelPublication,downloadScenario,listSaves,reserveSave,uploadSave,downloadSave,resolveSave});
}
