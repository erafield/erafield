import test from "node:test";
import assert from "node:assert/strict";
import { formationCount, planRoute } from "./warRoomOrders.js";
import { projectorOf } from "../../runtime/fronts/frame.js";
import { replayOf, trackAt } from "../../runtime/fronts/replay.js";
import { runFronts } from "../../runtime/fronts/engine.js";
import { frontInput, syntheticMap } from "../../runtime/fronts/syntheticMap.js";
import { battlefieldOn } from "../../runtime/fronts/testKit.js";
import { normalizeBattlefield, battlefieldsAtDay } from "../../runtime/fronts/record.js";
import { battlefieldForViewer } from "../../runtime/fronts/view.js";
import { chosenOrdersOf } from "../../runtime/fronts/command.js";
import { applyRouteDrafts, applyWarRoomOp } from "../../runtime/fronts/warRoomOps.js";

const world = syntheticMap({ layout: ["ABBB", "ABBB"], legend: { A: "Aland", B: "Borduria" }, west: 20, north: 51, step: 1, stepLat: 0.65 });
const row = (lng) => Array.from({ length: 20 }, (_, i) => ({ lng, lat: 50 + i * 0.03 }));
const record = normalizeBattlefield(battlefieldOn(world, { troops: [row(20.9), row(21.1)] }));
const options = { player: "Aland", date: "2024-03-01", wars: [{ id: record.warId, status: "active", sideA: ["Aland"], sideB: ["Borduria"] }] };
const direct = { record, options, routes: [], troops: [0, 1, 2], way: [[20.9, 50], [21.3, 50.1]], direct: true };

test("a group click drafts a shared destination, redrawing one leaves the rest intact", () => {
  const first = planRoute(direct);
  assert.equal(first.error, undefined);
  const routes = first.drafts;
  assert.equal(formationCount(routes), 3);
  const previous = JSON.stringify(routes);
  const way = [[20.9, 50], [21.1, 50.4], [21.2, 50.2]];
  const redraw = planRoute({ record, options, routes, troops: [1], way });
  assert.equal(redraw.error, undefined);
  assert.deepEqual(redraw.drafts.map((route) => route.troops), [[0, 2], [1]]);
  assert.equal(formationCount(redraw.drafts), 3);
  const result = applyRouteDrafts([record], record, redraw.drafts, options);
  assert.equal(result.error, undefined);
  assert.deepEqual(chosenOrdersOf(result.battlefields[0], 0).map((order) => order.way), [[[21.3, 50.1]], way]);
  assert.equal(JSON.stringify(routes), previous);
});

test("an invalid target, stale war or invalid member cannot erase earlier drafts", () => {
  const routes = planRoute(direct).drafts;
  assert.ok(routes);
  const previous = JSON.stringify(routes);
  for (const patch of [{ way: [[20.9, 50], null] }, { way: [[20.9, 50], [102, 80]] }, { troops: [1, 9999] }, { options: { ...options, wars: [] } },
    { way: [[20.9, 50], [20.9, 50]] }]) {
    const refused = planRoute({ ...direct, routes, ...patch });
    assert.ok(refused.error);
    assert.equal(refused.drafts, undefined);
    assert.equal(JSON.stringify(routes), previous);
  }
});

test("seventeen individual destinations can be previewed, issued and recovered together", () => {
  let routes = [];
  for (let i = 0; i < 17; i += 1) {
    const next = planRoute({ ...direct, routes, troops: [i], way: [[20.9, 50], [21.3, 50 + i * 0.02]] });
    assert.equal(next.error, undefined);
    routes = next.drafts;
  }
  assert.equal(formationCount(routes), 17);
  const issued = applyRouteDrafts([record], record, routes, options);
  assert.equal(issued.error, undefined);
  const orders = chosenOrdersOf(normalizeBattlefield(issued.battlefields[0]), 0);
  assert.equal(orders.length, 17);
  assert.deepEqual(orders.flatMap((order) => order.troops), Array.from({ length: 17 }, (_, i) => i));
});

test("an assault assigns independent destinations along a stroke in formation order, in either direction", () => {
  const way = [[21.34, 50.03], [21.37, 50.15], [21.38, 50.19], [21.36, 50.55]];
  const troops = [12, 1, 0, 7, 2, 8, 3, 5, 6, 9, 10, 11, 4, 13, 14, 15, 16, 17, 18, 19];
  const draw = line => planRoute({ ...direct, troops, way: line, assault: true });
  const result = draw(way);
  assert.equal(result.error, undefined);
  const routes = result.drafts;
  assert.deepEqual(draw(way.slice().reverse()), result);
  assert.equal(routes.length, 20);
  assert.ok(routes.every(r => r.direct && r.assault === 1 && r.troops.length === 1));
  assert.equal(new Set(routes.map(r => r.way[1].join(","))).size, 20);
  const assigned = routes.slice().sort((a,b) => a.troops[0] - b.troops[0]);
  assert.ok(assigned.every((r,i) => !i || assigned[i-1].way[1][1] < r.way[1][1]));
  const issued = applyRouteDrafts([record], record, routes, options);
  assert.equal(issued.error, undefined);
  const orders = chosenOrdersOf(normalizeBattlefield(issued.battlefields[0]), 0);
  assert.equal(orders.length, 20);
  for (const [i, order] of orders.entries()) assert.deepEqual(order.way, [routes[i].way[1]]);
  assert.ok(!JSON.stringify(issued.battlefields).includes('"assault":'));
});

test("assault drafts stay atomic on invalid lines or changed authority, preserving manual orders", () => {
  const routes = planRoute(direct).drafts;
  const previous = JSON.stringify(routes);
  const way = [[21.3, 50.04], [21.4, 50.5]];
  const stroke = { ...direct, routes, troops: [1, 4, 8], way, assault: true };
  for (const change of [{ troops: [1] }, { troops: [2,2] }, { troops: [1, 400] },
    { way: [...way, way[0]] }, { way: [[21.3,50.2],[21.300002,50.2]] }, { way: [[21,50],[100,65]] },
    { options: { ...options, wars: [] } }, { record: { ...record, status: "frozen" } }]) {
    assert.ok(planRoute({ ...stroke, ...change }).error);
  }
  const attack = planRoute(stroke).drafts;
  assert.deepEqual(attack[0].troops, [0,2]);
  assert.equal(formationCount(attack), 5);
  const second = planRoute({ ...stroke, routes: attack, troops: [3, 4] }).drafts;
  assert.deepEqual(second.map(r => r.assault), [undefined, 1, 1, 2, 2]);
  assert.equal(JSON.stringify(routes), previous);
});

test("a 16-formation assault starts abreast on clear ground, stops at the line and survives a mid-march reload", () => {
  const map = syntheticMap({ layout: ["AABB", "AABB"], legend: { A: "Aland", B: "Borduria" }, west: 10, north: 50 });
  const roster = Array.from({ length: 16 }, (_, i) => ({ lng: 11.5, lat: 48.2 + i * 0.1 }));
  const field = normalizeBattlefield(battlefieldOn(map, { troops: [roster, []] }));
  const { drafts, error } = planRoute({ record: field, options, assault: true, routes: [],
    way: [[12.45, 49.70], [12.45, 48.20]], troops: roster.map((_, i) => i) });
  assert.equal(error, undefined);
  const saved = r => normalizeBattlefield(JSON.parse(JSON.stringify(r)));
  const orders = saved(applyRouteDrafts([field], field, drafts, options).battlefields[0]);
  assert.ok(chosenOrdersOf(orders, 0).every(o => o.mark === "frontage"));
  const run = (f, days) => runFronts(frontInput(map, { days, battlefields: [f], fromDate: f.asOf,
    steering: { even: true, wander: 0 } })).battlefields[0];
  const week = run(orders, 7);
  const part = saved(run(orders, 1));
  assert.equal(chosenOrdersOf(part, 0).filter(o => o.mark === "frontage").length, 16);
  const continued = run(part, 6);
  for (const [result, days] of [[week, 7], [continued, 6]]) {
    const { toCell } = projectorOf(result.frame);
    const tracks = replayOf(result).tracks[0];
    for (const { troops: [i], way } of drafts) {
      const t = tracks[i];
      const [x, y] = toCell(...way[1]);
      assert.ok(trackAt(t, 1).x > trackAt(t, 0).x, "every division sets off");
      const end = trackAt(t, days);
      assert.ok(Math.hypot(end.x - x, end.y - y) < 0.1, "stops at assigned slot within replay precision");
    }
  }
  assert.equal(week.engagements?.length || 0, 0);
});

test("reaching the assault line holds against earlier sector orders across turn boundaries", () => {
  const map = syntheticMap({ layout: ["AABBBB", "AABBBB"], legend: { A: "Aland", B: "Borduria" }, west: 10, north: 50 });
  const roster = Array.from({ length: 16 }, (_, i) => ({ lng: 11.5, lat: 48.2 + i * 0.1 }));
  const saved = r => normalizeBattlefield(JSON.parse(JSON.stringify(r)));
  const run = (f, days) => saved(runFronts(frontInput(map, { days, battlefields: [f], fromDate: f.asOf,
    steering: { even: true, wander: 0 } })).battlefields[0]);
  for (const order of ["advance", "fall back"]) {
    const field = saved(battlefieldOn(map, { troops: [roster, []], orders: [{ s: 0, sector: "all", order, since: options.date, by: options.player }] }));
    const { drafts } = planRoute({ record: field, options, routes: [], assault: true,
      way: [[12.45, 49.70], [12.45, 48.20]], troops: roster.map((_, i) => i) });
    const issued = saved(applyRouteDrafts([field], field, drafts, options).battlefields[0]);
    const week = run(issued, 7);
    const split = run(run(issued, 3), 4);
    assert.deepEqual(split.troops, week.troops);
    assert.deepEqual(split.orders, week.orders);
    assert.deepEqual(split.brief.carry.under, week.brief.carry.under);
    assert.deepEqual(week.assaults, [{ owner: options.player, date: week.asOf, held: 16, moving: 0, stalled: 0, ended: 0 }]);
    assert.deepEqual(battlefieldForViewer(week, options.player).assaults, week.assaults);
    assert.equal(battlefieldForViewer(week, "Borduria").assaults, undefined);
    assert.equal(battlefieldForViewer(week, "Visitor").assaults, undefined);
    assert.equal(battlefieldsAtDay([week], 2)[0].assaults, undefined);
    assert.equal(saved({ ...week, replay: { ...week.replay, until: 1 } }).assaults, undefined);
    assert.equal(saved({ ...week, assaults: [{ ...week.assaults[0], stalled: -1 }] }).assaults, undefined);
    assert.equal(split.assaults, undefined, "a later quiet turn clears the return");
    const held = chosenOrdersOf(split, 0);
    assert.equal(held.length, 16);
    assert.ok(held.every(o => o.order === "hold" && !o.way && !o.mark));
    const { record: released } = applyWarRoomOp([split], { op: "release", battlefield: split.name, troops: [7] },
      { ...options, date: split.asOf });
    const next = run(released, 1);
    assert.equal(chosenOrdersOf(next, 0).length, 15);
    const track = replayOf(next).tracks[0][7];
    const moved = trackAt(track, 1).x - trackAt(track, 0).x;
    assert.ok(order === "advance" ? moved > 0 : moved < 0);
  }
});

test("only validated local single-formation line drafts can request assigned-slot movement", () => {
  const route = { troops: [0], direct: true, way: direct.way, assault: 1 };
  const ordinary = applyWarRoomOp([record], { op: "route", battlefield: record.name, ...route, mark: "frontage" }, options);
  assert.equal(chosenOrdersOf(ordinary.record, 0)[0].mark, "");
  for (const change of [{ troops: [0, 1] }, { direct: false }]) {
    assert.ok(applyRouteDrafts([record], record, [{ ...route, ...change }], options).error);
  }
  const issued = normalizeBattlefield(applyRouteDrafts([record], record, [route], options).battlefields[0]);
  const redirect = applyRouteDrafts([issued], issued, [{ ...route, assault: undefined }], options);
  assert.equal(redirect.error, undefined);
  assert.equal(chosenOrdersOf(redirect.battlefields[0], 0)[0].mark, "");
});
