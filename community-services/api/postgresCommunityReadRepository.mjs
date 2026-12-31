// Parameterized fixed SQL. Only public projections; no caller SQL or keys.
// db is a trusted adapter exposing query(sql, params) -> {rows}; PGlite for QA.
const workshop=`scenario_id AS "scenarioId",version_id AS "versionId",owner_id AS "creatorId",
 creator_username AS "creatorUsername",ordinal,title,package_bytes AS "packageBytes",
 first_published_at AS "firstPublishedAt",updated_at AS "updatedAt",
 rating_count::text AS "ratingCount",average_rating::text AS "averageRating",weighted_rating::text AS "weightedRating",
 verified_download_accounts::text AS "verifiedDownloadAccounts",trending_download_accounts::text AS "trendingDownloadAccounts",categories,tags`;
export const editorialColumns=',is_featured AS "isFeatured",is_verified AS "isVerified"';
const flags=`flag_id AS "flagId",owner_id AS "creatorId",creator_username AS "creatorUsername",
 subject_id AS "subjectId",subject_key AS "subjectKey",subject_name AS "subjectName",subject_kind AS "subjectKind",
 title,classification,flag_type AS "flagType",government_key AS "governmentKey",valid_from_year AS "validFromYear",
 valid_to_year AS "validToYear",tags,attribution,source_reference AS "sourceReference",license_reference AS "licenseReference",
 asset_sha256 AS "assetSha256",image_bytes AS "imageBytes",media_type AS "mediaType",width_px AS "widthPx",height_px AS "heightPx",published_at AS "publishedAt"`;
const count=v=>{
 if(typeof v!=='string'||!/^(0|[1-9][0-9]*)$/.test(v))throw Error('INVALID_COUNT');
 const n=Number(v);if(!Number.isSafeInteger(n)||n<0)throw Error('INVALID_COUNT');return n;
};
const rating=v=>{
 if(v===null)return null;
 if(typeof v!=='string'||!/^\d+(\.\d+)?$/.test(v))throw Error('INVALID_RATING');
 const n=Number(v);if(!Number.isFinite(n)||n<0||n>5)throw Error('INVALID_RATING');return n;
};
const normalize=r=>({...r,ratingCount:count(r.ratingCount),averageRating:rating(r.averageRating),weightedRating:rating(r.weightedRating),verifiedDownloadAccounts:count(r.verifiedDownloadAccounts),trendingDownloadAccounts:count(r.trendingDownloadAccounts)});
export function createPostgresCommunityReadRepository(db,{requireDependencyBinding=false,ordinaryWorkshop=false}={}){
 if(typeof requireDependencyBinding!=='boolean')throw Error('INVALID_DISTRIBUTION_MODE');
 const columns=workshop+(ordinaryWorkshop?',description,package_sha256 AS "sha256",media_type AS "mediaType"':'');
 const searchSource=requireDependencyBinding?'search_distributable_workshop':'search_workshop';
 const bookmarkSource=requireDependencyBinding?'list_distributable_workshop_bookmarks':'list_workshop_bookmarks';
 const featuredSource=requireDependencyBinding?'workshop_distributable_featured':'list_workshop_featured()';
 if(!db||typeof db.query!=='function')throw Error('INVALID_DATABASE_ADAPTER');
 const query=async(sql,args)=>(await db.query(sql,args)).rows;
 return Object.freeze({
  async searchWorkshop(sort,q,category,tag,limit,editorial=false){
   return (await query('SELECT '+columns+(editorial?editorialColumns:'')+' FROM erafield_private.'+searchSource+'($1,$2,$3,$4,$5)',[sort,q,category,tag,limit])).map(normalize);
  },
  async listBookmarks(accountId,limit){
   return (await query('SELECT '+workshop+' FROM erafield_private.'+bookmarkSource+'($1,$2)',[accountId,limit])).map(normalize);
  },
  async listFeatured(editorial=false){
   return (await query('SELECT '+columns+(editorial?editorialColumns:'')+',featured_slot AS "featuredSlot",featured_starts_at AS "featuredStartsAt",featured_ends_at AS "featuredEndsAt" FROM erafield_private.'+featuredSource+' ORDER BY featured_slot',[])).map(normalize);
  },
  searchFlags(q,subject,classification,limit,filter=null){
   if(filter){
    if(filter.packs)return query(`SELECT pack->>'id' AS "packId",pack->>'title' AS title,
     f.creator_username AS "creatorUsername",f.owner_id AS "creatorId",count(*)::int AS size,
     (jsonb_agg(jsonb_build_object('flagId',flag_id,'assetSha256',asset_sha256,'imageBytes',image_bytes,
       'widthPx',width_px,'heightPx',height_px) ORDER BY (pack->>'position')::int)->0) AS cover
     FROM erafield_private.flag_catalogue f CROSS JOIN LATERAL jsonb_array_elements(f.pack_memberships) pack
     WHERE $1::text='' OR strpos(lower(concat_ws(' ',pack->>'title',f.creator_username)),lower($1))>0
     GROUP BY pack->>'id',pack->>'title',f.creator_username,f.owner_id
     ORDER BY max(pack->>'created') DESC,pack->>'id' LIMIT $2 OFFSET $3`,[q,limit,Number(filter.page)*limit]);
    const membership=filter.pack?` CROSS JOIN LATERAL jsonb_array_elements(f.pack_memberships) AS entry
     WHERE entry->>'id'=$13 AND `:' WHERE ';
    // Filter before paging. Values, including the sort selection, stay bound parameters.
    return query(`SELECT `+flags+`,flag_context AS context, downloads,votes,score
     FROM erafield_private.flag_catalogue f `+membership+`($12::text IS NULL OR creator_username=$12)
     AND ($1::text='' OR strpos(lower(concat_ws(' ',title,creator_username,subject_name,array_to_string(tags,' '),
      flag_context->>'description',flag_context->>'aliases',flag_context->>'countries',flag_context->>'ideologies')),lower($1))>0)
     AND ($2::text IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(flag_context->'countries') c WHERE c->>'key'=$2))
     AND ($3::text IS NULL OR flag_context->'ideologies' ? $3)
     AND ($4::text IS NULL OR coalesce(flag_context->>'usage',flag_type)=$4)
     AND ($5::text IS NULL OR classification=$5)
     AND ($6::text IS NULL OR government_key=$6)
     AND ($7::int IS NULL OR $7 BETWEEN coalesce(valid_from_year,1) AND coalesce(valid_to_year,9999))
     AND ($8::text IS NULL OR $8=ANY(tags))
     ORDER BY `+(filter.pack?"(entry->>'position')::int,":"")+`CASE WHEN $9::text='popular' THEN downloads+votes END DESC,
      CASE WHEN $9='rating' THEN score END DESC NULLS LAST,
      CASE WHEN $9='downloads' THEN downloads END DESC,published_at DESC,flag_id
     LIMIT $10 OFFSET $11`,[q,filter.country||null,filter.ideology||null,filter.type||null,classification,
       filter.government||null,filter.year||null,filter.tag||null,filter.sort||'new',limit,Number(filter.page)*limit,filter.creator||null,...(filter.pack?[filter.pack]:[])]);
   }
   return query('SELECT '+flags+' FROM erafield_private.search_flags($1,$2,$3,$4)',[q,subject,classification,limit]);
  }
 });
}

export {workshop as workshopReadColumns,normalize as normalizeWorkshopReadRow};
