/*! Open Historia — the war room's shading of a battlefield's ground: supply, and a rehearsal's gains and losses © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run the tests: node --test src/Game/Map/warRoomCells.test.js
//
// Two things the war room shades on the map, each a set of a battlefield's
// cells (runtime/fronts/frame.js):
//
//   supply      how well supplied the ground each side holds is (the record's
//               brief.supply, runtime/fronts/battle.js supplyLevels): the
//               player's own ground at each level, and the other
//               side's that is cut off: "Supply on the War Room map" (the
//               owner's list, 2026-10-16)
//   rehearsal   what the player's side would gain and lose if time passed with
//               the orders as they stand (GameUI/warRoomRehearsal.jsx: the
//               period fought ahead of time, as a turn fights it): "run your
//               drawn orders a few days ahead on a copy of the battle ... and
//               show the projected front as a faint overlay"
//
// Each cell set is drawn as rectangles, one a run of cells along a row of the
// frame: exact, and few enough (a run a row where the line crosses it).
//
// Pure, and loads in plain Node.

import clip from "polygon-clipping";
import { mapKm } from "../../../server/mapDistance.js";
import { currentMapMeasure } from "../../runtime/mapMeasure.js";
import { ringAround } from "./warRoomMarks.js";
import { airControl, airMargin, AIR_TINT } from "../GameUI/warAirMission.js";
import { decodeFourMask, decodeMask } from "../../runtime/fronts/codec.js";
import { HOLDER_SIDE_A, HOLDER_SIDE_B } from "../../runtime/fronts/constants.js";
import { projectorOf } from "../../runtime/fronts/frame.js";
import { holderAt } from "../../runtime/fronts/record.js";

const EMPTY = Object.freeze({ type: "FeatureCollection", features: [] });

// The runs of cells along each row of a frame where `kindOf(cell)` names a kind, as polygons with that kind:
// [{ type: "Feature", properties: { kind }, geometry }].
export const cellRuns = (frame, kindOf) => {
  const { cols, rows } = frame;
  const { toLngLat } = projectorOf(frame);
  const corner = (x, y) => toLngLat(x, y).map((value) => Math.round(value * 1e5) / 1e5);
  const features = [];
  for (let row = 0; row < rows; row += 1) {
    let col = 0;
    while (col < cols) {
      const kind = kindOf(row * cols + col);
      if (!kind) {
        col += 1;
        continue;
      }
      let end = col + 1;
      while (end < cols && kindOf(row * cols + end) === kind) end += 1;
      features.push({
        type: "Feature",
        properties: { kind },
        geometry: { type: "Polygon", coordinates: [[corner(col, row), corner(end, row), corner(end, row + 1), corner(col, row + 1), corner(col, row)]] },
      });
      col = end;
    }
  }
  return features;
};

// The area of the cells `kindOf` names `kind`, in square kilometres.
const areaOf = (frame, kindOf, kind) => {
  const { kmAt } = projectorOf(frame);
  let km2 = 0;
  for (let row = 0; row < frame.rows; row += 1) {
    const km = kmAt(row + 0.5);
    for (let col = 0; col < frame.cols; col += 1) if (kindOf(row * frame.cols + col) === kind) km2 += km * km;
  }
  return Math.round(km2);
};

// Join only exposed cell edges. A border around each row of fill would
// stripe the region. Interior front lines are not airspace boundaries.
function perimeter(frame, inside, colour) {
  const { cols, rows } = frame;
  const stride = cols + 1;
  const edges = new Map();
  const link = (a, b) => {
    if (!edges.has(a)) edges.set(a, []);
    edges.get(a).push(b);
  };
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      if (!inside(i)) continue;
      const a = y * stride + x;
      const b = a + stride;
      if (!y || !inside(i - cols)) link(a, a + 1);
      if (x + 1 === cols || !inside(i + 1)) link(a + 1, b + 1);
      if (y + 1 === rows || !inside(i + cols)) link(b + 1, b);
      if (!x || !inside(i - 1)) link(b, a);
    }
  }
  const { toLngLat } = projectorOf(frame);
  const x = (k) => k % stride;
  const y = (k) => Math.floor(k / stride);
  const coordinates = [];
  for (const [start, outgoing] of edges) {
    while (outgoing.length) {
      // Each vertex has equal in/out degree, including diagonal contacts.
      const ring = [];
      let at = start;
      do {
        ring.push(at);
        at = edges.get(at).pop();
      } while (at !== start);
      // Soften the stair steps of the halo only, by at most half a cell.
      // Ground fills and areas keep the exact grid. Preserve tiny islands.
      const points = [];
      const n = ring.length;
      for (let i = 0; i < n; i++) {
        const a = ring[(i + n - 1) % n], b = ring[i], c = ring[(i + 1) % n];
        if (b - a === c - b) continue;
        const corner = (axis) => n < 16 ? axis(b) : (axis(a) + 2 * axis(b) + axis(c)) / 4;
        points.push(toLngLat(corner(x), corner(y)));
      }
      points.push(points[0]);
      coordinates.push(points);
    }
  }
  return { type: "Feature", properties: { kind: "rim", colour }, geometry: { type: "MultiLineString", coordinates } };
}

// Local reports are discs in the campaign's map measure, independent of the
// ground frame. In an overlap, only the closest reported sample applies.
// Calculate the equidistant edge on each intersecting ring before dissolving
// like-coloured cells. A short-range report cannot cut a hole outside its disc.
function nearer(ring, a, b, distance) {
  const offset = p => distance(p, a) - distance(p, b);
  const out = [];
  let prev = ring[0], d = offset(prev);
  for (const point of ring.slice(1)) {
    const next = offset(point);
    if ((d > 0) !== (next > 0)) {
      const t = d / (d - next);
      out.push(prev.map((n, i) => n + (point[i] - n) * t));
    }
    if (next <= 0) out.push(point);
    prev = point;
    d = next;
  }
  if (out.length < 3) return null;
  out.push(out[0]);
  return [out];
}

// Smooth only the display contour. The radius of one public sample sets
// the scale, so zooming or resizing the window never changes the boundary.
// Equally spaced vertices keep dense arcs from pulling the curve off course.
function reportContour(ring, span) {
  if (ring.length < 10 || !(span > 0)) return ring;
  const latitude = ring[0][1] * Math.PI / 180;
  const dx = Math.max(.02, Math.cos(latitude));
  const lengths = [0];
  for (let i=1; i<ring.length; i++) {
    lengths.push(lengths[i-1] + Math.hypot((ring[i][0]-ring[i-1][0])*dx,ring[i][1]-ring[i-1][1]));
  }
  const total = lengths.at(-1);
  if (!(total > span * 9)) return ring;
  const n = Math.min(2048, Math.max(48, Math.ceil(total * 5 / span)));
  const pts = [];
  let i = 1;
  for (let k=0; k<n; k++) {
    const d = k * total/n;
    while (i < ring.length-1 && lengths[i] < d) i++;
    const t = (d-lengths[i-1]) / (lengths[i]-lengths[i-1] || 1);
    pts.push(ring[i-1].map((x,j) => x + (ring[i][j]-x)*t));
  }
  const smooth = pts.map((p,k) => p.map((x,j) => {
    let v = x * 5;
    for (let r=1;r<=4;r++) v += (5-r)*(pts[(k+r)%n][j]+pts[(k+n-r)%n][j]);
    return v / 25;
  }));
  smooth.push(smooth[0]);
  return smooth;
}

export function airShading(record, side, date) {
  const zones = record?.brief?.air?.zones;
  if (record?.home || (date && date !== record?.asOf) || !Array.isArray(zones)
      || ![HOLDER_SIDE_A, HOLDER_SIDE_B].includes(side)) return EMPTY;
  const measure = currentMapMeasure();
  const distance = ([x, y], p) => mapKm(measure, x, y, p.lng, p.lat);
  const samples = [];
  for (const z of zones.slice(0, 256)) {
    const kind = airControl(airMargin({ brief: { air: z } }, side));
    if (kind === "unknown" || ![z?.lng, z?.lat, z?.radius].every(Number.isFinite)
      || Math.abs(z.lat) > 90 || !(z.radius > 0 && z.radius <= 10000)) continue;
    const origin = samples[0]?.lng ?? z.lng;
    const lng = measure.flat ? z.lng : z.lng + 360 * Math.round((origin - z.lng) / 360);
    const ring = ringAround(z.lng, z.lat, z.radius, 48).map(([x,y]) =>
      [measure.flat ? x : x + 360 * Math.round((lng - x) / 360), y]);
    if (ring.some(([x,y], i) => !Number.isFinite(x+y) || (i && Math.abs(x-ring[i-1][0]) >= 180))) continue;
    samples.push({ lng, lat:z.lat, radius:z.radius, kind, ring });
  }
  const groups = new Map();
  for (const a of samples) {
    const cuts = [];
    for (const b of samples) {
      if (a.kind === b.kind || distance([a.lng, a.lat], b) >= a.radius + b.radius) continue;
      const cut = nearer(b.ring, b, a, distance);
      if (cut) cuts.push(cut);
    }
    let area = [[a.ring]];
    try { if (cuts.length) area = clip.difference([a.ring], ...cuts); }
    catch { continue; } // A malformed sample must never blank the rest of the map.
    if (!area.length) continue;
    if (!groups.has(a.kind)) groups.set(a.kind, []);
    groups.get(a.kind).push(...area);
  }
  const features = [];
  const span = Math.min(...samples.map(s => Math.abs(s.ring[0][1] - s.lat)));
  for (const [kind, polys] of groups) {
    let coordinates;
    try { coordinates = clip.union(...polys); }
    catch { coordinates = polys; }
    coordinates = coordinates.map(poly => poly.map(ring => reportContour(ring, span)));
    features.push({ type: "Feature", properties: { kind }, geometry: { type: "MultiPolygon", coordinates } });
    features.push({ type: "Feature", properties: { kind:"rim", colour:AIR_TINT[kind] },
      geometry: { type:"MultiLineString", coordinates:coordinates.flat() } });
  }
  return { type:"FeatureCollection", features };
}

export const SUPPLY_TINT = Object.freeze({
  supplied: "#51e2e4", stretched: "#2978da", cut: "#182b76", unknown: "#8995a5", "theirs-cut": "#f4dfbb",
});

// Only our side's levels and the previously visible enemy pockets.
// Missing or partial reports never count as a healthy supply network.
export const supplyShading = (record, side) => {
  const frame = record?.frame;
  if (!frame || ![HOLDER_SIDE_A, HOLDER_SIDE_B].includes(side) || !record.field?.mask) return { data: EMPTY, areas: null };
  const size = frame.cols * frame.rows;
  const holders = decodeMask(record.field.mask, size);
  const levels = decodeFourMask(typeof record.brief?.supply === "string" ? record.brief.supply : "", size);
  const kinds = ["unknown", "supplied", "stretched", "cut"];
  const kindOf = (cell) => {
    if (holders[cell] === side) return kinds[levels[cell]];
    if (holders[cell] === 1 - side && levels[cell] === 3) return "theirs-cut";
    return "";
  };
  const { kmAt } = projectorOf(frame);
  const areas = { supplied: 0, stretched: 0, cut: 0, unknown: 0, theirsCut: 0 };
  let known = false;
  for (let row = 0; row < frame.rows; row++) {
    const area = kmAt(row + 0.5) ** 2;
    for (let col = 0; col < frame.cols; col++) {
      const kind = kindOf(row * frame.cols + col);
      if (!kind) continue;
      if (kind !== "unknown") known = true;
      areas[kind === "theirs-cut" ? "theirsCut" : kind] += area;
    }
  }
  for (const key of Object.keys(areas)) areas[key] = Math.round(areas[key]);
  const features = cellRuns(frame, kindOf);
  if (holders.includes(side)) features.push(perimeter(frame, (i) => holders[i] === side, known ? "#93dbf6" : "#c2ccd6"));
  return { data: { type: "FeatureCollection", features }, areas: known ? areas : null };
};

// ---- a rehearsal --------------------------------------------------------------------------------------

// What the player's `side` would gain ("gained") and lose ("lost") between a battlefield as it stands (`before`) and
// as a rehearsal leaves it (`after`): on the frame the rehearsal ends on, which may have grown; with the area of each.
export const rehearsalShading = (before, after, side) => {
  const frame = after?.frame;
  if (!frame || !after.field?.mask || (side !== HOLDER_SIDE_A && side !== HOLDER_SIDE_B)) return { data: EMPTY, gainedKm2: 0, lostKm2: 0 };
  const size = frame.cols * frame.rows;
  const now = decodeMask(after.field.mask, size);
  const { toLngLat } = projectorOf(frame);
  const then = new Uint8Array(size);
  for (let cell = 0; cell < size; cell += 1) {
    const col = cell % frame.cols;
    const [lng, lat] = toLngLat(col + 0.5, (cell - col) / frame.cols + 0.5);
    then[cell] = before ? holderAt(before, lng, lat) : now[cell];
  }
  const kindOf = (cell) => {
    if (now[cell] === then[cell]) return "";
    if (now[cell] === side && then[cell] === 1 - side) return "gained";
    if (now[cell] === 1 - side && then[cell] === side) return "lost";
    return "";
  };
  return {
    data: { type: "FeatureCollection", features: cellRuns(frame, kindOf) },
    gainedKm2: areaOf(frame, kindOf, "gained"),
    lostKm2: areaOf(frame, kindOf, "lost"),
  };
};
