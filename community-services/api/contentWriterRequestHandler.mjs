// Narrow content writer Fetch adapter. Not mounted in staging ingress.
// Authentication, ownership and current session are rechecked by the writer
// and SQL bridge. No caller receipts, object keys, actor IDs or raw errors.
import {strictJson} from '../validation/scenarioManifest.mjs';
import {check,size} from './contentWriterContracts.mjs';
import {contentWriteRoute} from './contentWriteRoutes.mjs';
const base={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const json=(v,status=200,extra={})=>Response.json(v,{status,headers:{...base,...extra}});
const err=(status,code,extra)=>json({error:{code}},status,extra);
const known=Object.freeze({
 SESSION_INVALID:401,INVALID_CONTENT_METADATA:400,INVALID_CONTENT_TARGET:400,INVALID_CONTENT_BYTES:400,
 INVALID_SCENARIO_FILE:400,INVALID_BODY:400,BODY_LIMIT:413,LENGTH_REQUIRED:411,UNSUPPORTED_MEDIA_TYPE:415,
 RESERVATION_NOT_FOUND:404,CLOUD_REVISION_NOT_FOUND:404,NOT_OWNER:404,
 PACKAGE_IDENTITY_MISMATCH:409,CLOUD_INTEGRITY_MISMATCH:409,CLOUD_RESERVATION_MISMATCH:409,
 RESERVATION_CHANGED:409,RESERVATION_INACTIVE:409,CLOUD_RESERVATION_EXPIRED:409,
 CLOUD_REVISION_UNAVAILABLE:409,CLOUD_CAMPAIGN_DELETED:409,CLOUD_BASE_DEPENDENCY_MISMATCH:409,
 CLOUD_DEPENDENCY_UNAVAILABLE:409,IDEMPOTENCY_CONFLICT:409,CREATOR_SOURCE_CONFLICT:409,
 SCENARIO_RESERVATION_ACTIVE:409,STALE_PUBLICATION_POINTER:409,ADMISSION_RECEIPT_CONFLICT:409,
 PUBLISHING_RESTRICTED:403,ACCOUNT_INACTIVE:403,PUBLICATION_POLICY_BLOCKED:403,WORKSHOP_ASSET_HELD:403,
 WORKSHOP_LICENSE_MISMATCH:403,WORKSHOP_ADMISSION_UNVERIFIED:403,CLOUD_ADMISSION_UNVERIFIED:403,
 DEPENDENCY_REVOKED:409,DEPENDENCY_REGISTRY_CHANGED:409,
 CLOUD_QUOTA_EXCEEDED:409,PUBLISHED_SCENARIO_LIMIT:409,PUBLICATION_RATE_LIMIT:429,
 WRITE_RECONCILIATION_REQUIRED:503,CONTENT_WRITER_BUSY:503
});
const tokenShape=v=>typeof v==='string'&&v.length<=8199&&/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)&&!/[^\x21-\x7e ]/.test(v);
function contentLength(r,max){
 const v=r.headers.get('content-length');
 check(v!==null,'LENGTH_REQUIRED');
 check(/^[1-9][0-9]{0,7}$/.test(v),'INVALID_BODY');
 const n=Number(v);check(n<=max,'BODY_LIMIT');return n;
}
async function body(r,n){
 check(r.body&&!r.signal.aborted,'INVALID_BODY');
 const b=Buffer.alloc(n),reader=r.body.getReader();let at=0,done=false;
 try{
  while(true){
   const next=await reader.read();
   check(!r.signal.aborted,'INVALID_BODY');
   if(next.done)break;
   check(next.value instanceof Uint8Array&&next.value.length<=n-at,'INVALID_BODY');
   b.set(next.value,at);at+=next.value.length;
  }
  check(at===n,'INVALID_BODY');done=true;return b;
 }catch{throw Object.assign(Error('INVALID_BODY'),{code:'INVALID_BODY'});}finally{if(!done)void reader.cancel().catch(()=>{});reader.releaseLock();}
}
export function createContentWriterRequestHandler({origin,writer,ordinaryWorkshop=false}={}){
 let u;try{u=new URL(origin);}catch{throw Error('INVALID_CONTENT_WRITER_ORIGIN');}
 check(typeof ordinaryWorkshop==="boolean"&&u.protocol==='https:'&&u.origin===origin&&['reserveWorkshop','reserveCloud','attempt','expect','finalizeWorkshop','finalizeCloud'].every(k=>typeof writer?.[k]==='function'),'INVALID_CONTENT_WRITER_CONFIG');
 let busy=false;
 return async r=>{
  if(!(r instanceof Request))return err(400,'INVALID_REQUEST');
  if(r.url.length>4096)return err(414,'REQUEST_TOO_LONG');
  const url=new URL(r.url);
  if(url.origin!==origin||url.hash||url.username||url.password||r.headers.has('cookie')||r.headers.has('origin')&&r.headers.get('origin')!==origin||r.headers.has('sec-fetch-site')&&!['same-origin','none'].includes(r.headers.get('sec-fetch-site')))return err(403,'ORIGIN_NOT_ALLOWED');
  const target=contentWriteRoute(url.pathname,ordinaryWorkshop);
  if(!target)return err(404,'NOT_FOUND');
  if(r.method!==target.method)return err(405,'METHOD_NOT_ALLOWED',{Allow:target.method});
  if(url.search||r.headers.has('transfer-encoding')||r.headers.has('content-encoding')||r.headers.has('range'))return err(400,'INVALID_REQUEST');
  const auth=r.headers.get('authorization');
  if(!tokenShape(auth))return err(401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
  if(busy)return err(503,'CONTENT_WRITER_BUSY');
  busy=true;
  const token=auth.slice(7),{kind,op,id}=target;
  try{
   if(op==='attempt'){
    check(!r.body&&(!r.headers.has('content-length')||r.headers.get('content-length')==='0'),'INVALID_BODY');
    const result=await writer.attempt(token,kind,id,r.signal);
    return result===null?err(404,'NOT_FOUND'):json(result);
   }
   if(op==='reserve'){
    check(r.headers.get('content-type')==='application/json','UNSUPPORTED_MEDIA_TYPE');
    const n=contentLength(r,target.limit),bytes=await body(r,n);
    let value;try{value=strictJson(bytes,target.limit,'BODY_LIMIT');}catch{throw Object.assign(Error('INVALID_BODY'),{code:'INVALID_BODY'});}
    check(Object.hasOwn(value??{},'coverBase64')===(target.artwork===true),'INVALID_BODY');
    return json(await (kind==='workshop'?writer.reserveWorkshop(token,value,r.signal):writer.reserveCloud(token,value,r.signal)));
   }
   const media=r.headers.get('content-type');
   check(media==='application/zip'||kind==='workshop'&&media==='application/json','UNSUPPORTED_MEDIA_TYPE');
   const n=contentLength(r,target.limit);
   // Owner-scoped reservation and exact expected length before allocating
   // upload storage; finalization repeats session and reservation checks.
   const expected=await writer.expect(token,kind,id,r.signal);
   check(size(expected?.bytes)&&expected.bytes===n,kind==='workshop'?'PACKAGE_IDENTITY_MISMATCH':'CLOUD_INTEGRITY_MISMATCH');
   check(media===(expected.mediaType??'application/zip'),'UNSUPPORTED_MEDIA_TYPE');
   const bytes=await body(r,n);
   return json(await (kind==='workshop'?writer.finalizeWorkshop(token,id,bytes,r.signal):writer.finalizeCloud(token,id,bytes,r.signal)));
  }catch(e){
   const code=e?.code==='23514'?e.message:e?.code;
   const status=Object.hasOwn(known,code)?known[code]:503;
   return err(status,Object.hasOwn(known,code)?code:'COMMUNITY_UNAVAILABLE',status===401?{'WWW-Authenticate':'Bearer'}:{});
  }finally{busy=false;}
 };
}
