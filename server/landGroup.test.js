import { normalizeForces } from "../src/runtime/forces/state.js";
import test, { after, afterEach, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gestureDesk } from "../tools/e009/landGesture.js";
import { groupOpening, contactPin, readContact } from "../tools/e009/landContact.js";
import { planLandTurn } from "../tools/e009/landTurn.js";

const dir = mkdtempSync(join(tmpdir(), "e009-group-"));
process.env.OH_DATA_DIR = dir;
const { sample, session, initialize, current, advance, publish, undo, read } = await import("../tools/e009/landTurnFixture.js");
const [home, away, neutral] = sample.parties;
const armyId = sample.army.id;
const owner = { session, current, publish, armyId, warId: sample.war.id };
const attack = { tool: "push", formationIds: ["f1", "f2"], points: [[20.375, 51.475], [21.275, 51.475]] };
const halt = { tool: "halt", formationIds: ["f2"], points: [] };
const reserve = { ...halt, formationIds: ["f3", "f4"] };
const group = [attack, reserve];
const request = (v, orders) => ({ viewToken: v.token, planId: "test", date: v.date, expectedRevision: v.revision, orders });
const view = (viewer = home, shared = false, observed = true) => {
  const state = current();
  return readContact(state, sample, contactPin(state), { viewer, shared, observed });
};
function apply(orders = group) {
  const desk = gestureDesk(owner);
  const intent = request(desk.refresh(), orders);
  const r = desk.submit(intent);
  assert.equal(r.status, "applied", r.reason);
  return { desk, intent, frame: r.frame };
}
before(() => initialize(groupOpening(sample)));
afterEach(() => {
  const n = read("snapshots").length;
  if (n) undo(n - 1);
  assert.equal(current().game.gameDate, sample.date);
});
after(() => rmSync(dir, { recursive: true, force: true }));

test("box group retains individual lanes while the other pair halts", () => {
  const opening = gestureDesk(owner).refresh();
  const { desk, intent, frame } = apply();
  assert.deepEqual(frame.own.map(u => u.unit), ["f1", "f2", "f3", "f4"]);
  assert.deepEqual(frame.own.map(u => u.held), [false, false, true, true]);
  assert.equal(frame.own[0].orderId, frame.own[1].orderId);
  for (const [i, u] of frame.own.entries()) {
    if (i < 2) {
      assert.deepEqual(u.arrow[0], opening.own[i].at);
      assert.deepEqual(u.arrow.at(-1), u.slot);
      assert.notDeepEqual(u.at, opening.own[i].at);
    } else assert.deepEqual(u.at, opening.own[i].at);
  }
  assert.notDeepEqual(frame.own[0].slot, frame.own[1].slot);
  const saved = current();
  assert.equal(desk.submit(intent).status, "duplicate");
  assert.deepEqual(current(), saved);
  const { report, context, idle } = view();
  assert.equal(report.objective.controller, home);
  assert.equal(report.objective.sovereign, away);
  assert.ok(report.losses > 0 && report.contacts.length);
  assert.equal(context.military, idle.military);
  assert.equal(idle.contact, null);
  assert.equal(view(neutral).report.units, null);
  assert.equal(view(home, true).report.losses, null);
  assert.equal(view(away, false, false).report.objective.controller, null);
});

test("reversed selection preserves unit to lane mapping", () => {
  const { frame } = apply();
  undo(0);
  const reordered = apply([{ ...attack, formationIds: ["f2", "f1"] }, reserve]);
  assert.deepEqual(reordered.frame.own, frame.own);
});

test("overlap, foreign ID, invalid terrain and oversized input reject the entire group", () => {
  const saved = current();
  for (const draft of [halt, { ...reserve, formationIds: ["f3", "f5"] },
    { tool: "route", formationIds: ["f4"], points: [[20.1, 51.2], [23, 51.2]] },
    { ...attack, formationIds: ["f3"], points: Array.from({ length: 302 }, () => [20.1, 51.2]) }]) {
    const desk = gestureDesk(owner);
    const r = desk.submit(request(desk.refresh(), [attack, draft]));
    assert.equal(r.status, "rejected");
    assert.deepEqual(r.effects, []);
    assert.deepEqual(current(), saved);
    assert.equal(read("snapshots").length, 0);
  }
});

test("a stale roster or restored morning cannot authorize an earlier group", () => {
  const saved = current();
  const state = structuredClone(saved);
  state.world.forces = structuredClone(normalizeForces(state.world.forces));
  const desk = gestureDesk({ ...owner, current: () => state, publish: () => assert.fail() });
  const old = request(desk.refresh(), group);
  state.world.forces.formations.find(u => u.id === "f4").army = "different";
  assert.equal(desk.submit(old).reason, "source changed");
  const live = gestureDesk(owner);
  const prior = request(live.refresh(), group);
  apply();
  undo(0);
  assert.equal(live.submit(prior).reason, "source changed");
  assert.deepEqual(current().world, saved.world);
});

test("fresh desk continues and undoes two mornings without losing group assignments", () => {
  const { frame } = apply();
  const saved = current();
  const fresh = gestureDesk(owner);
  const v = fresh.refresh();
  assert.deepEqual(v.own, frame.own);
  const r = fresh.submit({ token: v.token, tool: "step", formationIds: [], points: [] });
  assert.equal(r.status, "applied");
  assert.equal(r.frame.date, "1942-10-04");
  assert.equal(read("snapshots").length, 2);
  undo(0);
  assert.deepEqual(current().world, saved.world);
  assert.deepEqual(gestureDesk(owner).refresh().own, frame.own);
  undo(0);
  assert.equal(view().report.losses, 0);
  assert.equal(view().report.objective.controller, away);
});

test("recover a partial group journal and exact retry without repeating losses or transfer", () => {
  const before = current();
  const turn = advance(before, 1);
  const run = () => planLandTurn(current(), turn, session, () => ({}), null, null,
    { planId: "interrupted", armyId, orders: group });
  const plan = run();
  assert.throws(() => publish(plan, { failAfterAssetIndex: 4 }), /Injected/);
  const recovered = current();
  assert.deepEqual(recovered.world.losses, plan.world.losses);
  assert.deepEqual(recovered.world.flips, plan.world.flips);
  assert.equal(view().report.objective.controller, home);
  assert.equal(run().status, "duplicate");
  assert.deepEqual(current(), recovered);
  assert.equal(read("snapshots").length, 1);
  undo(0);
  assert.deepEqual(current().world, before.world);
});
