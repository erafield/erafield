/*! erafield | Shared service intake for native orders and narrated deployments. AGPL-3.0-or-later. */
import { addGameDays, isCanonicalGameDate } from "./gameDates.js";
import { findUnitType, mayFieldUnitType } from "./unitTypes.js";
import { eraOf } from "./unitMotion.js";
import { transportFiguresOf } from "./militaryStats.js";
import { resourcesOf } from "./warResources.js";
import { eraSettingOf, warCapabilitiesOf } from "./warSettings.js";
import { airWorth, readMilitary } from "./fronts/military.js";
import { equipFormation } from "./fronts/recruitment.js";
import { readStocks } from "./fronts/airInventory.js";
import { airBasePlan, airPosition, AIR_REACH_KM, baseKey, baseText, MAX_BASES, MAX_WINGS_PER_COUNTRY, normalizeBasing } from "./fronts/airBases.js";
import { WING_RESERVE, WING_TRAINING_DAYS } from "./fronts/airReadiness.js";
import { kmBetween, measureOptions } from "./fronts/worldGrid.js";
import { engineMapOf, worldMeasureOf } from "../../server/mapDistance.js";
import { commissionFleet } from "./naval/commission.js";

const list = rows => Array.isArray(rows) ? rows : [];

// Commissioning organises existing aircraft. A delivered aircraft belongs to
// its aid wing already. Neither an order nor its narrative creates airframes.
function commissionWing(world, game, choice, chart) {
  const owner = game.country, key = baseKey(owner), date = game.gameDate || game.startDate;
  if (!AIR_REACH_KM[eraOf(date, eraSettingOf(world))] || world.warSettings?.mechanics?.air === false)
    throw new Error("Air operations are unavailable.");
  const pool = warCapabilitiesOf(world, date, owner).aircraft;
  const stock = readStocks(world.airCampaign?.stocks).get(key);
  const own = world.units.filter(u => u.type === "air" && baseKey(u.ownerCode) === key &&
    u.status !== "defeated" && u.strength !== 0);
  const wings = list(world.airCampaign?.wings);
  const ids = new Set([...wings, ...world.units.filter(u => u.type === "air")].map(w => w.id));
  const arm = wings.filter(w => w.arm && !w.delivery && baseKey(w.owner) === key && w.strength > 0);
  if (ids.size >= MAX_BASES || own.length >= MAX_WINGS_PER_COUNTRY)
    throw new Error("The air wing roster is full.");
  if (pool == null ? !airWorth(readMilitary(transportFiguresOf(world, owner))) :
    pool - (stock?.lost ?? 0) <= own.length + arm.length)
    throw new Error("There are no aircraft available for another wing.");
  if (resourcesOf(world.warResources, owner) < WING_RESERVE)
    throw new Error("Insufficient war resources for this wing.");
  if (!controls(chart, owner, choice)) throw new Error("Choose a location on land you control.");
  const plan = airBasePlan(world, { player: owner, date, chart });
  const measure = measureOptions(engineMapOf(worldMeasureOf(world)));
  const distance = site => kmBetween(choice.lng, choice.lat, site.lng, site.lat, measure);
  const bases = plan.bases.filter(b => b.available > 0 && controls(chart, owner, b));
  bases.sort((a, b) => distance(a) - distance(b) || (a.id < b.id ? -1 : 1));
  const basing = normalizeBasing(world.airCampaign?.basing);
  if (basing.orders.length >= MAX_BASES || basing.orders.some(order => order.wingId === choice.id))
    throw new Error("Refresh the airfield roster before adding this wing.");
  const readyOn = addGameDays(date, WING_TRAINING_DAYS);
  if (!readyOn) throw new Error("Training would end outside the calendar.");
  // Check capacity against the future split of the same pool, including all
  // other queued wings. The actual day of flight still rechecks the field.
  const unit = { ...choice, ownerCode: owner, name: choice.name || owner + " Air Wing",
    status: "idle", strength: 100, commissionedOn: date, frontService: { kind: "wing", readyOn } };
  const order = { owner, wingId: unit.id, patrol: null };
  basing.orders.push(order);
  const next = { ...world, units: [...world.units, unit], airCampaign: { ...world.airCampaign, basing } };
  // Each existing slot can occupy at most one airfield. Do not retry every
  // airfield in a large scenario if this country has no usable slot.
  for (const site of bases.slice(0, MAX_WINGS_PER_COUNTRY * 2 + 2)) {
    Object.assign(unit, { lng: site.lng, lat: site.lat });
    order.baseId = site.id;
    const forecast = airBasePlan(next, { player: owner, date: readyOn, chart });
    const wing = forecast.wings.find(w => w.id === unit.id);
    if (!wing?.ready || wing.baseId !== site.id) continue;
    const assigned = forecast.wings.filter(w => w.baseId === site.id);
    if (assigned.some(w => w.aircraft > 0 && w.readiness && !w.ready)) continue;
    next.warResources = equipFormation(world.warResources, owner, { reserve: WING_RESERVE });
    return next;
  }
  throw new Error("Build, repair or expand an airfield before commissioning this wing.");
}

function controls(chart, owner, point) {
  if (chart?.controllerOf) return baseKey(chart.controllerOf(point.lng, point.lat)) === baseKey(owner);
  const map = chart?.landingMap;
  if (map?.locate && map.holderOf) {
    const id = map.locate(point.lng, point.lat);
    return !!id && baseKey(map.holderOf(id)) === baseKey(owner);
  }
  return chart?.holds?.(owner, point.lng, point.lat) === true;
}

// The caller supplies the authenticated owner, campaign date, map and
// military weight. The request supplies identity and intent only.
export function commissionService(world, game, request, chart, weight) {
  const type = request?.type, id = baseText(request?.id), owner = baseText(game?.country);
  const date = game?.gameDate || game?.startDate;
  if (!owner || !isCanonicalGameDate(date) || !["air", "naval"].includes(type) ||
      !id || request.id !== id || /^(air-arm:|national-air\||delivered-air\|)/i.test(id) ||
      list(world.units).some(u => u.id === id) || list(world.airCampaign?.wings).some(w => w.id === id))
    throw new Error("Refresh the service roster before commissioning a unit.");
  const custom = request.unitType && findUnitType(world.unitTypes, request.unitType);
  if ((request.unitType && (!custom || custom.base !== type || !mayFieldUnitType(custom, owner))) ||
      (world.allowedUnitTypes?.length && !world.allowedUnitTypes.includes(type)))
    throw new Error("This unit type is unavailable for this country.");
  if (!airPosition(request) || (!request.lng && !request.lat)) throw new Error("Choose a valid location on the map.");
  const choice = { id, type, lng: request.lng, lat: request.lat,
    source: request.source === "player" ? "player" : "ai",
    name: String(request.name ?? "").trim().slice(0, 100),
    composition: String(request.composition ?? "").trim().slice(0, 200),
    ...(custom ? { unitType: custom.id } : {}),
    ...(request.eventId ? { eventId: baseText(request.eventId, 200) } : {}),
    ...(type === "air" && ["fighter", "bomber", "mixed"].includes(request.airRole) ? { airRole: request.airRole } : {}) };
  const roster = { ...world, units: list(world.units) };
  return type === "naval" ? commissionFleet(roster, game, choice, chart, weight) : commissionWing(roster, game, choice, chart);
}
