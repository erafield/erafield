// E009 private synthetic atlas exercise. A stroke accompanies one committed
// advance. No renderer, network handler or new E009/1 command is registered.
import { isDeepStrictEqual as same } from "node:util";
import { buildAtlas, findRoute } from "../../src/runtime/forces/atlas.js";
import { advanceOrder, planAdvance } from "../../src/runtime/forces/advance.js";
import { formationCandidates, formationOrder, formationWay, planFormation } from "../../src/runtime/forces/formationShape.js";
import { cleanForcesOp } from "../../src/runtime/forces/ops.js";
import { ARROW_POINTS_MOST, PATH_POINTS_MOST, normalizeForces, pointOf } from "../../src/runtime/forces/state.js";

function check(valid, reason) {
  if (!valid) throw new Error("Land stroke: " + reason);
}

const at = t => [t.lng, t.lat];
const place = ([lng, lat]) => ({ lng, lat });
const sorted = ids => [...ids].sort();

// This proof uses only the axis-aligned cells of testMap. Check each open
// interval between grid crossings, including water narrower than a sample
// step. A reachable detour does not make a stroke drawn over water valid.
function coverage(regions, atlas, control, parties) {
  const edges = [new Set(), new Set()];
  for (const { geometry } of regions) {
    const ring = geometry?.coordinates?.[0];
    check(geometry?.type === "Polygon" && geometry.coordinates.length === 1 && ring?.length === 5
      && same(ring[0], ring[4]) && ring.slice(1).every(([x, y], i) =>
        (x === ring[i][0]) !== (y === ring[i][1])), "unsupported exercise geometry");
    for (const [x, y] of ring) {
      edges[0].add(x);
      edges[1].add(y);
    }
  }
  const allowed = index => index >= 0 && parties.includes(control[atlas.regions[index].id]);
  const land = p => check(allowed(atlas.regionAt(...p)), "unresolved or inaccessible ground");
  return function verify(points) {
    points.forEach(land);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (same(a, b)) continue;
      const cuts = [0, 1];
      for (const axis of [0, 1]) {
        if (b[axis] === a[axis]) continue;
        for (const value of edges[axis]) {
          const t = (value - a[axis]) / (b[axis] - a[axis]);
          if (t > 0 && t < 1) cuts.push(t);
        }
      }
      cuts.sort((x, y) => x - y);
      for (let j = 1; j < cuts.length; j++) {
        if (cuts[j] === cuts[j - 1]) continue;
        const t = (cuts[j] + cuts[j - 1]) / 2;
        land(a.map((x, k) => x + (b[k] - x) * t));
      }
      check(findRoute(atlas, place(a), place(b), { enter: allowed, straits: false }), "no land route");
    }
  };
}

// A native advance uses the end-to-end vector. Chain the native planner
// over intentional bends, retaining each unit's own endpoint between legs.
// Validate the resulting lanes separately. No silently shortened coast order.
function push(points, troops, measure, verify) {
  const arrows = troops.map(t => ({ unit: t.id, way: [at(t)] }));
  for (let i = 1; i < points.length; i++) {
    const formations = arrows.map(a => ({ id: a.unit, ...place(a.way.at(-1)) }));
    const leg = planAdvance({ drawn: points.slice(i - 1, i + 1), formations, measure });
    check(leg && !leg.left.length && leg.arrows.length === troops.length, "incomplete advance");
    for (const a of arrows) {
      const next = leg.arrows.find(row => row.unit === a.unit);
      check(next?.way.length === 2 && same(next.way[0], a.way.at(-1)), "unresolved advance leg");
      a.way.push(next.way[1]);
    }
  }
  for (const { way } of arrows) verify(way);
  return advanceOrder({ arrows });
}

export function prepareStroke(world, turn, draft) {
  const { actor, campaignId, date, expectedRevision, warId } = turn;
  const { armyId, formationIds: picked, tool, points: raw } = draft;
  check(same(sorted(Object.keys(draft)), ["actor", "armyId", "campaignId", "date", "expectedRevision",
    "formationIds", "points", "tool", "warId"]) && draft.actor === actor && draft.date === date
    && draft.campaignId === campaignId && draft.expectedRevision === expectedRevision && draft.warId === warId,
  "unbound view");
  check(["route", "front", "push"].includes(tool) && Array.isArray(raw)
    && raw.length >= (tool === "route" ? 1 : 2)
    && raw.length <= (tool === "push" ? ARROW_POINTS_MOST : PATH_POINTS_MOST), "invalid stroke size or tool");
  const points = Array.from(raw, p => {
    check(Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && pointOf(p), "invalid coordinates");
    return pointOf(p);
  });
  check(points.every((p, i) => !i || !same(p, points[i - 1])), "collapsed segment");
  const { era, regions } = world.landProof.opening;
  const war = world.wars.find(w => w.id === warId);
  const parties = war && [...war.sideA, ...war.sideB];
  const forces = normalizeForces(world.forces);
  check(war?.status === "active" && parties.includes(actor) && forces.armies.some(a => a.id === armyId && a.owner === actor)
    && Array.isArray(picked) && picked.length && picked.length === new Set(picked).size, "invalid army, war or selection");
  const troops = formationCandidates(forces, actor).filter(t => picked.includes(t.id));
  check(troops.length === picked.length && troops.every(t => t.owner === actor && t.army === armyId
    && !["falling-back", "flying"].includes(t.state)), "unavailable formation");
  const atlas = buildAtlas(structuredClone(regions));
  const verify = coverage(regions, atlas, world.control, parties);
  const { measure } = atlas;
  verify(points);
  let order;
  if (tool === "route") {
    const way = troops.length === 1 && same(at(troops[0]), points[0]) ? points.slice(1) : points;
    check(way.length > 0, "empty route");
    for (const t of troops) verify([at(t), ...way]);
    order = { kind: "move", units: troops.map(t => t.id), to: way.at(-1), via: way.slice(0, -1) };
  } else if (tool === "front") {
    const shape = formationWay(points, { measure });
    check(shape && same(shape.way, points), "collapsed line");
    const plan = planFormation({ shape, forces, player: actor, picked, count: troops.length, era, measure });
    order = formationOrder(shape, plan);
  } else order = push(points, troops, measure, verify);
  const op = order && cleanForcesOp({ op: "order", ...order });
  check(op && same(sorted(op.units), sorted(picked)) && !op.army, "incomplete assignment");
  if (tool !== "route") {
    const slots = troops.map(t => op.slots?.[t.id]);
    check(slots.every(Boolean) && new Set(slots.map(p => p.join(","))).size === troops.length, "invalid slots");
    if (tool === "front") troops.forEach((t, i) => verify([at(t), slots[i]]));
    else check(same(op.arrows, order.arrows), "truncated advance");
  } else check(same(op.via ?? [], order.via) && same(op.to, order.to), "truncated route");
  const before = troops.map(t => ({ unit: t.id, previous: t.order }));
  return { kind: "stroke", tool, date, actor, warId, armyId, before, op };
}

export function giveStroke(run, item) {
  const { actor, warId, date, armyId, before, op } = item;
  const war = run.wars.find(w => w.id === warId);
  check(war?.status === "active" && [...war.sideA, ...war.sideB].includes(actor)
    && run.armies.some(a => a.id === armyId && a.owner === actor), "inactive command");
  for (const { unit, previous } of before) {
    const t = run.troops.find(row => row.id === unit);
    check(t && !t.gone && !t.out && t.owner === actor && t.army === armyId && t.orderId === previous,
      "formation or prior order changed");
  }
  // The run alone allocates native IDs and supersedes earlier orders.
  const given = run.give({ ...op, owner: actor, issued: date });
  check(given && same(sorted(given.troops.map(t => t.id)), sorted(op.units)), "dispatch mismatch");
  return given.id;
}
