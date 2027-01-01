// First provider-independent HTTP-shaped read service. No network listener,
// authentication, mutation endpoints, downloads or provider credentials.
import {coverProjection} from './workshopLifecycleContract.mjs';
const sorts=new Set(['new','updated','top_rated','trending','most_downloaded']);
const categories=new Set(['historical','alternate-history','fictional','modern-day']);
const classes=new Set(['historical','contemporary','alternate-history','fictional']);
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const slug=v=>v.length>=2&&v.length<=32&&/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v)&&!(/[^a-z0-9-]/.test(v));
const clean=v=>[...v].length<=128&&!/[\x00-\x1f\x7f-\x9f\ufffd]/u.test(v);
const json=(data,status=200,extra={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
const error=(status,code,extra)=>json({error:{code}},status,extra);
const workshopFields=['scenarioId','versionId','creatorId','creatorUsername','ordinal','title','packageBytes','firstPublishedAt','updatedAt','ratingCount','averageRating','weightedRating','verifiedDownloadAccounts','trendingDownloadAccounts','categories','tags'];
const flagFields=['flagId','creatorId','creatorUsername','subjectId','subjectKey','subjectName','subjectKind','title','classification','flagType','governmentKey','validFromYear','validToYear','tags','attribution','sourceReference','licenseReference','assetSha256','imageBytes','mediaType','widthPx','heightPx','publishedAt'];
const fields={
 workshop:workshopFields,featured:[...workshopFields,'featuredSlot','featuredStartsAt','featuredEndsAt'],
 packs:['packId','title','creatorUsername','creatorId','size','cover'],flags:flagFields,discovery:[...flagFields,'context','downloads','votes','score']
};
export function projectCommunityReadRows(rows,kind,limit,editorial=false){
 if(!Array.isArray(rows)||rows.length>limit)throw Error('INVALID_REPOSITORY_RESPONSE');
 return rows.map(row=>{
  if(!row||typeof row!=='object'||!fields[kind].every(k=>Object.hasOwn(row,k)))throw Error('INVALID_REPOSITORY_ROW');
  const projected=Object.fromEntries(fields[kind].map(k=>[k,row[k]]));
  if(editorial){
   if(!['workshop','featured'].includes(kind)||typeof row.isVerified!=='boolean'||typeof row.isFeatured!=='boolean'||
    (kind==='featured'&&!row.isFeatured))throw Error('INVALID_EDITORIAL_ROW');
   projected.isFeatured=row.isFeatured;
   projected.isVerified=row.isVerified;
  }
  if(kind==='packs'){
   const keys=['flagId','widthPx','heightPx','assetSha256','imageBytes'];
   if(!row.cover||!keys.every(k=>Object.hasOwn(row.cover,k)&&['string','number'].includes(typeof row.cover[k])))throw Error('INVALID_REPOSITORY_ROW');
   projected.cover=Object.fromEntries(keys.map(k=>[k,row.cover[k]]));
   return projected;
  }
  if(kind!=='flags'&&kind!=='discovery'&&Object.hasOwn(row,'mediaType')){if(!['application/json','application/zip'].includes(row.mediaType)||typeof row.sha256!=='string'||!/^[a-f0-9]{64}$/.test(row.sha256)||typeof row.description!=='string'||row.description.length>8000)throw Error('INVALID_REPOSITORY_ROW');Object.assign(projected,{description:row.description,sha256:row.sha256,mediaType:row.mediaType});}
  return projected;
 });
}
function params(url,allowed){
 const entries=[...url.searchParams];
 if(entries.length>allowed.length||entries.some(([k,v])=>!allowed.includes(k)||!clean(v))||new Set(entries.map(([k])=>k)).size!==entries.length)throw Error('INVALID_QUERY');
 // Fail closed on malformed percent encodings, including invalid UTF-8.
 for(const piece of url.search.slice(1).split('&'))if(piece)decodeURIComponent(piece.replace(/\+/g,' '));
 return Object.fromEntries(entries);
}
function editorialParams(url,keys){
 const p=params(url,[...keys,'editorial']);
 if(p.editorial!==undefined&&p.editorial!=='1')throw Error('INVALID_QUERY');
 return p;
}
function boundedLimit(v){
 if(v===undefined)return 24;
 if(!/^[1-9][0-9]?$/.test(v)||Number(v)>50)throw Error('INVALID_QUERY');
 return Number(v);
}
export function createCommunityReadService(repository){
 if(!repository||!['searchWorkshop','listFeatured','searchFlags'].every(k=>typeof repository[k]==='function'))throw Error('INVALID_READ_REPOSITORY');
 return async function handle(request){
  if(!(request instanceof Request))return error(400,'INVALID_REQUEST');
  if(request.url.length>4096)return error(414,'REQUEST_TOO_LONG');
  const url=new URL(request.url);
  if(url.pathname==='/v1/workshop'&&url.searchParams.has('revisions')&&typeof repository.getWorkshopRevisions==='function'){
   if(request.method!=='GET')return error(405,'METHOD_NOT_ALLOWED',{Allow:'GET'});
   const ids=url.searchParams.get('revisions').split(',');
   const remaining=new Set(ids);
   if([...url.searchParams].length!==1||ids.length>48||remaining.size!==ids.length||!ids.every(uuid))return error(400,'INVALID_QUERY');
   try{
    const rows=await repository.getWorkshopRevisions(ids);
    if(!Array.isArray(rows)||rows.length>ids.length)throw Error();
    const items=rows.map(({scenarioId,versionId,ordinal,packageBytes,sha256,mediaType})=>{
     if(!remaining.delete(scenarioId)||!uuid(versionId)||!Number.isInteger(ordinal)||ordinal<1||ordinal>2147483647||
        !Number.isInteger(packageBytes)||packageBytes<1||packageBytes>50_000_000||
        typeof sha256!=='string'||!/^[a-f0-9]{64}$/.test(sha256)||!['application/zip','application/json'].includes(mediaType))throw Error();
     return {scenarioId,versionId,ordinal,packageBytes,sha256,mediaType};
    });
    return json({schemaVersion:1,items});
   }catch{return error(503,'COMMUNITY_UNAVAILABLE');}
  }
  if(url.pathname==='/v1/workshop/covers'&&typeof repository.getCovers==='function'){
   if(request.method!=='GET')return error(405,'METHOD_NOT_ALLOWED',{Allow:'GET'});
   let targets;try{const entries=[...url.searchParams];if(entries.length!==1||entries[0][0]!=='targets')throw Error();const raw=entries[0][1].split(',');if(raw.length>8||new Set(raw).size!==raw.length)throw Error();targets=raw.map(x=>{const [scenarioId,versionId,...rest]=x.split('.');if(rest.length||!uuid(scenarioId)||!uuid(versionId))throw Error();return {scenarioId,versionId};});}catch{return error(400,'INVALID_QUERY');}
   try{const rows=await repository.getCovers(targets);if(!Array.isArray(rows)||rows.length>targets.length)throw Error();const keys=new Set();for(const row of rows){const key=row.scenarioId+'.'+row.versionId;if(keys.has(key)||!targets.some(t=>t.scenarioId===row.scenarioId&&t.versionId===row.versionId)||!coverProjection(row.cover))throw Error();keys.add(key);}return json({schemaVersion:1,items:rows.map(x=>({scenarioId:x.scenarioId,versionId:x.versionId,cover:x.cover}))});}catch{return error(503,'COMMUNITY_UNAVAILABLE');}
  }
  if(url.pathname==='/v1/workshop/cover'&&typeof repository.getCover==='function'){
   if(request.method!=='GET')return error(405,'METHOD_NOT_ALLOWED',{Allow:'GET'});
   let p;try{p=params(url,['scenarioId','versionId']);if(!uuid(p.scenarioId)||!uuid(p.versionId))throw Error('INVALID_QUERY');}catch{return error(400,'INVALID_QUERY');}
   try{const row=await repository.getCover(p.scenarioId,p.versionId);if(!row)return error(404,'SCENARIO_VERSION_NOT_PUBLIC');if(!coverProjection(row.cover))throw Error('INVALID_COVER');return json({schemaVersion:1,...p,cover:row.cover});}catch{return error(503,'COMMUNITY_UNAVAILABLE');}
  }
  if(url.pathname==='/v1/workshop/creator'&&typeof repository.getCreator==='function'){
   if(request.method!=='GET')return error(405,'METHOD_NOT_ALLOWED',{Allow:'GET'});
   let p;try{p=editorialParams(url,['scenarioId','versionId']);if(!uuid(p.scenarioId)||!uuid(p.versionId))throw Error('INVALID_QUERY');}catch{return error(400,'INVALID_QUERY');}
   try{const profile=await repository.getCreator(p.scenarioId,p.versionId,...(p.editorial?[true]:[]));if(profile===null)return error(404,'SCENARIO_VERSION_NOT_PUBLIC');if(profile.scenarioId!==p.scenarioId||profile.versionId!==p.versionId)throw Error('INVALID_CREATOR_PROFILE');return json({schemaVersion:1,scenarioId:profile.scenarioId,versionId:profile.versionId,creatorUsername:profile.creatorUsername,scenarioCount:profile.scenarioCount,ratingCount:profile.ratingCount,scenarioDownloadSignals:profile.scenarioDownloadSignals,items:projectCommunityReadRows(profile.items,'workshop',24,p.editorial==='1')});}catch{return error(503,'COMMUNITY_UNAVAILABLE');}
  }
  const routes={'/v1/workshop':'workshop','/v1/workshop/featured':'featured','/v1/flags':'flags'};
  const kind=Object.hasOwn(routes,url.pathname)?routes[url.pathname]:null;
  if(!kind)return error(404,'NOT_FOUND');
  if(request.method!=='GET')return error(405,'METHOD_NOT_ALLOWED',{Allow:'GET'});
  let p,limit,call,projection=kind;
  try{
   if(kind==='workshop'){
    p=editorialParams(url,['sort','q','category','tag','limit']);limit=boundedLimit(p.limit);
    if((p.sort!==undefined&&!sorts.has(p.sort))||(p.category!==undefined&&!categories.has(p.category))||(p.tag!==undefined&&!slug(p.tag)))throw Error('INVALID_QUERY');
    call=()=>repository.searchWorkshop(p.sort??'new',p.q??'',p.category??null,p.tag??null,limit,...(p.editorial? [true]:[]));
   }else if(kind==='featured'){
    p=editorialParams(url,[]);limit=5;call=()=>p.editorial?repository.listFeatured(true):repository.listFeatured();
   }else if(url.searchParams.get('v')==='2'){
    p=params(url,['v','page','q','country','ideology','type','classification','government','year','tag','sort','limit','packs','pack','creator']);
    limit=boundedLimit(p.limit);
    if(limit!==12||!/^(0|[1-9]\d{0,3})$/.test(p.page)||
     (p.classification&&!classes.has(p.classification))||(p.year&&!/^[1-9]\d{0,3}$/.test(p.year))||
     ['tag','type','government','ideology'].some(k=>p[k]&&!slug(p[k]))||
     (p.sort&&!['new','popular','rating','downloads'].includes(p.sort)))throw Error('INVALID_QUERY');
    if(p.creator!==undefined&&!/^[a-zA-Z0-9][a-zA-Z0-9_]{1,22}[a-zA-Z0-9]$/.test(p.creator)||p.pack!==undefined&&!uuid(p.pack)||
       p.packs!==undefined&&(p.packs!=='1'||Object.keys(p).some(k=>!['v','limit','page','packs','q'].includes(k))))throw Error('INVALID_QUERY');
    projection=p.packs?'packs':'discovery';
    call=()=>repository.searchFlags(p.q??'',null,p.classification||null,limit,p);
   }else{
    p=params(url,['q','subject','classification','limit']);limit=boundedLimit(p.limit);
    if((p.subject!==undefined&&!uuid(p.subject))||(p.classification!==undefined&&!classes.has(p.classification)))throw Error('INVALID_QUERY');
    call=()=>repository.searchFlags(p.q??'',p.subject??null,p.classification??null,limit);
   }
  }catch{return error(400,'INVALID_QUERY');}
  try{return json({schemaVersion:1,items:projectCommunityReadRows(await call(),projection,limit,p?.editorial==='1')});}
  catch{return error(503,'COMMUNITY_UNAVAILABLE');} // never leak SQL/internal errors
 };
}
