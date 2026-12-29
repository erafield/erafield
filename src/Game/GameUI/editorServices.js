/*! erafield | Service planning on the scenario map. AGPL-3.0-or-later (see LICENSE). */
import { mapKm, worldMeasureOf } from "../../../server/mapDistance.js";
import { airBasePlan, indexAirCities, baseKey, airPosition, MAX_BASES } from "../../runtime/fronts/airBases.js";
import { frontCitiesOf } from "../../runtime/frontCities.js";
import { normalizeUnitTypes } from "../../runtime/unitTypes.js";
import { createStartingUnit, startingUnitPoint } from "../../runtime/startingUnitAuthoring.js";
import { airDesignerChart, editAirfield, editWing } from "./designerAir.js";

export const fleetStances = Object.freeze([
  ["patrol", "Patrol"], ["holding", "Hold"], ["assaulting", "Seek battle"],
  ["blockade", "Blockade"], ["withdrawing", "Withdraw"], ["transit", "Escort"]
]);
export const MAX_FLEET_BATCH = 12;

export function serviceChart(world, regions, cities, date) {
  const chart = airDesignerChart(world, regions, frontCitiesOf(cities, world, { gameDate: date }));
  return { ...chart, forOwner: indexAirCities(chart) };
}

export function servicePlan(world, owner, date, chart) {
  if (!owner || !chart) return null;
  return airBasePlan(world, { player: owner, date, chart: chart.forOwner(owner), designer: true });
}

// These are view data only. Aircraft inventory is always kept in the same
// dated ledger as the Air editor. A runway does not create a wing.
export function serviceMarkers(world, owner, date, chart) {
  const plan = servicePlan(world, owner, date, chart);
  if (!plan) return [];
  const based = new Map();
  for (const wing of plan.wings) {
    if (!wing.ready || !wing.baseId || wing.blocked) continue;
    const previous = based.get(wing.baseId);
    if (!previous || previous.reach < wing.reach) based.set(wing.baseId, wing);
  }
  return plan.bases.map(b => {
    const wing = based.get(b.id);
    return {
      id: "airfield:" + b.id, type: "airfield", ownerCode: owner, name: b.name,
      lng: b.lng, lat: b.lat, strength: b.condition,
      ...(wing && world?.warSettings?.mechanics?.air !== false ? { reach: wing.reach, patrol: wing.patrol } : {})
    };
  });
}

function position(world, coords) {
  const [x,y] = coords ?? [];
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const lng = worldMeasureOf(world).flat ? x : x - 360 * Math.floor((x + 180) / 360);
  if (!airPosition({ lng, lat: y })) return null;
  return { lng: Number(lng.toFixed(5)), lat: Number(y.toFixed(5)) };
}

export function airDrop({ world, owner, plan, station, wing, wings, chart, coords, action, name, id }) {
  const point = position(world, coords);
  if (!point || !plan || !chart || !owner) return { error: "Choose a point inside the map." };
  const measure = worldMeasureOf(world);
  const distance = b => mapKm(measure, b.lng, b.lat, point.lng, point.lat);
  const value = world.warSettings;
  if (action === "patrol") {
    const base = plan.bases.find(b => b.id === wing?.baseId);
    const available = base && wing ? Math.floor(wing.reach - distance(base)) : 0;
    if (available < 1) return { error: "Choose a patrol center within wing range." };
    const radius = Math.min(available, plan.rule.wings?.[wing.slot]?.patrol?.radius ?? 100);
    return { warSettings: editWing(value, owner, wings, wing.slot, { baseId: base.id, patrol: { ...point, radius } }), site: base.id };
  }
  if (plan.mode === "auto") return { error: "Choose Mixed or Placed only before placing an airfield." };
  if (!chart.holds(owner, point.lng, point.lat)) return { error: "Choose land held by the selected country." };
  if (action === "move" && !station) return { error: "Select an airfield to move." };
  if (plan.bases.some(b => !(action === "move" && b.id === station?.id) && distance(b) < 0.1))
    return { error: "An airfield already occupies this location." };
  const site = action === "move" ? station : { id, owner, name, capacity: plan.rule.capacity, condition: 100 };
  const sites = value?.airBases?.bases ?? [];
  if (sites.length >= MAX_BASES && !sites.some(b => b.id === site.id)) return { error: "The scenario has reached its airfield limit." };
  return { warSettings: editAirfield(value, { ...site, ...point }), site: site.id };
}

export function fleetRoster(world, owner) {
  return (world.units ?? []).filter(u => u.type === "naval" && baseKey(u.ownerCode) === baseKey(owner));
}

// The naval engine reads these formations directly. Never invent a second
// count or shadow inventory, and never write half a group on a failed drop.
export function fleetDrop({ world, owner, countries, chart, coords, fields, count = 1, moveId, makeId }) {
  const point = position(world, coords);
  if (!point || !startingUnitPoint(point.lng, point.lat)) return { error: "Choose a valid map position." };
  if (!chart?.isLand || chart.isLand(point.lng, point.lat)) return { error: "Choose open water for this fleet." };
  const units = world.units ?? [];
  const existing = fleetRoster(world, owner);
  if (moveId) {
    const ship = existing.find(u => u.id === moveId);
    if (!ship) return { error: "Select a fleet to move." };
    return { units: units.map(u => u === ship ? { ...u, ...point } : u), selected: moveId };
  }
  if (!Number.isInteger(count) || count < 1 || count > MAX_FLEET_BATCH)
    return { error: "Choose between 1 and 12 fleets." };
  if (!fleetStances.some(([id]) => id === fields?.posture)) return { error: "Choose a valid fleet posture." };
  const types = normalizeUnitTypes(world.unitTypes);
  const taken = new Set(units.map(u => u.id));
  const added = [];
  for (let i=0; i<count; i++) {
    const id = makeId();
    if (taken.has(id)) return { error: "Starting unit identities are invalid." };
    const name = count === 1 ? fields.name : (fields.name ?? "").trim() + " " + (i + 1);
    if (!String(fields.name ?? "").trim()) return { error: "Give the fleet a name before placing it." };
    const check = createStartingUnit(id, { ...fields, type: "naval", ownerCode: owner, name }, point, types, countries);
    if (check.error) return check;
    taken.add(id);
    added.push({ ...check.unit, posture: fields.posture });
  }
  return { units: [...units, ...added], selected: added[0].id };
}
