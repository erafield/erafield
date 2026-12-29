/*! erafield | Naval invasion planning. AGPL-3.0-or-later (see LICENSE). */
// Naval invasions use the native passenger ships and sea pathfinder. A city
// on a held coast is a departure port. An explicit crossing may not silently
// relocate to a different sea, start a war, or substitute another city.
import { fittingUntilDate } from "../naval/fleetRegistry.js";
import { nearestCell, seasOf } from "./worldGrid.js";
import { findWay } from "./wayfinder.js";
import { INTERCEPT_REACH_KM } from "./transports.js";

const fold = name => String(name || "").trim().toLowerCase();
const portName = city => String(city?.name || "").replace(/\s+/g, " ").trim().slice(0, 120).trim();
const round = value => Math.round(value * 1000) / 1000;
const pair = place => [round(place.lng), round(place.lat)];
export const pointForLanding = value => Array.isArray(value) && value.length === 2 &&
  value.every(Number.isFinite) && Math.abs(value[1]) <= 90;

function coastCell(grid, point) {
  if (!grid || !pointForLanding(point)) return -1;
  const cell = grid.cellOf(...point);
  if (cell < 0 || !grid.land[cell] || !grid.region[cell]) return -1;
  return nearestCell(grid, cell, 1, next => grid.land[next] < grid.full) < 0 ? -1 : cell;
}

export function shoreHolder({ grid, holderOf }, point) {
  const cell = coastCell(grid, point);
  return cell < 0 ? "" : holderOf(grid.ids[grid.region[cell]]) || "";
}

export function landingPorts(map, owner) {
  const ports = [];
  if (!owner || !map?.grid) return ports;
  for (const city of map.cities || []) {
    if (!city?.name || city.lng == null || city.lat == null) continue;
    const [lng, lat] = pair(city);
    if (fold(shoreHolder(map, [lng, lat])) === fold(owner)) ports.push({ name: portName(city), lng, lat });
  }
  return ports.sort((a, b) => a.name.localeCompare(b.name) || a.lng - b.lng || a.lat - b.lat);
}

export function heldPort(map, owner, place) {
  return !!place && fold(shoreHolder(map, pair(place))) === fold(owner) &&
    map.cities?.some(city => city?.name && portName(city) === place.name &&
      round(city.lng) === place.lng && round(city.lat) === place.lat);
}

// A nearby active friendly fleet must be able to reach the sea the ship
// actually uses. Use the same range as surface interception. A fleet may be
// in a harbour on the landward edge of that water.
export const FLEET_COVER_KM = INTERCEPT_REACH_KM.naval.sea;
export function supportingFleet(grid, units, owner, from, start = null, date) {
  if (!grid || !from) return null;
  const seas = seasOf(grid);
  const cell = grid.cellOf(...(start || pair(from)));
  const water = start ? cell : nearestCell(grid, cell, 1, next => !!seas[next]);
  const sea = seas[water];
  if (!sea) return null;
  return (Array.isArray(units) ? units : []).find(unit => unit?.id && fold(unit.type) === "naval" &&
    fold(unit.ownerCode) === fold(owner) && unit.strength > 0 && !unit.committedTo &&
    !unit.storyVessel && !unit.pending && !fittingUntilDate(unit, date) &&
    !["pending", "defeated"].includes(fold(unit.status)) && fold(unit.posture) !== "withdrawing" &&
    Number.isFinite(unit.lng) && Number.isFinite(unit.lat) &&
    grid.km(unit.lng, unit.lat, from.lng, from.lat) <= FLEET_COVER_KM &&
    nearestCell(grid, grid.cellOf(unit.lng, unit.lat), 2, next => seas[next] === sea) >= 0) || null;
}

// Ordinary orders accept an inland destination and find a nearby shore.
// Explicit invasions must instead sail from and to the player's two picks.
export function crossingAt(grid, from, to, { way, landing }) {
  if (!way?.length || way.length < 2 || !landing || landing[0] !== to.lng || landing[1] !== to.lat) return false;
  const touches = (place, point) => {
    const cell = grid.cellOf(...point);
    return cell >= 0 && grid.land[cell] < grid.full &&
      nearestCell(grid, grid.cellOf(...pair(place)), 1, next => next === cell) >= 0;
  };
  return touches(from, way[0]) && touches(to, way.at(-1));
}

export function previewLanding(map, { owner, units, from, target, hostile, year, date }) {
  const { grid, holderOf } = map;
  if (!heldPort(map, owner, from)) return { error: "no-origin" };
  if (!pointForLanding(target)) return { error: "no-shore" };
  const to = { lng: round(target[0]), lat: round(target[1]) };
  const holder = shoreHolder(map, pair(to));
  if (!holder || !hostile(holder)) return { error: "no-shore" };
  const trip = findWay(grid, { medium: "sea", from: pair(from), to: pair(to), year,
    holderOf, hostile, friendly: name => fold(name) === fold(owner) });
  if (trip.error || !crossingAt(grid, from, to, trip)) return { error: "no-sea-way" };
  const fleet = supportingFleet(grid, units, owner, from, trip.way[0], date);
  if (!fleet) return { error: "no-navy" };
  return { ...trip, to: pair(to), holder, fleet };
}
