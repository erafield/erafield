// E009 private desktop exercise. Synthetic atlas only.
import test, { after, afterEach, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { planAdvance } from "../src/runtime/forces/advance.js";
import { normalizeForces } from "../src/runtime/forces/state.js";
import { prepareStroke } from "../tools/e009/landDrawing.js";
import { planLandTurn, startLandProof } from "../tools/e009/landTurn.js";
import { runtimeAssetEtag } from "./runtimeAssetEtags.js";
import { CANONICAL_TURN_ASSETS } from "./canonicalTurnSourceIfMatch.js";

const dir = mkdtempSync(join(tmpdir(), "e009-drawing-"));
process.env.OH_DATA_DIR = dir;
const fixture = new URL("../tools/e009/landSelectionFixture.js", import.meta.url).href;
const { sample, current, advance, session, publish, undo, read } = await import("../tools/e009/landTurnFixture.js");
const { seedMarch, quiet, march, orderTurn } = await import(fixture);
before(() => seedMarch("route"));
afterEach(() => {
  const size = read("snapshots").length;
  if (size) undo(size - 1);
  assert.equal(current().game.gameDate, sample.date);
});
after(() => rmSync(dir, { recursive: true, force: true }));

const strokes = {
  route: [[20.525, 50.425], [21.575, 50.425], [25.775, 49.375], [31.025, 50.425]],
  front: [[30, 50.5], [29, 49], [30, 47]],
  push: [[20.525, 50.425], [22, 50], [25, 49.5], [29, 50.4]],
};
function drawing(state, tool) {
  const { campaignId, actor, date, expectedRevision, warId } = advance(state, 1);
  return { campaignId, actor, date, expectedRevision, warId, tool, points: strokes[tool],
    armyId: sample.army.id, formationIds: tool === "route" ? ["f1"] : ["f1", "f2"] };
}
const plan = (s, d, days = 1) => planLandTurn(s, advance(s, days), session, quiet, null, d);
const troops = s => normalizeForces(s.world.forces).formations;
const order = (s, id) => s.world.forces.orders.find(o => o.id === id);
const point = t => [t.lng, t.lat];
const cold = (kind, days) => execFileSync(process.execPath, ["--input-type=module", "-e",
  'import { march } from ' + JSON.stringify(fixture) + ';march(' + JSON.stringify(kind) + ', ["f1"], ' + days + ');'],
{ env: process.env, timeout: 90000 });

for (const tool of ["route", "front", "push"]) {
  test(tool + " through the native writer matches daily turns and a cold continuation", () => {
    const start = current();
    const original = troops(start);
    const draft = drawing(start, tool);
    const expected = structuredClone(draft);
    publish(plan(start, draft, 4));
    const once = current();
    assert.deepEqual(draft, expected);
    undo(0);
    const fresh = current();
    assert.throws(() => plan(fresh, draft), /unbound/);
    const active = drawing(fresh, tool);
    publish(plan(fresh, active));
    const first = current();
    const [a, b] = troops(first);
    const result = first.world.landProof.receipts.at(-1).stroke;
    assert.equal(a.order, result.orderId);
    assert.deepEqual(result.units.slice().sort(), active.formationIds);
    const issued = order(first, a.order);
    if (tool === "route") {
      assert.deepEqual(issued.via, active.points.slice(1, -1));
      assert.deepEqual(issued.to, active.points.at(-1));
      assert.equal(issued.passed.f1, 1);
      assert.equal(b.order, original[1].order);
      assert.ok(b.lng > original[1].lng);
    } else {
      assert.equal(a.order, b.order);
      assert.notDeepEqual(issued.slots.f1, issued.slots.f2);
      if (tool === "front") {
        assert.equal(issued.kind, "hold");
        assert.deepEqual(issued.path, active.points);
        assert.equal(a.mode, "defend");
        assert.ok(a.lng > original[0].lng);
      } else {
        const single = planAdvance({ drawn: active.points, formations: original });
        assert.ok(single.arrows.every(lane => lane.way.length === 2));
        assert.deepEqual(issued.arrows.f1, active.points);
        assert.equal(issued.arrows.f2.length, 4);
        assert.notDeepEqual(issued.arrows.f2, issued.arrows.f1);
        assert.deepEqual(issued.passed, { f1: 1, f2: 1 });
        for (const id of active.formationIds) assert.deepEqual(issued.arrows[id].at(-1), issued.slots[id]);
      }
    }
    cold(null, 1);
    if (tool !== "front") assert.equal(order(current(), a.order).passed.f1, 2);
    march();
    march();
    const daily = current();
    for (const key of ["forces", "wars", "losses", "manpower", "battles", "drawn", "control", "sovereignty", "flips"]) {
      assert.deepEqual(daily.world[key], once.world[key]);
    }
    assert.equal(daily.game.gameDate, once.game.gameDate);
    const finalOrder = order(daily, a.order);
    assert.equal(finalOrder.state, tool === "front" ? "standing" : "done");
    console.log("DRAW " + JSON.stringify({ tool, points: active.points, issued,
      first: [point(a), point(b)], final: troops(daily).map(point), state: finalOrder.state }));
  });
}

test("draw, pause, reopen, resume the unpassed route and retain the other order", () => {
  const s = current();
  publish(plan(s, drawing(s, "route")));
  const first = current();
  const [a, b] = troops(first);
  march("halt", ["f1"]);
  const paused = current();
  assert.deepEqual(point(troops(paused)[0]), point(a));
  assert.equal(troops(paused)[1].order, b.order);
  assert.ok(troops(paused)[1].lng > b.lng);
  cold("resume", 1);
  const resumed = current();
  const [t] = troops(resumed);
  assert.ok(t.lng > a.lng);
  const active = order(resumed, t.order);
  assert.notEqual(active.id, a.order);
  assert.deepEqual(active.via, strokes.route.slice(1, -1));
  assert.equal(active.passed.f1, 2);
  assert.deepEqual(active.to, strokes.route.at(-1));
  undo(0);
  assert.deepEqual(current().world, paused.world);
  march("resume", ["f1"]);
  assert.deepEqual(current().world.forces, resumed.world.forces);
});

test("reject a curve over a sea cell, even when a land detour exists", () => {
  const s = current();
  const opening = structuredClone(s.world.landProof.opening);
  const gap = "A1-2";
  assert.ok(opening.regions.some(r => r.id === gap));
  opening.regions = opening.regions.filter(r => r.id !== gap);
  delete opening.control[gap];
  delete opening.sovereignty[gap];
  const changed = { ...s, world: startLandProof(opening) };
  const draft = { ...drawing(s, "route"), points: [[20.525, 50.425], [25.775, 50.425]] };
  assert.throws(() => plan(changed, draft), /ground/);
  const around = [[20.525, 50.425], [20.525, 49.375], [25.775, 49.375], [25.775, 50.425]];
  assert.doesNotThrow(() => prepareStroke(changed.world, advance(s, 1), { ...draft, points: around }));
  assert.deepEqual(current(), s);
});

test("reject the entire stroke on unavailable members, collapsed points or foreign inputs", () => {
  const initial = current();
  const d = drawing(initial, "push");
  for (const patch of [
    { formationIds: [] }, { formationIds: ["f1", "f1"] }, { formationIds: ["f2", "missing"] },
    { actor: sample.parties[1] }, { date: "1942-10-04" }, { expectedRevision: 0 }, { armyId: "other" },
    { warId: "other" }, { campaignId: "other" }, { slots: { f1: [1, 2] } }, { arrows: {} },
    { points: [[20, 50], [750, 900]] }, { points: [[21, 50], [21, 50]] },
    { points: [[21, 50], [21.001, 50]] }, { points: [[21, 50], [NaN, 47]] },
    { points: [[21, 50], ["22", 47]] }, { points: Array.from({ length: 7 }, (_, i) => [21 + i, 50]) },
    { tool: "front", points: [[26, 50], [26, 40]] }, { tool: "unbound" },
  ]) assert.throws(() => plan(initial, { ...d, ...patch }), /stroke/);
  const opening = structuredClone(initial.world.landProof.opening);
  const forces = normalizeForces(opening.forces);
  forces.formations.find(t => t.id === "f2").army = "";
  opening.forces = JSON.parse(JSON.stringify(forces));
  const split = { ...initial, world: startLandProof(opening) };
  const before = structuredClone(split);
  assert.throws(() => plan(split, d), /unavailable formation/);
  assert.deepEqual(split, before);
  assert.deepEqual(current(), initial);
  assert.equal(read("snapshots").length, 0);
});

test("two same-morning commands conflict, later redraw replaces only the selected unit", () => {
  const start = current();
  const first = drawing(start, "push");
  const { turn, selection } = orderTurn(start, "halt", ["f2"]);
  assert.throws(() => planLandTurn(start, turn, session, quiet, selection, first), /conflicting/);
  const opening = structuredClone(start.world.landProof.opening);
  opening.maneuvers = [{ date: turn.date, kind: "move", units: ["f2"], owner: sample.viewer,
    regions: [sample.region.id], to: point(troops(start)[1]) }];
  const moved = { ...start, world: startLandProof(opening) };
  assert.throws(() => plan(moved, first), /prior order changed/);
  const rival = plan(start, drawing(start, "front"));
  publish(plan(start, first));
  const saved = current();
  assert.throws(() => publish(rival), /actor|revision|control/i);
  assert.deepEqual(current(), saved);
  const redirect = { ...drawing(saved, "route"), points: [[31, 51]] };
  publish(plan(saved, redirect));
  const next = troops(current());
  assert.deepEqual(order(current(), next[0].order).to, [31, 51]);
  assert.equal(next[1].order, troops(saved)[1].order);
  undo(0);
  assert.deepEqual(current().world, saved.world);
});

test("all source checks, recovery, idempotent retry and rejection of altered geometry", () => {
  const start = current();
  const d = drawing(start, "push");
  const turn = advance(start, 1);
  const p = plan(start, d);
  for (const key of CANONICAL_TURN_ASSETS) {
    const ifMatch = { ...p.ifMatch, [key]: runtimeAssetEtag({ stale: key }) };
    assert.throws(() => publish({ ...p, ifMatch }), new RegExp(key + " document changed"));
  }
  assert.throws(() => publish(p, { landProof: { ...session, revision: 0 } }), /controlling actor/);
  assert.deepEqual(current(), start);
  assert.throws(() => publish(p, { failAfterAssetIndex: 4 }), /Injected/);
  const recovered = current();
  assert.deepEqual(recovered.world, p.world);
  const retry = stroke => planLandTurn(recovered, turn, session, quiet, null, stroke);
  assert.equal(retry(d).status, "duplicate");
  assert.throws(() => retry(null), /reused/);
  assert.throws(() => retry({ ...d, points: strokes.front }), /reused/);
  assert.deepEqual(current(), recovered);
  assert.equal(read("snapshots").length, 1);
});

test("reject a valid center stroke when only the second calculated lane crosses water", () => {
  const s = current();
  const opening = structuredClone(s.world.landProof.opening);
  const gap = "A4-3";
  assert.ok(opening.regions.some(r => r.id === gap));
  opening.regions = opening.regions.filter(r => r.id !== gap);
  delete opening.control[gap];
  delete opening.sovereignty[gap];
  const changed = { ...s, world: startLandProof(opening) };
  const draft = { ...drawing(s, "push"), points: [[20.525, 50.425], [29, 50.425]] };
  const solo = { ...draft, formationIds: ["f1"] };
  assert.doesNotThrow(() => prepareStroke(changed.world, advance(s, 1), solo));
  assert.throws(() => plan(changed, draft), /ground/);
  assert.deepEqual(current(), s);
  assert.equal(read("snapshots").length, 0);
});
