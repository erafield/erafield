// Narrow native slot/catalog evidence, not map authority or admission.
// Sources: assets.js, regionFacts.js, polityBoundariesWorker.js,
// regionRenderRepair.js and regionTileAuthority.js.
import {createHash} from 'node:crypto';
export const NATIVE_MAP_LIMITS=Object.freeze({catalogRows:100_000,distinctTileIds:100_000,idLength:256});
const L=NATIVE_MAP_LIMITS;
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const toId=v=>{const s=typeof v==='number'&&Number.isSafeInteger(v)?String(v):v;return typeof s==='string'&&s.length>0&&s.length<=L.idLength&&s.trim()===s&&!/[\x00-\x1f\x7f-\x9f]/.test(s)?s:null;};
const digest=ids=>createHash('sha256').update('erafield-map-id-set/1\0').update(JSON.stringify([...ids].sort())).digest('hex');
const add=(set,id)=>{set.add(id);check(set.size<=L.distinctTileIds,'NATIVE_MAP_ID_SET_LIMIT');};
const diff=(a,b)=>{let n=0;for(const id of a)if(!b.has(id))n++;return n;};
// Exact authored catalog projection. The worker's narrower ID precedence and
// server catalog are separate; an omitted worker record is not silently safe.
const verifiedTileSets=new WeakMap();
// Private bounded projection, never serialize its raw IDs into evidence.
export function projectRegionCatalogIdentity(geometry){
 check(obj(geometry)&&geometry.type==='FeatureCollection'&&Array.isArray(geometry.features)&&geometry.features.length<=L.catalogRows,'NATIVE_MAP_CATALOG_LIMIT');
 const canonical=new Set(),worker=new Set(),stock=new Set();
 let invalidCanonical=0,invalidWorker=0,duplicateCanonical=0,duplicateWorker=0,canonicalWorkerMismatch=0,authoredRecords=0,stockRecords=0,ambiguousAuthoredFields=0,conflictingCanonicalFields=0;
 for(const f of geometry.features){
  check(obj(f)&&f.type==='Feature'&&(f.properties==null||obj(f.properties)),'INVALID_NATIVE_MAP_CATALOG');
  const p=f.properties??{},values=[p.id,p.GID_1,p.gid_1,p.HASC_1,f.id].filter(v=>v!=null);
  const c=toId(values[0]),w=toId(p.id??p.GID_1);
  if(!c)invalidCanonical++;
  else{
   if(canonical.has(c))duplicateCanonical++;add(canonical,c);
   if(values.slice(1).some(v=>toId(v)!==c))conflictingCanonicalFields++;
  }
  if(c!==w)canonicalWorkerMismatch++;
  if(!w){invalidWorker++;continue;}
  if(worker.has(w))duplicateWorker++;add(worker,w);
  const repairId=f.id??p.id??p.GID_1;
  if((repairId!=null&&toId(repairId)===null)||(p.geometrySource!=null&&typeof p.geometrySource!=='string'))ambiguousAuthoredFields++;
  const authored=p.edited===true||p.authored===true||(typeof p.geometrySource==='string'&&p.geometrySource.toLowerCase()==='authored')||(toId(repairId)?.startsWith('reg_')===true);
  if(authored)authoredRecords++;
  else{stockRecords++;add(stock,w);}
 }
 return {canonical,worker,stock,geometryFeatures:geometry.features.length,invalidCanonical,invalidWorker,duplicateCanonical,duplicateWorker,canonicalWorkerMismatch,authoredRecords,stockRecords,ambiguousAuthoredFields,conflictingCanonicalFields};
}
export function inspectRegionCatalogIdentity(geometry,rootIds,allRangeIds=null){
 if(geometry===null)return Object.freeze({status:'geometry-not-inspected',strictStockIdentityMatched:false,actualHandoffVerified:false,admissionAllowed:false});
 return compareRegionCatalog(projectRegionCatalogIdentity(geometry),rootIds,allRangeIds);
}
function compareRegionCatalog(project,rootIds,allRangeIds){
 const {canonical,worker,stock,geometryFeatures,invalidCanonical,invalidWorker,duplicateCanonical,duplicateWorker,canonicalWorkerMismatch,authoredRecords,stockRecords,ambiguousAuthoredFields,conflictingCanonicalFields}=project;
 const stockMissingFromRoot=diff(stock,rootIds),rootOutsideCanonical=diff(rootIds,canonical),canonicalOutsideRoot=diff(canonical,rootIds);
 const nativeWorkerSubsetMatched=stockRecords>0&&stockMissingFromRoot===0;
 const allRangeComparison=allRangeIds===null?null:Object.freeze({distinctTileIds:allRangeIds.size,stockMissingFromAllRanges:diff(stock,allRangeIds),tileIdsOutsideCanonical:diff(allRangeIds,canonical),canonicalOutsideAllRanges:diff(canonical,allRangeIds),exactCanonicalSetMatched:canonical.size>0&&invalidCanonical===0&&duplicateCanonical===0&&conflictingCanonicalFields===0&&diff(allRangeIds,canonical)===0&&diff(canonical,allRangeIds)===0});
 const strictStockIdentityMatched=nativeWorkerSubsetMatched&&invalidCanonical===0&&invalidWorker===0&&duplicateCanonical===0&&duplicateWorker===0&&canonicalWorkerMismatch===0&&ambiguousAuthoredFields===0&&conflictingCanonicalFields===0;
 return Object.freeze({status:strictStockIdentityMatched?'exact-stock-subset':stockRecords===0&&authoredRecords>0?'authored-only':nativeWorkerSubsetMatched?'worker-subset-with-identity-gaps':'stock-subset-not-matched',
  geometryFeatures,canonicalIds:canonical.size,canonicalIdSetSha256:digest(canonical),workerRecords:stockRecords+authoredRecords,distinctWorkerIds:worker.size,
  invalidCanonical,invalidWorker,duplicateCanonical,duplicateWorker,canonicalWorkerMismatch,ambiguousAuthoredFields,conflictingCanonicalFields,authoredRecords,stockRecords,distinctStockIds:stock.size,stockMissingFromRoot,rootOutsideCanonical,canonicalOutsideRoot,
  nativeWorkerSubsetMatched,strictStockIdentityMatched,exactCanonicalSetMatched:canonical.size>0&&invalidCanonical===0&&duplicateCanonical===0&&conflictingCanonicalFields===0&&rootOutsideCanonical===0&&canonicalOutsideRoot===0,
  ...(allRangeComparison?{allRangeComparison}:{}),actualHandoffVerified:false,admissionAllowed:false});
}
// Only a genuine in-process CP43 receipt has the private sets. Callers must
// independently require the enclosing exact archive/section checks.
export function compareVerifiedRegionIdentity(nativeReceipt,project){
 const sets=verifiedTileSets.get(nativeReceipt);
 return sets&&project?compareRegionCatalog(project,sets.rootIds,sets.allIds):null;
}
// Called within the verified directory/decompression stream. Commit only
// completed supported tile projections; no raw feature values returned.
export function createNativeMapCollector(slot,geometry,declared,rootOffset){
 check(['cities','countries','regions'].includes(slot),'INVALID_NATIVE_MAP_SLOT');
 const expectedType=slot==='cities'?1:3;
 const selectedKeys=new Set(slot==='regions'?['GID_1','gid_1','HASC_1','fid']:slot==='countries'?['GID_0','gid_0','ISO_A3','iso_a3','Country','NAME','name','COUNTRY']:[]);
 const rootIds=new Set(),allIds=new Set();
 let checked=0,expectedRanges=0,unexpectedGeometry=0,expectedFeatures=0,rootFeatures=0,rootSeen=false,missingIds=0,invalidIds=0,rootMissingIds=0,rootInvalidIds=0,rootDuplicateIds=0,rootNamesMissing=0;
 return {
  begin(offset){
   const isRoot=rootOffset!==null&&offset===rootOffset,ids=new Set();
   let features=0,wrong=0,missing=0,invalid=0,duplicates=0,missingNames=0;
   return {
    projection:{layer:slot,keys:selectedKeys,observe(type,p){
     features++;if(type!==expectedType)wrong++;
     if(slot==='cities')return;
     const raw=slot==='regions'?(p.GID_1||p.gid_1||p.HASC_1||p.fid):(p.GID_0||p.gid_0||p.ISO_A3||p.iso_a3||'');
     if(raw==null||raw==='')missing++;
     else{const id=toId(raw);if(id===null)invalid++;else{if(ids.has(id))duplicates++;add(ids,id);}}
     if(slot==='countries'&&isRoot&&!(p.Country||p.NAME||p.name||p.COUNTRY))missingNames++;
    }},
    commit(){
     checked++;if(features>0)expectedRanges++;
     expectedFeatures+=features;unexpectedGeometry+=wrong;missingIds+=missing;invalidIds+=invalid;
     for(const id of ids)add(allIds,id);
     if(isRoot){
      rootSeen=true;rootFeatures=features;rootMissingIds=missing;rootInvalidIds=invalid;rootDuplicateIds=duplicates;rootNamesMissing=missingNames;
      for(const id of ids)add(rootIds,id);
     }
    }
   };
  },
  finish(format){
   const expectedLayerDeclared=declared.has(slot),rootRequired=slot!=='cities';
   const rootIdentityUsable=rootSeen&&rootFeatures>0&&rootMissingIds===0&&rootInvalidIds===0;
   const slotProfileChecked=format.allStoredRangesChecked&&expectedLayerDeclared&&expectedFeatures>0&&expectedRanges===checked&&unexpectedGeometry===0&&(!rootRequired||rootIdentityUsable)&&missingIds===0&&invalidIds===0;
   const catalog=slot==='regions'?(rootIdentityUsable?inspectRegionCatalogIdentity(geometry,rootIds,slotProfileChecked?allIds:null):Object.freeze({status:'root-identity-incomplete',strictStockIdentityMatched:false,actualHandoffVerified:false,admissionAllowed:false})):null;
   const receipt=Object.freeze({schema:'erafield-native-map-slot-evidence/1',slot,expectedLayerDeclared,expectedGeometryType:expectedType,expectedLayerRanges:expectedRanges,expectedLayerFeatures:expectedFeatures,
    rangesWithoutExpectedFeatures:checked-expectedRanges,unexpectedGeometry,rootAddressed:rootOffset!==null,rootContentChecked:rootSeen,rootFeatures,rootRequired,
    ...(slot!=='cities'?{distinctIdsAcrossCheckedRanges:allIds.size,rootDistinctIds:rootIds.size,rootIdSetSha256:digest(rootIds),allIdSetSha256:digest(allIds),
     missingIds,invalidIds,rootMissingIds,rootInvalidIds,rootDuplicateIds,idsOutsideRoot:diff(allIds,rootIds),rootIdentityUsable,...(slot==='countries'?{rootRawNamesMissing:rootNamesMissing}:{}),...(catalog?{regionCatalog:catalog}:{})}:{}),
    status:slotProfileChecked?'native-slot-profile-checked':'native-slot-profile-partial',slotProfileChecked,geographicCoverageVerified:false,actualHandoffVerified:false,rightsVerified:false,admissionAllowed:false});
   if(slot==='regions'&&slotProfileChecked)verifiedTileSets.set(receipt,{rootIds,allIds});
   return receipt;
  }
 };
}
