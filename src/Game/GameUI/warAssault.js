/*! erafield - assign a selected force to an objective line. AGPL-3.0-or-later. */
import { decodeTroops, savedWaypoint } from "../../runtime/fronts/codec.js";
import { ownTroopsOf } from "../../runtime/fronts/command.js";
import { pointInFrame, projectorOf } from "../../runtime/fronts/frame.js";
import { battlefieldSideOf } from "../../runtime/fronts/record.js";

const distance = ([x, y], [u, v]) => Math.hypot(x - u, y - v);
const compare = ([x, y], [u, v]) => x - u || y - v;

// Work in the same unwrapped, projected grid as the movement engine. Equal
// arc length keeps spacing independent of pointer speed and stroke direction.
export function objectiveSlots(points, count) {
  if (!Number.isInteger(count) || count < 2 || points.length < 2) return [];
  const first = points[0], last = points.at(-1);
  if (!compare(first, last)) return [];
  const path = compare(first, last) > 0 ? points.slice().reverse() : points;
  const at = [0];
  for (let i = 1; i < path.length; i++) at.push(at.at(-1) + distance(path[i - 1], path[i]));
  let edge = 1;
  return Array.from({ length: count }, (_, i) => {
    if (i === 0) return path[0];
    if (i === count - 1) return path.at(-1);
    const d = at.at(-1) * i / (count - 1);
    while (edge < at.length - 1 && at[edge] < d) edge++;
    const t = (d - at[edge - 1]) / (at[edge] - at[edge - 1]);
    return path[edge - 1].map((n, k) => n + (path[edge][k] - n) * t);
  });
}

// Preserve lateral order across the line. For curved strokes or formations
// in depth, uncross intersecting marches. Each exchange shortens the pair.
// Put a bound on the work even for a hand-drawn loop and a very large army.
export function assignSlots(units, slots) {
  const [dx, dy] = slots.at(-1).map((v, i) => v - slots[0][i]);
  const along = ({ point: [x, y] }) => x * dx + y * dy;
  const sorted = units.slice().sort((a, b) => along(a) - along(b) || a.id - b.id);
  const orient = ([x, y], [u, v], [a, b]) => (u - x) * (b - y) - (v - y) * (a - x);
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (let i = 0; i < slots.length; i++) for (let j = i + 1; j < slots.length; j++) {
      const a = sorted[i].point, b = slots[i], c = sorted[j].point, d = slots[j];
      if (orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0) {
        [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
        changed = true;
      }
    }
    if (!changed) break;
  }
  return sorted;
}

export function assaultRoutes(record, player, troops, way, routes) {
  const side = battlefieldSideOf(record, player);
  if (![0, 1].includes(side) || record.home || record.status !== "active") return { error: "Select an active front to plan an assault." };
  const eligible = new Set(ownTroopsOf(record, side, player));
  if (!Array.isArray(troops) || troops.length < 2 || !troops.every(id => eligible.delete(id))) {
    return { error: "Select at least two of your own formations for a frontal assault." };
  }
  const { toCell, toLngLat } = projectorOf(record.frame);
  const slots = objectiveSlots(way.map(p => toCell(...p)), troops.length);
  const targets = slots.map(p => savedWaypoint(...toLngLat(...p)));
  if (!slots.length || new Set(targets.map(p => p.join(","))).size !== troops.length) {
    return { error: "Draw a longer, open line so every formation has its own destination." };
  }
  if (targets.some(p => !pointInFrame(record.frame, ...p))) return { error: "Keep the objective line inside this battlefield." };
  const roster = decodeTroops(record.troops[side]);
  const units = troops.map(id => ({ id, point: [roster[id].x, roster[id].y] }));
  const assault = 1 + routes.reduce((n, route) => Math.max(n, route.assault || 0), 0);
  const strokes = assignSlots(units, slots).map(({ id, point }, i) => ({
    troops: [id], way: [toLngLat(...point), targets[i]], direct: true, assault,
  }));
  return { strokes };
}
