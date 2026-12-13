// QA repository; existing private SQL is authoritative. Never accept raw keys.
const q=async(tx,sql,args=[])=>(await tx.query(sql,args)).rows;
const one=async(tx,sql,args)=>(await q(tx,sql,args))[0];
async function lockMembers(tx,ids){
 await q(tx,'SELECT flag_id FROM erafield_private.community_flags WHERE flag_id=ANY($1::uuid[]) ORDER BY flag_id FOR SHARE',[ids]);
 return q(tx,`SELECT f.flag_id AS "flagId",f.owner_id AS "ownerId",f.subject_id AS "subjectId",f.title,f.attribution,f.source_reference AS "sourceReference",f.license_reference AS "licenseReference",m.policy_sha256 AS "policySha256",f.asset_sha256 AS sha256,f.image_bytes AS bytes,f.media_type AS "mediaType",f.width_px AS "widthPx",f.height_px AS "heightPx",a.validation_sha256 AS "validationSha256",a.storage_sha256 AS "storageSha256"
 FROM unnest($1::uuid[]) WITH ORDINALITY AS x(id,ord)
 JOIN erafield_private.flag_catalogue f ON f.flag_id=x.id
 JOIN erafield_private.community_flags m ON m.flag_id=f.flag_id
 JOIN erafield_private.flag_assets a ON a.asset_sha256=f.asset_sha256 ORDER BY x.ord`,[ids]);
}
export function flagPackWriteOperations(tx,accountId){
 return {
  async preparePack(v){
   const s=await one(tx,'SELECT owner_id AS "ownerId" FROM erafield_private.scenarios WHERE scenario_id=$1 FOR UPDATE',[v.scenarioId]);
   if(!s||s.ownerId!==accountId)return {denial:'FLAG_PACK_SCENARIO_NOT_OWNED'};
   const p=await one(tx,'SELECT owner_id AS "ownerId",scenario_id AS "scenarioId" FROM erafield_private.flag_packs WHERE pack_id=$1 FOR UPDATE',[v.packId]);
   if(p&&(p.ownerId!==accountId||p.scenarioId!==v.scenarioId))return {denial:'FLAG_PACK_NOT_OWNED'};
   const current=await one(tx,'SELECT scenario_id FROM erafield_private.workshop_publications WHERE scenario_id=$1 AND version_id=$2',[v.scenarioId,v.scenarioVersionId]);
   if(!current)return {denial:'FLAG_PACK_SCENARIO_NOT_CURRENT'};
   const members=await lockMembers(tx,v.flagIds);
   if(members.length!==v.flagIds.length)return {denial:'FLAG_PACK_MEMBER_NOT_PUBLIC'};
   return {members};
  },
  async publishPack(v,policyDigest){
   return (await one(tx,'SELECT erafield_private.publish_flag_pack($1,$2,$3,$4,$5,$6,$7,$8,$9) AS id',[accountId,v.packId,v.requestId,v.scenarioId,v.scenarioVersionId,v.expectedPackVersionId,v.title,v.flagIds,policyDigest])).id;
  },
  async withdrawPack(v){await q(tx,'SELECT erafield_private.withdraw_flag_pack($1,$2,$3,$4)',[accountId,v.packId,v.requestId,v.expectedPackVersionId]);},
  async reportPack(v){return (await one(tx,'SELECT erafield_private.submit_flag_pack_report($1,$2,$3,$4,$5,$6) AS id',[accountId,v.requestId,v.packId,v.packVersionId,v.category,v.explanation])).id;}
 };
}
const packFields='pack_id AS "packId",pack_version_id AS "packVersionId",scenario_id AS "scenarioId",scenario_version_id AS "scenarioVersionId",owner_id AS "ownerId",creator_username AS "creatorUsername",ordinal,title,flag_count AS "flagCount",published_at AS "publishedAt"';
export function createPostgresFlagPackReadRepository(db){
 if(!db||typeof db.transaction!=='function')throw Error('INVALID_PACK_REPOSITORY');
 return Object.freeze({
  list(s,v,limit){return q(db,'SELECT '+packFields+' FROM erafield_private.list_flag_packs($1,$2,$3)',[s,v,limit]);},
  manifest(s,v,p,pv,run){
   return db.transaction(async tx=>{
    await q(tx,'SELECT scenario_id FROM erafield_private.scenarios WHERE scenario_id=$1 FOR SHARE',[s]);
    await q(tx,'SELECT pack_id FROM erafield_private.flag_packs WHERE pack_id=$1 AND scenario_id=$2 FOR SHARE',[p,s]);
    // Avoid locking member rows for a historical, withdrawn or held target.
    const exact=await one(tx,'SELECT x.flag_ids AS ids FROM erafield_private.flag_pack_catalogue c JOIN erafield_private.flag_pack_versions x USING(pack_version_id) WHERE c.pack_id=$1 AND c.pack_version_id=$2 AND c.scenario_id=$3 AND c.scenario_version_id=$4',[p,pv,s,v]);
    if(!exact)return run(null,[]);
    const rows=await lockMembers(tx,exact.ids);
    const header=await one(tx,'SELECT '+packFields+' FROM erafield_private.flag_pack_catalogue WHERE pack_id=$1 AND pack_version_id=$2 AND scenario_id=$3 AND scenario_version_id=$4',[p,pv,s,v]);
    if(!header)return run(null,[]);
    if(rows.length!==header.flagCount||rows.some((r,i)=>r.flagId!==exact.ids[i]))throw Error('PACK_MEMBERS_MISMATCH');
    return run(header,rows);
   });
  }
 });
}
