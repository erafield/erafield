// Private exercise. Only exact common polygon segments on atlas land links.
// The opening owns the visibility grant. Nothing from a pointer grants sight.
import { isDeepStrictEqual as same } from "node:util";
import { ADVANCE_LEAST_KM } from "../../src/runtime/forces/advance.js";
import { kmBetween } from "../../src/runtime/forces/globe.js";
import { buildAtlas } from "../../src/runtime/forces/atlas.js";
import { normalizeForces } from "../../src/runtime/forces/state.js";

function requireThat(ok, why) {
  if (!ok) throw new Error("Sector: " + why);
}
const key = p => JSON.stringify(p);
const sorted = a => [...a].sort();
const validPoint = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);

function context(state, seat) {
  const { world, game } = state;
  const { opening, receipts } = world.landProof;
  const { sector, regions } = opening;
  const viewer = sector?.viewer;
  const war = world.wars.find(w => w.id === opening.wars[0].id);
  requireThat(viewer && seat.country === viewer && seat.campaignId === opening.campaignId
    && game.country === viewer && game.playerControl.revision === seat.revision
    && war?.status === "active" && war.sideA.includes(viewer), "invalid viewer or war");
  const forces = normalizeForces(world.forces);
  const army = forces.armies.find(a => a.id === sector.armyId && a.owner === viewer);
  const troops = forces.formations.filter(t => t.army === army?.id && t.owner === viewer)
    .sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  requireThat(army && troops.length, "missing army");
  const order = receipts.at(-1)?.command;
  const visible = new Set(sector.visible);
  const atlas = buildAtlas(structuredClone(regions));
  return { viewer, army, troops, order, visible, atlas, war, regions };
}

function boundaries(state, c) {
  const { visible, atlas, regions, war, viewer } = c;
  const { control } = state.world;
  const segments = new Map();
  for (const { id, geometry } of regions) {
    if (!visible.has(id) || geometry.type !== "Polygon") continue;
    const ring = geometry.coordinates[0];
    for (let i = 1; i < ring.length; i++) {
      const pair = sorted([key(ring[i-1]), key(ring[i])]);
      if (pair[0] === pair[1]) continue;
      const ref = pair.join("/");
      if (!segments.has(ref)) segments.set(ref, { ends: pair, ids: [] });
      segments.get(ref).ids.push(id);
    }
  }
  const lines = new Map(), joins = new Map();
  for (const [ref, { ends, ids }] of segments) {
    if (ids.length !== 2 || !ids.some(id => control[id] === viewer)
      || !ids.some(id => war.sideB.includes(control[id]))) continue;
    const [a,b] = ids.map(id => atlas.indexOf.get(id));
    if (!atlas.regions[a]?.links.some(i => {
      const l = atlas.links[i];
      return l.kind === "land" && (l.a === b || l.b === b);
    })) continue;
    lines.set(ref, ends);
    for (const p of ends) {
      if (!joins.has(p)) joins.set(p, []);
      joins.get(p).push(ref);
    }
  }
  // Stop at junctions. Never bridge a missing or hidden edge.
  const paths = [], left = new Set(sorted(lines.keys()));
  function walk(start, ref) {
    const path = [];
    while (left.delete(ref)) {
      const end = lines.get(ref).find(p => p !== start);
      path.push({ ref, from: JSON.parse(start), to: JSON.parse(end) });
      start = end;
      const next = joins.get(start);
      if (next.length !== 2) break;
      ref = next.find(id => left.has(id));
    }
    paths.push(path);
  }
  for (const p of sorted(joins.keys())) {
    if (joins.get(p).length === 2) continue;
    for (const id of sorted(joins.get(p))) if (left.has(id)) walk(p, id);
  }
  for (const id of left) walk(lines.get(id)[0], id);
  return { revision: state.game.canonicalCommitRevision, paths,
    gaps: regions.some(r => !visible.has(r.id) || !control[r.id]) ? "unknown" : "none" };
}

export function sectorView(state, seat) {
  const c = context(state, seat);
  const manual = c.order?.manual ?? c.troops.map(t => t.id);
  return { ...boundaries(state, c), army: c.army.id, general: c.army.general,
    plan: c.order?.plan ?? null, units: c.troops.map(t => ({ id: t.id, at: [t.lng,t.lat],
      order: t.order, authority: manual.includes(t.id) ? "player" : "general" })) };
}

function along(p, a, b) {
  const dx = b[0]-a[0], dy = b[1]-a[1];
  const t = Math.max(0, Math.min(1, ((p[0]-a[0])*dx + (p[1]-a[1])*dy)/(dx*dx+dy*dy)));
  return Math.hypot(p[0]-a[0]-dx*t, p[1]-a[1]-dy*t);
}

// Each pointer sample must follow the same chain, in order. Interpolate sparse
// strokes on the selected chain. Never search for a path across components.
export function span(view, points) {
  requireThat(Array.isArray(points) && points.length >= 2 && points.length <= 301
    && points.every(validPoint) && !same(points[0],points.at(-1)), "invalid stroke");
  const hits = points.map(p => {
    const candidates = view.paths.flatMap((path, k) => path.map((e,i) =>
      ({ k, i, d: along(p, e.from, e.to) }))).sort((a,b) => a.d-b.d);
    requireThat(candidates[0]?.d <= 0.008 && !(candidates[1]?.d === candidates[0].d
      && candidates[1].k !== candidates[0].k), "off front or ambiguous");
    return candidates[0];
  });
  const { k, i } = hits[0], last = hits.at(-1).i;
  const dir = last >= i ? 1 : -1;
  requireThat(hits.every((h,j) => h.k === k && (!j || (h.i-hits[j-1].i)*dir >= 0)), "disconnected front");
  const ids = view.paths[k].slice(Math.min(i,last), Math.max(i,last)+1).map(e => e.ref);
  return dir > 0 ? ids : ids.reverse();
}

// Recheck the whole target line against the exercise's rectangular polygons.
function objective(state, c, goal) {
  requireThat(Array.isArray(goal) && goal.length === 2 && goal.every(validPoint)
    && !same(goal[0],goal[1]), "invalid objective");
  const [a,b] = goal, cuts = new Set([0,1]);
  for (const r of c.regions) for (const p of r.geometry.coordinates[0]) {
    for (const i of [0,1]) {
      const t = (p[i]-a[i])/(b[i]-a[i]);
      if (t > 0 && t < 1) cuts.add(t);
    }
  }
  const at = t => a.map((v,i) => v+(b[i]-v)*t);
  const check = t => {
    const id = c.atlas.regions[c.atlas.regionAt(...at(t))]?.id;
    requireThat(c.visible.has(id) && c.war.sideB.includes(state.world.control[id]), "unavailable objective");
  };
  const sortedCuts = [...cuts].sort((x,y) => x-y);
  check(0); check(1);
  sortedCuts.slice(1).forEach((t,i) => check((t+sortedCuts[i])/2));
  return at;
}

// Only the authenticated player changes delegation. A delayed general
// proposal can request a replan, never a hand-back or a different goal.
export function queueGeneral(state, seat) {
  const view = sectorView(state, seat);
  return { kind: "replan", revision: view.revision, planId: view.plan?.id,
    army: view.army, general: view.general, units: view.units.filter(t => t.authority === "general"),
    campaign: seat.campaignId, war: state.world.landProof.opening.wars[0].id };
}

export function sectorOrders(state, turn, seat, action) {
  const c = context(state, seat);
  const { troops, army, order } = c;
  const ids = troops.map(t => t.id);
  const revision = state.game.canonicalCommitRevision;
  requireThat(action?.revision === revision && turn.expectedRevision === revision, "stale command");
  const manual = new Set(order ? order.manual : ids);
  let plan = order?.plan ?? null;
  let tasked = [], orders = [];
  if (action.kind === "take" || action.kind === "direct") {
    const dest = action.destination;
    const id = validPoint(dest) && c.atlas.regions[c.atlas.regionAt(...dest)]?.id;
    requireThat(c.visible.has(id), "unavailable destination");
  }
  if (action.kind === "revise") {
    requireThat(plan && action.planId === plan.id, "invalid plan revision");
    const refs = span(boundaries(state,c), action.stroke);
    requireThat(same(refs,action.refs), "invalid border selection");
    plan = { id: turn.commandId, general: army.general, refs, goal: action.goal };
    tasked = ids.filter(id => !manual.has(id));
    requireThat(tasked.length, "no delegated units");
  } else if (action.kind === "delegate") {
    requireThat(!plan && manual.size === ids.length, "existing delegation");
    const refs = span(boundaries(state,c), action.stroke);
    requireThat(same(refs, action.refs), "invalid border selection");
    plan = { id: turn.commandId, general: army.general, refs, goal: action.goal };
    manual.clear();
    tasked = ids;
  } else if (action.kind === "direct") {
    requireThat(ids.includes(action.unit) && manual.has(action.unit), "not under personal command");
    orders.push({ tool: "route", formationIds: [action.unit], points: [action.destination] });
  } else if (action.kind === "take") {
    requireThat(ids.includes(action.unit) && !manual.has(action.unit) && action.planId === plan?.id,
      "invalid takeover");
    manual.add(action.unit);
    if (manual.size === ids.length) plan = null;
    orders.push({ tool: "route", formationIds: [action.unit], points: [action.destination] });
  } else if (action.kind === "return") {
    requireThat(plan && action.planId === plan.id && ids.includes(action.unit) && manual.delete(action.unit),
      "invalid hand-back");
    if (action.redraw) {
      const refs = span(boundaries(state,c), action.redraw.stroke);
      requireThat(same(refs,action.redraw.refs), "invalid border selection");
      plan = { id: turn.commandId, general: army.general, refs, goal: action.redraw.goal };
    }
    tasked = [action.unit];
  } else if (action.kind === "replan") {
    requireThat(plan && same(action,queueGeneral(state,seat)), "unbound general");
    tasked = ids.filter(id => !manual.has(id));
    requireThat(tasked.length, "no delegated units");
  } else {
    requireThat(action.kind === "continue", "unsupported action");
  }
  const dispatch = [];
  if (tasked.length) {
    requireThat(army.general && army.general === plan.general, "general changed");
    const view = boundaries(state,c);
    const start = plan.refs[0];
    const path = view.paths.find(edges => edges.some(e => e.ref === start));
    const i = path?.findIndex(e => e.ref === start);
    const edges = plan.refs.map(ref => path?.find(e => e.ref === ref));
    requireThat(path && [1,-1].some(d => plan.refs.every((ref,j) => path[i+j*d]?.ref === ref)),
      "front changed");
    const goalAt = objective(state,c,plan.goal);
    for (const id of tasked) {
      const t = troops.find(f => f.id === id);
      const from = [t.lng,t.lat];
      const u = (ids.indexOf(id)+0.5)/ids.length;
      const edge = edges[Math.floor(u*edges.length)];
      const via = edge.from.map((v,j) => (v+edge.to[j])/2);
      const target = goalAt(u);
      // Cross the selected sector on deployment. Replanning uses the
      // division's current coordinates, never a saved starting position.
      const points = [from];
      if ((["delegate","revise"].includes(action.kind) || action.redraw) && kmBetween(...from,...via,c.atlas.measure) >= ADVANCE_LEAST_KM) points.push(via);
      points.push(target);
      orders.push({ tool: "push", formationIds: [id], points });
      dispatch.push({ id, from, previous: t.order, target, edge: edge.ref });
    }
  }
  const record = { army: army.id, plan, manual: sorted(manual), dispatch, revision, kind: action.kind };
  return { record, batch: orders.length ? { armyId: army.id, planId: "sector-" + revision, orders } : null };
}
