import clipping from "polygon-clipping";
import { fromLonLat, toLonLat } from "ol/proj.js";
import RBush from "ol/structs/RBush.js";
import { EDITOR_REGION_DECIMALS } from "./editorZoomPrecision.js";
import { BORDER_CLEANUP } from "./topologySweep.js";

const LIMIT = Math.PI * 6378137;
const SCALE = 10 ** EDITOR_REGION_DECIMALS;
const identical = (a, b) => a[0] === b[0] && a[1] === b[1];
const transform = (mp, fn) => mp.map(poly => poly.map(ring => ring.map(fn)));
const diskPoint = p => toLonLat(p).map(v => Math.round(v * SCALE) / SCALE);
const saved = mp => transform(mp, diskPoint);
const reload = mp => transform(mp, p => fromLonLat(p));
const fail = message => { throw new Error(message); };
const invalid = () => fail("Invalid or collapsed outline. Check the nearby regions or try a smaller stroke.");
const edgeSide = (a, b, p) => Math.sign((b[0]-a[0])*(p[1]-a[1]) - (b[1]-a[1])*(p[0]-a[0]));

// Reject invalid input before a boolean operation can silently repair it.
// Matching endpoints are legal only between consecutive sides of this ring.
function checkPolygon(poly) {
  const edges = new RBush();
  if (!poly.length) invalid();
  for (const ring of poly) {
    if (ring.length < 4 || !identical(ring[0], ring.at(-1))) invalid();
    for (let i = 1; i < ring.length; i++) {
      const a = ring[i-1], b = ring[i];
      if (a.length !== 2 || !a.every(Number.isFinite) || identical(a,b)) invalid();
      const bounds = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
      for (const edge of edges.getInExtent(bounds)) {
        const { p, q } = edge;
        if (edge.ring === ring && (edge.i === i-1 || (i === ring.length-1 && edge.i === 1))) {
          if (edgeSide(a,b,p) || edgeSide(a,b,q)) continue;
          if ((q[0]-p[0])*(b[0]-a[0]) + (q[1]-p[1])*(b[1]-a[1]) > 0) continue;
          invalid();
        }
        if (edgeSide(a,b,p) * edgeSide(a,b,q) <= 0 && edgeSide(p,q,a) * edgeSide(p,q,b) <= 0) invalid();
      }
      edges.insert(bounds, { p:a, q:b, ring, i });
    }
  }
  if (poly.length > 1) {
    const normalized = clipping.union(poly);
    if (normalized.length !== 1 || normalized[0].length !== poly.length) invalid();
  }
}

function validate(mp, mask = false) {
  if (!mp.length) invalid();
  for (const poly of mp) checkPolygon(poly);
  // Imported masks sometimes store adjacent parts separately. Their
  // union is still protected. Never emit such a split in a new outline.
  if (!mask && mp.length > 1 && clipping.union(mp).length !== mp.length) invalid();
}

// A capsule connects consecutive samples even when a fast drag skips pixels.
function capsule(a, b, radius) {
  const angle = Math.atan2(b[1]-a[1], b[0]-a[0]);
  const ring = [];
  for (const [end, start] of [[b, -Math.PI/2], [a, Math.PI/2]]) {
    for (let i = 0; i <= 16; i++) {
      const t = angle + start + Math.PI * i / 16;
      ring.push([end[0] + radius * Math.cos(t), end[1] + radius * Math.sin(t)]);
    }
  }
  ring.push(ring[0]);
  return [ring];
}

export const MAX_BRUSH_POINTS = 512;
export function waterFootprint(points, radius) {
  if (!Number.isFinite(radius) || radius <= 0 || !points.length || points.length > MAX_BRUSH_POINTS) invalid();
  for (const p of points) {
    if (p.length !== 2 || !p.every(Number.isFinite)) invalid();
    if (p.some(x => Math.abs(x) + radius >= LIMIT)) fail("Keep this stroke inside the map. Paint each side of the date line separately.");
  }
  const segments = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i-1], b = points[i];
    if (Math.abs(a[0]-b[0]) > LIMIT) fail("Paint each side of the date line separately.");
    if (!identical(a,b)) segments.push(capsule(a,b,radius));
  }
  if (!segments.length) {
    const [x,y] = points[0];
    const ring = Array.from({length:32}, (_,i) => [x+radius*Math.cos(i*Math.PI/16), y+radius*Math.sin(i*Math.PI/16)]);
    return [[[...ring, ring[0]]]];
  }
  // Quantize only generated arc samples, never authored features. Identical
  // tangents from adjacent capsules can otherwise differ by a few ULPs.
  const unit = Math.min(0.0001, radius * 1e-7);
  const snapped = transform(segments, p => p.map(n => Math.round(n / unit) * unit));
  try {
    return clipping.union(...snapped);
  } catch {
    // Re-centre at the first sample and work in integer grid units.
    const local = transform(segments, p => p.map((v,i) => Math.round((v-points[0][i])/unit)));
    return transform(clipping.union(...local), p => p.map((v,i) => points[0][i]+v*unit));
  }
}

// At an oblique shoreline the new cut point can round onto the wrong
// side. A straight line in Mercator also curves in longitude/latitude.
// Retry only newly introduced intersections. Original shore vertices and
// the entire existing target are immutable. Recheck all three representations.
function insetCuts(output, footprint, blockers) {
  const keep = new Set();
  const index = new RBush();
  for (const mp of blockers) for (const poly of mp) for (const ring of poly) {
    for (let i=1; i<ring.length; i++) {
      const a = ring[i-1], b = ring[i];
      index.insert([Math.min(a[0],b[0]), Math.min(a[1],b[1]), Math.max(a[0],b[0]), Math.max(a[1],b[1])], { a, b });
    }
  }
  for (const mp of [footprint, ...blockers]) for (const poly of mp) for (const ring of poly) {
    for (const point of ring) keep.add(point.join(","));
  }
  return output.map(poly => poly.map(ring => {
    const points = ring.slice(0,-1).map(([x,y], i) => {
      if (keep.has([x,y].join(","))) return [x,y];
      const [a,b] = ring[i ? i-1 : ring.length-2], [c,d] = ring[i+1];
      const l = Math.hypot(x-a,y-b), r = Math.hypot(c-x,d-y);
      const grid = 4 * LIMIT / (180*SCALE) * Math.cosh(y/6378137);
      let offset = 0;
      // Measure projection error at this cut, using the original edge.
      for (const edge of index.getInExtent([x-grid,y-grid,x+grid,y+grid])) {
        const [u,v] = edge.a, dx = edge.b[0]-u, dy = edge.b[1]-v;
        const t = ((x-u)*dx+(y-v)*dy)/(dx*dx+dy*dy);
        if (t <= 0 || t >= 1 || Math.hypot(x-u-t*dx,y-v-t*dy) > grid) continue;
        const start = toLonLat(edge.a), end = toLonLat(edge.b);
        const [,projected] = fromLonLat([start[0],start[1]+t*(end[1]-start[1])]);
        offset = Math.max(offset, Math.abs(y-projected)*Math.abs(dx)/Math.hypot(dx,dy));
      }
      const factor = 1 + ((x-a)*(c-x)+(y-b)*(d-y))/(l*r);
      const margin = (offset+grid)/factor;
      if (!(margin < Math.min(l,r)/4)) return [x,y];
      // polygon-clipping emits outer rings CCW and holes CW. In both
      // cases the interior of the water lies on the left of the edge.
      return [x-margin*((y-b)/l+(d-y)/r), y+margin*((x-a)/l+(c-x)/r)];
    });
    return [...points,points[0]];
  }));
}

// Adjacent equal points have no edge. Imported rings may repeat a point and
// separate drag samples can round to the same coordinate on disk. Compact
// copies only, keeping every ring and checking all resulting topologies.
function compactRings(mp, key = p => p) {
  return mp.map(poly => poly.map(ring => {
    const points = [];
    let last;
    for (const point of ring) {
      const current = key(point);
      if (!last || !identical(last, current)) points.push(point);
      last = current;
    }
    if (points.length && identical(key(points[0]), last)) points[points.length-1] = points[0];
    return points;
  }));
}

function safeAfterSaving(output, masks) {
  const disk = saved(output), restored = reload(disk);
  for (const mp of [output, disk, restored]) validate(mp);
  for (const mask of masks) {
    const stored = saved(mask);
    if (clipping.intersection(output, mask).length || clipping.intersection(disk, stored).length ||
        clipping.intersection(restored, reload(stored)).length) return false;
  }
  return true;
}

// A region may be malformed at the far end of an imported coastline.
// Reject it unless a separating axis proves the ENTIRE polygon lies
// outside the stroke. Project both endpoints of every segment. The full
// radius covers its capsule, with an extra metre for save precision.
function clearOfStroke(poly,points,radius) {
  if (!poly[0]?.length) return false;
  for (let i=0; i<32; i++) {
    const x=Math.cos(i*Math.PI/16), y=Math.sin(i*Math.PI/16);
    const project=p=>p[0]*x+p[1]*y;
    const edge=Math.max(...points.map(project))+radius+1;
    if (poly.every(ring=>ring.every(p=>project(p)>edge))) return true;
  }
  return false;
}

// Source arrays are MultiPolygons in the editor projection. A selected water
// region can grow, but every existing region is a mask, even ownerless land.
export function planWater({ points, radius, masks, target = null }) {
  const footprint = waterFootprint(points, radius);
  let vertices = points.length * 35;
  for (const mp of target ? [...masks, target] : masks) {
    if (!mp.length) invalid();
    for (const poly of mp) for (const ring of poly) vertices += ring.length;
    if (vertices > BORDER_CLEANUP.maxUnionVertices) fail("This stroke touches too many vertices. Zoom in or use a smaller brush.");
  }
  masks = masks.map(mp => compactRings(mp).filter(poly => {
    // Broad-phase extent queries include unrelated islands and the corners
    // of long curved strokes. Narrow only demonstrably disjoint parts.
    if (!poly.length || !poly[0].length) return true;
    let left=Infinity, right=-Infinity, bottom=Infinity, top=-Infinity;
    for (const [x,y] of poly[0]) {
      left=Math.min(left,x); right=Math.max(right,x);
      bottom=Math.min(bottom,y); top=Math.max(top,y);
    }
    const distance = ([x,y]) => Math.hypot(Math.max(0,left-x,x-right), Math.max(0,bottom-y,y-top));
    const near = points.some((point,i) => {
      const prev = points[i-1] || point;
      const span = Math.hypot(point[0]-prev[0],point[1]-prev[1]);
      return !(distance(point) > radius + span + 1);
    });
    if (!near) return false;
    try { checkPolygon(poly); }
    catch (error) {
      if (clearOfStroke(poly,points,radius)) return false;
      throw error;
    }
    return true;
  })).filter(mp=>mp.length);
  const blockers = target ? [...masks, target] : masks;
  if (target) validate(target);
  try {
    return clipStroke(footprint, masks, target, blockers);
  } catch (error) {
    if (error.message.startsWith("No uncovered")) throw error;
    // A dense coast may produce a zero-width inlet or a cut that falls
    // inside land after projection. Retry against a temporary outer shore.
    // The target stays exact. The original masks remain the final authority.
    if (masks.length) {
      for (const margin of [1, 4, 16]) {
        const protectedCoast = masks.map(mp => guardCoast(mp, margin));
        try {
          return clipStroke(footprint, masks, target, [...protectedCoast, ...masks]);
        } catch { /* No partial geometry is committed. */ }
      }
    }
    throw error;
  }
}

// Offset each edge into the water by the save grid and a bound on the
// Mercator chord error (maximum second derivative times span squared / 8).
// Both input winding orders are supported. Near reversals use a limited
// miter, so short spikes cannot extend the mask far across the drawing.
function guardCoast(mp, margin) {
  return mp.map(poly => poly.map((ring, hole) => {
    const n = ring.length - 1;
    let area = 0;
    for (let i=0; i<n; i++) area += (ring[i][0]-ring[0][0])*(ring[i+1][1]-ring[0][1])
      - (ring[i+1][0]-ring[0][0])*(ring[i][1]-ring[0][1]);
    const side = Math.sign(area) * (hole ? -1 : 1);
    const normals = ring.slice(0,n).map(([x,y], i) => {
      const [u,v] = ring[i+1], length = Math.hypot(u-x,v-y);
      const grid = 4 * LIMIT / (180*SCALE) * Math.cosh(Math.max(Math.abs(y),Math.abs(v))/6378137);
      const bend = (v-y)**2 / (8*6378137) * Math.abs(u-x)/length;
      return [side*(v-y)/length, side*(x-u)/length, (grid + bend)*margin];
    });
    const guarded = normals.map(([x,y,g], i) => {
      const [u,v,h] = normals[(i+n-1)%n];
      const scale = Math.max(g,h) / Math.max(0.125, 1+x*u+y*v);
      return [ring[i][0]+scale*(x+u),ring[i][1]+scale*(y+v)];
    });
    return [...guarded,guarded[0]];
  }));
}

function clipStroke(footprint, masks, target, blockers) {
  const added = blockers.length ? clipping.difference(footprint, ...blockers) : footprint;
  if (!added.length) fail("No uncovered space here. Existing regions are protected.");
  const raw = target ? clipping.union(target, added) : added;
  validate(raw);
  const output = compactRings(raw, diskPoint);
  for (const inset of [false, true]) {
    const water = inset ? insetCuts(output, footprint, blockers) : output;
    if (!safeAfterSaving(water, masks)) continue;
    if (target && clipping.difference(target, water).length) continue;
    const painted = target ? clipping.difference(water, target) : water;
    if (painted.length) return { added: painted, output: water };
  }
  fail("This edge would overlap after saving. Move the stroke slightly or reduce its size.");
}
