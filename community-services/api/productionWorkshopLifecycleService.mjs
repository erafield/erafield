// Mounted only in reviewed community-read/full production modes. Reuses the
// existing social login/transaction guard, version-aware SQL and review ledger.
import {validateCommunityRestore} from './communityRestore.mjs';
import {createHash} from 'node:crypto';
import {normalizeWorkshopCover} from './ordinaryWorkshopCover.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {inspectFlagPng} from '../validation/flagPng.mjs';
import {createProductionBridge} from './productionBridge.mjs';
import {contextArgs,exact,uuid,check} from './contentWriterContracts.mjs';
import {reportData} from './authenticatedCommunityService.mjs';
import {normalizeWorkshopReadRow,workshopReadColumns} from './postgresCommunityReadRepository.mjs';
import {projectCommunityReadRows} from './communityReadService.mjs';
import {actionPath,reviewsPath,actionInput,reviewQuery,actionProjection,reviewPageProjection,knownErrors,mutation,WORKSHOP_EDIT_BODY_LIMIT} from './workshopLifecycleContract.mjs';
const types=['text','uuid','uuid','uuid','bigint','boolean','bigint'];
const operations=Object.freeze({
 state:['get_current_state',['uuid','uuid'],['scenarioId','versionId']],
 rate:['rate_current',['uuid','uuid','integer'],['scenarioId','versionId','stars']],
 download:['download_current',['uuid','uuid','uuid'],['scenarioId','versionId','requestId']],
 bookmark:['bookmark_current',['uuid','uuid','boolean'],['scenarioId','versionId','enabled']],
 removeBookmark:['remove_bookmark',['uuid'],['scenarioId']],
 ownReview:['own_review',['uuid'],['scenarioId']],
 writeReview:['write_review',['uuid','uuid','uuid','uuid','text'],['requestId','scenarioId','versionId','expectedRevisionId','body']],
 reportReview:['report_review',['uuid','uuid','uuid','uuid','text','text'],['requestId','scenarioId','versionId','revisionId','category','explanation']],
 savedScenarios:['saved_scenarios',['uuid','integer'],['afterId','limit']],
 ownPublications:['own_publications',['uuid','integer'],['afterId','limit']],
 ownVersions:['own_versions',['uuid','integer','integer'],['scenarioId','beforeOrdinal','limit']],
 withdraw:['withdraw_publication',['uuid','uuid','uuid','bigint'],['requestId','scenarioId','versionId','visibilityRevision']]
});
const args=t=>t.map((x,i)=>'$'+(i+1)+'::'+x).join(',');
const statement=(name,types)=>'SELECT erafield_social_bridge.'+name+'('+args(types)+') AS result';
async function scalar(tx,name,types,values){const {rows}=await tx.query(statement(name,types),values);check(rows.length===1&&exact(rows[0],['result']),'INVALID_WORKSHOP_RESULT');return rows[0].result;}
const json=(v,status=200,extra={})=>Response.json(v,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
const err=(code,status)=>json({error:{code}},status,status===401?{'WWW-Authenticate':'Bearer'}:{});
const bearer=v=>typeof v==='string'&&v.length<=8199&&/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)&&!/[^\x21-\x7e ]/.test(v);
// The shared contract checks the size and 64x64 IHDR before either call.
// Enforce the static, metadata-free PNG profile even for stored artwork.
function validBadgePng(image){
 try{
  const bytes=Buffer.from(image,'base64');
  if(bytes.toString('base64')!==image)return false;
  const png=inspectFlagPng(bytes);
  return png.widthPx===64&&png.heightPx===64;
 }catch{return false;}
}
async function body(r,max=16384){
 if(r.headers.get('content-type')!=='application/json')throw Error('UNSUPPORTED_MEDIA_TYPE');
 const n=r.headers.get('content-length');if(!n||!/^[1-9][0-9]{0,5}$/.test(n)||Number(n)>max||!r.body)throw Error('INVALID_BODY');
 const out=Buffer.alloc(Number(n)),reader=r.body.getReader();let at=0,complete=false;
 try{for(;;){if(r.signal.aborted)throw Error();const x=await reader.read();if(x.done)break;if(!(x.value instanceof Uint8Array)||at+x.value.length>out.length)throw Error();out.set(x.value,at);at+=x.value.length;}if(at!==out.length||r.signal.aborted)throw Error();const v=strictJson(out,max,'INVALID_BODY');complete=true;return v;}
 finally{if(!complete)void reader.cancel().catch(()=>{});reader.releaseLock();}
}
// A public catalogue digest alone must never authorize a download signal.
// Recheck the current bytes outside the writer transaction. The SQL action
// independently locks the publication and revalidates the session.
export function createDownloadVerifier(repository,store){
 return ({scenarioId,versionId,requestId,proof},accountId,signal)=>
  repository.withScenario(scenarioId,versionId,async record=>{
   if(signal.aborted||!record||record.scenarioId!==scenarioId||record.versionId!==versionId||
      !Number.isSafeInteger(record.bytes)||record.bytes<1||record.bytes>50_000_000)return false;
   const {bytes,receipt}=await store.readScenario(record);
   if(signal.aborted||!(bytes instanceof Uint8Array)||bytes.length!==record.bytes||
      receipt?.sha256!==record.sha256||createHash('sha256').update(bytes).digest('hex')!==record.sha256)return false;
   return createHash('sha256').update(['workshop-download-v1',accountId,scenarioId,versionId,requestId].join('/')).update(bytes).digest('hex')===proof;
  });
}
export function createProductionWorkshopLifecycleService({origin,fallback,sessionAuthority,pool,community=null,publicStore=null,savedScenarios=false,ordinaryWorkshop=false,verifyDownload=null}={}){
 check(typeof ordinaryWorkshop==='boolean'&&typeof savedScenarios==='boolean'&&origin==='https://api.erafield.net'&&typeof fallback==='function'&&['resolve','currentWriteContext','isCurrent'].every(k=>typeof sessionAuthority?.[k]==='function'),'INVALID_WORKSHOP_SERVICE');
 const bridge=createProductionBridge(pool,ordinaryWorkshop?(savedScenarios?'workshopSavedOrdinary':'workshopOrdinary'):(savedScenarios?'workshopSaved':'workshop'));
 async function handle(r){
  if(!(r instanceof Request))return err('INVALID_REQUEST',400);
  const u=new URL(r.url),p=u.pathname;
  if(![actionPath,reviewsPath,'/v1/me/bookmarks','/v1/reports','/v1/workshop/rating','/v1/workshop/bookmark'].includes(p))return fallback(r);
  if(u.origin!==origin||u.hash||u.username||u.password||r.url.length>4096||['cookie','range','transfer-encoding','content-encoding'].some(k=>r.headers.has(k))||r.headers.has('origin')&&r.headers.get('origin')!==origin)return err('INVALID_REQUEST',400);
  // Never silently rate a newly published version from a stale UI.
  if(p==='/v1/workshop/rating'||p==='/v1/workshop/bookmark')return err('VERSION_REQUIRED',409);
  const read=p===reviewsPath||p==='/v1/me/bookmarks',guest=p===reviewsPath,method=read?'GET':'POST';
  if(r.method!==method)return json({error:{code:'METHOD_NOT_ALLOWED'}},405,{Allow:method});
  if(read&&(r.body||r.headers.has('content-type')||r.headers.has('content-length')&&r.headers.get('content-length')!=='0')||!read&&r.url.includes('?'))return err('INVALID_REQUEST',400);
  const header=r.headers.get('authorization');
  if(guest&&header!==null)return err('INVALID_REQUEST',400);
  if(!guest&&!bearer(header))return err('SESSION_INVALID',401);
  let input,limit=24;
  try{
   if(guest)input=reviewQuery(u);
   else if(p==='/v1/me/bookmarks'){const entries=[...u.searchParams];if(entries.length>1||entries.some(([k,v])=>k!=='limit'||!(/^[1-9][0-9]?$/.test(v))||Number(v)>50))throw Error('INVALID_QUERY');for(const part of u.search.slice(1).split('&'))if(part)decodeURIComponent(part.replace(/\+/g,' '));if(entries.length)limit=Number(entries[0][1]);}
   else {const v=await body(r,ordinaryWorkshop&&p===actionPath?WORKSHOP_EDIT_BODY_LIMIT:16384);input=p===actionPath?actionInput(v):reportData(v);if(input.operation!=='editListing'&&Number(r.headers.get('content-length'))>16384)throw Error('INVALID_BODY');}
  }catch(e){return err(e.message==='UNSUPPORTED_MEDIA_TYPE'?'UNSUPPORTED_MEDIA_TYPE':e.message==='INVALID_QUERY'?'INVALID_QUERY':'INVALID_BODY',e.message==='UNSUPPORTED_MEDIA_TYPE'?415:400);}
  try{
   if(guest){
    const value=await bridge.transaction(async tx=>reviewPageProjection(await scalar(tx,'review_page',['uuid','uuid','uuid','integer'],[input.scenarioId,input.versionId,input.afterId,input.limit]),input));
    return r.signal.aborted?err('COMMUNITY_UNAVAILABLE',503):json({schemaVersion:1,scenarioId:input.scenarioId,versionId:input.versionId,...value});
   }
   const token=header.slice(7),snapshot=await sessionAuthority.resolve(token);
   if(!snapshot||r.signal.aborted)return err('SESSION_INVALID',401);
   const c=await sessionAuthority.currentWriteContext(token,snapshot);if(!c||c.accountId!==snapshot.accountId||c.governanceRevision!==snapshot.governanceRevision||r.signal.aborted)return err('SESSION_INVALID',401);
   if(p===actionPath&&input.operation==='savedScenarios'&&!savedScenarios)return err('SAVED_COLLECTION_NOT_ADMITTED',404);
   if(p===actionPath&&['ownListing','editListing'].includes(input.operation)&&!ordinaryWorkshop)return err('OWN_PUBLICATION_NOT_FOUND',404);
   if(p===actionPath&&input.operation==='download'){
    if(!ordinaryWorkshop||!verifyDownload||!await verifyDownload(input,c.accountId,r.signal))return err('INVALID_DOWNLOAD',400);
   }
   let cover=null;
   if(p===actionPath&&input.operation==='editListing'&&input.coverMode==='replace'){
    const bytes=Buffer.from(input.coverBase64,'base64');if(bytes.toString('base64')!==input.coverBase64)return err('INVALID_COVER',400);
    cover=await normalizeWorkshopCover(bytes);if(!cover)return err('INVALID_COVER',400);
   }
   const prefix=contextArgs(c);
   const admin=p===actionPath&&input.operation==='community';
   if(admin&&(!ordinaryWorkshop||!community))return err('COMMUNITY_NOT_ENABLED',404);
   let ran=false;
   const current=async()=>!r.signal.aborted&&await sessionAuthority.isCurrent(token,snapshot)===true&&!r.signal.aborted;
   const mut=p==='/v1/reports'||p===actionPath&&mutation(input);
   let payload=admin?input.payload:null;
   if(admin&&(['badgeManage','badgeBatch','badgeHistory','badgeHolders'].includes(payload.operation)||
     payload.operation==='badgeCatalog'&&payload.manage)){
    // Fail early before decoding. The bridge independently checks the
    // live administrator role, session and MFA in the same transaction.
    if(!c.aal2)return err('COMMUNITY_FORBIDDEN',403);
    if(payload.operation==='badgeManage'&&payload.image!=null&&!validBadgePng(payload.image))return err('COMMUNITY_INVALID',400);
   }
   const runCommunity=async(tx,command)=>{
    const {rows}=await tx.query('SELECT erafield_community_bridge.perform_action('+args(types.concat('jsonb'))+') AS result',prefix.concat(JSON.stringify(command)));
    check(rows.length===1&&exact(rows[0],['result']),'INVALID_WORKSHOP_RESULT');
    return rows[0].result;
   };
   // Never hold database locks during artifact I/O. Only this service can
   // prepare the evidence. The final transaction checks the actor and target
   // again, and records the evidence and ruling together.
   if(admin&&payload.operation==='reviewAppeal'&&payload.outcome==='restore'){
    const target=await community.transaction(tx=>runCommunity(tx,{operation:'prepareRestore',appealId:payload.appealId}));
    if(!await current())return err('SESSION_INVALID',401);
    if(target!==null){
     if(!publicStore||target.actorId!==c.accountId||target.appealId!==payload.appealId)return err('COMMUNITY_REVALIDATION_REQUIRED',409);
     try{
      const evidence=await validateCommunityRestore({store:publicStore,target,reason:payload.reason});
      if(!evidence)return err('COMMUNITY_REVALIDATION_REQUIRED',409);
      payload={...payload,restoreEvidence:evidence};
     }catch{return err('COMMUNITY_REVALIDATION_REQUIRED',409);}
     if(!await current())return err('SESSION_INVALID',401);
    }
   }
   let result;
   try{result=await (admin?community:bridge).transaction(async tx=>{
    let v;
    if(p===actionPath){
     let raw;
     if(admin){
      raw=await runCommunity(tx,payload);
      if(input.payload.operation==='self')check(raw?.accountId===c.accountId,'INVALID_WORKSHOP_RESULT');
     }else if(input.operation==='ownListing')raw=await scalar(tx,'own_listing',types.concat(['uuid','uuid']),prefix.concat([input.scenarioId,input.versionId]));
     else if(input.operation==='editListing'){
      const {coverBase64,...meta}=input;
      raw=await scalar(tx,'edit_listing',types.concat(['jsonb','jsonb','text']),prefix.concat([JSON.stringify(meta),JSON.stringify(cover),createHash('sha256').update(JSON.stringify(input)).digest('hex')]));
     }else{
      const [name,extra,fields]=operations[input.operation];
      raw=await scalar(tx,name,types.concat(extra),prefix.concat(fields.map(k=>input[k])));
     }
     v={schemaVersion:1,operation:input.operation,result:actionProjection(raw,input)};
     if(admin&&payload.operation==='badgeArt')check(validBadgePng(v.result.image),'INVALID_WORKSHOP_RESULT');
    }else if(p==='/v1/reports'){
     const reportId=await scalar(tx,'submit_report',types.concat(['uuid','uuid','uuid','uuid','text','text']),prefix.concat([input.requestId,input.scenarioId,input.versionId,input.flagId,input.category,input.explanation]));
     check(uuid(reportId),'INVALID_WORKSHOP_RESULT');v={schemaVersion:1,reportId};
    }else{
     const {rows}=await tx.query('SELECT '+workshopReadColumns+' FROM erafield_social_bridge.list_bookmarks('+args(types.concat('integer'))+')',prefix.concat(limit));
     v={schemaVersion:1,items:projectCommunityReadRows(rows.map(normalizeWorkshopReadRow),'workshop',limit)};
    }
    if(!await current())throw Object.assign(Error('SESSION_INVALID'),{code:'23514'});ran=true;return v;
   });}catch(e){if(mut&&ran)return err('WRITE_RECONCILIATION_REQUIRED',503);throw e;}
   try{if(!await current())return err(mut?'WRITE_RECONCILIATION_REQUIRED':'SESSION_INVALID',mut?503:401);}catch(e){if(mut)return err('WRITE_RECONCILIATION_REQUIRED',503);throw e;}
   return json(result);
  }catch(e){if(e.code==='23514'&&Object.hasOwn(knownErrors,e.message))return err(e.message,knownErrors[e.message]);
   if(input?.operation==='community'&&e.code==='23514'){
    const code=/CONFLICT_OF_INTEREST/.test(e.message)?'COMMUNITY_FORBIDDEN':
     /^(?:STALE_|.*_STALE$)/.test(e.message)?'COMMUNITY_STALE':
     /(?:ATTEST|VALIDATION|REVALID|EVIDENCE|RESTORE_CHECK)/.test(e.message)?'COMMUNITY_REVALIDATION_REQUIRED':
     /(?:CONFLICT|ALREADY|DUPLICATE)/.test(e.message)?'COMMUNITY_CONFLICT':
     /^(?:INVALID_|MISSING_)/.test(e.message)?'COMMUNITY_INVALID':'COMMUNITY_FORBIDDEN';
    return err(code,knownErrors[code]);
   }
   if(input?.operation==='community'&&e.code==='23505')return err('COMMUNITY_CONFLICT',409);
   return err('COMMUNITY_UNAVAILABLE',503);}
 }
 return Object.freeze({handle,probe:bridge.probe});
}
