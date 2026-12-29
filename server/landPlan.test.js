import test, { after, afterEach, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gestureDesk } from "../tools/e009/landGesture.js";
import { planLandTurn } from "../tools/e009/landTurn.js";
import { CANONICAL_TURN_ASSETS } from "./canonicalTurnSourceIfMatch.js";

const dir = mkdtempSync(join(tmpdir(), "e009-paused-"));
process.env.OH_DATA_DIR = dir;
const { sample, current, session, publish, read, undo, advance } = await import("../tools/e009/landTurnFixture.js");
const { seedMarch } = await import("../tools/e009/landSelectionFixture.js");
const armyId = sample.army.id;
const owner = { current, session, publish, armyId, warId: sample.war.id };
const draft = (tool, unit, points = []) => ({ tool, formationIds: [unit], points });
const route = draft("route", "f1", [[21.575, 50.425], [25.775, 49.375], [31.025, 50.425]]);
const halt = draft("halt", "f2");
const pair = [route, halt];
const input = (v, orders = pair, planId = "test") => ({
  planId, orders, date: v.date, viewToken: v.token, expectedRevision: v.revision,
});
const quiet = () => ({});
const bundle = { armyId, planId: "one", orders: pair };
const plan = (cmd, value = bundle, feed = quiet) => planLandTurn(current(), cmd, session, feed, null, null, value);
const reset = () => {
  const size = read("snapshots").length;
  if (size) undo(size - 1);
  assert.equal(current().game.gameDate, sample.date);
};
before(() => seedMarch("route"));
afterEach(reset);
after(() => rmSync(dir, { recursive: true, force: true }));

test("two disjoint orders spend one morning, write once and Undo restores both", () => {
  const start = current();
  const desk = gestureDesk(owner);
  const v = desk.refresh();
  const req = input(v);
  assert.deepEqual(current(), start);
  const answer = desk.submit(req);
  assert.equal(answer.status, "applied", answer.reason);
  const [a, b] = answer.frame.own;
  assert.equal(a.passed, 1);
  assert.ok(b.held);
  assert.deepEqual(b.at, v.own[1].at);
  assert.deepEqual(answer.effects.map(e => e.orderId), [a.orderId, b.orderId]);
  const saved = current();
  assert.equal(read("snapshots").length, 1);
  assert.equal(saved.game.round, start.game.round + 1);
  assert.equal(saved.world.forces.clock, start.world.forces.clock + 1);
  assert.equal(answer.frame.revision, v.revision + 1);
  assert.equal(saved.world.landProof.receipts.length, 1);
  assert.equal(saved.world.landProof.decisions.length, 2);
  assert.equal(desk.submit(req).status, "duplicate");
  assert.deepEqual(current(), saved);
  undo(0);
  assert.deepEqual(current().world, start.world);
  assert.equal(desk.submit(req).status, "rejected");
});

test("sequential issuance costs an extra day and lets f2 march before halt", () => {
  const desk = gestureDesk(owner);
  const once = desk.submit(input(desk.refresh())).frame;
  reset();
  const a = desk.submit({ token: desk.refresh().token, ...route });
  const b = desk.submit({ token: a.frame.token, ...halt });
  assert.equal(b.status, "applied");
  assert.equal(read("snapshots").length, 2);
  assert.notEqual(b.frame.date, once.date);
  assert.notDeepEqual(b.frame.own[1].at, once.own[1].at);
  assert.deepEqual(b.frame.own[1].at, a.frame.own[1].at);
});

test("multiple distinct strokes survive replay and later halt and resume", () => {
  const desk = gestureDesk(owner);
  const second = draft("route", "f2", [[22, 47], [27, 46], [31, 47]]);
  const r = desk.submit(input(desk.refresh(), [route, second]));
  assert.equal(r.status, "applied", r.reason);
  assert.notEqual(r.effects[0].orderId, r.effects[1].orderId);
  assert.deepEqual(r.frame.own.map(u => u.orderId), r.effects.map(e => e.orderId));
  const stop = desk.submit(input(r.frame, [draft("halt", "f1"), halt], "pause"));
  assert.equal(stop.status, "applied", stop.reason);
  assert.ok(stop.frame.own.every(u => u.held));
  const cold = gestureDesk(owner);
  const go = cold.submit(input(cold.refresh(), [draft("resume", "f2"), draft("resume", "f1")], "resume"));
  assert.equal(go.status, "applied", go.reason);
  assert.ok(go.frame.own.every(u => !u.held));
  assert.deepEqual(go.frame.own.map(u => u.via), r.frame.own.map(u => u.via));
});

test("reject the whole submission for a bad member, overlap, forged data or malformed input", () => {
  const start = current();
  const desk = gestureDesk(owner);
  for (const orders of [[], [route, route], [route, draft("halt", "f1")], [route, draft("resume", "f2")],
    [route, { ...halt, owner: "x" }], [route, draft("route", "f2", [[29, 42]])],
    [route, draft("halt", "f3")], [route, draft("step", "f2")], [{ ...halt, points: [[23, 45]] }],
    [null], [route, { ...halt, formationIds: ["f2", "f2"] }]]) {
    const r = desk.submit(input(desk.refresh(), orders));
    assert.equal(r.status, "rejected", JSON.stringify(orders));
    assert.deepEqual(r.effects, []);
    assert.deepEqual(current(), start);
    assert.equal(read("snapshots").length, 0);
  }
  for (const patch of [{ date: "" }, { expectedRevision: -1 }, { planId: "" }, { armyId }, { actor: session.country }]) {
    assert.equal(desk.submit({ ...input(desk.refresh()), ...patch }).status, "rejected");
  }
  assert.deepEqual(current(), start);
});

test("pinned view is invalidated on refresh, competing save and each same-revision asset edit", () => {
  const desk = gestureDesk(owner);
  const expired = input(desk.refresh());
  desk.refresh();
  assert.equal(desk.submit(expired).status, "rejected");
  for (const key of CANONICAL_TURN_ASSETS) {
    const view = current();
    const d = gestureDesk({ ...owner, current: () => view, publish: () => assert.fail(key) });
    const v = d.refresh();
    if (Array.isArray(view[key])) view[key].push(1);
    else view[key].test = "changed";
    assert.equal(d.submit(input(v)).reason, "source changed");
  }
  const v = desk.refresh();
  const rival = gestureDesk(owner);
  const won = rival.submit(input(rival.refresh(), [halt], "rival"));
  assert.equal(won.status, "applied");
  const lost = desk.submit(input(v));
  assert.equal(lost.status, "rejected");
  assert.deepEqual(lost.frame.own, won.frame.own);
  assert.equal(read("snapshots").length, 1);
});

test("interrupted batch recovers once and rejects changed or unbundled retries and ID reuse", () => {
  const cmd = advance(current(), 1);
  assert.throws(() => publish(plan(cmd), { failAfterAssetIndex: 4 }), /Injected/);
  const committed = current();
  const replay = plan(cmd);
  assert.equal(replay.status, "duplicate");
  assert.deepEqual(replay.effects, []);
  assert.throws(() => plan(cmd, { ...bundle, orders: [halt] }), /reused/);
  assert.throws(() => plan(cmd, null), /reused/);
  assert.throws(() => plan(advance(current(), 1)), /repeated plan/);
  const id = committed.world.landProof.receipts.at(-1).plan.items[1].commandId;
  assert.throws(() => plan({ ...advance(current(), 1), commandId: id }), /reused/);
  assert.equal(read("snapshots").length, 1);
  assert.deepEqual(current(), committed);
});

test("whole plan conflicts with an agreement on the same morning or a multi-day skip", () => {
  assert.throws(() => plan(advance(current(), 1), bundle, () => ({ agreement: {} })), /conflicting/);
  assert.throws(() => plan(advance(current(), 2)), /duration/);
  assert.equal(read("snapshots").length, 0);
});
