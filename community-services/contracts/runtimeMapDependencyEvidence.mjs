// Private, fresh diagnostic. Not a stored binding or admission decision.
import {createHash} from 'node:crypto';
import {normalizeRuntimeDefaultProfile} from './runtimeDefaultProfile.mjs';
import {inspectScenarioNativeMapDependencyPlan,inspectScenarioRegionDependencyPlan,inspectScenarioPublicationDependencyPlan,inspectSupportedScenarioPublicationDependencyPlan} from './scenarioDependencyResolver.mjs';
import {createLocalDependencyContentVerifier,createLocalDependencyRegionVerifier,getLocalRegionCatalogProjection} from './localDependencyBytes.mjs';
import {compareVerifiedRegionIdentity} from '../validation/nativeMapIdentity.mjs';
const slots=['cities','countries','regions'];
export async function inspectRuntimeMapDependencyEvidence(input,db,profileInput,paths,options){
 return inspect(input,db,profileInput,paths,options,false);
}
export async function inspectRuntimeRegionDependencyEvidence(input,db,profileInput,paths,options){
 return inspect(input,db,profileInput,paths,options,true);
}
export async function inspectRuntimePublicationEvidence(input,db,profileInput,paths,options){
 return inspect(input,db,profileInput,paths,options,true,true);
}
export async function inspectSupportedRuntimePublicationEvidence(input,profileInput,paths,options){
 return inspect(input,null,profileInput,paths,options,true,true,true);
}
async function inspect(input,db,profileInput,paths,options,includeRegionCatalog,includePublicationInventory=false,supportedOnly=false){
 const {profile,profileSha256}=normalizeRuntimeDefaultProfile(profileInput);
 const verify=includeRegionCatalog?createLocalDependencyRegionVerifier(paths,options):createLocalDependencyContentVerifier(paths,options);
 const {plan:base,media,regionProjection,publicationInventory}=await (supportedOnly?inspectSupportedScenarioPublicationDependencyPlan(input):includePublicationInventory?inspectScenarioPublicationDependencyPlan(input,db):includeRegionCatalog?inspectScenarioRegionDependencyPlan(input,db):inspectScenarioNativeMapDependencyPlan(input,db));
 const defaults=[];
 for(const d of base.defaults){
  const r=profile.slots[d.slot];if(!r)throw Error('UNPROFILED_DEFAULT');
  const asset=r.kind==='absent-override'?null:await verify(r,r.kind==='pmtiles'?d.slot:null);
  defaults.push(Object.freeze({slot:d.slot,rule:r.kind,status:asset?asset.status:'absent-override',asset}));
 }
 const tiled=[];
 for(const t of base.tiled){
  const asset=t.asset?await verify({sha256:t.asset.sha256,bytes:t.asset.bytes,kind:'tiled-map'}):null;
  tiled.push(Object.freeze({requirement:t.requirement,status:asset?asset.status:'unresolved',registry:t.asset,asset}));
 }
 const embeddedMaps=media.receipts.filter(r=>slots.includes(r.slot));
 const defaultMaps=defaults.filter(r=>slots.includes(r.slot));
 const roles=[...embeddedMaps,...defaultMaps].map(r=>r.slot).sort();
 if(JSON.stringify(roles)!==JSON.stringify([...slots].sort()))throw Error('MAP_DEPENDENCY_ROLE_INVENTORY_MISMATCH');
 const declaredReferencesByteChecked=base.unsupported.length===0&&defaults.every(d=>['absent-override','byte-match'].includes(d.status))&&tiled.every(t=>t.status==='byte-match');
 const allDeclaredMapContentChecked=embeddedMaps.every(r=>r.status==='pmtiles-v3-native-slot-profile-checked')&&[...defaultMaps,...tiled].every(r=>r.status==='byte-match'&&r.asset?.mapContent?.checked===true);
 const evidence=Object.freeze({schema:'erafield-runtime-map-dependency-evidence/1',packageSha256:base.packageSha256,packageBytes:base.packageBytes,profileSha256,basePlanSha256:base.planSha256,defaults:Object.freeze(defaults),tiled:Object.freeze(tiled),embeddedMaps:Object.freeze(embeddedMaps),unsupported:base.unsupported,declaredReferencesByteChecked,allDeclaredMapContentChecked,regionGeometryContentVerified:false,geographicCoverageVerified:false,rightsVerified:false,dependenciesVerified:false,admissionAllowed:false});
 if(!includeRegionCatalog)return Object.freeze({...evidence,evidenceSha256:createHash('sha256').update(JSON.stringify(evidence)).digest('hex')});
 const defaultGeometry=defaults.find(r=>r.slot==='regionsGeojson'),defaultRegion=defaultMaps.find(r=>r.slot==='regions'),embeddedRegion=embeddedMaps.find(r=>r.slot==='regions');
 const project=regionProjection.mode==='default'?getLocalRegionCatalogProjection(defaultGeometry?.asset):regionProjection.project;
 const directory=defaultRegion?.asset?.mapContent?.checked===true?defaultRegion.asset.mapContent.evidence:embeddedRegion?.status==='pmtiles-v3-native-slot-profile-checked'?embeddedRegion.directories:null;
 const native=directory?.payloadCompression?.formatEvidence?.nativeMap;
 const comparison=native&&project?compareVerifiedRegionIdentity(native,project):null;
 const regionIdentity=Object.freeze({schema:'erafield-runtime-region-identity/1',geometrySource:regionProjection.mode,customRegionsRaw:regionProjection.customRegionsRaw,
  geometrySha256:regionProjection.mode==='default'?defaultGeometry?.asset?.status==='byte-match'?defaultGeometry.asset.sha256:null:base.packageSha256,
  geometryDigestScope:regionProjection.mode==='default'?'local-geojson-bytes':'containing-package-bytes',
  tileSource:defaultRegion?'runtime-default':'embedded',tileSha256:directory?.archiveSha256??null,
  status:comparison?'compared':!project?'geometry-unresolved':'tile-identity-unresolved',
  comparison,actualHandoffVerified:false,geographicCoverageVerified:false,rightsVerified:false,admissionAllowed:false});
 const extended=Object.freeze({...evidence,schema:includePublicationInventory?'erafield-runtime-map-dependency-evidence/3':'erafield-runtime-map-dependency-evidence/2',regionIdentity,...(includePublicationInventory?{publicationInventory}:{} )});
 return Object.freeze({...extended,evidenceSha256:createHash('sha256').update(JSON.stringify(extended)).digest('hex')});
}
