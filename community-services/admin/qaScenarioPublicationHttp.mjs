// CP48 isolated in-process Request adapter. No socket or production binding.
// Only a genuine in-memory QA publication harness is accepted.
import {isQaScenarioPublicationHarness} from './qaScenarioPublication.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {createCommunityReadService} from '../api/communityReadService.mjs';
import {createPostgresCommunityReadRepository} from '../api/postgresCommunityReadRepository.mjs';
import {createPostgresPublicDeliveryRepository} from '../api/postgresPublicDeliveryRepository.mjs';
import {createPublicContentDelivery} from '../api/publicContentDelivery.mjs';
const META_LIMIT=16384;
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const json=(data,status=200,extra={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
const err=(status,code,extra)=>json({error:{code}},status,extra);
const fail=(code,status)=>{throw Object.assign(Error(code),{code,status});};
const check=(v,code,status)=>{if(!v)fail(code,status);};
const domain=Object.freeze({SESSION_INVALID:401,EMAIL_VERIFICATION_REQUIRED:403,PROFILE_REQUIRED:403,STAFF_MFA_REQUIRED:403,ACCOUNT_INACTIVE:403,PUBLISHING_RESTRICTED:403,NOT_OWNER:403,RESERVATION_NOT_FOUND:404,INVALID_RESERVATION_ID:400,INVALID_QA_PUBLICATION_METADATA:400,INVALID_QA_PUBLICATION_CLASSIFICATION:400,PACKAGE_IDENTITY_MISMATCH:409,IDEMPOTENCY_CONFLICT:409,STALE_PUBLICATION_POINTER:409,RESERVATION_INACTIVE:409,ALREADY_FINALIZED:409,SCENARIO_RESERVATION_ACTIVE:409,RESERVATION_CHANGED:409,QA_REAL_ASSET_HELD:403,PUBLICATION_POLICY_BLOCKED:403,QA_SYNTHETIC_PACKAGE_NOT_APPROVED:403,DEPENDENCY_BYTE_CHECK_INCOMPLETE:409,PUBLICATION_DEPENDENCY_CHANGED:409,DEPENDENCY_REVOKED:409,DEPENDENCY_REGISTRY_CHANGED:409,ADMISSION_RECEIPT_CONFLICT:409,VERSION_NOT_ADMITTED:409,PUBLICATION_RATE_LIMIT:429,PUBLISHED_SCENARIO_LIMIT:429,PACKAGE_LIMIT:413,STORE_CAPACITY:507,QA_PUBLICATION_BUSY:503});
export async function readQaExactBody(request,{media,max,exactBytes=null}){
 check(request.headers.get('content-type')===media,'UNSUPPORTED_MEDIA_TYPE',415);
 check(!request.headers.has('content-encoding')&&!request.headers.has('transfer-encoding'),'UNSUPPORTED_BODY_ENCODING',400);
 const length=request.headers.get('content-length');
 check(length!==null&&/^[1-9][0-9]*$/.test(length)&&Number.isSafeInteger(Number(length)),'CONTENT_LENGTH_REQUIRED',411);
 const n=Number(length);
 check(n<=max,'BODY_LIMIT',413);
 check(exactBytes===null||n===exactBytes,'PACKAGE_LENGTH_MISMATCH',409);
 check(request.body,'INVALID_BODY',400);
 const b=Buffer.alloc(n),reader=request.body.getReader();let total=0;
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   if(!(value instanceof Uint8Array)||value.byteLength>n-total){await reader.cancel();fail('BODY_LENGTH_MISMATCH',400);}
   b.set(value,total);total+=value.byteLength;
  }
 }finally{reader.releaseLock();}
 check(total===n,'BODY_LENGTH_MISMATCH',400);
 return b;
}
export function createQaScenarioPublicationRequestHandler(harness){
 if(!isQaScenarioPublicationHarness(harness))throw Error('INVALID_QA_PUBLICATION_HARNESS');
 const {db,sessions,store}=harness;
 const read=createCommunityReadService(createPostgresCommunityReadRepository(db,{requireDependencyBinding:true}));
 const delivery=createPublicContentDelivery({fallback:read,store,repository:createPostgresPublicDeliveryRepository(db,{requireDependencyBinding:true})});
 let active=false;
 return async request=>{
  if(!(request instanceof Request))return err(400,'INVALID_REQUEST');
  if(request.url.length>4096)return err(414,'REQUEST_TOO_LONG');
  const url=new URL(request.url);
  // Fixed synthetic origin; no CORS, cookies, cross-origin or network listener.
  if(url.origin!=='http://127.0.0.1'||url.username||url.password||url.hash||request.headers.has('cookie')||request.headers.has('range')||(request.headers.has('origin')&&request.headers.get('origin')!==url.origin)||(request.headers.has('sec-fetch-site')&&!['same-origin','none'].includes(request.headers.get('sec-fetch-site'))))return err(403,'QA_LOCAL_ORIGIN_REQUIRED');
  const prefix='/v1/qa/workshop/publications',parts=url.pathname.split('/');
  const reserve=url.pathname===prefix+'/reserve';
  const scoped=parts.length===7&&parts.slice(0,5).join('/')===prefix&&['package','cancel'].includes(parts[6]);
  if(!reserve&&!scoped){
   if(url.pathname.startsWith(prefix))return err(404,'NOT_FOUND');
   return delivery(request);
  }
  if(scoped&&!uuid(parts[5]))return err(404,'NOT_FOUND');
  const op=reserve?'reserve':parts[6],method=op==='package'?'PUT':'POST';
  if(request.method!==method)return err(405,'METHOD_NOT_ALLOWED',{Allow:method});
  if(url.search)return err(400,'INVALID_QUERY');
  const authorization=request.headers.get('authorization'),token=authorization?.startsWith('Bearer ')?authorization.slice(7):null;
  if(!sessions.resolve(token))return err(401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
  if(active)return err(503,'QA_PUBLICATION_BUSY');
  active=true;
  try{
   if(op==='reserve'){
    const raw=await readQaExactBody(request,{media:'application/json',max:META_LIMIT});
    let v;try{v=strictJson(raw,META_LIMIT,'BODY_LIMIT');}catch{fail('INVALID_BODY',400);}
    return json(await harness.reserve(token,v));
   }
   if(op==='cancel'){
    check(!request.body&&(!request.headers.has('content-length')||request.headers.get('content-length')==='0')&&!request.headers.has('transfer-encoding'),'INVALID_BODY',400);
    return json(await harness.cancel(token,parts[5]));
   }
   // Owner/state/expected size before consuming or allocating ZIP body.
   const expected=await harness.expect(token,parts[5]);
   const raw=await readQaExactBody(request,{media:'application/zip',max:50_000_000,exactBytes:expected.bytes});
   return json(await harness.finalize(token,parts[5],raw));
  }catch(e){
   const known=Object.hasOwn(domain,e.code)?e.code:e.code==='23514'&&Object.hasOwn(domain,e.message)?e.message:null;
   if(known)return err(domain[known],known,domain[known]===401?{'WWW-Authenticate':'Bearer'}:{});
   if(Number.isInteger(e.status)&&e.status>=400&&e.status<=499&&typeof e.code==='string')return err(e.status,e.code);
   return err(503,'COMMUNITY_UNAVAILABLE');
  }finally{active=false;}
 };
}
