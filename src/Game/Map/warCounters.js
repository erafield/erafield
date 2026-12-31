/*! erafield - War Room counter layout. AGPL-3.0-or-later (see LICENSE). */
// War Room counters and hit testing use the same projected positions. Troop
// indices are scoped to one battlefield, one side and one run.
import { staffArrows } from "./warOrderInk.js";
import { TROOP_KINDS, TROOP_STATES } from "../../runtime/fronts/constants.js";
import { trackAt } from "../../runtime/fronts/replay.js";

const fold = (s) => String(s ?? "").trim().toLowerCase();
const layouts = new WeakMap();
const EMPTY = Object.freeze([]);

const listeners = new WeakMap();
export const watchWarLayout = (map, handler) => {
  listeners.set(map, handler);
  return () => { if (listeners.get(map) === handler) listeners.delete(map); };
};
export const publishWarLayout = (map, name, counters, battles) => {
  layouts.set(map, { name, counters, battles });
  listeners.get(map)?.();
};
export const clearWarLayout = (map) => layouts.delete(map);
export const warCounterHits = (map, battlefield) => {
  const view = layouts.get(map);
  return view?.name === battlefield ? view.counters : EMPTY;
};
export const warBattleAt = (map, battlefield, x, y) => {
  const view = layouts.get(map);
  if (!view || view.name !== battlefield) return null;
  return view.battles.findLast((mark) => Math.hypot(x - mark.x, y - mark.y) <= mark.radius + 3)?.event.id ?? null;
};

// Match the public battlefield view. Other nations' staff, orders and reserves
// are private. A missing track cannot put a formation at its future position.
export const warFormations = (view, side, country, day, toLngLat) => {
  const rows = [];
  if (!view || ![0, 1].includes(side)) return rows;
  const labels = new Map(view.named.map((row) => [row.s + "/" + row.i, row.name]));
  view.troops.forEach((troops, s) => troops.forEach((unit, index) => {
    const at = day == null ? unit : trackAt(view.replay?.tracks?.[s]?.[index], day);
    if (!at || !(at.strength > 0)) return;
    const owner = view.sides[s][unit.owner];
    if (!owner) return;
    const command = view.commands[s]?.[index];
    rows.push({
      index, side: s, owner, friendly: side === s, own: side === s && fold(owner) === fold(country),
      at: toLngLat(at.x, at.y), strength: at.strength, command: Number.isInteger(command) ? command : -1,
      kind: TROOP_KINDS[unit.kind], state: TROOP_STATES[at.state], label: labels.get(s + "/" + index) || "",
    });
  }));
  return rows;
};

// The front can bend back on itself. Reject even a short leader crossing
// a single cell edge, including a trip out and back across a salient. This
// is about where the formation stands, not the side it nominally belongs to.
export const intersects = (a, x, y, b, q) => {
  const dx = x - a.x;
  const dy = y - a.y;
  const ex = q.x - b.x;
  const ey = q.y - b.y;
  const det = dx * ey - dy * ex;
  if (!det) return false;
  const t = ((b.x - a.x) * ey - (b.y - a.y) * ex) / det;
  if (t <= 0.00001 || t > 1) return false;
  const u = ((b.x - a.x) * dy - (b.y - a.y) * dx) / det;
  return u >= 0 && u <= 1;
};

const touches = (edge, x, y, hw, hh) => {
  const { a, b } = edge;
  if (Math.max(a.x, b.x) < x - hw || Math.min(a.x, b.x) > x + hw
      || Math.max(a.y, b.y) < y - hh || Math.min(a.y, b.y) > y + hh) return false;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.abs(dx * (a.y - y) - dy * (a.x - x)) <= Math.abs(dx) * hh + Math.abs(dy) * hw;
};

// Search nearest first. Every candidate must be reachable from every member
// without crossing the front. Occupied space then costs more than a longer
// leader, and a leader crossing another costs more than a small displacement.
const slotsOf = (w, h) => {
  const slots = [];
  for (let col = -6; col <= 6; col += 1) {
    for (let row = -11; row <= 11; row += 1) {
      const dx = col * (w + 7) / 3;
      const dy = row * (h + 8) / 3;
      const cost = dx * dx + dy * dy;
      if (cost < 190 ** 2) slots.push({ dx, dy, cost });
    }
  }
  return slots.sort((a, b) => a.cost - b.cost);
};
// The campaign's standard icons keep their own footprint. Inside the
// room the painted face and the click rectangle share these dimensions.
const geometry = (width, height) => ({ width, height, slots: slotsOf(width, height) });
const faces = {
  campaign: [geometry(74, 38), geometry(86, 44)],
  nation: [geometry(48, 22), geometry(54, 24)],
  army: [geometry(56, 26), geometry(62, 28)],
  formation: [geometry(64, 34), geometry(70, 36)],
};
const slimFaces = {
  nation: [geometry(42, 18), geometry(46, 20)],
  formation: [geometry(54, 20), geometry(60, 22)],
};

// Proximity groups are geographic, independent of screen grid origins. A pan
// never shuffles the whole line between stacks. Only the distant national
// overview can combine armies. Each member still owns its original command.
export const counterLayout = ({
  rows, width, height, zoom, selected, highlight, battles = [], tips = [], edges = [],
  large = false, padding = 0, reserved = [], previous, minimumSpacing = 0, face = "campaign", classicCounters = true,
}) => {
  const styles = classicCounters || face === "campaign" ? faces : slimFaces;
  const { width: w, height: h, slots } = (styles[face] ?? styles.formation)[Number(large)];
  const national = face === "nation";
  const crowded = rows.length > 120;
  const close = crowded ? 0.96 : face === "detail" ? 0.86 : 0.74;
  const spacing = Math.max(minimumSpacing, national ? 4 : face === "army" ? 2.45
    : face === "stack" ? (crowded ? 1.3 : 1.08) : zoom > 8 ? 0.54 : zoom > 6 ? close : crowded ? 1.22 : 1);
  const groups = [];
  for (const row of rows) {
    const { x, y, side } = row;
    if (x < -w - padding || x > width + w + padding || y < -h - padding || y > height + h + padding) continue;
    const prior = previous?.get(row);
    let group;
    let best = 1;
    for (const candidate of groups) {
      if (candidate.side !== side || candidate.owner !== row.owner || (!national && candidate.command !== row.command)) continue;
      // Avoid repeatedly splitting and reforming a column when the saved
      // tracks drift a few pixels either side of the stacking distance.
      const together = prior && prior.box === previous.get(candidate.members[0])?.box;
      const d = (((x - candidate.cx) / (w * spacing)) ** 2 + ((y - candidate.cy) / (h * spacing)) ** 2)
        / (together ? 1.25 : 1);
      if (d >= best) continue;
      if (!national && edges.some(({ a, b }) => intersects(row, candidate.cx, candidate.cy, a, b))) continue;
      group = candidate;
      best = d;
    }
    if (!group) {
      group = {
        x, y, cx: x, cy: y, width: w, height: h, face, side, command: national ? -1 : row.command, owner: row.owner, friendly: row.friendly,
        own: row.own, lit: row.own && highlight >= 0 && row.command === highlight, picked: 0,
        indices: [], members: [], strength: 0, kind: row.kind, state: row.state,
      };
      groups.push(group);
    }
    group.indices.push(row.index);
    group.members.push(row);
    if (row.own && highlight >= 0 && row.command === highlight) group.lit = true;
    if (row.own && selected.has(row.index)) group.picked += 1;
    group.strength += row.strength;
    group.cx += (x - group.cx) / group.indices.length;
    group.cy += (y - group.cy) / group.indices.length;
    if (group.kind !== row.kind) group.kind = "mixed";
    if (group.state !== row.state) group.state = "mixed";
  }

  // Open the contact line between the two armies. When a stack is displaced
  // a fine leader lands at its true location. Reserve the battle pins first.
  const taken = battles.map(({ x, y, radius }) => ({ x, y, width: 2 * radius, height: 2 * radius, weight: 5 }));
  for (const tip of tips) {
    const size = tip.size ?? 31;
    taken.push({ x: tip.x, y: tip.y, width: size, height: size, weight: 2 });
  }
  taken.push(...reserved);
  const leaders = [];
  for (const group of groups) {
    const { cx, cy, members } = group;
    const prior = previous?.get(members[0]);
    const center = { x: cx, y: cy };
    // A national tab is an area total, without individual leaders. Anchor
    // it on the bank of an actual member nearest the centre of the group.
    const distance = p => (p.x - cx) ** 2 + (p.y - cy) ** 2;
    const anchors = national ? [members.reduce((a, b) => distance(a) < distance(b) ? a : b)] : members;
    const front = edges.filter((edge) => touches(edge, cx, cy, 250, 250));
    const nearby = taken.filter((box) => Math.abs(box.x - cx) < 290 && Math.abs(box.y - cy) < 250);
    const lines = leaders.filter((line) => touches(line, cx, cy, 245, 245));
    let least = Infinity;
    candidates: for (const slot of slots) {
      if (slot.cost >= least) break;
      // Preserve subpixel travel and favour the same leader offset, not
      // yesterday's absolute position. A moving column keeps its formation.
      const x = prior ? cx + (Math.abs(prior.dx - slot.dx) <= 0.5 ? prior.dx : slot.dx) : face === "campaign" ? Math.round(cx + slot.dx) : cx + slot.dx;
      const y = prior ? cy + (Math.abs(prior.dy - slot.dy) <= 0.5 ? prior.dy : slot.dy) : face === "campaign" ? Math.round(cy + slot.dy) : cy + slot.dy;
      if (x < w / 2 - padding || x > width - w / 2 + padding || y < h / 2 - padding || y > height - h / 2 + padding) continue;
      let score = slot.cost;
      if (prior) {
        const change = (slot.dx - prior.dx) ** 2 + (slot.dy - prior.dy) ** 2;
        score += Math.min(14000, change * 2);
      }
      for (const box of nearby) {
        const overlapX = (w + box.width) / 2 + 5 - Math.abs(box.x - x);
        if (overlapX <= 0) continue;
        const overlapY = (h + box.height) / 2 + 5 - Math.abs(box.y - y);
        if (overlapY > 0) score += (20000 + overlapX * overlapY * 90) * (box.weight ?? 1);
        if (score >= least) continue candidates;
      }
      let overhang = false;
      for (const edge of front) {
        for (const anchor of anchors) {
          if (intersects(anchor, x, y, edge.a, edge.b)) continue candidates;
        }
        if (!overhang && touches(edge, x, y, w / 2 + 8, h / 2 + 8)) {
          overhang = true;
          score += 38000;
          if (score >= least) continue candidates;
        }
      }
      for (const line of lines) {
        if (touches(line, x, y, w / 2 + 1, h / 2 + 1)) score += 2200;
        if (intersects(center, x, y, line.a, line.b)) score += 4600;
        if (score >= least) continue candidates;
      }
      if (score < least) {
        group.x = x;
        group.y = y;
        least = score;
      }
    }
    if (!national && (Math.abs(cx - group.x) > w / 2 || Math.abs(cy - group.y) > h / 2)) {
      leaders.push({ a: center, b: group });
    }
    group.strength = Math.round(group.strength / group.indices.length);
    taken.push(group);
  }
  const rank = (g) => g.picked ? 3 : g.lit ? 2 : g.own ? 1 : 0;
  return groups.sort((a, b) => rank(a) - rank(b));
};

// The engine gives a route one shared way, preceded in plansOf by the
// formation center. Keep its actual waypoints and supply every live starting
// position. A direct order has only the destination.
export const movementOrders = (plans, drafts, pointed, known = []) => {
  const issued = [];
  for (const plan of plans) {
    if (plan.kind !== "route" || !plan.picked?.length) {
      issued.push(...staffArrows(plan, Boolean(pointed) && pointed === plan.id));
      continue;
    }
    if (plan.done) continue;
    const way = plan.ways?.[0]?.slice(1);
    if (way?.length) issued.push({ troops: plan.picked, way, pathKey: JSON.stringify(way), draft: false, pointed: pointed === plan.id, begun: plan.begun });
  }
  for (const plan of known) issued.push(...staffArrows(plan, Boolean(pointed) && pointed === plan.id, true));
  // Keep the number in the drawer even if an earlier order has no live
  // formation to project. Redrawing or undoing uses the new list order.
  for (const [index, order] of drafts.entries()) {
    if (order.troops?.length && order.way?.length) {
      issued.push({
        troops: order.troops, way: order.direct ? order.way.slice(-1) : order.way, draft: true, number: index + 1,
        ...(order.assault ? { assault: order.assault } : {}),
        ...(pointed === order ? { pointed: true } : {}),
      });
    }
  }
  return issued;
};

export const projectMovement = (order, positions, project) => {
  const branches = order.origin ? [project(order.origin)] : order.troops.map((index) => positions.get(index)).filter(Boolean);
  const way = order.way.map(project);
  if (!branches.length || !way.length) return null;
  const center = branches.reduce((sum, p) => ({ x: sum.x + p.x / branches.length, y: sum.y + p.y / branches.length }), { x: 0, y: 0 });
  // A single projected trunk, resolved to a real start when bundled.
  const direct = way.length === 1;
  if (direct) {
    const target = way[0];
    const d = Math.max(1, Math.hypot(center.x - target.x, center.y - target.y));
    const k = Math.min(0.45, 54 / d);
    way.unshift({ x: target.x + k * (center.x - target.x), y: target.y + k * (center.y - target.y) });
  }
  return { ...order, way, branches, direct };
};
