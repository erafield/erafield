/*! War Room authoring. Changes remain in a single scenario draft until Save. */
import {formDiffers} from "../../runtime/editorForm.js";
import {normalizeUnitTypes} from "../../runtime/unitTypes.js";
import {createStartingUnit,startingUnitPoint} from "../../runtime/startingUnitAuthoring.js";
import {MAX_COMMANDS,MAX_TROOPS_PER_SIDE} from "../../runtime/fronts/constants.js";
import {FLEET_POSTURES} from "../../runtime/naval/fleetOps.js";
import {startingMilitaryCountries,planDeploymentSave,planStartingFrontSave,startingFrontsDraft,eligibleStartingUnit} from "./designerStartingMilitary.js";

const fields=["units","scenarioFronts","warSettings","unitTypes"];
export const readDeployment=world=>({
 units:world.units??[],scenarioFronts:startingFrontsDraft(world.scenarioFronts??[]),
 warSettings:world.warSettings??null,unitTypes:world.unitTypes??[]
});
export const replaceSide=(rows,side,value)=>Array.from({length:Math.max(rows?.length??2,side+1)},(_,i)=>i===side?value:rows?.[i]??null);
export const unitOwner=u=>u?.ownerCode??u?.owner;
export const editFront=(draft,index,front)=>({...draft,scenarioFronts:draft.scenarioFronts.map((row,i)=>i===index?front:row)});
export const armyList=(front,side)=>front?.armies?.[side]??[];
export const withArmies=(front,side,armies)=>{
 const next={...front,armies:replaceSide(front.armies??front.sides.map(()=>[]),side,armies)};
 if(!next.armies.some(a=>a.length))delete next.armies;
 return next;
};
export function withRoster(front,side,ids,mode=front.deployment?.[side]?.mode??(front.troops[side]?"fill":"placed")){
 const full=mode==="fill";
 const deployment=replaceSide(front.deployment??front.sides.map(()=>null),side,mode&&(full||ids.length)?{mode,ids}:null);
 const total=full?Math.max(front.troops[side],ids.length,front.sides.length-1):mode==="placed"?ids.length:front.troops[side];
 const next={...front,deployment,troops:replaceSide(front.troops,side,total)};
 if(!deployment.some(Boolean))delete next.deployment;
 return next;
}
export function attachArmy(front,side,army){
 const prev=armyList(front,side);
 if(!army.ids.length)throw Error("Select at least one formation.");
 const touched=new Set(army.ids);
 const others=prev.map(a=>a.id===army.id?army:{...a,ids:a.ids.filter(id=>!touched.has(id))}).filter(a=>a.ids.length);
 if(!prev.some(a=>a.id===army.id))others.push(army);
 if(others.length>MAX_COMMANDS)throw Error("This side has no free army commands.");
 const ids=[...new Set([...(front.deployment?.[side]?.ids??[]),...army.ids])];
 if(ids.length>MAX_TROOPS_PER_SIDE)throw Error("This side has reached its formation limit.");
 return withArmies(withRoster(front,side,ids),side,others);
}
export function detachUnits(front,side,ids){
 const discard=new Set(ids);
 const remaining=armyList(front,side).map(a=>({...a,ids:a.ids.filter(id=>!discard.has(id))})).filter(a=>a.ids.length);
 const roster=front.deployment?.[side];
 if(!roster||!roster.ids.some(id=>discard.has(id)))return front;
 const keep=roster.ids.filter(id=>!discard.has(id));
 // Keeping an explicit empty roster leaves the returned units at home.
 // An absent roster would let proximity put them straight back on the line.
 return withArmies(withRoster(front,side,keep,keep.length?roster.mode:"fill"),side,remaining);
}
export function makeUnits(world,fields,points,makeId=()=> "unit_"+crypto.randomUUID()){
 const types=normalizeUnitTypes(world.unitTypes),countries=startingMilitaryCountries(world);
 const names=new Set((world.units??[]).filter(u=>unitOwner(u)===fields.ownerCode).map(u=>u.name));
 let serial=1;
 return points.map(([lng,lat])=>{
  const label=fields.name.trim();
  let name=label;
  if(label&&(points.length>1||names.has(label)))do{name=serial+++". "+label;}while(names.has(name));
  const made=createStartingUnit(makeId(),{...fields,name},{lng,lat},types,countries);
  if(made.error)throw Error(made.error);
  names.add(name);
  return made.unit;
 });
}
export function relocate(units,ids,points){
 if(ids.length!==points.length)throw Error("Could not place every formation on this line.");
 const positions=new Map(ids.map((id,i)=>[id,points[i]]));
 return units.map(unit=>{
  const pos=positions.get(unit.id);
  if(!pos)return unit;
  const point=startingUnitPoint(...pos);
  if(!point)throw Error("Choose a valid map position.");
  return {...unit,...point,...(Object.hasOwn(unit,"regionId")?{regionId:""}:{})};
 });
}
export function availableLandUnits(draft,index,side,owner){
 const elsewhere=new Set(draft.scenarioFronts.flatMap((f,i)=>f.sides.flatMap((_,s)=>i===index&&s===side?[]:f.deployment?.[s]?.ids??[])));
 return draft.units.filter(u=>eligibleStartingUnit(u,[owner])&&!elsewhere.has(u.id));
}
// Infer create/move intent from exact positions. Validate all records against the
// existing editor constraints, including mixed roster, airfield and type changes.
export function planRoomSave(world,original,draft){
 const worldPatch={};
 for(const key of fields)if(formDiffers(world[key],original[key]))return {error:"The scenario changed in another editor. Reopen the War Room before saving."};
 const baseline=readDeployment(original);
 for(const key of fields)if(formDiffers(draft[key],baseline[key]))worldPatch[key]=draft[key];
 const context={...world,...worldPatch};
 if(worldPatch.unitTypes&&normalizeUnitTypes(worldPatch.unitTypes).length!==worldPatch.unitTypes.length)return {error:"Check the custom unit types."};
 if(worldPatch.units){
  const before=new Map(baseline.units.map(u=>[u.id,u]));
  const placements=[],postures=new Map();
  const units=draft.units.map(unit=>{
   const prior=before.get(unit.id);
   if(!prior||prior.lng!==unit.lng||prior.lat!==unit.lat)placements.push({id:unit.id,kind:prior?"move":"create",point:{lng:unit.lng,lat:unit.lat}});
   if(unit.type!=="naval"||prior?.posture===unit.posture||!FLEET_POSTURES.includes(unit.posture))return unit;
   postures.set(unit.id,unit.posture);
   const copy={...unit};if(prior&&Object.hasOwn(prior,"posture"))copy.posture=prior.posture;else delete copy.posture;
   return copy;
  });
  const result=planDeploymentSave({...context,units:world.units},baseline.units,units,placements);
  if(result.error)return result;
  worldPatch.units=result.worldPatch.units.map(u=>postures.has(u.id)?{...u,posture:postures.get(u.id)}:u);
 }
 if(worldPatch.scenarioFronts){
  const result=planStartingFrontSave({...context,...worldPatch,scenarioFronts:world.scenarioFronts},world.scenarioFronts??[],draft.scenarioFronts);
  if(result.error)return result;
  worldPatch.scenarioFronts=result.worldPatch.scenarioFronts;
 }
 return {worldPatch};
}
