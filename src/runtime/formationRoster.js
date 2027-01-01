/*! erafield | Persistent, map-backed War Room service records. AGPL-3.0-or-later. */
import { isCanonicalGameDate, diffGameDays } from "./gameDates.js";
import { personnelOfFormation, validPersonnel } from "./fronts/formationPersonnel.js";
import { readPost } from "./foreignForcesPolicy.js";
import { recruitOf } from "./fronts/recruitment.js";
import { LAND_UNIT_TYPES } from "./unitTypes.js";
import { readGroundCondition } from "./adminFormationDetails.js";

export { validPersonnel };
const fold = name => String(name ?? "").trim().toLowerCase();
const postings = ["home","reserve","expedition","garrison","recruit"];
export const training = (unit, date) => Boolean(unit.frontService?.readyOn
  && (diffGameDays(unit.frontService.readyOn,date) ?? -1) < 0);

export function readFrontService(raw, type) {
  if (!raw || typeof raw !== "object") return {};
  const land = LAND_UNIT_TYPES.includes(type);
  if (!(land ? postings.includes(raw.kind) : type === "naval" ? raw.kind === "fleet" : type === "air" && raw.kind === "wing")) return {};
  if (raw.kind === "recruit" && !isCanonicalGameDate(raw.readyOn)) return {};
  const post=land && readPost(raw.post);
  const division=land && recruitOf(raw.division, ["infantry","armor","artillery"].indexOf(type));
  return {frontService:{kind:raw.kind,
    ...(!post && ["expedition","garrison"].includes(raw.kind) && typeof raw.stationedIn==="string" && raw.stationedIn.trim()?{stationedIn:raw.stationedIn.trim().slice(0,200)}:{}),
    ...(post ? {post} : {}),
    ...(division ? {division} : {}),
    ...(land && validPersonnel(raw.personnel) ? {personnel:raw.personnel} : {}),
    ...(land ? readGroundCondition(raw.condition) : {}),
    ...(isCanonicalGameDate(raw.raisedOn) ? {raisedOn:raw.raisedOn} : {}),
    ...(isCanonicalGameDate(raw.readyOn) ? {readyOn:raw.readyOn} : {})}};
}

// A posting belongs to the unit's country, even on a different country's soil.
// An absent map cannot prove friendly ground. Keep the unit in reserve.
export function postingFor(unit, holder, date) {
  const prior = unit.frontService;
  if (unit.type === "naval" || unit.type === "air") return {...prior,kind:unit.type==="air"?"wing":"fleet"};
  const personnel = personnelOfFormation(unit);
  const kind = training(unit,date) ? "recruit" : !holder ? "reserve" :
    fold(holder) === fold(unit.ownerCode) ? "home" : unit.type === "garrison" ? "garrison" : "expedition";
  const service={...prior,kind,...(personnel ? {personnel} : {})};
  // This is a location for the host's roster only. It confers no rights.
  if (!prior?.post && (kind==="expedition" || kind==="garrison")) service.stationedIn=holder;
  else delete service.stationedIn;
  return readFrontService(service,unit.type).frontService;
}

// Maintain all countries, including those without a battlefield. Home arenas
// are a heavy simulation view and are only opened for seats that need one.
export function registerForces(world, date, holderAt) {
  let changed = false;
  const units = world.units.map(unit => {
    if (unit.storyVessel || unit.covert || unit.status==="pending" || unit.status==="defeated" || unit.strength<=0) return unit;
    const land = LAND_UNIT_TYPES.includes(unit.type);
    if (!land && !["naval","air"].includes(unit.type)) return unit;
    const prior = unit.frontService;
    if (prior && (!land || unit.committedTo || prior.post || training(unit,date))) return unit;
    const service = postingFor(unit,land ? holderAt(unit.lng,unit.lat) : "",date);
    if (prior && prior.kind===service.kind && prior.personnel===service.personnel && prior.stationedIn===service.stationedIn) return unit;
    changed=true;
    return {...unit,frontService:service};
  });
  return changed ? {...world,units} : world;
}
