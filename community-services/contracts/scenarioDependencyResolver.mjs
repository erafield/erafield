// Private diagnostic resolution. Re-inspect actual archive, never accept a
// caller-supplied requirements receipt. Registry metadata is not byte proof.
import {inspectScenarioPackageDependencies,inspectScenarioPackageNativeMapDependencies,inspectScenarioPackageRegionDependencies,inspectScenarioPackagePublicationDependencies} from '../validation/zipEnvelope.mjs';
import {createHash} from 'node:crypto';
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export async function inspectScenarioDependencyPlan(input,db){
 if(typeof db?.transaction!=='function')throw Error('INVALID_DEPENDENCY_REPOSITORY');
 const archive=await inspectScenarioPackageDependencies(input);
 return resolveArchive(archive,db);
}
export async function inspectScenarioNativeMapDependencyPlan(input,db){
 if(typeof db?.transaction!=='function')throw Error('INVALID_DEPENDENCY_REPOSITORY');
 const archive=await inspectScenarioPackageNativeMapDependencies(input);
 return Object.freeze({plan:await resolveArchive(archive,db),media:archive.media});
}
export async function inspectScenarioRegionDependencyPlan(input,db){
 if(typeof db?.transaction!=='function')throw Error('INVALID_DEPENDENCY_REPOSITORY');
 const archive=await inspectScenarioPackageRegionDependencies(input);
 return Object.freeze({plan:await resolveArchive(archive,db),media:archive.media,regionProjection:archive.regionProjection});
}
export async function inspectScenarioPublicationDependencyPlan(input,db){
 if(typeof db?.transaction!=='function')throw Error('INVALID_DEPENDENCY_REPOSITORY');
 const archive=await inspectScenarioPackagePublicationDependencies(input);
 return Object.freeze({plan:await resolveArchive(archive,db),media:archive.media,regionProjection:archive.regionProjection,publicationInventory:archive.publicationInventory});
}
// Embedded/default only: no registry queries and no fake database adapter.
export async function inspectSupportedScenarioPublicationDependencyPlan(input){
 const archive=await inspectScenarioPackagePublicationDependencies(input),d=archive.dependencies;
 if(d.tiled.length||d.unsupported.length)throw Error('UNSUPPORTED_NATIVE_DEPENDENCY');
 return Object.freeze({plan:finishPlan(archive,[]),media:archive.media,regionProjection:archive.regionProjection,publicationInventory:archive.publicationInventory});
}
function finishPlan(archive,results){
 const {defaultSlots,unsupported}=archive.dependencies;
 const plan=Object.freeze({schema:'erafield-scenario-dependency-plan/1',packageSha256:archive.sha256,packageBytes:archive.bytes,defaults:Object.freeze(defaultSlots.map(slot=>Object.freeze({slot,status:'unresolved-runtime-default'}))),tiled:Object.freeze(results),unsupported,registryMatches:results.filter(x=>x.asset).length,dependenciesVerified:false,admissionAllowed:false});
 return Object.freeze({...plan,planSha256:hash(plan)});
}
async function resolveArchive(archive,db){
 const {defaultSlots,tiled,unsupported}=archive.dependencies;
 return db.transaction(async tx=>{
  // A repeatable snapshot is diagnostic only; not a storage or publication lock.
  await tx.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const results=[],cache=new Map();
  for(const item of tiled){
   const selector=item.kind==='named'?[item.id,item.version,null]:[null,null,item.sha256];
   const k=JSON.stringify(selector);let record;
   if(cache.has(k))record=cache.get(k);
   else{
    const rows=(await tx.query('SELECT * FROM erafield_private.resolve_tiled_dependency($1,$2,$3)',selector)).rows;
    if(rows.length>1)throw Error('AMBIGUOUS_DEPENDENCY');
    const r=rows[0];
    if(r){
     const n=Number(r.asset_bytes);
     if(!digest(r.asset_sha256)||r.asset_kind!=='tiled-map'||!Number.isSafeInteger(n)||n<1||n>10_000_000_000||![r.technical_sha256,r.policy_sha256,r.storage_sha256].every(digest)||(item.kind==='hash'&&r.asset_sha256!==item.sha256))throw Error('INVALID_DEPENDENCY_RECEIPT');
     record=Object.freeze({sha256:r.asset_sha256,bytes:n,technicalSha256:r.technical_sha256,policySha256:r.policy_sha256,storageSha256:r.storage_sha256});
    }else record=null;
    cache.set(k,record);
   }
   results.push(Object.freeze({requirement:item,status:record?'registry-match':'unresolved',asset:record}));
  }
  return finishPlan(archive,results);
 });
}
