// Disposable QA pack metadata service. No bulk bytes or automatic native apply.
import {createHash} from 'node:crypto';
import {authorize} from '../contracts/authorization.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const exact=(v,k)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&[...v].length<=max&&!/[\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(v);
const json=(data,status=200,extra={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
const err=(status,code,extra)=>json({error:{code}},status,extra);
const domain={ACCOUNT_INACTIVE:403,PUBLISHING_RESTRICTED:403,FLAG_PACK_NOT_OWNED:403,FLAG_PACK_SCENARIO_NOT_OWNED:403,FLAG_PACK_SCENARIO_NOT_CURRENT:404,FLAG_PACK_MEMBER_NOT_PUBLIC:404,REPORT_TARGET_NOT_PUBLIC:404,FLAG_PACK_LIMIT:429,FLAG_PACK_RATE_LIMIT:429,REPORT_RATE_LIMIT:429,IDEMPOTENCY_CONFLICT:409,FLAG_PACK_VERSION_CONFLICT:409,FLAG_PACK_WITHDRAWN:409,FLAG_PACK_MODERATION_HOLD:409};
const domainError=code=>err(domain[code]??503,domain[code]?code:'COMMUNITY_UNAVAILABLE');
const keys={publish:['packId','requestId','scenarioId','scenarioVersionId','expectedPackVersionId','title','flagIds'],withdraw:['packId','requestId','expectedPackVersionId'],report:['packId','requestId','packVersionId','category','explanation']};
async function parseBody(request,action){
 if(request.headers.get('content-type')!=='application/json')throw Error('UNSUPPORTED_MEDIA_TYPE');
 const length=request.headers.get('content-length'),cap=16384;
 if(length!==null&&(!/^[1-9][0-9]*$/.test(length)||Number(length)>cap))throw Error('BODY_LIMIT');
 if(!request.body)throw Error('INVALID_BODY');
 const reader=request.body.getReader(),chunks=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>cap){await reader.cancel();throw Error('BODY_LIMIT');}chunks.push(value);}}
 finally{reader.releaseLock();}
 if(length!==null&&Number(length)!==total)throw Error('INVALID_BODY');
 const v=strictJson(Buffer.concat(chunks,total),cap,'BODY_LIMIT');
 if(!exact(v,keys[action])||!uuid(v.packId)||!uuid(v.requestId))throw Error('INVALID_BODY');
 if(action==='publish'&&(!uuid(v.scenarioId)||!uuid(v.scenarioVersionId)||(v.expectedPackVersionId!==null&&!uuid(v.expectedPackVersionId))||!text(v.title,160)||!Array.isArray(v.flagIds)||v.flagIds.length<1||v.flagIds.length>128||!v.flagIds.every(uuid)||new Set(v.flagIds).size!==v.flagIds.length))throw Error('INVALID_BODY');
 if(action==='withdraw'&&!uuid(v.expectedPackVersionId))throw Error('INVALID_BODY');
 if(action==='report'&&(!uuid(v.packVersionId)||!['rights','metadata','content','other'].includes(v.category)||!text(v.explanation,2000)))throw Error('INVALID_BODY');
 return Object.freeze({...Object.fromEntries(keys[action].map(k=>[k,v[k]])),...(action==='publish'?{flagIds:Object.freeze([...v.flagIds])}:{})});
}
function scope(url,list){
 const pairs=[...url.searchParams],allowed=list?['scenarioId','scenarioVersionId','limit']:['scenarioId','scenarioVersionId'];
 if(new Set(pairs.map(([k])=>k)).size!==pairs.length||pairs.some(([k])=>!allowed.includes(k))||!uuid(url.searchParams.get('scenarioId'))||!uuid(url.searchParams.get('scenarioVersionId')))throw Error('INVALID_QUERY');
 const limit=url.searchParams.get('limit')??'24';
 if(!/^[1-9][0-9]?$/.test(limit)||Number(limit)>50)throw Error('INVALID_QUERY');
 return [url.searchParams.get('scenarioId'),url.searchParams.get('scenarioVersionId'),Number(limit)];
}
// Read each distinct object once; verify complete registered receipts even
// for aliases. Do not retain decoded bytes or expose storage receipt fields.
function verifyMembers(rows,ids,store){
 if(rows.length!==ids.length||rows.length<1||rows.length>128||rows.some((r,i)=>r.flagId!==ids[i]))throw Error('PACK_MEMBERS_MISMATCH');
 const seen=new Map();let total=0;
 for(const r of rows){
  if(!uuid(r.flagId)||!digest(r.sha256)||!Number.isSafeInteger(r.bytes)||r.bytes<1||r.bytes>2000000||r.mediaType!=='image/png')throw Error('PACK_MEMBER_INVALID');
  let receipt=seen.get(r.sha256);
  if(!receipt){
   total+=r.bytes;if(total>64_000_000)throw Error('PACK_VERIFICATION_LIMIT');
   const actual=store.readFlag(r);
   if(actual.bytes.length!==r.bytes||createHash('sha256').update(actual.bytes).digest('hex')!==r.sha256)throw Error('PACK_BYTES_MISMATCH');
   receipt=actual.receipt;seen.set(r.sha256,receipt);
  }
  const t=receipt.technical;
  if(receipt.kind!=='flag'||receipt.sha256!==r.sha256||receipt.bytes!==r.bytes||t.sha256!==r.sha256||t.bytes!==r.bytes||t.widthPx!==r.widthPx||t.heightPx!==r.heightPx||t.mediaType!==r.mediaType||hash(t)!==r.validationSha256||hash(receipt)!==r.storageSha256||!digest(r.policySha256))throw Error('PACK_RECEIPT_MISMATCH');
 }
}
const memberProjection=(r,i)=>({memberOrdinal:i+1,flagId:r.flagId,assetSha256:r.sha256,bytes:r.bytes,mediaType:r.mediaType,widthPx:r.widthPx,heightPx:r.heightPx,title:r.title,attribution:r.attribution,sourceReference:r.sourceReference,licenseReference:r.licenseReference});
const packProjection=r=>({packId:r.packId,packVersionId:r.packVersionId,scenarioId:r.scenarioId,scenarioVersionId:r.scenarioVersionId,ownerId:r.ownerId,creatorUsername:r.creatorUsername,ordinal:r.ordinal,title:r.title,flagCount:r.flagCount,publishedAt:r.publishedAt});
export function createFlagPackService({fallback,readRepository,writeRepository,sessions,store,policy=()=>null}){
 if(typeof fallback!=='function'||typeof readRepository?.list!=='function'||typeof readRepository?.manifest!=='function'||typeof writeRepository?.withAccount!=='function'||typeof sessions?.resolve!=='function'||typeof store?.readFlag!=='function'||typeof policy!=='function')throw Error('INVALID_PACK_ADAPTER');
 return async request=>{
  if(!(request instanceof Request))return err(400,'INVALID_REQUEST');
  if(request.url.length>4096)return err(414,'REQUEST_TOO_LONG');
  const url=new URL(request.url),parts=url.pathname.split('/'),list=url.pathname==='/v1/flag-packs';
  const manifest=parts.length===7&&parts[1]==='v1'&&parts[2]==='flag-packs'&&parts[4]==='versions'&&parts[6]==='manifest';
  const action=parts.length===4&&parts[1]==='v1'&&parts[2]==='flag-packs'&&Object.hasOwn(keys,parts[3])?parts[3]:null;
  if(!list&&!manifest&&!action)return fallback(request);
  const method=action?'POST':'GET';
  if(request.method!==method)return err(405,'METHOD_NOT_ALLOWED',{Allow:method});
  if(request.headers.has('cookie')||request.headers.has('range'))return err(400,'INVALID_REQUEST');
  if(!action){
   if(request.body)return err(400,'INVALID_QUERY');
   let ids;try{ids=scope(url,list);}catch{return err(400,'INVALID_QUERY');}
   const [s,v,limit]=ids;
   try{
    if(list)return json({schemaVersion:1,items:(await readRepository.list(s,v,limit)).map(packProjection)});
    if(!uuid(parts[3])||!uuid(parts[5]))return err(404,'NOT_FOUND');
    return await readRepository.manifest(s,v,parts[3],parts[5],(header,rows)=>{
     if(!header)return err(404,'NOT_PUBLIC');
     verifyMembers(rows,rows.map(r=>r.flagId),store);
     return json({schemaVersion:1,pack:packProjection(header),members:rows.map(memberProjection)});
    });
   }catch{return err(503,'CONTENT_UNAVAILABLE');}
  }
  if(url.search)return err(400,'INVALID_QUERY');
  const auth=request.headers.get('authorization'),token=auth?.startsWith('Bearer ')?auth.slice(7):null,session=sessions.resolve(token);
  if(!session)return err(401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
  let v;try{v=await parseBody(request,action);}catch(e){return err(e.message==='BODY_LIMIT'?413:e.message==='UNSUPPORTED_MEDIA_TYPE'?415:400,['BODY_LIMIT','UNSUPPORTED_MEDIA_TYPE'].includes(e.message)?e.message:'INVALID_BODY');}
  try{
   return await writeRepository.withAccount(session.accountId,async(account,ops)=>{
    const current=()=>sessions.resolve(token)===session;
    const invalid=()=>err(401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
    if(!account||account.governanceRevision!==session.governanceRevision||!current())return invalid();
    const principal={...account,emailVerified:session.emailVerified,profileComplete:session.profileComplete,mfaSatisfied:session.mfaSatisfied,sessionCurrent:true};
    const decision=authorize(principal,'flag-pack.'+action);
    if(!decision.allowed)return err(403,decision.code);
    if(action==='publish'){
     const p=await ops.preparePack(v);if(p.denial)return domainError(p.denial);
     verifyMembers(p.members,v.flagIds,store);
     const members=Object.freeze(p.members.map(r=>Object.freeze({...r})));
     const binding=hash({schema:'flag-pack-admission/1',accountId:account.accountId,metadata:v,members});
     const verdict=policy(Object.freeze({binding,accountId:account.accountId,metadata:v,members}));
     if(!exact(verdict,['decision','binding','policyEvidenceSha256'])||verdict.decision!=='allow'||verdict.binding!==binding||!digest(verdict.policyEvidenceSha256))return err(403,'PACK_POLICY_NOT_ADMITTED');
     if(!current())return invalid();
     const packVersionId=await ops.publishPack(v,hash({binding,policyEvidenceSha256:verdict.policyEvidenceSha256}));
     return json({schemaVersion:1,packId:v.packId,packVersionId});
    }
    if(!current())return invalid();
    if(action==='withdraw'){await ops.withdrawPack(v);return json({schemaVersion:1,packId:v.packId,withdrawn:true});}
    return json({schemaVersion:1,reportId:await ops.reportPack(v)});
   });
  }catch(e){if(e?.code==='23514'&&Object.hasOwn(domain,e.message))return domainError(e.message);return err(503,'COMMUNITY_UNAVAILABLE');}
 };
}
