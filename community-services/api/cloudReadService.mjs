// Private recovery read surface. No upload, deletion, storage key, actor
// parameter, staff override or native activation. Not mounted by alpha ingress.
import {createHash} from 'node:crypto';
import {authorize} from '../contracts/authorization.mjs';
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const hash=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]{64}$/.test(v);
const size=v=>Number.isSafeInteger(v)&&v>0&&v<=50_000_000;
const base={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const err=(status,code)=>Response.json({error:{code}},{status,headers:{...base,...(status===401?{'WWW-Authenticate':'Bearer'}:{})}});
const check=v=>{if(!v)throw Error('INVALID_CLOUD_READ_PROJECTION');};
const pin=v=>v?.dependencyKind==='workshop'&&uuid(v.scenarioId)&&uuid(v.scenarioVersionId);
function project({snapshot:s,pins},owner){
 check(s?.ownerId===owner&&Number.isSafeInteger(Number(s.chargedBytes))&&Number(s.chargedBytes)>=0&&Number(s.chargedBytes)<=50_000_000&&Array.isArray(s.campaigns)&&s.campaigns.length<=10000&&Array.isArray(s.revisions)&&s.revisions.length<=10000&&Array.isArray(pins)&&pins.length<=10000);
 const active=new Set(),campaignIds=new Set(),revisionIds=new Set(),pinMap=new Map();
 for(const p of pins){check(uuid(p.revisionId)&&!pinMap.has(p.revisionId));pinMap.set(p.revisionId,p);}
 const campaigns=[];
 for(const c of s.campaigns){
  check(c.ownerId===owner&&uuid(c.campaignId)&&!campaignIds.has(c.campaignId)&&typeof c.deleted==='boolean'&&(c.headRevisionId===null||uuid(c.headRevisionId)));
  campaignIds.add(c.campaignId);
  if(!c.deleted){active.add(c.campaignId);campaigns.push({campaignId:c.campaignId,headRevisionId:c.headRevisionId});}
 }
 const revisions=[];
 for(const r of s.revisions){
  check(r.ownerId===owner&&uuid(r.revisionId)&&!revisionIds.has(r.revisionId)&&campaignIds.has(r.campaignId)&&['committed','queued','reclaimed','pending'].includes(r.state)&&typeof r.wasCommitted==='boolean');
  revisionIds.add(r.revisionId);
  if(!active.has(r.campaignId)||r.state!=='committed')continue;
  const p=pinMap.get(r.revisionId);check(r.wasCommitted&&pin(p)&&size(r.bytes)&&hash(r.sha256)&&(r.baseRevisionId===null||uuid(r.baseRevisionId))&&r.baseRevisionId!==r.revisionId);
  revisions.push({campaignId:r.campaignId,revisionId:r.revisionId,baseRevisionId:r.baseRevisionId,bytes:r.bytes,sha256:r.sha256,scenarioId:p.scenarioId,scenarioVersionId:p.scenarioVersionId});
 }
 const byId=new Map(revisions.map(r=>[r.revisionId,r]));
 check(campaigns.every(c=>c.headRevisionId===null||byId.get(c.headRevisionId)?.campaignId===c.campaignId)&&revisions.every(r=>!byId.has(r.baseRevisionId)||byId.get(r.baseRevisionId).campaignId===r.campaignId)&&revisions.reduce((n,r)=>n+r.bytes,0)<=Number(s.chargedBytes));
 return {schemaVersion:1,quotaBytes:50_000_000,chargedBytes:Number(s.chargedBytes),campaigns,revisions};
}
export function createCloudReadService({origin,repository,store,sessionAuthority}={}){
 let u;try{u=new URL(origin);}catch{throw Error('INVALID_CLOUD_READ_CONFIG');}
 if(u.protocol!=='https:'||u.origin!==origin||(typeof repository?.withAccount!=='function'&&(typeof repository?.withSession!=='function'||typeof sessionAuthority?.currentWriteContext!=='function'))||typeof store?.readRevision!=='function'||typeof sessionAuthority?.resolve!=='function'||typeof sessionAuthority?.isCurrent!=='function')throw Error('INVALID_CLOUD_READ_CONFIG');
 let busy=false;
 return async req=>{
  if(!(req instanceof Request))return err(400,'INVALID_REQUEST');
  if(req.url.length>4096)return err(414,'REQUEST_TOO_LONG');
  const url=new URL(req.url);
  if(url.origin!==origin||url.username||url.password||url.hash||req.headers.has('cookie')||req.headers.has('origin')&&req.headers.get('origin')!==origin||req.headers.has('sec-fetch-site')&&!['same-origin','none'].includes(req.headers.get('sec-fetch-site')))return err(403,'ORIGIN_NOT_ALLOWED');
  const list=url.pathname==='/v1/me/cloud/saves',parts=url.pathname.split('/'),download=parts.length===7&&parts.slice(0,5).join('/')==='/v1/me/cloud/revisions'&&parts[6]==='package'&&uuid(parts[5]);
  if(!list&&!download)return err(404,'NOT_FOUND');
  if(req.method!=='GET')return err(405,'METHOD_NOT_ALLOWED');
  if(url.search||req.body||req.headers.has('range')||req.headers.has('transfer-encoding')||req.headers.has('content-encoding')||req.headers.has('content-length')&&req.headers.get('content-length')!=='0')return err(400,'INVALID_QUERY');
  const auth=req.headers.get('authorization'),token=auth?.startsWith('Bearer ')?auth.slice(7):null;
  if(!token||token.length>8192||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))return err(401,'SESSION_INVALID');
  if(busy)return err(503,'COMMUNITY_UNAVAILABLE');busy=true;
  try{
   const s=await sessionAuthority.resolve(token);
   if(!s||!uuid(s.accountId))return err(401,'SESSION_INVALID');
   const current=async()=>!req.signal.aborted&&await sessionAuthority.isCurrent(token,s)===true;
   const read=async(account,ops)=>{
    if(!account||account.accountId!==s.accountId||account.governanceRevision!==s.governanceRevision||!await current())return err(401,'SESSION_INVALID');
    const decision=authorize({...account,emailVerified:s.emailVerified,profileComplete:s.profileComplete,mfaSatisfied:s.mfaSatisfied,sessionCurrent:true},list?'cloud.list':'cloud.read',{kind:'cloud',ownerId:s.accountId});
    if(!decision.allowed)return err(403,decision.code);
    if(list){
     const result=project(await ops.snapshot(),s.accountId);
     if(!await current())return err(401,'SESSION_INVALID');
     const text=JSON.stringify(result);if(Buffer.byteLength(text)>4_000_000)throw Error('CLOUD_RESPONSE_LIMIT');
     return new Response(text,{headers:{...base,'Content-Type':'application/json'}});
    }
    const r=await ops.revision(parts[5]);
    if(!r)return err(404,'NOT_FOUND');
    check(r.ownerId===s.accountId&&r.revisionId===parts[5]&&uuid(r.campaignId)&&pin(r)&&size(r.saveBytes)&&hash(r.saveSha256)&&r.saveSchemaVersion===1);
    const object=await store.readRevision(r);
    check(object.bytes instanceof Uint8Array&&object.bytes.length===r.saveBytes&&object.receipt?.sha256===r.saveSha256&&createHash('sha256').update(object.bytes).digest('hex')===r.saveSha256);
    if(!await current())return err(401,'SESSION_INVALID');
    // Recovery may return committed save bytes after scenario withdrawal; it
    // grants neither scenario download nor native restoration authority.
    return new Response(object.bytes,{headers:{...base,'Content-Type':'application/zip','Content-Length':String(r.saveBytes),'X-Content-SHA256':r.saveSha256,'Content-Disposition':'attachment; filename="save.zip"'}});
   };
   const context=typeof repository.withSession==='function'?await sessionAuthority.currentWriteContext(token,s):null;
   if(typeof repository.withSession==='function'&&(!context||context.accountId!==s.accountId||context.governanceRevision!==s.governanceRevision))return err(401,'SESSION_INVALID');
   const result=typeof repository.withSession==='function'?await repository.withSession(context,read):await repository.withAccount(s.accountId,read);
   // Do not release private bytes after a session change during transaction commit.
   if(result.status===200&&!await current()){void result.body?.cancel().catch(()=>{});return err(401,'SESSION_INVALID');}
   return result;
  }catch{return err(503,'COMMUNITY_UNAVAILABLE');}
  finally{busy=false;}
 };
}
