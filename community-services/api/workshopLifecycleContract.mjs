// Exact Workshop lifecycle vocabulary. No actor, policy receipt, object key,
// source path, provider ID or authorization claim is accepted from a caller.
import {exact,uuid,size,check} from './contentWriterContracts.mjs';
import {ordinaryListingDetails} from './ordinaryWorkshopContracts.mjs';
export const WORKSHOP_EDIT_BODY_LIMIT=128000;
export const actionPath='/v1/workshop/actions',reviewsPath='/v1/workshop/reviews';
const nullableId=v=>v===null||uuid(v);
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const rev=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
const clean=(v,max,multiline=false)=>typeof v==='string'&&[...v].length>=1&&[...v].length<=max&&v.trim().length>0&&!/[\x00-\x09\x0b-\x1f\x7f-\x9f\ud800-\udfff\ufffd\u202a-\u202e\u2066-\u2069]/u.test(v)&&(multiline||!v.includes('\n'));
const title=v=>clean(v,512);
const username=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_]{1,22}[A-Za-z0-9]$/.test(v);
const time=v=>typeof v==='string'&&v.length<=64&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v));
const rating=v=>int(v,1,5);
const page=v=>int(v,1,25);
const target=v=>uuid(v.scenarioId)&&uuid(v.versionId);
const base64=v=>typeof v==='string'&&v.length>=4&&v.length<=85336&&v.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(v);
export const coverProjection=v=>v===null||exact(v,['mediaType','sha256','width','height','base64'])&&v.mediaType==='image/jpeg'&&typeof v.sha256==='string'&&/^[a-f0-9]{64}$/.test(v.sha256)&&int(v.width,1,640)&&int(v.height,1,480)&&base64(v.base64);

// The operation is nested to keep existing Workshop actions and request
// identities unambiguous. Neither account authority nor attestations travel
// in a client command. Staff and player operations share no role cache.
const communityWrites=new Set(['report','appeal','decide','direct','reviewAppeal','selectBadges','badge','badgeManage','badgeBatch','govern','sanctionAppeal','sanctionReview','feature','unfeature','verify','unverify']);
const indicatorFields=['accountIds','scenarioIds','flagIds','packIds','revisionIds'];
const builtInBadge=v=>v==='closed_beta_tester'||v==='developer'||v==='verified_designer';
const cosmeticBadge=v=>builtInBadge(v)||typeof v==='string'&&/^custom_[0-9a-f]{32}$/.test(v);
const badgeList=(v,catalog)=>Array.isArray(v)&&v.length<=(catalog?32:3)&&new Set(v).size===v.length&&Array.from(v).every(catalog?cosmeticBadge:builtInBadge);
const badgeDetails=v=>clean(v.name,40)&&[...v.name.trim()].length>=3&&(v.description===''||clean(v.description,240))&&
 typeof v.color==='string'&&/^#[a-f0-9]{6}$/.test(v.color)&&int(v.priority,0,999);
// PNG signature and 64x64 IHDR. The service additionally verifies the
// chunks, CRCs, decompressed pixel data and canonical base64 encoding.
const badgeImage=v=>typeof v==='string'&&v.length>=76&&v.length<=12288&&v.startsWith('iVBORw0KGgoAAAANSUhEUgAAAEAAAABA')&&base64(v);
const oneOf=(v,...a)=>a.includes(v);
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const only=(v,keys)=>object(v)&&Object.keys(v).every(k=>keys.includes(k));
function communityTarget(v){
 if(!object(v))return false;
 const ids={scenario:['scenarioId','versionId'],flag:['flagId'],pack:['packId'],review:['scenarioId','versionId','revisionId']};
 return Object.hasOwn(ids,v.kind)&&exact(v,['kind',...ids[v.kind]])&&ids[v.kind].every(k=>uuid(v[k]));
}
function communityCommand(v){
 if(!object(v)||typeof v.operation!=='string')return false;
 const write=communityWrites.has(v.operation);
 if(write&&!uuid(v.requestId))return false;
 const keys=(...fields)=>exact(v,['operation',...(write?['requestId']:[]),...fields]);
 const catalogKeys=(...fields)=>keys(...fields)||v.badgeCatalog===true&&keys(...fields,'badgeCatalog');
 const reason=clean(v.reason,1000);
 switch(v.operation){
 case 'receipt':return keys('originalId')&&uuid(v.originalId);
 case 'self':return catalogKeys()||catalogKeys('staffSetup')&&v.staffSetup===true;
 case 'audit':return catalogKeys();
 case 'sanctionQueue':return keys();
 case 'badgeCatalog':return keys('manage')&&typeof v.manage==='boolean';
 case 'badgeArt':return keys('artId')&&uuid(v.artId);
 case 'badgeHistory':return keys('badge','afterId')&&cosmeticBadge(v.badge)&&nullableId(v.afterId);
 case 'badgeManage':{
  const create=v.action==='create',details=create||v.action==='edit';
  return keys('action','badge','revision','reason',...(details?['name','description','color','priority','image']:[]))&&
   clean(v.reason,500)&&(create?v.badge===null&&v.revision==='0':cosmeticBadge(v.badge)&&rev(v.revision))&&
   (details?badgeDetails(v)&&(v.image===null?!create:badgeImage(v.image)):
    oneOf(v.action,'retire','restore')||v.action==='delete'&&!builtInBadge(v.badge));
 }
 case 'badgeBatch':return keys('action','badge','revision','reason','accountIds')&&cosmeticBadge(v.badge)&&rev(v.revision)&&
  oneOf(v.action,'award','revoke')&&clean(v.reason,500)&&Array.isArray(v.accountIds)&&int(v.accountIds.length,1,25)&&
  Array.from(v.accountIds).every(uuid)&&new Set(v.accountIds).size===v.accountIds.length;
 case 'directory':case 'badgeHolders':
  if(typeof v.query!=='string')return false;
  if(v.operation==='directory'?!catalogKeys('query','after'):!keys('badge','query','after')||!cosmeticBadge(v.badge))return false;
  if(uuid(v.query))return v.after===null;
  return /^[A-Za-z0-9_]{0,24}$/.test(v.query)&&(v.after===null||
   username(v.after)&&v.after===v.after.toLowerCase()&&v.after.includes(v.query.toLowerCase()));
 case 'queue':case 'appeals':case 'notices':return keys()||keys('afterId')&&nullableId(v.afterId);
 case 'indicators':return indicatorFields.some(k=>catalogKeys(k)&&Array.isArray(v[k])&&int(v[k].length,1,100)&&v[k].every(uuid)&&new Set(v[k]).size===v[k].length);
 case 'editorial':return keys('target')&&communityTarget(v.target)&&v.target.kind==='scenario';
 case 'feature':case 'unfeature':case 'verify':case 'unverify':
  return keys('target','reason','expectedId')&&communityTarget(v.target)&&v.target.kind==='scenario'&&reason&&
   (oneOf(v.operation,'feature','verify')?v.expectedId===null:uuid(v.expectedId));
 case 'report':return keys('target','category','explanation')&&communityTarget(v.target)&&clean(v.explanation,1000)&&
  (v.target.kind==='review'?oneOf(v.category,'harassment','spam','content','other'):oneOf(v.category,'rights','metadata','content','other'));
 case 'direct':return keys('target','rule','reason')&&communityTarget(v.target)&&clean(v.rule,80)&&reason;
 case 'decide':return keys('reportId','outcome','rule','reason')&&uuid(v.reportId)&&oneOf(v.outcome,'dismiss','remove')&&clean(v.rule,80)&&reason;
 case 'appeal':return keys('decisionId','explanation')&&uuid(v.decisionId)&&clean(v.explanation,1000);
 case 'reviewAppeal':case 'sanctionReview':return keys('appealId','outcome','reason')&&uuid(v.appealId)&&reason&&oneOf(v.outcome,'uphold',v.operation==='reviewAppeal'?'restore':'reverse');
 case 'account':return catalogKeys('accountId')&&uuid(v.accountId);
 case 'govern':return keys('accountId','revision','action','reason',...(v.action==='restrict_publishing'?['days']:[]))&&uuid(v.accountId)&&rev(v.revision)&&reason&&
  (v.action==='restrict_publishing'?int(v.days,1,30):oneOf(v.action,'appoint_moderator','revoke_moderator','lift_publishing','ban'));
 case 'sanctionAppeal':return keys('eventId','revision','reason')&&uuid(v.eventId)&&rev(v.revision)&&reason;
 case 'badge':return keys('accountId','revision','badge','action','reason')&&uuid(v.accountId)&&rev(v.revision)&&reason&&cosmeticBadge(v.badge)&&oneOf(v.action,'award','revoke');
 case 'selectBadges':return catalogKeys('revision','badges')&&rev(v.revision)&&badgeList(v.badges,v.badgeCatalog===true);
 default:return false;
 }
}
const nullableTime=v=>v===null||time(v);
const staffRole=r=>r===null||oneOf(r,'moderator','administrator');
// The cursor is the last returned canonical username. Keep the directory
// projection independent of account details, notices and write revisions.
function directoryReply(v,p){
 if(!exact(v,['items','next'])||!Array.isArray(v.items)||v.items.length>25)return false;
 let previous=p.after??'';
 const term=p.query.toLowerCase(),byId=uuid(term),seen=new Set();
 for(const row of v.items){
  if(p.operation==='badgeHolders'){
   if(!exact(row,['accountId','username','status'])||!oneOf(row.status,'active','banned'))return false;
  }else if(!exact(row,['accountId','username','role','status','until','badges'])||
    !oneOf(row.role,'player','moderator','administrator')||!oneOf(row.status,'active','banned')||
    !nullableTime(row.until)||!badgeList(row.badges,p.badgeCatalog===true))return false;
  if(!uuid(row.accountId)||seen.has(row.accountId)||!username(row.username))return false;
  const key=row.username.toLowerCase();
  if(key<=previous||(byId?row.accountId!==term:!key.includes(term)))return false;
  previous=key;
  seen.add(row.accountId);
 }
 return v.next===null||v.items.length===25&&v.next===previous;
}
function catalogReply(v,manage){
 if(!exact(v,['revision','items'])||!rev(v.revision)||!Array.isArray(v.items)||v.items.length>32)return false;
 const fields=['key','name','description','color','priority','retired','artId','revision',...(manage?['holders']:[])];
 return Array.from(v.items).every(x=>exact(x,fields)&&cosmeticBadge(x.key)&&badgeDetails(x)&&
  typeof x.retired==='boolean'&&rev(x.revision)&&(x.artId===null?builtInBadge(x.key):uuid(x.artId))&&
  (!manage||int(x.holders,0,Number.MAX_SAFE_INTEGER)))&&new Set(v.items.map(x=>x.key)).size===v.items.length;
}
function badgeHistoryReply(v,afterId){
 if(!exact(v,['items','next'])||!Array.isArray(v.items)||v.items.length>25)return false;
 return Array.from(v.items).every(x=>exact(x,['eventId','action','actorId','actorUsername','accountId','username','reason','createdAt'])&&
  uuid(x.eventId)&&x.eventId!==afterId&&uuid(x.actorId)&&(x.actorUsername===null||username(x.actorUsername))&&
  (oneOf(x.action,'award','revoke')?uuid(x.accountId)&&(x.username===null||username(x.username)):
   oneOf(x.action,'create','edit','retire','restore','delete')&&x.accountId===null&&x.username===null)&&
  clean(x.reason,1000)&&time(x.createdAt))&&new Set(v.items.map(x=>x.eventId)).size===v.items.length&&
  (v.next===null||v.items.length===25&&v.next===v.items.at(-1).eventId);
}
function auditEntry(x,catalog){
 const fields=['actorId','operation','requestId','createdAt','targetId','reason'];
 if(catalog)fields.push('actorUsername','subjectName','detailAction');
 if(!exact(x,fields)||!uuid(x.actorId)||!uuid(x.requestId)||!nullableId(x.targetId)||!time(x.createdAt)||!clean(x.reason,1000))return false;
 const legacy=oneOf(x.operation,'decide','direct','govern','badge','sanctionReview','reviewAppeal','feature','unfeature','verify','unverify');
 if(!catalog)return legacy;
 return (legacy||oneOf(x.operation,'badgeManage','badgeBatch'))&&(x.actorUsername===null||username(x.actorUsername))&&
  (x.subjectName===null||clean(x.subjectName,160))&&oneOf(x.detailAction,null,'award','revoke','create','edit','retire','restore','delete',
   'dismiss','remove','ban','restrict_publishing','lift_publishing','appoint_moderator','revoke_moderator','uphold','reverse','feature','unfeature','verify','unverify');
}
function communityReply(v,p){
 if(!object(v))return false;
 const op=p.operation;
 if(communityWrites.has(op)){
  if(op==='reviewAppeal')return exact(v,['appealId','outcome'])&&v.appealId===p.appealId&&v.outcome===p.outcome;
  const key=op==='report'?'reportId':op==='appeal'?'appealId':oneOf(op,'direct','decide')?'decisionId':'eventId';
  return exact(v,[key])&&uuid(v[key]);
 }
 const list=(items,fn)=>Array.isArray(items)&&items.length<=100&&items.every(fn);
 const catalog=p.badgeCatalog===true;
 switch(op){
 case 'badgeCatalog':return catalogReply(v,p.manage);
 case 'badgeArt':return exact(v,['image'])&&badgeImage(v.image);
 case 'badgeHistory':return badgeHistoryReply(v,p.afterId);
 case 'editorial':return exact(v,['featuredId','featuredUntil','verifiedId'])&&nullableId(v.featuredId)&&
  nullableId(v.verifiedId)&&nullableTime(v.featuredUntil)&&(v.featuredId===null)===(v.featuredUntil===null);
 case 'receipt':return exact(v,['recorded'])&&typeof v.recorded==='boolean';
 case 'account':return exact(v,['accountId','username','role','status','revision','until','badgeRevision','badges'])&&v.accountId===p.accountId&&username(v.username)&&
  oneOf(v.role,'player','moderator','administrator')&&oneOf(v.status,'active','disabled','banned')&&rev(v.revision)&&rev(v.badgeRevision)&&nullableTime(v.until)&&badgeList(v.badges,catalog);
 case 'directory':case 'badgeHolders':return directoryReply(v,p);
 case 'self':return exact(v,['accountId','role','badges','displayed','badgeRevision','notices','sanctions',...(Object.hasOwn(v,'staffSetup')?['staffSetup']:[]),...(catalog?['catalogRevision']:[])])&&
  (!catalog||rev(v.catalogRevision))&&
  (!Object.hasOwn(v,'staffSetup')||p.staffSetup===true&&typeof v.staffSetup==='boolean'&&(!v.staffSetup||v.role===null))&&
  uuid(v.accountId)&&staffRole(v.role)&&badgeList(v.badges,catalog)&&badgeList(v.displayed,catalog)&&v.displayed.every(b=>v.badges.includes(b))&&rev(v.badgeRevision)&&
  list(v.notices,x=>exact(x,['eventId','action','reason','recordedAt','until'])&&uuid(x.eventId)&&clean(x.action,64)&&clean(x.reason,1000)&&nullableTime(x.until)&&time(x.recordedAt))&&
  list(v.sanctions,x=>exact(x,['eventId','revision','action','reason','until','current','appealId','outcome','reviewReason'])&&uuid(x.eventId)&&rev(x.revision)&&clean(x.reason,1000)&&clean(x.action,64)&&nullableTime(x.until)&&typeof x.current==='boolean'&&nullableId(x.appealId)&&oneOf(x.outcome,null,'uphold','reverse')&&(x.reviewReason===null||clean(x.reviewReason,1000)));
 case 'indicators':{
  const field=indicatorFields.find(k=>Object.hasOwn(p,k)),key=field.slice(0,-1);
  return exact(v,['items'])&&list(v.items,x=>exact(x,[key,'staffRole','displayed'])&&p[field].includes(x[key])&&staffRole(x.staffRole)&&badgeList(x.displayed,catalog))&&new Set(v.items.map(x=>x[key])).size===v.items.length;
 }
 case 'audit':return exact(v,['items'])&&list(v.items,x=>auditEntry(x,catalog));
 case 'sanctionQueue':return exact(v,['items'])&&list(v.items,x=>exact(x,['appealId','accountId','action','reason','explanation','until'])&&uuid(x.appealId)&&uuid(x.accountId)&&clean(x.action,64)&&clean(x.reason,1000)&&clean(x.explanation,2000)&&nullableTime(x.until));
 case 'queue':case 'appeals':case 'notices':return exact(v,['items','nextId'])&&nullableId(v.nextId)&&list(v.items,x=>{
  if(!object(x)||!time(x.createdAt))return false;
  if(op==='queue'){
   if(!exact(x,['reportId','target','category','explanation','createdAt'])||!uuid(x.reportId)||!clean(x.category,64)||!clean(x.explanation,1000))return false;
  }else{
   if(!only(x,['decisionId','appealId','target','explanation','createdAt','rule','reason','outcome','reviewReason','direct'])||
    !uuid(x.decisionId)||!clean(x.rule,80)||!clean(x.reason,1000)||typeof x.direct!=='boolean')return false;
   if(op==='appeals'||Object.hasOwn(x,'appealId')||Object.hasOwn(x,'explanation')){
    if(!uuid(x.appealId)||!clean(x.explanation,2000))return false;
   }
   if((Object.hasOwn(x,'outcome')||Object.hasOwn(x,'reviewReason'))&&
    (!uuid(x.appealId)||!oneOf(x.outcome,'uphold','restore')||!clean(x.reviewReason,1000)))return false;
  }
  if(!object(x.target))return false;
  const {title,preview,version,...ids}=x.target;
  return communityTarget(ids)&&clean(title,512,true)&&(preview==null||typeof preview==='string'&&preview.length<=4096)&&(version==null||int(version,1,2147483647));
 });
 default:return false;
 }
}

const fields=Object.freeze({
 community:['payload'],
 ownListing:['scenarioId','versionId'],
 editListing:['requestId','scenarioId','versionId','visibilityRevision','metadataRevision','title','description','categories','tags','coverMode','coverBase64','rightsAcknowledged'],
 state:['scenarioId','versionId'],
 rate:['scenarioId','versionId','stars'],
 download:['scenarioId','versionId','requestId','proof'],
 bookmark:['scenarioId','versionId','enabled'],
 removeBookmark:['scenarioId'],
 ownReview:['scenarioId'],
 writeReview:['requestId','scenarioId','versionId','expectedRevisionId','body'],
 reportReview:['requestId','scenarioId','versionId','revisionId','category','explanation'],
 savedScenarios:['afterId','limit'],
 ownPublications:['afterId','limit'],
 ownVersions:['scenarioId','beforeOrdinal','limit'],
 withdraw:['requestId','scenarioId','versionId','visibilityRevision']
});
export function actionInput(v){
 check(v&&Object.hasOwn(fields,v.operation)&&exact(v,['operation',...fields[v.operation]]),'INVALID_BODY');
 let ok=false;
 switch(v.operation){
 case 'community':ok=communityCommand(v.payload);break;
 case 'ownListing':case 'state':ok=target(v);break;
 case 'rate':ok=target(v)&&rating(v.stars);break;
 case 'download':ok=target(v)&&uuid(v.requestId)&&typeof v.proof==='string'&&v.proof.length===64&&/^[a-f0-9]+$/.test(v.proof);break;
 case 'bookmark':ok=target(v)&&typeof v.enabled==='boolean';break;
 case 'removeBookmark':case 'ownReview':ok=uuid(v.scenarioId);break;
 case 'writeReview':ok=target(v)&&uuid(v.requestId)&&nullableId(v.expectedRevisionId)&&(v.body===null?v.expectedRevisionId!==null:clean(v.body,2000,true));break;
 case 'reportReview':ok=target(v)&&uuid(v.requestId)&&uuid(v.revisionId)&&['harassment','spam','content','other'].includes(v.category)&&clean(v.explanation,1000);break;
 case 'savedScenarios':case 'ownPublications':ok=nullableId(v.afterId)&&page(v.limit);break;
 case 'ownVersions':ok=uuid(v.scenarioId)&&(v.beforeOrdinal===null||int(v.beforeOrdinal,2,2147483647))&&page(v.limit);break;
 case 'editListing':ok=target(v)&&uuid(v.requestId)&&rev(v.visibilityRevision)&&rev(v.metadataRevision)&&BigInt(v.metadataRevision)<9223372036854775807n&&ordinaryListingDetails(v)&&['keep','remove','replace'].includes(v.coverMode)&&v.rightsAcknowledged===true&&(v.coverMode==='replace'?base64(v.coverBase64):v.coverBase64===null);break;
 case 'withdraw':ok=target(v)&&uuid(v.requestId)&&rev(v.visibilityRevision)&&BigInt(v.visibilityRevision)<9223372036854775807n;break;
 }
 check(ok,'INVALID_BODY');if(v.operation==='editListing')return Object.freeze({...Object.fromEntries(['operation',...fields.editListing].map(k=>[k,v[k]])),categories:Object.freeze([...v.categories].sort()),tags:Object.freeze([...v.tags].sort())});return Object.freeze({...v});
}
export function reviewQuery(u){
 const entries=[...u.searchParams];check(entries.length>=2&&entries.length<=4&&new Set(entries.map(([k])=>k)).size===entries.length&&entries.every(([k])=>['scenarioId','versionId','afterId','limit'].includes(k)),'INVALID_QUERY');
 for(const part of u.search.slice(1).split('&')){check(part.includes('='),'INVALID_QUERY');try{decodeURIComponent(part.replace(/\+/g,' '));}catch{throw Error('INVALID_QUERY');}}
 const p=Object.fromEntries(entries),v={scenarioId:p.scenarioId,versionId:p.versionId,afterId:p.afterId??null,limit:p.limit===undefined?24:Number(p.limit)};
 check(target(v)&&nullableId(v.afterId)&&page(v.limit)&&(p.limit===undefined||/^[1-9][0-9]?$/.test(p.limit)),'INVALID_QUERY');return Object.freeze(v);
}
const invalid='INVALID_WORKSHOP_RESULT';
const metrics=v=>exact(v,['ratingCount','averageRating','verifiedDownloadAccounts'])&&int(v.ratingCount,0,Number.MAX_SAFE_INTEGER)&&int(v.verifiedDownloadAccounts,0,Number.MAX_SAFE_INTEGER)&&(v.ratingCount===0?v.averageRating===null:typeof v.averageRating==='number'&&Number.isFinite(v.averageRating)&&v.averageRating>=1&&v.averageRating<=5);
function state(v,input){
 check(exact(v,['scenarioId','versionId','ownRating','bookmarked','canRate','metrics'])&&v.scenarioId===input.scenarioId&&v.versionId===input.versionId&&(v.ownRating===null||rating(v.ownRating))&&typeof v.bookmarked==='boolean'&&typeof v.canRate==='boolean'&&(v.canRate||v.ownRating===null)&&metrics(v.metrics),'INVALID_WORKSHOP_RESULT');
 if(input.operation==='rate')check(v.canRate&&v.ownRating===input.stars,invalid);
 if(input.operation==='bookmark')check(v.bookmarked===input.enabled,invalid);
 return v;
}
function paginated(rows,limit,key,valid){
 check(Array.isArray(rows)&&rows.length<=limit+1&&rows.every(valid)&&new Set(rows.map(r=>r[key])).size===rows.length,invalid);
 const items=rows.slice(0,limit);return {items,next:rows.length>limit?items.at(-1)[key]:null};
}
export function reviewPageProjection(rows,input){
 return paginated(rows,input.limit,'revisionId',v=>exact(v,['revisionId','reviewedVersionId','reviewedVersionOrdinal','authorUsername','body','createdAt'])&&uuid(v.revisionId)&&uuid(v.reviewedVersionId)&&int(v.reviewedVersionOrdinal,1,2147483647)&&username(v.authorUsername)&&clean(v.body,2000,true)&&time(v.createdAt));
}
// UUID byte order agrees with PostgreSQL uuid ordering for canonical lowercase IDs.
export function savedScenarioPage(rows,input){
 const keys=['scenarioId','availability','versionId','ordinal','title','creatorUsername','packageBytes'];
 let previous=input.afterId;
 return paginated(rows,input.limit,'scenarioId',x=>{
  const valid=exact(x,keys)&&uuid(x.scenarioId)&&(previous===null||x.scenarioId>previous)&&
   (x.availability==='available'?uuid(x.versionId)&&int(x.ordinal,1,2147483647)&&title(x.title)&&username(x.creatorUsername)&&size(x.packageBytes):x.availability==='unavailable'&&keys.slice(2).every(k=>x[k]===null));
  if(valid)previous=x.scenarioId;return valid;
 });
}
export function actionProjection(v,input){
 switch(input.operation){
 case 'community':check(communityReply(v,input.payload),invalid);return v;
 case 'state':case 'rate':case 'bookmark':return state(v,input);
 case 'download':check(v===true,invalid);return true;
 case 'removeBookmark':check(v===false,invalid);return {enabled:false};
 case 'ownReview':check(v===null||exact(v,['revisionId','reviewedVersionId','body','moderationHeld'])&&uuid(v.revisionId)&&uuid(v.reviewedVersionId)&&(v.body===null||clean(v.body,2000,true))&&typeof v.moderationHeld==='boolean',invalid);return {review:v};
 case 'writeReview':check(v===input.requestId,invalid);return {revisionId:v};
 case 'reportReview':check(uuid(v),invalid);return {reportId:v};
 case 'savedScenarios':return savedScenarioPage(v,input);
 case 'ownPublications':return paginated(v,input.limit,'scenarioId',x=>exact(x,['scenarioId','versionId','title','ordinal','visibility','visibilityRevision','distributable'])&&uuid(x.scenarioId)&&uuid(x.versionId)&&title(x.title)&&int(x.ordinal,1,2147483647)&&['published','unlisted','withdrawn'].includes(x.visibility)&&rev(x.visibilityRevision)&&typeof x.distributable==='boolean'&&(!x.distributable||x.visibility==='published'));
 case 'ownVersions':return paginated(v,input.limit,'ordinal',x=>exact(x,['versionId','ordinal','title','bytes','publishedAt','current'])&&uuid(x.versionId)&&int(x.ordinal,1,2147483647)&&title(x.title)&&size(x.bytes)&&time(x.publishedAt)&&typeof x.current==='boolean');
 case 'ownListing':check(exact(v,['scenarioId','versionId','visibilityRevision','metadataRevision','title','description','categories','tags','cover'])&&v.scenarioId===input.scenarioId&&v.versionId===input.versionId&&rev(v.visibilityRevision)&&rev(v.metadataRevision)&&ordinaryListingDetails(v)&&coverProjection(v.cover),invalid);return v;
 case 'editListing':check(exact(v,['requestId','scenarioId','versionId','metadataRevision'])&&v.requestId===input.requestId&&v.scenarioId===input.scenarioId&&v.versionId===input.versionId&&rev(v.metadataRevision)&&BigInt(v.metadataRevision)===BigInt(input.metadataRevision)+1n,invalid);return v;
 case 'withdraw':check(exact(v,['requestId','scenarioId','versionId','visibility','visibilityRevision'])&&v.requestId===input.requestId&&v.scenarioId===input.scenarioId&&v.versionId===input.versionId&&v.visibility==='withdrawn'&&rev(v.visibilityRevision)&&BigInt(v.visibilityRevision)===BigInt(input.visibilityRevision)+1n,invalid);return v;
 default:throw Error(invalid);
 }
}
export const mutation=v=>v.operation==='community'?communityWrites.has(v.payload.operation):['download','rate','bookmark','removeBookmark','writeReview','reportReview','withdraw','editListing'].includes(v.operation);
export const knownErrors=Object.freeze({
 // Older deployments reject optional self hints during input validation.
 INVALID_BODY:400,
 COMMUNITY_NOT_ENABLED:404,COMMUNITY_FORBIDDEN:403,COMMUNITY_INVALID:400,COMMUNITY_STALE:409,COMMUNITY_CONFLICT:409,COMMUNITY_REVALIDATION_REQUIRED:409,RECOVERY_REAUTH_REQUIRED:403,
 SELF_DOWNLOAD_SIGNAL_DENIED:403,INVALID_DOWNLOAD:400,SESSION_INVALID:401,SAVED_COLLECTION_NOT_ADMITTED:404,SELF_RATING_DENIED:403,SELF_REVIEW_DENIED:403,SELF_REPORT_DENIED:403,REVIEW_MODERATION_HOLD:403,
 SCENARIO_VERSION_NOT_PUBLIC:404,SCENARIO_NOT_PUBLIC:404,REVIEW_VERSION_UNAVAILABLE:404,REVIEW_NOT_PUBLIC:404,OWN_PUBLICATION_NOT_FOUND:404,REPORT_TARGET_NOT_PUBLIC:404,
 STALE_PUBLICATION_POINTER:409,STALE_REVIEW_HEAD:409,IDEMPOTENCY_CONFLICT:409,REVIEW_ALREADY_REPORTED:409,
 REVIEW_RATE_LIMIT:429,REPORT_RATE_LIMIT:429,INVALID_CATALOGUE_QUERY:400,INVALID_REVIEW_REQUEST:400,INVALID_REVIEW_WITHDRAWAL:400,INVALID_REVIEW_BODY:400,INVALID_WITHDRAWAL:400,INVALID_RATING:400,INVALID_BOOKMARK_STATE:400,INVALID_REPORT_TARGET:400,INVALID_CONTENT_METADATA:400,INVALID_COVER:400
});
