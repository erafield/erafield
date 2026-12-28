// QA authenticated publication intake. Default deny, policy adapter is
// trusted server configuration, NOT a client assertion or automatic rights grant.
import {createHash} from 'node:crypto';
import {authorize} from '../contracts/authorization.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {inspectFlagPng} from '../validation/flagPng.mjs';
export const FLAG_INTAKE_BODY_LIMIT=2_690_000;
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const exact=(v,k)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&[...v].length<=max&&!/[\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(v);
const slug=(v,max)=>typeof v==='string'&&v.length>=2&&v.length<=max&&/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v)&&!(/[^a-z0-9-]/.test(v));
const year=v=>v===null||(Number.isInteger(v)&&v>=1&&v<=9999);
const json=(data,status=200,extra={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
const err=(status,code,extra)=>json({error:{code}},status,extra);
const keys=['requestId','subjectId','title','classification','flagType','governmentKey','validFromYear','validToYear','tags','attribution','sourceReference','licenseReference','imageBase64'];
const domain={FLAG_NOT_OWNED:403,ACCOUNT_INACTIVE:403,PUBLISHING_RESTRICTED:403,FLAG_METADATA_LIMIT:429,FLAG_UPLOAD_CAPACITY:429,FLAG_UPLOAD_EXPIRED:409,FLAG_UPLOAD_LEGACY_REQUEST:409,FLAG_UPLOAD_STALE_ACCOUNT:409,FLAG_UPLOAD_NOT_FOUND:404,INVALID_FLAG_UPLOAD_METADATA:400,IDEMPOTENCY_CONFLICT:409,ASSET_RECEIPT_CONFLICT:409,INVALID_FLAG_TAGS:400,DUPLICATE_FLAG_TAGS:400};
function require(ok,code){if(!ok)throw Error(code);}
const unique=(v,max,test)=>Array.isArray(v)&&v.length<=max&&new Set(v).size===v.length&&v.every(test);
function validateContext(c){
 require(exact(c,['countries','aliases','ideologies','description','usage'])&&
   unique(c.countries,6,x=>exact(x,['key','name'])&&text(x.name,80)&&x.name===x.name.trim()&&text(x.key,100)&&
    (/^iso-[a-z]{2}$/.test(x.key)||x.key==='gb-wls'||/^historical-[a-z0-9-]+$/.test(x.key)||
     ['fictional','historic'].some(k=>x.key===k+'-'+x.name.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' '))))&&
   new Set(c.countries.map(x=>x.key)).size===c.countries.length&&unique(c.aliases,12,x=>text(x,80))&&
   unique(c.ideologies,8,x=>slug(x,32))&&(c.description===''||text(c.description,600))&&
   ['national','civil','state','military','naval','governmental','regional','dynastic','institutional','other'].includes(c.usage),'INVALID_BODY');
 return {countries:c.countries.map(({key,name})=>({key,name})),aliases:c.aliases,ideologies:c.ideologies,description:c.description,usage:c.usage};
}
async function parse(request,requireRights=false,activity=false){
 require(request.headers.get('content-type')==='application/json','UNSUPPORTED_MEDIA_TYPE');
 const length=request.headers.get('content-length');
 require(length===null||(/^[1-9][0-9]*$/.test(length)&&Number(length)<=FLAG_INTAKE_BODY_LIMIT),'BODY_LIMIT');
 require(request.body,'INVALID_BODY');
 const reader=request.body.getReader(),chunks=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>FLAG_INTAKE_BODY_LIMIT){await reader.cancel();throw Error('BODY_LIMIT');}chunks.push(value);}}
 finally{reader.releaseLock();}
 require(length===null||Number(length)===total,'INVALID_BODY');
 const v=strictJson(Buffer.concat(chunks,total),FLAG_INTAKE_BODY_LIMIT,'BODY_LIMIT');
 if(activity){
  require(total<=512&&exact(v,['flagId','action','rating'])&&uuid(v.flagId)&&
   (v.action==='save'&&v.rating===null||v.action==='rate'&&Number.isInteger(v.rating)&&v.rating>=1&&v.rating<=5),'INVALID_BODY');
  return v;
 }
 if(requireRights && v?.action){
  const valid = v.action==='withdraw' ? exact(v,['action','flagId'])&&uuid(v.flagId)
   : v.action==='withdraw-pack' ? exact(v,['action','packId'])&&uuid(v.packId)
   : v.action==='publish-pack' && exact(v,['action','packId','title','flagIds'])&&uuid(v.packId)
     &&text(v.title,80)&&v.title===v.title.trim()&&unique(v.flagIds,128,uuid)&&v.flagIds.length>0;
  require(valid,'INVALID_BODY');
  return {management:v};
 }
 let replaces;
 if(requireRights && Object.hasOwn(v??{},'replaces')){
  require(uuid(v.replaces),'INVALID_BODY');
  replaces=v.replaces;
  delete v.replaces;
 }
 let context;
 if(requireRights&&Object.hasOwn(v??{},'context')){
  context=validateContext(v.context);
  require(v.flagType===(context.usage==='civil'?'other':context.usage),'INVALID_BODY');
  delete v.context;
 }
 if(requireRights){
  require(v?.rightsAcknowledged===true,'RIGHTS_REQUIRED');
  require(context?.countries.length>0&&text(context.description,600),'INVALID_BODY');
  delete v.rightsAcknowledged;
 }
 require(exact(v,keys)&&uuid(v.requestId)&&uuid(v.subjectId)&&text(v.title,160)&&['historical','contemporary','alternate-history','fictional'].includes(v.classification)&&['national','state','military','naval','governmental','regional','dynastic','institutional','other'].includes(v.flagType)&&(v.governmentKey===null||slug(v.governmentKey,64))&&year(v.validFromYear)&&year(v.validToYear)&&(v.validFromYear===null||v.validToYear===null||v.validFromYear<=v.validToYear)&&Array.isArray(v.tags)&&v.tags.length>=3&&v.tags.length<=12&&v.tags.every(t=>slug(t,32))&&new Set(v.tags).size===v.tags.length&&text(v.attribution,1000)&&text(v.sourceReference,1000)&&text(v.licenseReference,200),'INVALID_BODY');
 const s=v.imageBase64;
 require(typeof s==='string'&&s.length>0&&s.length<=2_666_668&&s.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(s)&&!(/[^A-Za-z0-9+/=]/.test(s)),'INVALID_IMAGE_ENCODING');
 const bytes=Buffer.from(s,'base64');
 require(bytes.length>0&&bytes.length<=2_000_000&&bytes.toString('base64')===s,'INVALID_IMAGE_ENCODING');
 // Fixed field order, canonical tag set. Never include client image in metadata.
 const metadata=Object.freeze({...Object.fromEntries(keys.slice(0,-1).map(k=>[k,v[k]])),tags:Object.freeze([...v.tags].sort())});
 return {metadata,bytes,context,replaces};
}
export function createFlagIntakeService({fallback,repository,sessions,store,policy=()=>null}){
 if(typeof fallback!=='function'||typeof repository?.withAccount!=='function'||typeof sessions?.resolve!=='function'||typeof store?.stageFlag!=='function'||typeof store?.readFlag!=='function'||typeof policy!=='function')throw Error('INVALID_FLAG_INTAKE_ADAPTER');
 return async request=>{
  if(!(request instanceof Request))return err(400,'INVALID_REQUEST');
  if(request.url.length>4096)return err(414,'REQUEST_TOO_LONG');
  const url=new URL(request.url);
  if(url.pathname!=='/v1/flags/publish')return fallback(request);
  if(request.method!=='POST')return err(405,'METHOD_NOT_ALLOWED',{Allow:'POST'});
  if(url.search||request.headers.has('cookie'))return err(400,'INVALID_REQUEST');
  const auth=request.headers.get('authorization'),token=auth?.startsWith('Bearer ')?auth.slice(7):null,session=sessions.resolve(token);
  if(!session)return err(401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
  let v;
  try{v=await parse(request);}catch(e){return err(e.message==='BODY_LIMIT'?413:e.message==='UNSUPPORTED_MEDIA_TYPE'?415:400,['BODY_LIMIT','UNSUPPORTED_MEDIA_TYPE','INVALID_IMAGE_ENCODING'].includes(e.message)?e.message:'INVALID_BODY');}
  try{
   const current=()=>sessions.resolve(token)===session;
   const checkAccount=account=>{
    if(!account||account.governanceRevision!==session.governanceRevision||!current())return err(401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
    const principal={accountId:account.accountId,role:account.role,status:account.status,publishingRestricted:account.publishingRestricted,discordMembershipCurrent:account.discordMembershipCurrent,emailVerified:session.emailVerified,profileComplete:session.profileComplete,mfaSatisfied:session.mfaSatisfied,sessionCurrent:true};
    const decision=authorize(principal,'flag.publish');return decision.allowed?null:err(403,decision.code);
   };
   const prepared=await repository.withAccount(session.accountId,async(account,ops)=>{
    const denied=checkAccount(account);if(denied)return denied;
    const subject=await ops.flagSubject(v.metadata.subjectId);
    if(!subject)return err(404,'SUBJECT_NOT_FOUND');
    let t;try{t=inspectFlagPng(v.bytes);}catch{return err(400,'INVALID_FLAG_IMAGE');}
    const binding=hash({schema:'flag-admission-request/1',accountId:account.accountId,metadata:v.metadata,technical:t});
    // A trusted *synchronous* policy adapter must explicitly bind its decision
    // to the exact account, metadata and byte receipt. No default approval.
    const verdict=policy(Object.freeze({binding,accountId:account.accountId,metadata:v.metadata,technical:t,subject:Object.freeze(subject)}));
    if(!exact(verdict,['decision','binding','policyEvidenceSha256'])||verdict.decision!=='allow'||verdict.binding!==binding||!digest(verdict.policyEvidenceSha256))return err(403,'FLAG_POLICY_NOT_ADMITTED');
    if(!current())return err(401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
    const validationDigest=hash(t),policyDigest=hash({binding,policyEvidenceSha256:verdict.policyEvidenceSha256});
    const reservationId=await ops.reserveFlagUpload(v.metadata,t,session.governanceRevision,validationDigest,policyDigest);
    return {t,validationDigest,policyDigest,reservationId};
   });
   if(prepared instanceof Response)return prepared;
   // The reservation transaction must commit before this second transaction
   // may touch storage. If it fails, reconciliation can still find the digest.
   return await repository.withAccount(session.accountId,async(account,ops)=>{
    const denied=checkAccount(account);if(denied)return denied;
    const {t,validationDigest,policyDigest,reservationId}=prepared;
    const actualReservation=await ops.reserveFlagUpload(v.metadata,t,session.governanceRevision,validationDigest,policyDigest);
    if(actualReservation!==reservationId)throw Error('RESERVATION_ID_MISMATCH');
    if(!current())return err(401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
    const receipt=store.stageFlag(v.bytes);
    const actual=store.readFlag(t);
    if(receipt.sha256!==t.sha256||receipt.bytes!==t.bytes||hash(receipt.technical)!==hash(t)||!actual.bytes.equals(v.bytes)||hash(actual.receipt)!==hash(receipt))throw Error('STORAGE_BINDING_FAILED');
    if(!current())return err(401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
    const flagId=await ops.finalizeFlagUpload(reservationId,hash(receipt));
    return json({schemaVersion:1,flagId,assetSha256:t.sha256});
   });
  }catch(e){if(e?.code==='23514'&&Object.hasOwn(domain,e.message))return err(domain[e.message],e.message);return err(503,'COMMUNITY_UNAVAILABLE');}
 };
}

// The production adapter uses the same bounded decoder, including canonical
// tag order, and requires a separate affirmative rights declaration.
export function createFlagPublishing({sessionAuthority,reader,writer,store}){
 return async request=>{
  if(request.method!=='POST')return err(405,'METHOD_NOT_ALLOWED',{Allow:'POST'});
  if(new URL(request.url).search||request.headers.has('cookie'))return err(400,'INVALID_REQUEST');
  const bearer=request.headers.get('authorization');
  if(!bearer||bearer.length>8200||!/^Bearer [A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]+$/.test(bearer))return err(401,'SESSION_INVALID');
  const token=bearer.slice(7);
  try{
   const s=await sessionAuthority.resolve(token);
   if(!s||!uuid(s.accountId)||!s.emailVerified||!s.profileComplete)return err(401,'SESSION_INVALID');
   const context=await sessionAuthority.currentWriteContext(token,s);
   if(context?.accountId!==s.accountId||context.governanceRevision!==s.governanceRevision)return err(401,'SESSION_INVALID');
   const current=async()=>require(!request.signal.aborted&&await sessionAuthority.isCurrent(token,s)===true&&!request.signal.aborted,'SESSION_INVALID');
   const decision=await reader.withSession(context,async account=>{
    require(account?.accountId===s.accountId&&account.governanceRevision===s.governanceRevision,'SESSION_INVALID');
    return authorize({...account,emailVerified:true,profileComplete:true,mfaSatisfied:s.mfaSatisfied,sessionCurrent:true},'flag.publish');
   });
   if(!decision.allowed)return err(403,decision.code);
   const activity=new URL(request.url).pathname==='/v1/flags/activity';
   let v;
   try{v=await parse(request,true,activity);}catch(e){
    return err(e.message==='BODY_LIMIT'?413:e.message==='UNSUPPORTED_MEDIA_TYPE'?415:400,['BODY_LIMIT','UNSUPPORTED_MEDIA_TYPE','RIGHTS_REQUIRED','INVALID_IMAGE_ENCODING'].includes(e.message)?e.message:'INVALID_BODY');
   }
   const run=async(operation,input)=>{
    await current();
    return writer.withSession(context,async ops=>{
     const id=await ops.flagSubmission(operation,input);
     require(uuid(id),'INVALID_FLAG_RESULT');
     await current();
     return id;
    });
   };
   if(activity){
    const flagId=await run('activity',v);
    return json({schemaVersion:1,flagId});
   }
   if(v.management){
    const command=v.management;
    const id=await run(command.action,command);
    return json({schemaVersion:1,...(command.packId?{packId:id}:{flagId:id})});
   }
   const {metadata,bytes}=v;
   const extra={context:v.context,...(v.replaces?{replaces:v.replaces}:{})};
   if(metadata.sourceReference!=='Original work'||!['CC BY 4.0','CC0 1.0'].includes(metadata.licenseReference))return err(403,'FLAG_POLICY_NOT_ADMITTED');
   let t;
   try{t=inspectFlagPng(bytes);}catch{return err(400,'INVALID_FLAG_IMAGE');}
   const policySha256=hash({policy:'original-public-flag/1',rightsAcknowledged:true,accountId:s.accountId,metadata,...extra,technical:t});
   // Older databases must reject edits instead of treating them as new uploads.
   const reservationId=await run(v.replaces?'reserve-edit':'reserve',{metadata,...extra,sha256:t.sha256,bytes:t.bytes,widthPx:t.widthPx,heightPx:t.heightPx,validationSha256:hash(t),policySha256});
   await current();
   const staged=await store.stageFlag(t,bytes),actual=await store.readFlag(t);
   require(staged.receipt?.sha256===t.sha256&&staged.receipt.bytes===t.bytes&&staged.receipt.storageVerified===true&&hash(staged.technical)===hash(t)&&actual.bytes.equals(bytes)&&hash(actual.receipt)===hash(staged.receipt),'STORAGE_BINDING_FAILED');
   const flagId=await run('commit',{reservationId,storageSha256:hash(actual.receipt)});
   return json({schemaVersion:1,flagId,assetSha256:t.sha256});
  }catch(e){
   if(e?.message==='SESSION_INVALID')return err(401,'SESSION_INVALID');
   if(e?.code==='23514'&&Object.hasOwn(domain,e.message))return err(domain[e.message],e.message);
   return err(503,'COMMUNITY_UNAVAILABLE');
  }
 };
}
