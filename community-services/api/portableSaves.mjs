import {createHash} from 'node:crypto';
import {authorize} from '../contracts/authorization.mjs';
import {inspectPortableUpload} from '../validation/portableUpload.mjs';
import {contentReadRoute} from './contentReadRoutes.mjs';
import {check,uuid} from './contentWriterContracts.mjs';

const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const error=(status,code)=>Response.json({error:{code}},{status,headers});
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Only mounted by the portable deployment profile. Session ownership is
// established independently of the archive and rechecked around each commit.
export function createPortableSaves({sessionAuthority,reader,writer,store}) {
 return async req=>{
  const url=new URL(req.url),route=contentReadRoute(url.pathname,true);
  const put=req.method==='PUT';
  if(!route?.portable||url.search||!(req.method==='GET'||put&&route.id))return error(404,'NOT_FOUND');
  const bearer=req.headers.get('authorization');
  if(!bearer||bearer.length>8200||!/^Bearer [A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]+$/.test(bearer))return error(401,'SESSION_INVALID');
  const token=bearer.slice(7);
  try{
   const s=await sessionAuthority.resolve(token);
   if(!s||!uuid(s.accountId)||!s.emailVerified||!s.profileComplete)return error(401,'SESSION_INVALID');
   const context=await sessionAuthority.currentWriteContext(token,s);
   if(context?.accountId!==s.accountId||context.governanceRevision!==s.governanceRevision)return error(401,'SESSION_INVALID');
   const current=async()=>check(!req.signal.aborted&&await sessionAuthority.isCurrent(token,s)===true&&!req.signal.aborted,'SESSION_INVALID');
   const action=put?'cloud.upload':route.id?'cloud.read':'cloud.list';
   const revision=await reader.withSession(context,async(account,ops)=>{
    check(account?.accountId===s.accountId&&account.governanceRevision===s.governanceRevision,'SESSION_INVALID');
    const principal={...account,emailVerified:true,profileComplete:true,mfaSatisfied:s.mfaSatisfied,sessionCurrent:true};
    check(authorize(principal,action,{kind:'cloud',ownerId:s.accountId}).allowed,'NOT_OWNER');
    return !put&&route.id?ops.revision(route.id):null;
   });
   await current();
   const run=async(operation,input)=>{
    const value=await writer.withSession(context,async ops=>{
     const result=await ops.portable(operation,input);
     await current();
     return result;
    });
    await current();
    return value;
   };
   if(!put){
    if(req.body)return error(400,'INVALID_REQUEST');
    if(!route.id)return Response.json(await run('list',{}),{headers});
    if(revision?.ownerId!==s.accountId||revision.revisionId!==route.id||
       revision.dependencyKind!=='embedded'||revision.saveSchemaVersion!==2)return error(404,'NOT_FOUND');
    const {bytes}=await store.readRevision(revision);
    await current();
    return new Response(bytes,{headers:{...headers,'Content-Type':'application/zip','Content-Length':String(bytes.length),
      'X-Content-SHA256':revision.saveSha256,'Content-Disposition':route.disposition}});
   }
   const size=Number(req.headers.get('content-length'));
   if(!Number.isSafeInteger(size)||size<1||size>route.limit||req.headers.get('content-type')!=='application/zip')
    return error(400,'INVALID_REQUEST');
   const body=Buffer.from(await req.arrayBuffer());
   if(body.length!==size)return error(400,'INVALID_REQUEST');
   const inspected=await inspectPortableUpload(body).catch(()=>null);
   if(!inspected)return error(400,'INVALID_CLOUD_PACKAGE');
   const {manifest,sha256,bytes,presentation}=inspected;
   await current();

   const reservation=await run('reserve',{...manifest,requestId:route.id,sha256,bytes});
   const {revisionId,expiresAt}=reservation;
   check(uuid(revisionId),'INVALID_CLOUD_REVISION');
   if(reservation.outcome)return Response.json({revisionId,outcome:reservation.outcome},{headers});
   const receipt=await store.stagePortable({ownerId:s.accountId,...manifest,revisionId,expiresAt,saveSha256:sha256,saveBytes:bytes},body);
   await current();
   const result=await run('commit',{revisionId,sha256,bytes,presentation,
    storageSha256:digest(receipt),validationSha256:digest({manifest,sha256,bytes,presentation})});
   return Response.json(result,{headers});
  }catch(e){
   if(e.code==='SESSION_INVALID')return error(401,'SESSION_INVALID');
   if(e.code==='NOT_OWNER')return error(403,'NOT_OWNER');
   if(e.message==='CLOUD_QUOTA_EXCEEDED')return error(409,'CLOUD_QUOTA_EXCEEDED');
   if(['INVALID_CLOUD_BASE','IDEMPOTENCY_CONFLICT','CLOUD_CAMPAIGN_DELETED'].includes(e.message))
    return error(409,'CLOUD_CONFLICT');
   return error(503,'COMMUNITY_UNAVAILABLE');
  }
 };
}
