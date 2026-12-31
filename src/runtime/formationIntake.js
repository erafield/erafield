/*! erafield | Native formation requests for campaigns and shared seats. AGPL-3.0-or-later. */
import { rosterOf } from "./nationalRoster.js";
import { isCanonicalGameDate, addGameDays } from "./gameDates.js";
import { eraOf, hashSeed, seaShareOf } from "./unitMotion.js";
import { mayFieldUnitType, findUnitType, LAND_UNIT_TYPES } from "./unitTypes.js";
import { warSettingsOf } from "./warSettings.js";
import { militaryLookup } from "./militaryStats.js";
import { isDissolvedPolity } from "./ownerNames.js";
import { formationPlan, equipFormation, serviceCosts } from "./fronts/recruitment.js";
import { MAX_TROOPS_PER_SIDE } from "./fronts/constants.js";
import { menPerFormation } from "./fronts/manpower.js";
import { availableReserveMen } from "./fronts/engine.js";
import { applyFleetOp } from "./naval/fleetOps.js";
import { commissionService } from "./serviceIntake.js";
import { training } from "./formationRoster.js";

const fold = v => String(v ?? "").trim().replace(/\s+/g," ").toLowerCase();
const planOf = type => formationPlan({base:type,specialty:"line",support:"none"});
const land = unit => LAND_UNIT_TYPES.includes(unit.type);
const refuse = message => { throw new Error(message); };
const unitName = name => String(name || "").trim().slice(0,100);
const held = (world, chart, x, y) => {
  const map = chart?.landingMap;
  const region = map?.locate?.(x,y);
  const owner = region && (world.groupAreas?.[region] || world.regionOwnershipOverrides?.[region] || map.holderOf(region));
  return {region,owner};
};

// Either verified home ground or a continuation of an existing overseas
// posting. One narrated operation cannot establish its own access rights.
function position(world,chart,owner,x,y,prior) {
  const {region,owner:holder} = held(world,chart,x,y);
  if (!region || !holder) refuse("Cannot verify land at this position.");
  if (fold(holder)===fold(owner)) return {region,home:true};
  const posted = prior.some(u => land(u) && !u.frontService?.post && !u.covert && !u.committedTo && !u.raisedForWar
    && u.status==="idle" && u.strength>0 && fold(u.ownerCode)===fold(owner)
    && ["expedition","garrison"].includes(u.frontService?.kind)
    && held(world,chart,u.lng,u.lat).region===region);
  if (!posted) refuse("No existing posting permits deployment here.");
  return {region,home:false};
}

// A request carries identity and intent. Military figures come from the
// country and scenario. No caller-supplied readiness, equipment or personnel.
export function recruitForces(world, request, context) {
  const {country:owner, date, chart, wars, readers={}, source="ai", eventId="", prior=world.units} = context;
  const id = String(request.id ?? "").trim();
  const custom = request.unitType && findUnitType(world.unitTypes,request.unitType);
  const type = custom?.base ?? request.type;
  const name = unitName(request.name) || "Unit";
  if (!wars?.battlefields || !isCanonicalGameDate(date) || !owner || isDissolvedPolity(world,owner))
    refuse("A current country and campaign date are required.");
  if (!id || id.length>120 || world.units.some(unit=>unit.id===id ||
    (fold(name)!=="unit" && fold(name)===fold(unit.name) && fold(unit.ownerCode)===fold(owner))))
    refuse("This formation already exists.");
  if ((request.unitType && (!custom || !mayFieldUnitType(custom,owner))) ||
    (world.allowedUnitTypes?.length && !world.allowedUnitTypes.includes(type)) ||
    (type==="naval" && !wars.navies) || (type==="air" && !wars.air))
    refuse("This formation type is unavailable.");
  const {lng,lat} = request;
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng)>180 || Math.abs(lat)>90 || (!lng&&!lat))
    refuse("Choose a valid map position.");
  const choice = {id,type,name,source,eventId,lng,lat,composition:String(request.composition??"").slice(0,200),
    ...(custom?{unitType:custom.id}:{})};
  if (type==="air" || type==="naval") {
    return commissionService(world,{country:owner,gameDate:date},{...choice,airRole:request.airRole},chart,readers.strengthOf?.(owner));
  }
  const plan=planOf(type);
  if (!plan) refuse("Unknown ground formation type.");
  const site=position(world,chart,owner,lng,lat,source==="player"?[]:prior);
  const own=world.units.filter(u=>land(u) && fold(u.ownerCode)===fold(owner));
  const standing=rosterOf(world,owner);
  if (own.length+(standing ? standing.count-standing.used : 0)>=MAX_TROOPS_PER_SIDE) refuse("This country's ground roster is full.");
  const rules=warSettingsOf(world);
  const militaryOf=readers.militaryOf ?? militaryLookup(world);
  const national=rules.mechanics.military && militaryOf(owner)?.menPerCounter;
  const personnel=Math.round(national || rules.menPerCounter || menPerFormation(eraOf(date,rules.era)));
  const left=availableReserveMen({...readers,militaryOf,mechanics:rules.mechanics,era:rules.era,fromDate:date,
    menEach:rules.menPerCounter,manpowerShare:rules.manpowerShare,nationalRosters:world.nationalRosters,battlefields:world.battlefields,units:world.units},owner);
  if (left<personnel) refuse("Insufficient manpower for this formation.");
  const readyOn=addGameDays(date,plan.days);
  if (!readyOn) refuse("Training would end outside the calendar.");
  const warResources=equipFormation(world.warResources,owner,plan);
  const unit={...choice,ownerCode:owner,regionId:site.region,status:"idle",posture:"holding",strength:100,
    frontService:{kind:"recruit",personnel,raisedOn:date,readyOn}};
  return {...world,warResources,units:[...world.units,unit]};
}

// Independent land formations can travel to controlled territory or a
// verified posting. A front owns its own movements, losses and releases.
export function orderForces(world, op, context) {
  const {date,chart,round,prior=world.units} = context;
  const unit=world.units.find(u=>u.id===op.unitId);
  if (!unit || unit.frontService?.post || unit.committedTo || unit.covert || unit.status==="pending" || unit.status==="defeated" || unit.strength<=0 ||
      world.units.some(u=>u!==unit && u.id===unit.id) || training(unit,date) ||
      !isCanonicalGameDate(date) || world.battlefields?.some(f=>f.status!=="closed" && f.named?.some(n=>n.unitId===op.unitId)))
    refuse("The formation is unavailable or assigned to a command.");
  if (op.op!=="move") refuse("The simulation controls losses and disbandment.");
  const to=[op.toLng,op.toLat];
  if (!to.every(Number.isFinite) || Math.abs(to[0])>180 || Math.abs(to[1])>90) refuse("Invalid destination.");
  const owner=unit.ownerCode;
  if (unit.type==="naval") {
    if (!context.wars.navies) refuse("Naval operations are disabled.");
    const result=applyFleetOp(world,{op:"station",unit:unit.id,to,order:op.posture==="patrol"?"patrol":"move"},
      {player:owner,date,round,chart,at:date});
    if (result.error) refuse(result.error);
    return result.world;
  }
  if (!land(unit) || unit.type==="garrison") refuse("This unit cannot march.");
  position(world,chart,owner,...to,prior);
  const order={id:"march-"+hashSeed(JSON.stringify([unit.id,date,to])),unitId:unit.id,kind:"move",
    toLng:to[0],toLat:to[1],issuedAt:date,issuedRound:round,
    seaShare:seaShareOf(unit,{lng:to[0],lat:to[1]},([x,y])=>!!chart.landingMap.locate(x,y))};
  return {...world,units:world.units.map(u=>u===unit ? {...u,status:"moving",posture:"transit",orderId:order.id,eventId:context.eventId} : u),
    pendingUnitOrders:[...(world.pendingUnitOrders??[]).filter(o=>o.unitId!==unit.id),order]};
}

export function nationalServiceCosts(world) {
  const costs=serviceCosts(world?.battlefields);
  for (const unit of world?.units??[]) {
    if (!unit.frontService?.raisedOn || !land(unit) || unit.strength<=0) continue;
    if (unit.frontService.division && unit.committedTo) continue;
    const country=unit.ownerCode,key=fold(country);
    costs.set(key,{country,monthly:(costs.get(key)?.monthly??0)+(formationPlan(unit.frontService.division)??planOf(unit.type)).monthly});
  }
  return costs;
}
