import test, { after, afterEach, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gestureDesk, compactWay } from "../tools/e009/landGesture.js";
import { CANONICAL_TURN_ASSETS } from "./canonicalTurnSourceIfMatch.js";

const dir = mkdtempSync(join(tmpdir(), "e009-pointer-"));
process.env.OH_DATA_DIR = dir;
const { sample, current, session, publish, read, undo } = await import("../tools/e009/landTurnFixture.js");
const { seedMarch } = await import("../tools/e009/landSelectionFixture.js");
const owner = { current, session, publish, armyId: sample.army.id, warId: sample.war.id };
const input = (view, tool = "route", formationIds = ["f1"], points = [[22, 50], [24, 49], [31, 50]]) =>
  ({ token: view.token, tool, formationIds, points });

before(() => seedMarch("route"));
afterEach(() => {
  const size = read("snapshots").length;
  if (size) undo(size - 1);
  assert.equal(current().game.gameDate, sample.date);
});
after(() => rmSync(dir, { recursive: true, force: true }));

test("retain bends and reversals, collapse repeated samples on the native grid", () => {
  const dense = Array.from({ length: 60 }, (_, i) => [21 + i / 10, 48]);
  assert.deepEqual(compactWay(dense), [[21, 48], [26.9, 48]]);
  assert.deepEqual(compactWay([[21, 48], [22, 48], [22, 48], [21, 48], [20, 48.00001]]),
    [[21, 48], [22, 48], [21, 48], [20, 48.00001]]);
  assert.throws(() => compactWay([[21, 48], [21, 48]]), /collapsed/);
  assert.throws(() => compactWay([[21, 48], [Infinity, 49]]), /invalid/);
});

test("capture all six preconditions at display, even if the revision does not change", () => {
  for (const key of CANONICAL_TURN_ASSETS) {
    const original = current();
    let displayed = original;
    const desk = gestureDesk({ ...owner, current: () => displayed, publish: () => assert.fail("stale write") });
    const v = desk.refresh();
    displayed = structuredClone(original);
    const value = displayed[key];
    if (Array.isArray(value)) value.push({ test: true });
    else value.test = true;
    const answer = desk.submit(input(v));
    assert.equal(answer.status, "rejected", key);
    assert.equal(answer.reason, "source changed");
    assert.equal(answer.frame.revision, v.revision);
    assert.notEqual(answer.frame.token, v.token);
  }
  assert.equal(read("snapshots").length, 0);
});

test("view replacement invalidates pending strokes, refresh never replays a stale confirmation", () => {
  const desk = gestureDesk(owner);
  const old = input(desk.refresh());
  const currentView = desk.refresh();
  assert.equal(desk.submit(old).status, "rejected");
  assert.notEqual(desk.refresh().token, currentView.token);
  const d = input(desk.refresh());
  const accepted = desk.submit(d);
  assert.equal(accepted.status, "applied");
  assert.deepEqual(accepted.effects.map(o => o.unit), ["f1"]);
  assert.equal(accepted.frame.own[0].orderId, accepted.effects[0].orderId);
  assert.equal(desk.submit(d).status, "duplicate");
  assert.equal(desk.submit({ ...d, points: [[31, 51]] }).status, "rejected");
  assert.equal(read("snapshots").length, 1);
  undo(0);
  assert.equal(desk.submit(d).status, "rejected");
  assert.equal(read("snapshots").length, 0);
});

test("competing view cannot silently redraw after another owner submission", () => {
  const a = gestureDesk(owner), b = gestureDesk(owner);
  const first = input(a.refresh()), other = input(b.refresh(), "front", ["f1", "f2"], [[29, 50], [30, 47]]);
  const winner = a.submit(first);
  const snapshot = current();
  const rejected = b.submit(other);
  assert.equal(winner.status, "applied");
  assert.equal(rejected.status, "rejected");
  assert.deepEqual(rejected.frame.own, winner.frame.own);
  assert.deepEqual(current(), snapshot);
});

test("reject forged identity, malformed geometry, invalid groups and unknown tools before publication", () => {
  const desk = gestureDesk(owner);
  const before = current();
  for (const patch of [
    { actor: "Other" }, { armyId: "a1" }, { revision: 3 }, { formationIds: ["f1", "f3"] },
    { tool: "hold" }, { points: [[900, 410]] }, { points: [[21, 49], [31, 43]] },
    { tool: "push", points: Array.from({ length: 7 }, (_, i) => [22 + i, 48 + i % 2]) },
    { tool: "resume", points: [[23, 49]] }, { tool: "step", points: [] },
  ]) {
    const frame = desk.refresh();
    const result = desk.submit({ ...input(frame), ...patch });
    assert.equal(result.status, "rejected");
    assert.deepEqual(result.frame.own, frame.own);
    assert.deepEqual(result.effects, []);
  }
  assert.deepEqual(current(), before);
  for (const change of [{ country: sample.parties[1] }, { revision: 0 }, { campaignId: "other" }]) {
    assert.throws(() => gestureDesk({ ...owner, session: { ...session, ...change } }).refresh(), /seat/);
  }
});

test("readback distinguishes formation slots from actual halted orders and hides private assets", () => {
  const desk = gestureDesk(owner);
  const line = desk.submit(input(desk.refresh(), "front", ["f1", "f2"], [[30, 50], [30, 47]]));
  assert.equal(line.status, "applied");
  assert.ok(line.frame.own.every(f => f.kind === "hold" && f.slot && !f.held));
  const stop = desk.submit(input(line.frame, "halt", ["f1"], []));
  assert.ok(stop.frame.own[0].held);
  assert.equal(stop.frame.own[1].held, false);
  assert.deepEqual(stop.frame.own[0].at, line.frame.own[0].at);
  const go = desk.submit(input(stop.frame, "resume", ["f1"], []));
  assert.deepEqual(go.frame.own[0].slot, line.frame.own[0].slot);
  assert.equal(go.frame.own[0].held, false);
  assert.doesNotMatch(JSON.stringify(go.frame), /opening|controller|Soviet|offer|tags|receipts|ifMatch|chat/);
});

test("an interrupted write is recovered without a second order", () => {
  const desk = gestureDesk({ ...owner, publish: p => publish(p, { failAfterAssetIndex: 4 }) });
  const d = input(desk.refresh());
  assert.throws(() => desk.submit(d), /Injected/);
  const recovered = desk.refresh();
  assert.equal(recovered.revision, current().game.canonicalCommitRevision);
  assert.equal(read("snapshots").length, 1);
  assert.equal(desk.submit(d).status, "rejected");
  assert.equal(read("snapshots").length, 1);
});
