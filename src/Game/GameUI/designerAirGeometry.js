/*! Coverage follows the same scenario projection and distances as sorties. */
import { mapRing } from "../../../server/mapDistance.js";

// A geographic circle across the date line stays continuous. If it surrounds
// a pole, close the fill at the top or bottom edge of the Mercator display.
export function previewRing(measure, {lng,lat}, km) {
  const ring = mapRing(measure,lng,lat,km,144);
  let prev = lng;
  const path = ring.map(([x,y]) => {
    prev = measure.flat ? x : x + 360 * Math.round((prev - x) / 360);
    return [prev,Math.min(85.05113,Math.max(-85.05113,y))];
  });
  const first = path[0], last = path.at(-1);
  if (!measure.flat && Math.abs(last[0] - first[0]) > 180) {
    const edge = lat > 0 ? 85.05113 : -85.05113;
    path.push([last[0],edge],[first[0],edge],first);
  }
  return path;
}

export function previewRanges(plan, wing) {
  const bases = new Map(plan.bases.map(b => [b.id,b]));
  const ranges = new Map();
  for (const w of plan.wings) {
    const base = bases.get(w.baseId);
    if (!base || !base.available || !(w.reach > 0) || !(w.ready > 0)) continue;
    const key = JSON.stringify([base.id,w.reach]);
    if (!ranges.has(key) || w === wing) ranges.set(key,{base,reach:w.reach,selected:w === wing});
  }
  return [...ranges.values()];
}
