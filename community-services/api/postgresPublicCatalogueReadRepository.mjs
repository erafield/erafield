// Production-shaped guest metadata seam. Requires a dedicated restricted
// database adapter; no authenticated operations, object delivery or legacy reads.
import {createPostgresCommunityReadRepository} from './postgresCommunityReadRepository.mjs';
import {createPublicCreatorReader} from './publicCreatorReader.mjs';
export function createPostgresPublicCatalogueReadRepository(db,{ordinaryWorkshop=false}={}){
 const repo=createPostgresCommunityReadRepository(db,{requireDependencyBinding:true,ordinaryWorkshop});
 return Object.freeze({searchWorkshop:repo.searchWorkshop,listFeatured:repo.listFeatured,searchFlags:repo.searchFlags,getCreator:createPublicCreatorReader(db,{ordinaryWorkshop}),...(ordinaryWorkshop?{
  // Resolve only published, distributable heads. No ratings, artwork, source
  // files, unlisted revisions or additional reader grants are needed.
  async getWorkshopRevisions(ids){
   const {rows}=await db.query(
    'SELECT scenario_id AS "scenarioId",version_id AS "versionId",ordinal,package_bytes AS "packageBytes",'+
    'package_sha256 AS "sha256",media_type AS "mediaType" FROM erafield_private.workshop_distributable_catalogue '+
    'WHERE scenario_id=ANY($1::uuid[])',[ids]);
   return rows;
  },
  async getCover(scenarioId,versionId){const {rows}=await db.query('SELECT cover FROM erafield_private.workshop_distributable_catalogue WHERE scenario_id=$1::uuid AND version_id=$2::uuid',[scenarioId,versionId]);if(rows.length>1)throw Error('INVALID_COVER_RESULT');return rows.length?{cover:rows[0].cover}:null;},async getCovers(targets){const {rows}=await db.query('SELECT c.scenario_id AS "scenarioId",c.version_id AS "versionId",c.cover FROM erafield_private.workshop_distributable_catalogue c JOIN jsonb_to_recordset($1::jsonb) AS t("scenarioId" uuid,"versionId" uuid) ON c.scenario_id=t."scenarioId" AND c.version_id=t."versionId"',[JSON.stringify(targets)]);return rows;}}:{})});
}
