// Editor-only boundary reduction. A point is removed from all incident rings
// together. Between the old two edges and their replacement the entire closed
// triangle must be empty, including islands that the chord never intersects.
import RBush from "ol/structs/RBush.js";
import { transform } from "ol/proj.js";
import { EDITOR_REGION_DECIMALS } from "./editorZoomPrecision.js";

const equal = (a, b) => a[0] === b[0] && a[1] === b[1];
const scale = 10 ** EDITOR_REGION_DECIMALS;
const positions = (p) => {
  const geo = transform(p, "EPSG:3857", "EPSG:4326").map(v => Math.round(v * scale) / scale);
  return [p, geo, transform(geo, "EPSG:4326", "EPSG:3857")];
};
const between = (a, b, p) =>
  p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]) &&
  p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1]);

// Ambiguous determinants count as contact. Only exact axis alignment or
// equality on an integer grid qualifies for lossless collinearity.
const side = (a, b, p) => {
  const l = (b[0] - a[0]) * (p[1] - a[1]);
  const r = (b[1] - a[1]) * (p[0] - a[0]);
  return Math.abs(l - r) <= (Math.abs(l) + Math.abs(r)) * 1e-14 ? 0 : Math.sign(l - r);
};
const straight = (a, v, b) => {
  if (!between(a, b, v)) return false;
  if ((a[0] === b[0] && a[0] === v[0]) || (a[1] === b[1] && a[1] === v[1])) return true;
  if (side(a, b, v)) return false;
  // Floating point values are dyadic rationals. Scale all six to integers
  // with the same denominator only for the rare ambiguous case.
  const values = [...a, ...v, ...b];
  let multiplier = 1;
  while (!values.every(x => Number.isInteger(x * multiplier))) {
    multiplier *= 2;
    if (!Number.isFinite(multiplier)) return false;
  }
  if (!values.every(x => Number.isFinite(x * multiplier))) return false;
  const [x, y, u, w, X, Y] = values.map(x => BigInt(x * multiplier));
  return (X - x) * (w - y) === (Y - y) * (u - x);
};
const on = (a, b, p) => !side(a, b, p) && between(a, b, p);
const contained = (a, b, c, p) => {
  if (on(a, b, p) || on(b, c, p) || on(c, a, p)) return true;
  const x = side(a, b, p), y = side(b, c, p), z = side(c, a, p);
  return x !== 0 && x === y && y === z;
};
const cuts = (a, b, p, q) => {
  // Contact only at a retained endpoint is allowed. Collinear overlap is not.
  if (on(p, q, a) && !equal(p, a) && !equal(q, a)) return true;
  if (on(p, q, b) && !equal(p, b) && !equal(q, b)) return true;
  return side(a, b, p) * side(a, b, q) < 0 && side(p, q, a) * side(p, q, b) < 0;
};
const blocked = (a, v, b, p, q) => {
  const outsideEnds = t => !equal(t, a) && !equal(t, b);
  return (!outsideEnds(p) && !outsideEnds(q)) ||
    (outsideEnds(p) && contained(a, v, b, p)) || (outsideEnds(q) && contained(a, v, b, q)) ||
    cuts(a, v, p, q) || cuts(v, b, p, q) || cuts(a, b, p, q);
};
const extent = (...points) => {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const point of points) for (const i of [0, 2]) {
    const [x, y] = point.pos[i];
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  }
  return box;
};
const distance = (a, b, p) => {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
const ground = y => 1 / Math.cosh(y / 6378137);
const invalid = () => { throw new Error("Check the selected outlines for invalid coordinates or open rings."); };

// Input is arrays of polygons (one for a Polygon), in the editor projection.
// Each outgoing edge owns its start occurrence. A shortcut retains every
// swallowed sample for testing subsequent shortcuts against the ORIGINAL line.
export function reduceCoverage(shapes, { movable, owners, lockBorders = false, meters = 0, toleranceAt = null }) {
  if (!Number.isFinite(meters) || meters < 0) invalid();
  const points = new Map(), edges = [], index = new RBush();
  const active = i => !movable || movable[i] === true;
  const pointFor = p => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)) invalid();
    const key = p[0] + "," + p[1];
    let point = points.get(key);
    if (!point) {
      point = { pos: positions(p), uses: [] };
      if (!point.pos.every(pair => pair.every(Number.isFinite))) invalid();
      points.set(key, point);
    }
    return point;
  };
  const rings = shapes.map((shape, owner) => shape.map(poly => poly.map(coords => {
    if (coords.length < 4 || !equal(coords[0], coords.at(-1))) invalid();
    const ring = { owner, nodes: [] };
    const nodes = ring.nodes;
    for (let i = 0; i < coords.length - 1; i++) {
      const point = pointFor(coords[i]);
      if (point === nodes.at(-1)?.point) continue;
      nodes.push({ point, ring });
    }
    if (nodes.length > 1 && nodes.at(-1).point === nodes[0].point) nodes.pop();
    if (nodes.length < 3) invalid();
    ring.size = nodes.length;
    const [x0, y0] = coords[0];
    let twiceArea = 0;
    for (let k = 1; k < coords.length; k++) {
      const [x, y] = coords[k - 1], [u, w] = coords[k];
      twiceArea += (x - x0) * (w - y0) - (y - y0) * (u - x0);
    }
    // A tolerance larger than an island must not turn it into a sliver.
    ring.remaining = Math.abs(twiceArea) * 0.1;
    nodes.forEach((node, i) => {
      node.prev = nodes[(i + nodes.length - 1) % nodes.length];
      node.next = nodes[(i + 1) % nodes.length];
      node.point.uses.push(node);
      edges.push(node);
    });
    return ring;
  })));
  index.load(edges.map(node => extent(node.point, node.next.point)), edges);
  let protectedPoints = 0, maxShift = 0;
  let candidates = [];
  for (const point of points.values()) {
    const uses = point.uses;
    if (!uses.some(node => active(node.ring.owner))) continue;
    const [one, two] = uses;
    if (uses.length > 2 || (two && (one.ring.owner === two.ring.owner ||
      (lockBorders && owners[one.ring.owner] !== owners[two.ring.owner]) ||
      !((one.prev.point === two.next.point && one.next.point === two.prev.point) ||
        (one.prev.point === two.prev.point && one.next.point === two.next.point))))) {
      protectedPoints++;
      continue;
    }
    candidates.push(point);
  }
  // Alternate adjacent candidates within a pass, avoiding a long greedy sweep.
  for (let pass = 1; candidates.length; pass++) {
    const deferred = [];
    let removed = 0;
    for (const point of candidates) {
      const { uses } = point;
      const first = uses[0];
      if (uses.some(n => n.ring.size <= 3)) continue;
      if (point.wait === pass) { deferred.push(point); continue; }
      const left = first.prev.point, right = first.next.point;
      const a = left.pos[0], v = point.pos[0], b = right.pos[0];
      const limit = toleranceAt ? toleranceAt(v[1]) : meters / ground(v[1]);
      if (!Number.isFinite(limit) || limit < 0 || left === right) continue;
      if (limit && distance(a, b, v) > limit) { deferred.push(point); continue; }
      let unsafe = false;
      for (let i = 0; i < 3; i++) {
        const x = left.pos[i], y = point.pos[i], z = right.pos[i];
        if (equal(x, z) || equal(x, y) || equal(y, z) ||
          ((!limit || !side(x, z, y)) && !straight(x, y, z))) { unsafe = true; break; }
      }
      if (unsafe) { protectedPoints++; continue; }
      const area = Math.abs((v[0] - a[0]) * (b[1] - a[1]) - (v[1] - a[1]) * (b[0] - a[0]));
      if (uses.some(n => area > n.ring.remaining)) { protectedPoints++; continue; }
      const samples = limit ? [...(first.prev.samples || []), v, ...(first.samples || [])] : [];
      for (const p of samples) {
        const d = distance(a, b, p);
        if (limit && d > (toleranceAt ? toleranceAt(p[1]) : meters / ground(p[1]))) { unsafe = true; break; }
      }
      if (unsafe) continue;
      const near = index.getInExtent(extent(left, point, right));
      for (const edge of near) {
        if (edge.point === point || edge.next.point === point) continue;
        for (let i = 0; i < 3; i++) {
          if (blocked(left.pos[i], point.pos[i], right.pos[i], edge.point.pos[i], edge.next.point.pos[i])) {
            unsafe = true;
            break;
          }
        }
        if (unsafe) break;
      }
      if (unsafe) { protectedPoints++; continue; }
      for (const node of uses) {
        const { prev, next } = node;
        index.remove(node);
        prev.next = next;
        next.prev = prev;
        prev.samples = samples;
        node.samples = null;
        node.gone = true;
        node.ring.size--;
        node.ring.remaining -= area;
        index.update(extent(prev.point, next.point), prev);
      }
      left.wait = right.wait = pass;
      removed++;
    }
    if (!removed) break;
    candidates = deferred;
  }
  // Measure the final outlines, not an intermediate shortcut.
  for (const edge of edges) {
    if (!edge.samples) continue;
    for (const p of edge.samples) {
      maxShift = Math.max(maxShift, distance(edge.point.pos[0], edge.next.point.pos[0], p) * ground(p[1]));
    }
  }
  const output = rings.map((shape, owner) => shape.map((poly, pi) => poly.map((ring, ri) => {
    const original = shapes[owner][pi][ri];
    if (ring.size === ring.nodes.length && !active(owner)) return original;
    const coords = ring.nodes.filter(node => !node.gone).map(node => node.point.pos[0]);
    return [...coords, coords[0]];
  })));
  return { output, protectedPoints, maxShift };
}
