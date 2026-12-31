/*! erafield | Daily peacetime air policing. AGPL-3.0-or-later (see LICENSE). */
import { WEATHER, weatherOn } from "./weather.js";

const fold = name => String(name || "").trim().toLowerCase();
const list = value => Array.isArray(value) ? value : [];
const position = v => Number.isFinite(v?.lng) && Number.isFinite(v?.lat) && Math.abs(v.lng) <= 180 && Math.abs(v.lat) <= 90;
const pointKey = ({ lng, lat }) => lng + "," + lat;

// Only the order persists. Serviceability, assigned aircraft and actual
// flights come from the national roster, never a parallel home inventory.
export function readPatrols(raw) {
  const orders = new Map();
  for (const row of list(raw)) {
    const owner = typeof row?.owner === "string" ? row.owner.trim().slice(0, 120) : "";
    if (owner && !orders.has(fold(owner))) orders.set(fold(owner), { owner });
    if (orders.size >= 4096) break;
  }
  return orders;
}

// As in wartime, the national arm uses its controlled seat, then its
// largest controlled city. Policing also requires positive evidence that
// the base is domestic. A marked capital alone is insufficient.
export function homeStations(cities, grid, controllerOf, { locate, owners, domestic = false } = {}) {
  const stations = new Map(), rank = new Map();
  for (const city of list(cities)) {
    if (!position(city) || (!city.capital && !city.capitalOwner && !(city.population > 0))) continue;
    const cell = grid?.cellOf(city.lng, city.lat);
    const mark = cell >= 0 && grid.region[cell];
    const regionId = locate ? locate(city.lng, city.lat) : mark ? grid.ids[mark] : "";
    const held = regionId && typeof controllerOf === "function" ? controllerOf(regionId) : "";
    if (domestic && !held) continue;
    if (city.capitalOwner && held && fold(city.capitalOwner) !== fold(held)) continue;
    const owner = city.capitalOwner || held;
    if (!owner || (owners && !owners.has(fold(owner)))) continue;
    const score = city.capitalOwner ? Infinity : city.capital ? Number.MAX_SAFE_INTEGER : city.population;
    if ((rank.get(fold(owner)) ?? -1) >= score) continue;
    rank.set(fold(owner), score);
    stations.set(fold(owner), { owner, type: "defense", id: "home:" + owner, name: city.name, lng: city.lng, lat: city.lat,
      ...(domestic ? { regionId } : {}) });
  }
  return [...stations.values()];
}

// Resolve shapes outside the daily loop. The engine rechecks control of
// each actual region as borders move. No worker gets a locator closure.
export function patrolGeography({ cities, locate, controllerOf, owners, units, campaign }) {
  if (!locate || !owners?.size) return {};
  const airHomes = homeStations(cities, null, controllerOf, { owners, locate, domestic: true });
  const airRegions = new Map();
  for (const air of [...airHomes, ...list(campaign?.wings), ...list(units).filter(u => u?.type === "air")]) {
    if (!position(air) || !owners.has(fold(air.ownerCode ?? air.owner))) continue;
    airRegions.set(pointKey(air), air.regionId || locate(air.lng, air.lat));
  }
  return { airHomes, airRegions };
}

export function preparePatrols(run, get) {
  // A truce is not peace. A country involved in any open conflict yields
  // its entire roster to the normal daily assignment pass.
  const excluded = new Set();
  for (const war of run.wars.values()) if (war.status !== "ended") {
    for (const side of war.sides) for (const name of side) excluded.add(fold(name));
  }
  for (const battle of run.battles) if (!battle.home && ["active","frozen"].includes(battle.status)) {
    for (const side of battle.sides) for (const name of side) excluded.add(fold(name));
  }
  for (const base of list(run.input.airHomes)) {
    if (!excluded.has(fold(base.owner)) && base.regionId && fold(run.controllerOf(base.regionId)) === fold(base.owner)) {
      get(base.owner).home = base;
    }
  }
  for (const [key, { owner }] of run.airPatrols) {
    if (excluded.has(key)) continue;
    get(owner).patrolLeft = 2;
  }
}

export function assignPatrol(run, nation, wing, day) {
  if (!nation.patrolLeft || !wing.ready || !wing.stock || run.patrolUnavailable.has(wing.id)) return;
  const region = run.input.airRegions?.get(pointKey(wing));
  const controller = region ? run.controllerOf(region) : run.airChart?.controllerOf?.(wing.lng, wing.lat);
  // Base assignments already checked the live hull or agreement and
  // controller for this day. Unbased legacy wings still require dry land.
  if (!wing.fleetId && (!controller || fold(controller) !== fold(wing.host ?? wing.owner))) return;
  const forced = run.steer?.weather;
  const station = "patrol:" + pointKey(wing);
  const state = run.mech.weather ? (Object.hasOwn(WEATHER, forced) ? forced : weatherOn({
    seed: run.input.climateSeed ?? run.seed, date: run.dateOf(day), place: station, lat: wing.lat,
  }).state) : "clear";
  wing.mission = "patrol";
  wing.station = station;
  if (wing.baseId) {
    wing.targetLng = wing.patrol?.lng ?? wing.lng;
    wing.targetLat = wing.patrol?.lat ?? wing.lat;
  }
  wing.assigned = Math.min(wing.ready, nation.patrolLeft);
  nation.patrolLeft -= wing.assigned;
  if (!WEATHER[state].air) {
    wing.reason = "weather";
    return;
  }
  // Routine policing is an availability record, not a combat sortie or
  // combat bonus. Keep it out of the strike, loss and air superiority logs.
  wing.flown = wing.assigned;
}
