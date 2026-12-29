// Public creator profile: exact distributable target, one statement snapshot.
// Only the already-granted catalogue view; no accounts or raw private data.
import {editorialColumns,workshopReadColumns,normalizeWorkshopReadRow} from './postgresCommunityReadRepository.mjs';
import {projectCommunityReadRows} from './communityReadService.mjs';
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const count=v=>{
 if(typeof v!=='string'||!/^(0|[1-9][0-9]*)$/.test(v)||!Number.isSafeInteger(Number(v)))throw Error('INVALID_CREATOR_PROFILE');
 return Number(v);
};
const iso=v=>{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(v))throw Error('INVALID_CREATOR_PROFILE');
 return new Date(v).toISOString();
};
const view='erafield_private.workshop_distributable_catalogue';
const query='WITH target AS (SELECT owner_id,creator_username FROM '+view+' WHERE scenario_id=$1::uuid AND version_id=$2::uuid), '+
 'owner_rows AS MATERIALIZED (SELECT c.* FROM '+view+' c JOIN target t ON t.owner_id=c.owner_id), '+
 'page AS (SELECT '+workshopReadColumns+' FROM owner_rows ORDER BY first_published_at DESC,scenario_id LIMIT 24) '+
 'SELECT t.owner_id AS "creatorId",t.creator_username AS "creatorUsername",'+
 '(SELECT count(*)::text FROM owner_rows) AS "scenarioCount",'+
 '(SELECT coalesce(sum(rating_count),0)::text FROM owner_rows) AS "ratingCount",'+
 '(SELECT coalesce(sum(verified_download_accounts),0)::text FROM owner_rows) AS "scenarioDownloadSignals",'+
 "(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.\"firstPublishedAt\" DESC,p.\"scenarioId\"),'[]'::jsonb) FROM page p) AS items FROM target t";
export function createPublicCreatorReader(db,{ordinaryWorkshop=false}={}){
 const sql=ordinaryWorkshop?query.replace(workshopReadColumns,workshopReadColumns+',description,package_sha256 AS "sha256",media_type AS "mediaType"'):query;
 if(typeof db?.query!=='function')throw Error('INVALID_DATABASE_ADAPTER');
 return async function getCreator(scenarioId,versionId,editorial=false){
  if(!uuid(scenarioId)||!uuid(versionId))throw Error('INVALID_CREATOR_TARGET');
  const {rows}=await db.query(editorial?sql.replace(workshopReadColumns,workshopReadColumns+editorialColumns):sql,[scenarioId,versionId]);
  if(!Array.isArray(rows)||rows.length>1)throw Error('INVALID_CREATOR_PROFILE');
  if(!rows.length)return null;
  const r=rows[0];
  if(!uuid(r.creatorId)||typeof r.creatorUsername!=='string'||r.creatorUsername.length<1||r.creatorUsername.length>24||!Array.isArray(r.items)||r.items.length>24)throw Error('INVALID_CREATOR_PROFILE');
  const scenarioCount=count(r.scenarioCount),ratingCount=count(r.ratingCount),scenarioDownloadSignals=count(r.scenarioDownloadSignals);
  const items=projectCommunityReadRows(r.items.map(x=>{const row=normalizeWorkshopReadRow(x);return {...row,firstPublishedAt:iso(row.firstPublishedAt),updatedAt:iso(row.updatedAt)};}),'workshop',24,editorial);
  const pageRatings=items.reduce((n,x)=>n+x.ratingCount,0),pageSignals=items.reduce((n,x)=>n+x.verifiedDownloadAccounts,0);
  if(!Number.isSafeInteger(pageRatings)||!Number.isSafeInteger(pageSignals)||scenarioCount<1||items.length!==Math.min(scenarioCount,24)||new Set(items.map(x=>x.scenarioId)).size!==items.length||
   items.some(x=>x.creatorId!==r.creatorId||x.creatorUsername!==r.creatorUsername||!uuid(x.scenarioId)||!uuid(x.versionId)||(x.scenarioId===scenarioId&&x.versionId!==versionId))||
   (scenarioCount<=24&&!items.some(x=>x.scenarioId===scenarioId&&x.versionId===versionId))||
   pageRatings>ratingCount||pageSignals>scenarioDownloadSignals||(scenarioCount<=24&&(pageRatings!==ratingCount||pageSignals!==scenarioDownloadSignals)))throw Error('INVALID_CREATOR_PROFILE');
  return {scenarioId,versionId,creatorUsername:r.creatorUsername,scenarioCount,ratingCount,scenarioDownloadSignals,items};
 };
}
