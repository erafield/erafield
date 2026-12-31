/*! erafield | Fleet commissions use the same hulls as the naval simulation. */
import { addGameDays, diffGameDays, isCanonicalGameDate } from "../gameDates.js";
import { readMilitary, seaWorth } from "../fronts/military.js";
import { equipFormation } from "../fronts/recruitment.js";
import { transportFiguresOf } from "../militaryStats.js";
import { resourcesOf } from "../warResources.js";
import { eraSettingOf } from "../warSettings.js";
import { eraOf } from "../unitMotion.js";
import { FLEET_KINDS_BY_ERA, HOME_WATERS_KM, NAVY_REBUILD_DAYS, commissionStrength } from "./engine.js";
import { fleetRegistry, FLEET_RESERVE, FITTING_OUT_DAYS } from "./fleetRegistry.js";

const fold = value => String(value??"").trim().toLowerCase();
export function commissionFleet(world, game, choice, chart, weight) {
  const owner = game.country, date = game.gameDate || game.startDate;
  if (!owner || !isCanonicalGameDate(date) || !choice.id || world.units.some(unit => unit.id === choice.id))
    throw new Error("Refresh the fleet list and try again.");
  if ((world.allowedUnitTypes?.length && !world.allowedUnitTypes.includes("naval")) ||
      seaWorth(readMilitary(transportFiguresOf(world, owner))) === 0)
    throw new Error("This country cannot field a navy in this scenario.");
  const {lng,lat} = choice;
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng)>180 || Math.abs(lat)>90 || (!lng&&!lat)
    || !chart?.sea(lng,lat) || !chart.landNear(owner,lng,lat,HOME_WATERS_KM) || !chart.coastOff(owner,[lng,lat]))
    throw new Error("Choose water off your own coast to commission a fleet.");
  const prior = world.naviesRaised?.find(row=>fold(row.country)===fold(owner));
  const fleets = fleetRegistry(world.units,{includePending:true,includeCommitted:true});
  const count = fleets.filter(unit=>fold(unit.ownerCode)===fold(owner)).length;
  if (fleets.length >= 4096 || count >= 12) throw new Error("The fleet roster is full.");
  const live = count > 0;
  if (!live && prior && !(diffGameDays(prior.date,date)>=NAVY_REBUILD_DAYS))
    throw new Error("Your navy is still rebuilding after the loss of its last fleet.");
  if (resourcesOf(world.warResources,owner)<FLEET_RESERVE)
    throw new Error("Insufficient war resources for this fleet.");
  const readyOn = addGameDays(date, FITTING_OUT_DAYS);
  if (!readyOn) throw new Error("Fitting out would end outside the calendar.");
  const unit = {id:choice.id, name:String(choice.name??"").trim().slice(0,100)||owner+" Fleet",
    ownerCode:owner, type:"naval", source:choice.source==="ai"?"ai":"player", lng,lat, status:"idle", posture:"holding",
    ...(choice.unitType?{unitType:choice.unitType}:{}), ...(choice.eventId?{eventId:choice.eventId}:{}),
    frontService:{kind:"fleet",readyOn},
    commissionedOn:date, strength:commissionStrength(weight),
    composition:String(choice.composition??"").trim().slice(0,200)||FLEET_KINDS_BY_ERA[eraOf(date,eraSettingOf(world))]};
  return {...world, units:[...world.units,unit], warResources:equipFormation(world.warResources,owner,{reserve:FLEET_RESERVE})};
}
