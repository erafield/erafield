/*! erafield - direct orders, returning units and save compaction. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { chosenOrdersOf, returnTroops } from "./command.js";
import { MAX_ORDERS_PER_SIDE, MAX_TROOPS_PER_SIDE } from "./constants.js";
import { runFronts } from "./engine.js";
import { normalizeBattlefield } from "./record.js";
import { frontInput, syntheticMap } from "./syntheticMap.js";
import { battlefieldOn, readBattlefield } from "./testKit.js";
import { applyRouteDrafts, applyWarRoomOp } from "./warRoomOps.js";

const field = () => syntheticMap({ layout: ["AABB", "AABB"], legend: { A: "Aland", B: "Borduria" }, west: 10, north: 50 });
const formation = (world, options = {}) => battlefieldOn(world, {
  troops: [[{ lng: 11.2, lat: 49.01 }, { lng: 11.9, lat: 49.9 }], [{ lng: 12.03, lat: 49 }]],
  ...options,
});
const asPlayer = (world) => ({ player: "Aland", date: "2024-03-01", wars: frontInput(world).wars });
const run = (world, record, days = 1) => runFronts(frontInput(world, {
  battlefields: [record], days, fromDate: record.asOf, players: ["Aland"], steering: { even: true, wander: 0 }, landSeed: "land",
})).battlefields[0];
const reload = (record) => normalizeBattlefield(JSON.parse(JSON.stringify(record)));

test("a fresh direct order overrides a whole-line advance for the selected troop already at destination", () => {
  const world = field();
  const line = { s: 0, order: "advance", sector: "all", since: "2024-02-25" };
  const front = formation(world, { orders: [line] });
  const points = (r) => readBattlefield(r, world).troops[0].map(({ lng, lat }) => [lng, lat]);
  const way = points(front);
  const control = points(run(world, front));
  assert.ok(control[1][0] > way[1][0] + 0.1, "the broad advance normally sends the second troop east");
  const order = applyRouteDrafts([front], front, [{ troops: [0, 1], direct: true, way }], asPlayer(world));
  const result = run(world, reload(order.battlefields[0]));
  assert.deepEqual(points(result)[1], way[1], "the second troop has no leg to travel");
  assert.deepEqual(chosenOrdersOf(result, 0).map((o) => o.troops), [[0]]);
  assert.equal(result.brief.carry.under[0][1], -1, "arrival adds no permanent hold");
  assert.ok(result.orders.some((o) => !o.chosen && o.order === "advance"));
});

test("a one-point route continues identically after reload and finishes without a personal Hold", () => {
  const world = field();
  const front = formation(world, { troops: [[{ lng: 11.2, lat: 49.01 }, { lng: 11.9, lat: 49.9 }], []] });
  const draft = { troops: [0], direct: true, way: [[11.2, 49.01], [13.65, 49.01]] };
  const given = applyRouteDrafts([front], front, [draft], asPlayer(world)).battlefields[0];
  const initial = reload(run(world, given));
  assert.deepEqual(chosenOrdersOf(initial, 0)[0].way, [draft.way[1]]);
  const twice = run(world, initial);
  assert.deepEqual(twice.troops, run(world, given, 2).troops);
  const near = run(world, reload(twice), 3);
  assert.ok(readBattlefield(near, world).troops[0][0].lng > 13.2);
  const finished = run(world, reload(near), 4);
  assert.deepEqual(chosenOrdersOf(finished, 0), []);
});

test("pending Return is idempotent and a full standing-order list still fits after sending the side back", () => {
  const world = field();
  const orders = Array.from({ length: MAX_ORDERS_PER_SIDE }, (_, i) =>
    ({ s: 0, sector: i ? "sector " + i : "all", order: i ? "hold" : "withdraw" }));
  const withdrawn = formation(world, { orders, brief: { carry: { away: [true, false] } } });
  const send = (record) => applyWarRoomOp([record], { op: "return", battlefield: record.name }, asPlayer(world));
  const once = send(withdrawn).record;
  assert.equal(once.orders.length, MAX_ORDERS_PER_SIDE);
  assert.equal(once.orders.some((order) => order.order === "withdraw"), false);
  assert.deepEqual(reload(once), once);
  assert.equal(returnTroops(once, { side: 0, by: "Aland" }), once);
  assert.deepEqual(send(reload(once)).record, once);
  assert.ok(send(formation(world)).error, "a side that never withdrew still refuses Return");
});

test("load repairs assignment and age indices after an invalid order and both kinds of overflow", () => {
  const front = formation(field());
  for (const [chosen, cap] of [[false, MAX_ORDERS_PER_SIDE], [true, MAX_TROOPS_PER_SIDE]]) {
    const orders = Array.from({ length: cap + 1 }, () => ({ s: 0, order: "hold", chosen }));
    orders.push({ s: 1, order: "advance", chosen: true, way: [[12.4, 49.5]] }, null, { s: 1, order: "withdraw", chosen: true });
    const under = [[cap, 0], [cap + 1]];
    const carry = { under, ages: orders.map((_, i) => i), next: [[5, 0], [0]], motion: { orders: [1, 2], rows: [[], []] } };
    const source = { ...front, orders, brief: { carry } };
    const copy = structuredClone(source);
    const kept = normalizeBattlefield(source);
    assert.deepEqual(source, copy, "the original restore point is not changed");
    assert.deepEqual(kept.brief.carry.under, [[-1, 0], [cap]]);
    assert.deepEqual(kept.brief.carry.ages.slice(-2), [cap + 1, cap + 3]);
    assert.deepEqual(kept.brief.carry.next, [[-1, 0], [0]]);
    assert.equal(kept.brief.carry.motion.orders[0], null);
    assert.equal(chosenOrdersOf(kept, 1)[0].order, "advance");
    assert.deepEqual(reload(kept), kept);
  }
});
