/*! erafield - local air missions and control samples. AGPL-3.0-or-later (see LICENSE). */
import { TROOP_UNITS } from "./constants.js";
import { unwrapLng } from "./frame.js";
import { kmBetween } from "./worldGrid.js";

export const flightRadius = wing => wing.patrol?.radius ?? Math.min(300, wing.reach / 2);
const km = (a, b, measure) => kmBetween(a.lng, a.lat, b.lng, b.lat, measure);
export const flightCovers = (wing, lng, lat, measure) => {
  if (!wing.baseId) return true; // Pre-basing campaigns keep their front-wide behaviour.
  return kmBetween(wing.lng, wing.lat, lng, lat, measure) <= wing.reach &&
    kmBetween(wing.targetLng, wing.targetLat, lng, lat, measure) <= flightRadius(wing);
};

export function groundPoint(battle, troop) {
  // Use the canonical precision of encodeTroops even between save points.
  const [lng, lat] = battle.place.toLngLat(Math.round(troop.x * TROOP_UNITS) / TROOP_UNITS,
    Math.round(troop.y * TROOP_UNITS) / TROOP_UNITS);
  return { lng: unwrapLng(lng), lat };
}

// The battlefield centre may be hundreds of kilometres from any troops.
// Favour a part of the actual line a previous wing has not already covered.
// A player-directed patrol flies at its fixed centre, including over water.
export function flightObjective(wing, front, measure) {
  if (!wing.baseId) return front;
  if (wing.patrol && km(wing, wing.patrol, measure) > wing.reach) return null;
  front.points ??= front.troops.map(t => groundPoint(front.battle, t));
  let best = Infinity, target = null;
  for (const point of front.points) {
    const distance = km(wing, point, measure);
    if (!(distance <= wing.reach)) continue;
    if (wing.patrol) {
      if (km(wing.patrol, point, measure) <= wing.patrol.radius) return wing.patrol;
      continue;
    }
    const score = distance + (point.assigned ?? 0) * wing.reach;
    if (score < best) { best = score; target = point; }
  }
  return target;
}

export function assignSector(wing, front, measure) {
  if (!wing.baseId) return;
  for (const p of front.points ?? []) {
    if (flightCovers(wing, p.lng, p.lat, measure)) p.assigned = (p.assigned ?? 0) + 1;
  }
}

// The brief only receives side-level samples from a uniform staggered
// lattice. No wing, airport, owner, patrol origin or formation ID crosses it.
// The renderer can interpolate adjacent points without colouring a whole
// battlefield or following a coastline. Combat always uses exact distances.
const ZONE_LIMIT = 256;

export function readAirZones(raw) {
  const zones = [];
  if (!Array.isArray(raw)) return zones;
  for (const sample of raw.slice(0, ZONE_LIMIT)) {
    if (!Number.isFinite(sample?.lng) || Math.abs(sample.lng) > 180 || !Number.isFinite(sample.lat) || Math.abs(sample.lat) > 90) continue;
    const { lng, lat, radius, holds, superiority } = sample;
    if (Number.isFinite(radius) && radius > 0 && radius <= 10000 && (holds === 0 || holds === 1)
      && Number.isFinite(superiority) && superiority >= 0 && superiority <= 1) zones.push({ lng, lat, radius, holds, superiority });
  }
  return zones;
}

export function controlSamples(battle, flights, evaluate) {
  const { toCell, toLngLat, kmAt } = battle.place;
  if (!toCell || !kmAt) return [];
  let size = 0;
  const patches = [];
  for (const wing of flights) {
    if (!wing.baseId) continue;
    const [x, y] = toCell(wing.targetLng, wing.targetLat);
    const reach = flightRadius(wing) / kmAt(y);
    if (!(reach > 0) || !Number.isFinite(reach + x + y)) continue;
    patches.push({ x, y, reach });
    size += reach * reach;
  }
  if (!patches.length) return [];
  const spacing = Math.sqrt(4 * size / ZONE_LIMIT);
  const seen = new Set(), zones = [];
  for (const { x, y, reach } of patches) {
    // Preserve small task areas even next to long-range flights.
    const step = Math.min(spacing, reach * .8);
    if (!(step > 0) || Math.abs(x / step) > 1e12 || Math.abs(y / step) > 1e12) continue;
    const min = Math.ceil((y - reach) / step), max = Math.floor((y + reach) / step);
    for (let j = min; j <= max; j++) {
      const shift = (j & 1) * 0.5;
      const start = Math.ceil((x - reach) / step - shift);
      const end = Math.floor((x + reach) / step - shift);
      for (let i = start; i <= end; i++) {
        const key = step + "," + i + "," + j;
        if (seen.has(key)) continue;
        seen.add(key);
        const [raw, lat] = toLngLat((i + shift) * step, j * step);
        const lng = unwrapLng(raw);
        const sky = evaluate(lng, lat);
        if (!sky) continue;
        const radius = Math.min(10000, Math.max(.01, Math.round(step * kmAt(j * step) * 80) / 100));
        zones.push({ lng: Math.round(lng * 1e5) / 1e5, lat: Math.round(lat * 1e5) / 1e5,
          radius, holds: sky.holds, superiority: Math.round(sky.superiority * 100) / 100 });
        if (zones.length === ZONE_LIMIT) return zones;
      }
    }
  }
  return zones;
}

export function sampleAirControl(zones, lng, lat, measure) {
  if (!Array.isArray(zones) || !Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  let best = Infinity, match = null;
  for (let n = 0; n < Math.min(zones.length, ZONE_LIMIT); n++) {
    const area = zones[n];
    if (!Number.isFinite(area?.radius) || !Number.isFinite(area.lng) || !Number.isFinite(area.lat)
      || !(area.holds === 0 || area.holds === 1) || !(area.superiority >= 0 && area.superiority <= 1)) continue;
    const distance = kmBetween(lng, lat, area.lng, area.lat, measure);
    if (distance <= area.radius && distance < best) { best = distance; match = area; }
  }
  return match;
}
