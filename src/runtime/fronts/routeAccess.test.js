/*! erafield | Ground order boundaries. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { planRoute } from "../../Game/GameUI/warRoomOrders.js";
import { chosenOrdersOf, orderTroops } from "./command.js";
import { runFronts } from "./engine.js";
import { holderAt, normalizeBattlefield } from "./record.js";
import { ROUTE_BLOCKED, routeOnLand } from "./routeAccess.js";
import { frontInput, syntheticMap } from "./syntheticMap.js";
import { battlefieldOn } from "./testKit.js";
import { applyImmediateRoute, applyRouteDrafts, applyWarRoomOp, cleanWarRoomOp } from "./warRoomOps.js";

const world = syntheticMap({
  layout: ["AAABBB", "AANBBB", "AANBBB", "AAA~BB"],
  legend: { A: "Aland", B: "Borduria", N: "Neutralia", "~": null },
  west: 20, north: 54, step: 1, stepLat: 1,
});
const start = [21.5, 52.5], other = [23.5, 52.5], neutral = [22.5, 52.5];
const north = [21.5, 53.5], inland = [23.5, 53.5];
const record = battlefieldOn(world, { troops: [
  [start, north, [21.5, 50.5]].map(([lng, lat]) => ({ lng, lat })), [{ lng: 24.5, lat: 51.5 }],
] });
const wars = [{ id: record.warId, status: "active", sideA: ["Aland"], sideB: ["Borduria"] }];
const options = { player: "Aland", wars, date: record.asOf };
const direct = { troops: [1], way: [north, inland], direct: true };

test("in-frame neutral destinations, sea and cross-and-return paths are rejected on every route entry", () => {
  const valid = planRoute({ record, routes: [], ...direct, options }).drafts;
  assert.ok(valid);
  const original = JSON.stringify({ record, valid });
  for (const stroke of [
    { troops: [0], way: [start, neutral], direct: true },
    { troops: [0], way: [start, other], direct: true },
    { troops: [0], way: [start, neutral, north, inland] },
    { troops: [2], way: [[21.5, 50.5], [24.5, 50.5]] },
    // The lead unit can make it, the other formation would cross the enclave.
    { troops: [1, 0], way: [north, inland], direct: true },
    // Joining a route ahead of its first waypoint cannot cut through a wall.
    { troops: [0], way: [[21.5, 53.5], [23.5, 53.4]] },
  ]) {
    const results = [
      planRoute({ record, routes: valid, ...stroke, options }),
      applyWarRoomOp([record], { op: "route", battlefield: record.name, ...stroke, mark: "plan:east" }, options),
      applyImmediateRoute([record], record, stroke, options),
      applyRouteDrafts([record], record, [stroke], options),
    ];
    for (const result of results) assert.deepEqual(result, { error: ROUTE_BLOCKED }, JSON.stringify(stroke));
  }
  assert.equal(JSON.stringify({ record, valid }), original);
  assert.deepEqual(applyRouteDrafts([record], record, [direct, { troops: [0], way: [start, neutral] }], options),
    { error: ROUTE_BLOCKED });
});

test("a legal bend around an enclave stays legal, including after reload", () => {
  const stroke = { troops: [0], way: [start, north, inland, other] };
  const draft = planRoute({ record, routes: [], ...stroke, options });
  assert.equal(draft.error, undefined);
  const issued = applyRouteDrafts([record], record, draft.drafts, options);
  assert.deepEqual(chosenOrdersOf(issued.battlefields[0], 0)[0].way, stroke.way);
  const run = runFronts(frontInput(world, { days: 0, wars, battlefields: JSON.parse(JSON.stringify(issued.battlefields)) }));
  assert.deepEqual(chosenOrdersOf(run.battlefields[0], 0)[0].way, stroke.way);
  assert.deepEqual(run.joins, []);
});

test("raw assault lines, long strokes and redrawn operations cannot hide forbidden waypoints", () => {
  const way = [north, neutral, inland];
  const shared = { record, troops: [0, 1], routes: [], options, way };
  assert.deepEqual(planRoute({ ...shared, assault: true }), { error: ROUTE_BLOCKED });
  const result = applyWarRoomOp([record], { op: "plan", battlefield: record.name, project: "flank", way }, options);
  assert.deepEqual(result, { error: ROUTE_BLOCKED });
  const frozen = applyWarRoomOp([{ ...record, status: "frozen" }], { op: "plan", battlefield: record.name, project: "flank", way }, options);
  assert.match(frozen.error, /ceasefire/);
  const long = Array.from({ length: 1700 }, (_, i) => i === 1 ? neutral : [21.5 + 2 * i / 1699, 53.5]);
  assert.deepEqual(planRoute({ ...shared, way: long }), { error: ROUTE_BLOCKED });
  for (const op of ["route", "plan"]) {
    const sent = cleanWarRoomOp({ op, project: "flank", battlefield: record.name, way: long, troops: [1] });
    assert.deepEqual(applyWarRoomOp([record], sent, options), { error: ROUTE_BLOCKED });
  }
  assert.deepEqual(applyImmediateRoute([record], record, { troops: [1], way: long }, options), { error: ROUTE_BLOCKED });
  assert.deepEqual(planRoute({ ...shared, record: { ...record, field: {} } }), { error: ROUTE_BLOCKED });
});

test("a stale active-front order changes to a personal Hold and never adds a belligerent", () => {
  assert.equal(holderAt(record, ...neutral), 2);
  for (const mark of ["", "frontage", "plan:flank", "general:0", "mind"]) {
    const told = orderTroops(record, { side: 0, troops: [0], way: [neutral], by: "Aland", mark });
    const raw = { ...told, orders: told.orders.map(o => ({ ...o, attacks: ["Neutralia"] })) };
    const old = normalizeBattlefield(raw);
    assert.ok(!old.orders.some(o => o.attacks));
    assert.ok(!normalizeBattlefield({ ...raw, status: "frozen" }).orders.some(o => o.attacks));
    assert.deepEqual(normalizeBattlefield({ ...raw, status: "standing" }).orders[0].attacks, ["Neutralia"]);
    assert.deepEqual(raw.orders[0].attacks, ["Neutralia"], "the restore point remains untouched");
    const run = runFronts(frontInput(world, { battlefields: [old], days: 10, wars, players: ["Aland"] }));
    assert.deepEqual(run.joins, []);
    const [battle] = run.battlefields;
    assert.deepEqual(battle.sides, [["Aland"], ["Borduria"]]);
    const held = chosenOrdersOf(battle, 0).find(o => o.troops.includes(0));
    assert.deepEqual([held.order, held.way], ["hold", null]);
    assert.ok(!battle.orders.some(o => o.attacks?.length));
  }
});

test("a once-valid issued route stops after the corridor becomes neutral", () => {
  const submitted = applyRouteDrafts([record], record, [direct], options);
  assert.equal(submitted.error, undefined);
  const loaded = JSON.parse(JSON.stringify(submitted.battlefields));
  const redraw = { ...world, controllerOf: id => id === "r2-0" ? "Neutralia" : world.controllerOf(id) };
  const run = runFronts(frontInput(redraw, { battlefields: loaded, days: 7, wars, players: ["Aland"] }));
  assert.deepEqual(run.joins, []);
  const [field] = run.battlefields;
  assert.equal(holderAt(field, 22.5, 53.5), 2);
  assert.deepEqual(chosenOrdersOf(field, 0).map(o => [o.order, o.way]), [["hold", null]]);
  assert.ok(applyRouteDrafts([field], record, [direct], options).error);
});

test("a shortcut through the corner of one wall cannot slip between point samples", () => {
  const grid = { cols: 2, rows: 2 }, holders = new Uint8Array([0, 2, 0, 1]);
  const place = { toCell: (...p) => p };
  const grazing = [[0.1, 0.1], [1.9, 1.899]];
  assert.equal(routeOnLand(grid, holders, place, grazing), false);
  assert.equal(routeOnLand(grid, holders, place, grazing.reverse()), false);
  assert.equal(routeOnLand(grid, holders, place, [[0.1, 0.1], [1.899, 1.9]]), true);
});
