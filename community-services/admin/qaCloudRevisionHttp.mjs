// CP51 in-process synthetic private cloud Request routes. No socket,
// external transport, production store, or approval endpoint.
import {isQaCloudRevisionHarness} from './qaCloudRevision.mjs';
import {createQaScenarioPublicationRequestHandler,readQaExactBody} from './qaScenarioPublicationHttp.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
const META_LIMIT=16384;
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const json=(data,status=200,extra={})=>Response.json(data,{status,headers:{...headers,...extra}});
const err=(status,code,extra)=>json({error:{code}},status,extra);
const domain=Object.freeze({
 SESSION_INVALID:401,EMAIL_VERIFICATION_REQUIRED:403,PROFILE_REQUIRED:403,STAFF_MFA_REQUIRED:403,ACCOUNT_INACTIVE:403,
 INVALID_QA_CLOUD_METADATA:400,INVALID_QA_CLOUD_SELECTION:400,INVALID_CLOUD_REVISION_ID:400,
 CLOUD_REVISION_NOT_FOUND:404,CLOUD_CAMPAIGN_NOT_FOUND:404,CLOUD_REVISION_UNAVAILABLE:409,CLOUD_CAMPAIGN_DELETED:409,CLOUD_RESERVATION_EXPIRED:409,
 CLOUD_DEPENDENCY_UNAVAILABLE:409,CLOUD_BASE_DEPENDENCY_MISMATCH:409,CLOUD_INTEGRITY_MISMATCH:409,CLOUD_RESERVATION_MISMATCH:409,
 IDEMPOTENCY_CONFLICT:409,STALE_CLOUD_HEAD:409,INVALID_CONFLICT_SELECTION:400,CLOUD_SIZE_LIMIT:413,CLOUD_QUOTA_EXCEEDED:429,
 QA_SYNTHETIC_SAVE_NOT_APPROVED:403,QA_CLOUD_BUSY:503,STORE_CAPACITY:507,STORE_RECORD_LIMIT:507,RESERVATION_EXPIRED:409,REVISION_RETIRED:409,
 CLOUD_CREDENTIAL_FIELD:400,INVALID_CLOUD_ENTRY:400,INVALID_CLOUD_MANIFEST:400,INVALID_CLOUD_IDENTITY:400,INVALID_CLOUD_DEPENDENCY:400,
 INVALID_CLOUD_GAME_FIELDS:400,INVALID_CLOUD_GAME_META:400,INVALID_CLOUD_GAME_DATA:400,INVALID_CLOUD_SCENARIO_REF:400,INVALID_CLOUD_SNAPSHOTS:400,
 UNSUPPORTED_CLOUD_SCHEMA:400,UNSUPPORTED_NATIVE_GAME_SCHEMA:400,MISSING_REQUIRED_ENTRY:400,CLOUD_CAPTURE_LIMIT:413,CLOUD_ENTRY_LIMIT:413
});
function noBody(req){return !req.body&&(!req.headers.has('content-length')||req.headers.get('content-length')==='0')&&!req.headers.has('transfer-encoding')&&!req.headers.has('content-encoding');}
export function createQaCloudRevisionRequestHandler(publication,cloud){
 if(!isQaCloudRevisionHarness(cloud,publication))throw Error('INVALID_QA_CLOUD_HARNESS');
 const fallback=createQaScenarioPublicationRequestHandler(publication),sessions=publication.sessions;
 const prefix='/v1/qa/cloud';
 let active=false;
 return async req=>{
  if(!(req instanceof Request))return err(400,'INVALID_REQUEST');
  if(req.url.length>4096)return err(414,'REQUEST_TOO_LONG');
  const url=new URL(req.url);
  if(url.origin!=='http://127.0.0.1'||url.username||url.password||url.hash||req.headers.has('cookie')||req.headers.has('range')||(req.headers.has('origin')&&req.headers.get('origin')!==url.origin)||(req.headers.has('sec-fetch-site')&&!['same-origin','none'].includes(req.headers.get('sec-fetch-site'))))return err(403,'QA_LOCAL_ORIGIN_REQUIRED');
  if(url.pathname!==prefix&&!url.pathname.startsWith(prefix+'/'))return fallback(req);
  if(url.search)return err(400,'INVALID_QUERY');
  const parts=url.pathname.split('/'),scoped=parts.length===7&&parts.slice(0,5).join('/')===prefix+'/revisions'&&parts[6]==='package';
  const op=url.pathname===prefix+'/saves'?'list':url.pathname===prefix+'/revisions/reserve'?'reserve':url.pathname===prefix+'/resolve'?'resolve':scoped?'package':null;
  if(!op||(scoped&&!uuid(parts[5])))return err(404,'NOT_FOUND');
  const allowed=op==='list'?['GET']:op==='package'?['GET','PUT']:['POST'];
  if(!allowed.includes(req.method))return err(405,'METHOD_NOT_ALLOWED',{Allow:allowed.join(', ')});
  const auth=req.headers.get('authorization'),token=auth?.startsWith('Bearer ')?auth.slice(7):null;
  if(!sessions.resolve(token))return err(401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
  if(active)return err(503,'QA_CLOUD_BUSY');
  active=true;
  try{
   if(op==='list'||(op==='package'&&req.method==='GET')){
    if(!noBody(req))return err(400,'INVALID_BODY');
    if(op==='list')return json(await cloud.list(token));
    const r=await cloud.read(token,parts[5]);
    return new Response(r.bytes,{status:200,headers:{...headers,'Content-Type':'application/zip','Content-Length':String(r.metadata.saveBytes),'X-Content-SHA256':r.metadata.saveSha256,'Content-Disposition':'attachment; filename="save.zip"'}});
   }
   if(op==='package'){
    // Recheck owner and reservation before consuming body.
    const expected=await cloud.expect(token,parts[5]);
    const raw=await readQaExactBody(req,{media:'application/zip',max:50_000_000,exactBytes:expected.saveBytes});
    return json(await cloud.finalize(token,parts[5],raw));
   }
   const raw=await readQaExactBody(req,{media:'application/json',max:META_LIMIT});
   let v;try{v=strictJson(raw,META_LIMIT,'BODY_LIMIT');}catch{return err(400,'INVALID_BODY');}
   return json(await (op==='reserve'?cloud.reserve(token,v):cloud.resolve(token,v)));
  }catch(e){
   const code=Object.hasOwn(domain,e.code)?e.code:e.code==='23514'&&Object.hasOwn(domain,e.message)?e.message:null;
   if(code)return err(domain[code],code,domain[code]===401?{'WWW-Authenticate':'Bearer'}:{});
   if(Number.isInteger(e.status)&&e.status>=400&&e.status<=499&&typeof e.code==='string')return err(e.status,e.code);
   return err(503,'COMMUNITY_UNAVAILABLE');
  }finally{active=false;}
 };
}
