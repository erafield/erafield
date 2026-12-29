/*! Open Historia — the war room's fortified lines and fleets as shapes for the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Besides its planned movements (warRoomGeometry.js), the war room marks on
// its map what it builds and what it sails (WarRoomMarks.jsx):
//
//   lines    every fortified line on the map (runtime/warGeography.js
//            fortifications): solid once it stands, broken while it is being
//            built, its colour and weight by its level; and the line the
//            player has drawn and not yet ordered built, dotted, in the colour
//            of the level picked for it
//   fleets   the player's fleets: a ring round each, brighter round the one
//            picked out; the ring of the station each is told to patrol; and
//            a course ending at a navigation mark
//
// The colours are flat, one a level: brass for a palisade, deepening through
// amber and rust to red, and bone for a line nobody passes.
//
// Pure: it takes the world's records and gives GeoJSON, so it is tested without a map.

import clip from "polygon-clipping";
import { AIR_TINT, airControl } from "../GameUI/warAirMission.js";
import { addGameDays, compareGameDates } from "../../runtime/gameDates.js";
import { mapRing } from "../../../server/mapDistance.js";
import { currentMapMeasure } from "../../runtime/mapMeasure.js";

export const LINE_COLOURS = Object.freeze({ 3: "#d8c27a", 4: "#d9ad4f", 5: "#e09440", 6: "#e07a36", 7: "#d95f30", 8: "#c9452c", 9: "#b02d2a", 10: "#f4f7fb" });
export const FLEET_COLOURS = Object.freeze({ fleet: "#c9a54c", picked: "#e9b949", course: "#91c7d7" });
export const AIR_COLOURS = Object.freeze({ range: "#87c6bd", mission: "#e2c680" });
const RING_POINTS = 48;
const EARTH_KM = 6371;
const RAD = Math.PI / 180;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const placeOf = (point) => (Array.isArray(point) && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1])) ? [Number(point[0]), Number(point[1])] : null);

// The colour of a line of a level (held to 3..10).
export const lineColour = (level) => LINE_COLOURS[Math.max(3, Math.min(10, Math.round(Number(level)) || 5))];

// Whether a line is still being built on a date: the engine's own rule (runtime/fronts/walls.js standsOn).
export const stillBuilding = (line, date) => {
  if (!line?.building) return false;
  const done = addGameDays(line.building.since, Math.max(0, Math.round(Number(line.building.days) || 0)));
  return !(done && compareGameDates(done, date) <= 0);
};

// The fortified lines, and the line drawn and not yet ordered built, as one GeoJSON collection.
//   lines    world.fortifications, as warGeography.js normalizeFortifications keeps them
//   draft    [[lng, lat]...] of the line drawn, or null; `level` the level picked for it
//   player   the player's country, whose own lines are marked so
//   date     the game's date, which says which lines stand
export const lineFeatures = ({ lines = [], draft = null, level = 5, player = "", date = "" } = {}) => {
  const features = [];
  for (const line of list(lines)) {
    const points = list(line?.points).map(placeOf).filter(Boolean);
    if (points.length < 2) continue;
    features.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: points },
      properties: {
        what: stillBuilding(line, date) ? "building" : "line",
        level: Math.round(Number(line.level)) || 5,
        colour: lineColour(line.level),
        own: Boolean(fold(player)) && fold(line.owner) === fold(player),
        label: clean(line.name),
      },
    });
  }
  const drawn = list(draft).map(placeOf).filter(Boolean);
  if (drawn.length >= 2) {
    features.push({ type: "Feature", geometry: { type: "LineString", coordinates: drawn }, properties: { what: "draft", level: Math.round(Number(level)) || 5, colour: lineColour(level), own: true, label: "" } });
  }
  return { type: "FeatureCollection", features };
};

// A ring of `km` round a place on the globe, as [lng, lat] points, closed.
export const ringAround = (lng, lat, km, points = RING_POINTS) => {
  // (A map that is not plain Mercator draws it by its own measure: server/mapDistance.js.)
  const measure = currentMapMeasure();
  if (!measure.plain) return mapRing(measure, lng, lat, Math.max(0, Number(km) || 0), points);
  const delta = Math.max(0, Number(km) || 0) / EARTH_KM;
  const phi = lat * RAD;
  const lambda = lng * RAD;
  const ring = [];
  for (let index = 0; index < points; index += 1) {
    const bearing = (index / points) * Math.PI * 2;
    const phi2 = Math.asin(Math.sin(phi) * Math.cos(delta) + Math.cos(phi) * Math.sin(delta) * Math.cos(bearing));
    const lambda2 = lambda + Math.atan2(Math.sin(bearing) * Math.sin(delta) * Math.cos(phi), Math.cos(delta) - Math.sin(phi) * Math.sin(phi2));
    ring.push([lambda2 / RAD, phi2 / RAD]);
  }
  // (Closed on its very first point, not on one worked out again a turn later.)
  ring.push(ring[0]);
  return ring;
};

// Only the selected player's wing is passed in. The dashed axis connects
// known endpoints of the latest assignment, without claiming a flight path.
// Keep operational identities out of the GeoJSON.
export const airFeatures = (view, country, battlefield) => {
  const features = [];
  const data = { type: "FeatureCollection", features };
  if (!view || !fold(country) || fold(view.owner) !== fold(country)
    || (!view.home && !fold(battlefield)) || fold(view.front) !== fold(battlefield)) return data;
  const { lng, lat, reach, targetLng, targetLat } = view;
  const valid = (x, y) => Number.isFinite(x) && Number.isFinite(y) && Math.abs(y) <= 90;
  const add = (what, type, coordinates, colour) => features.push({
    type: "Feature", geometry: { type, coordinates }, properties: { what, colour },
  });
  // A published side-wide observation can exist even if no wing of ours
  // flew. The control ring stays on the front, independently of selection.
  const { centre, margin } = view;
  if (!view.home && Array.isArray(centre) && valid(...centre) && Number.isFinite(margin)) {
    add("control", "Point", centre, AIR_TINT[airControl(margin)]);
  }
  // The range envelope is a union, never stacked fills. Co-located wings
  // contribute only the largest serviceable radius. Keep the selected wing
  // as a separate narrow outline so that shorter ranges remain legible.
  const wrap = (x, ref) => currentMapMeasure().flat ? x : x + 360 * Math.round((ref - x) / 360);
  const circle = (p, ref) => {
    const points = ringAround(p.lng, p.lat, p.reach, 144).map(([x,y]) => [wrap(x, p.lng), y]);
    if (points.length < 4 || points.some(([x,y],i) => !valid(x,y) || (i && Math.abs(x-points[i-1][0]) >= 180))) return null;
    const shift = wrap(p.lng, ref) - p.lng;
    return [points.map(([x, y]) => [x+shift, y])];
  };
  if (Array.isArray(view.ranges)) {
    const largest = new Map();
    for (const p of view.ranges) {
      if (!valid(p?.lng, p?.lat) || !Number.isFinite(p.reach) || p.reach <= 0) continue;
      const key = p.lng + "," + p.lat;
      if ((largest.get(key)?.reach ?? 0) < p.reach) largest.set(key, p);
    }
    const ref = lng ?? largest.values().next().value?.lng;
    const rings = [...largest.values()].map(p => circle(p, ref)).filter(Boolean);
    if (rings.length) {
      let outlines;
      try { outlines = clip.union(...rings); } catch { outlines = rings; }
      add("coverage", "MultiPolygon", outlines, AIR_COLOURS.range);
    }
  }
  for (const p of view.bases ?? []) {
    if (valid(p.lng,p.lat) && (p.lng !== lng || p.lat !== lat))
      add("field", "Point", [p.lng,p.lat], p.available ? "#a3c6c2" : "#b98176");
  }
  const pin = view.preview ?? view.patrol;
  if (valid(pin?.lng, pin?.lat)) {
    const c = pin.radius > 0 && circle({ ...pin, reach:pin.radius }, lng ?? pin.lng);
    if (c) add("patrol", "Polygon", c, AIR_COLOURS.mission);
    add("station","Point",[pin.lng,pin.lat],AIR_COLOURS.mission);
  }
  if (!valid(lng, lat) || !Number.isFinite(reach) || reach <= 0) return data;
  const base = [lng, lat];
  const ring = ringAround(lng, lat, reach, 144);
  // A range that crosses a pole is not a simple Mercator polygon. Avoid a
  // fill spanning the entire map if the projected perimeter jumps a turn.
  if (ring.length >= 4 && ring.every(([x, y], i) => valid(x, y) && (!i || Math.abs(x - ring[i - 1][0]) < 180))) {
    add("range", "Polygon", [ring], AIR_COLOURS.range);
  }
  add("base", "Point", base, AIR_COLOURS.range);
  if (view.home) return data;
  if (valid(targetLng, targetLat)) {
    const end = [targetLng + 360 * Math.round((lng - targetLng) / 360), targetLat];
    if (lng !== end[0] || lat !== end[1]) {
      add("assignment", "LineString", [base, end], AIR_COLOURS.mission);
      add("station", "Point", end, AIR_COLOURS.mission);
    }
  }
  return data;
};

// Fit a selected wing's reach in a single unwrapped copy of the map.
export function rangeBounds(data) {
  const ring = data?.features?.find(f => f.properties.what === "range")?.geometry.coordinates[0];
  if (!ring?.length) return null;
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (const [lng, lat] of ring) {
    west = Math.min(west, lng); east = Math.max(east, lng);
    south = Math.min(south, lat); north = Math.max(north, lat);
  }
  return east > west && north > south ? [[west, south], [east, north]] : null;
}

// The player's fleets, their stations and their courses, as one GeoJSON collection.
//   fleets   as runtime/naval/fleetOps.js fleetsOf lists them
//   picked   the id of the fleet picked out
export const fleetFeatures = ({ fleets = [], picked = "" } = {}) => {
  const features = [];
  for (const fleet of list(fleets)) {
    const at = placeOf([fleet?.lng, fleet?.lat]);
    if (!at) continue;
    const lit = Boolean(picked) && fleet.id === picked;
    const colour = lit ? FLEET_COLOURS.picked : FLEET_COLOURS.fleet;
    features.push({ type: "Feature", geometry: { type: "Point", coordinates: at }, properties: { what: "fleet", fleet: fleet.id, lit, colour } });
    const order = fleet.order;
    if (!order || !Number.isFinite(order.toLng) || !Number.isFinite(order.toLat)) continue;
    if (order.kind === "patrol" && order.radiusKm > 0) {
      features.push({ type: "Feature", geometry: { type: "LineString", coordinates: ringAround(order.toLng, order.toLat, order.radiusKm) }, properties: { what: "station", fleet: fleet.id, lit, colour } });
      continue;
    }
    if (order.kind !== "move") continue;
    // (The short way round: a destination across the date line is taken from the fleet's side of it.)
    const to = [order.toLng + 360 * Math.round((at[0] - order.toLng) / 360), order.toLat];
    const way = [at, to];
    features.push({ type: "Feature", geometry: { type: "LineString", coordinates: way }, properties: { what: "course", fleet: fleet.id, lit, colour: FLEET_COLOURS.course } });
    if (to[0] !== at[0] || to[1] !== at[1]) features.push({ type: "Feature", geometry: { type: "Point", coordinates: to }, properties: { what: "head", fleet: fleet.id, lit, colour: FLEET_COLOURS.course } });
  }
  return { type: "FeatureCollection", features };
};
