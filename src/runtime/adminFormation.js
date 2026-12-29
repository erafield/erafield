/*! erafield explicit administrative formation creation. AGPL-3.0-or-later. */
import { applyUnitOpBatch, enforceUnitVolume, normalizeUnitEntry, UNIT_TYPES } from "./gameState.js";
import { postingFor, validPersonnel } from "./formationRoster.js";
import { actorOwnerResolver } from "./playerControlOwnership.js";
import { ownerIdentityKey, isDissolvedPolity } from "./ownerNames.js";
import { normalizeUnitTypes, mayFieldUnitType } from "./unitTypes.js";
import { eraSettingOf } from "./warSettings.js";
import { waterTypeIds } from "./regionTypes.js";
import { recordGmChange } from "./gmChanges.js";
import { regionFactsOf } from "../../server/regionFacts.js";
import { bboxOfGeometry, pointInGeometry, isOpenSea } from "../Game/AI/placement.js";

const clean=value=>typeof value==="string"?value.trim():"";
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const folded=value=>clean(value).replace(/\s+/g," ").toLowerCase();
const reject=message=>{throw new Error(message);};

// Use the exact active authored map and the same region facts / geometry
// predicates as the native placement engine. Never guess sea from a failed
// or empty read, or use modern geography as a fallback for a custom map.
export function adminFormationMap(geojson,world) {
  if(geojson?.type!=="FeatureCollection"||!Array.isArray(geojson.features)||!geojson.features.length)
    reject("The active scenario map could not be read.");
  const resolve=actorOwnerResolver(world),water=waterTypeIds(world.regionTypes),ids=new Set();
  return geojson.features.map(feature=>{
    const facts=regionFactsOf(feature),geometry=feature?.geometry;
    const bbox=bboxOfGeometry(geometry);
    if(!facts||ids.has(facts.id)||!["Polygon","MultiPolygon"].includes(geometry?.type)||!bbox||!bbox.every(Number.isFinite))
      reject("The active scenario map contains an invalid region identity or geometry.");
    ids.add(facts.id);
    const raw=Object.hasOwn(world.regionOwnershipOverrides??{},facts.id)?world.regionOwnershipOverrides[facts.id]:
      Object.hasOwn(facts,"owner")?facts.owner:facts.country;
    return {id:facts.id,name:String(facts.name||facts.id),owner:folded(raw)==="unclaimed"?"":resolve(raw),
      water:water.has(facts.typeId),geometry,bbox};
  });
}
export function adminFormationOwners(world,rows) {
  const resolve=actorOwnerResolver(world),owners=new Map();
  for(const name of [...Object.keys(world.polityOverrides??{}),...(world.ownerCodes??[]),...rows.map(row=>row.owner)]){
    const owner=resolve(name),key=ownerIdentityKey(owner);
    if(key&&folded(owner)!=="unclaimed"&&!isDissolvedPolity(world,owner)&&!owners.has(key))owners.set(key,owner);
  }
  return [...owners.values()].sort((a,b)=>a.localeCompare(b));
}
export function adminFormationTypes(world,owner,wars) {
  const allowed=world.allowedUnitTypes;
  const base=UNIT_TYPES.filter(type=>(!Array.isArray(allowed)||!allowed.length||allowed.includes(type))&&
    (type!=="air"||wars.air)&&(type!=="naval"||wars.navies));
  const custom=normalizeUnitTypes(world.unitTypes,{resolveOwner:actorOwnerResolver(world)})
    .filter(type=>base.includes(type.base)&&mayFieldUnitType(type,owner));
  return {base,custom};
}
export function adminFormationPosition(rows,lng,lat) {
  if(typeof lng!=="number"||typeof lat!=="number"||!Number.isFinite(lng)||!Number.isFinite(lat)||
    lng < -180||lng>=180||Math.abs(lat)>=85.0511||(lng===0&&lat===0))
    reject("Choose valid map coordinates within the playable map.");
  const hits=rows.filter(row=>!row.water&&lng>=row.bbox[0]&&lng<=row.bbox[2]&&lat>=row.bbox[1]&&lat<=row.bbox[3]&&pointInGeometry([lng,lat],row.geometry));
  if(hits.length>1)reject("The selected position lies in overlapping land regions. Pick a different position.");
  const land=hits[0]??null;
  if(!land&&!isOpenSea([lng,lat],{regionAt:()=>null}))reject("Choose valid map coordinates within the playable map.");
  return land?{medium:"land",regionId:land.id,regionName:land.name,controller:land.owner}:{medium:"water",regionId:"",regionName:"",controller:""};
}

// A single, exact spawn through the existing native engine. Its batch
// normalization/pruning is allowed to affect the new formation only.
export function prepareAdminFormation({world,game,rows,wars,draft,id,at}) {
  const name=clean(draft?.name),composition=clean(draft?.composition),note=clean(draft?.note);
  if(!id||!at||!name||name.length>80||folded(name)==="unit"||composition.length>200||note.length>200)
    reject("Enter a distinct formation name and valid composition and note.");
  if(typeof draft.owner!=="string"||!adminFormationOwners(world,rows).includes(draft.owner))
    reject("Choose an existing, non-dissolved polity from the registry.");
  const owner=draft.owner,types=adminFormationTypes(world,owner,wars);
  const own=clean(draft.unitType),type=clean(draft.type);
  if(!types.base.includes(type)||(own&&!types.custom.some(row=>row.id===own&&row.base===type)))
    reject("The selected formation type is not available to this polity in this scenario.");
  if(!Number.isInteger(draft.strength)||draft.strength<1||draft.strength>100)
    reject("Enter a whole strength percentage from 1 to 100.");
  const position=adminFormationPosition(rows,draft.lng,draft.lat);
  if((type==="naval"&&position.medium!=="water")||(type!=="naval"&&type!=="air"&&position.medium!=="land"))
    reject("Choose a position on the correct terrain for this formation.");
  const resolve=actorOwnerResolver(world),ownerKey=ownerIdentityKey(owner);
  const before=world.units??[],orders=world.pendingUnitOrders??[];
  if(before.some(unit=>unit.id===id||(ownerIdentityKey(resolve(unit.ownerCode))===ownerKey&&folded(unit.name)===folded(name)))||
    (world.gmChanges??[]).some(change=>change.id===id))
    reject("A formation with this identity or owner and name already exists.");
  if(draft.personnel!=null && (!validPersonnel(draft.personnel)||type==="air"||type==="naval"))
    reject("Personnel must be a whole number between 1 and 1,000,000 for a ground formation.");
  const proposed=normalizeUnitEntry({id,name,ownerCode:owner,type,unitType:own,strength:draft.strength,
    ...(draft.personnel!=null?{personnel:draft.personnel}:{}),
    lng:draft.lng,lat:draft.lat,regionId:position.regionId,status:"idle",posture:"holding",
    composition,note,source:"admin",createdAt:at,updatedAt:at});
  if(!proposed)reject("The native formation record is invalid.");
  // Explicit GM placement is an authored force, not a narrated purchase.
  const applied=wars.battlefields ? {units:[...before, {...proposed,frontService:postingFor(proposed,position.controller,game.gameDate)}],orders}
    : applyUnitOpBatch(before,orders,[{op:"spawn",unit:proposed}],{
    markers:world.markers,unitTypes:world.unitTypes,gameDate:game.gameDate,round:game.round,era:eraSettingOf(world),
  });
  const result=applied.units.find(unit=>unit.id===id);
  if(!result||result.type!==type||(result.unitType??"")!==own||
    result.ownerCode!==proposed.ownerCode||result.lng!==proposed.lng||result.lat!==proposed.lat||
    result.strength!==proposed.strength||result.status!==proposed.status)
    reject("The native spawn did not accept the requested formation exactly.");
  if(!same(applied.units.filter(unit=>unit.id!==id),before)||!same(applied.orders,orders))
    reject("Native spawn would alter existing formations or standing orders. Repair the registry first.");
  // The native spawn is normally model-authored and stamps ai. This explicit
  // administrative path preserves provenance without claiming player intent.
  const unit={...result,source:"admin",...(draft.personnel!=null?{personnel:draft.personnel}:{})};
  const next={...world,units:[...before,unit]};
  const capped=enforceUnitVolume(next,{playerCode:resolve(game.country)});
  if(!same(capped.units,next.units)||!same(capped.pendingUnitOrders,next.pendingUnitOrders))
    reject("Native formation limits would remove an existing or newly created formation.");
  const summary="Administratively created "+unit.name+" ("+unit.ownerCode+", "+unit.type+", "+unit.strength+"%) at "+unit.lng+", "+unit.lat+". No recruitment or fiscal transaction.";
  const recorded=recordGmChange(next,{id,kind:"other",summary,round:game.round,date:game.gameDate,at});
  if(!recorded.gmChanges.some(change=>change.id===id))reject("The administrative receipt could not be recorded.");
  return {world:recorded,unit,position,receipt:recorded.gmChanges.find(change=>change.id===id)};
}
