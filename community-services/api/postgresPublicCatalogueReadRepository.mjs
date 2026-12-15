// Production-shaped guest metadata seam. Requires a dedicated restricted
// database adapter; no authenticated operations, object delivery or legacy reads.
import {createPostgresCommunityReadRepository} from './postgresCommunityReadRepository.mjs';
import {createPublicCreatorReader} from './publicCreatorReader.mjs';
export function createPostgresPublicCatalogueReadRepository(db,{ordinaryWorkshop=false}={}){
 const repo=createPostgresCommunityReadRepository(db,{requireDependencyBinding:true,ordinaryWorkshop});
 return Object.freeze({searchWorkshop:repo.searchWorkshop,listFeatured:repo.listFeatured,searchFlags:repo.searchFlags,getCreator:createPublicCreatorReader(db,{ordinaryWorkshop})});
}
