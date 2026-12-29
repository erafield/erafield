import { dayWatch, morningEvents } from "../tools/e009/landWatch.js";
import { normalizeForces } from "../src/runtime/forces/state.js";
import test, { after, afterEach, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gestureDesk } from "../tools/e009/landGesture.js";
import { groupOpening, contactPin, readContact } from "../tools/e009/landContact.js";
import { planLandTurn } from "../tools/e009/landTurn.js";

const dir = mkdtempSync(join(tmpdir(), "e009-watch-"));
process.env.OH_DATA_DIR = dir;
const { sample, session, initialize, current, advance, publish, undo, read } = await import("../tools/e009/landTurnFixture.js");
const [home, away, neutral] = sample.parties;
const armyId = sample.army.id;
const owner = { session, current, publish, armyId, warId: sample.war.id };
const attack = { tool: "push", formationIds: ["f1", "f2"], points: [[20.375, 51.475], [21.275, 51.475]] };
const halt = { tool: "halt", formationIds: ["f2"], points: [] };
const reserve = { ...halt, formationIds: ["f3", "f4"] };
const group = [{ ...attack, formationIds: ["f1"] }, halt, reserve];
const request = (v, orders) => ({ viewToken: v.token, planId: "test" + v.revision, date: v.date, expectedRevision: v.revision, orders });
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


const divert = { tool: "push", formationIds: ["f4"], points: [[20.075, 51.175], [20.825, 51.325], [21.425, 51.325]] };
function picture(frame, status = "applied") {
  return { frame, report: view().report, depth: read("snapshots").length, status };
}
const open = desk => picture(desk.refresh(), "opened");
const modes = () => normalizeForces(current().world.forces).formations.map(t => [t.id, t.mode]);
const nextDay = (desk, frame) => {
  const r = desk.submit({ token: frame.token, tool: "step", points: [], formationIds: [] });
  assert.equal(r.status, "applied", r.reason);
  return picture(r.frame);
};

test("a new offensive arrow can use a suspended conquest posture while a route cannot", () => {
  const start = open(gestureDesk(owner));
  const split = picture(apply().frame);
  assert.ok(morningEvents(start, split).some(e => e.kind === "contact"));
  assert.equal(Object.fromEntries(modes()).f4, "defend");
  const saved = current();
  const moved = apply([{ ...divert, tool: "route" }]);
  assert.equal(view().report.objective.controller, away);
  assert.equal(Object.fromEntries(modes()).f4, "defend");
  const cut = nextDay(moved.desk, moved.frame);
  assert.ok(cut.report.units.some(u => u.unit === "f2" && u.state === "cut-off"));
  undo(1);
  assert.deepEqual(current().world, saved.world);
  const restored = open(gestureDesk(owner));
  const pushed = apply([divert]);
  const captured = picture(pushed.frame);
  assert.equal(captured.report.objective.controller, home);
  assert.equal(captured.report.objective.sovereign, away);
  assert.equal(Object.fromEntries(modes()).f4, "conquer");
  assert.equal(Object.fromEntries(modes()).f3, "defend");
  assert.deepEqual(current().world.landProof.decisions.at(-1).restoreConquest, ["f4"]);
  assert.throws(() => morningEvents(split, captured), /Unconfirmed/);
  assert.ok(morningEvents(restored, captured).some(e => e.kind === "control"));
  assert.equal(pushed.desk.submit(pushed.intent).status, "duplicate");
  const desk = gestureDesk(owner);
  const after = nextDay(desk, desk.refresh());
  assert.equal(after.report.objective.controller, home);
  assert.ok(!after.report.units.some(u => u.state === "cut-off"));
  const contact = nextDay(desk, after.frame);
  assert.ok(morningEvents(after, contact).some(e => e.kind === "fighting" && e.unit === "f4"));
  undo(2);
  assert.deepEqual(current().world, saved.world);
  assert.equal(pushed.desk.submit(pushed.intent).status, "rejected");
});

test("interrupted publication requires reconciliation before a new permit", async () => {
  const machine = dayWatch();
  const desk = gestureDesk({ ...owner, publish: plan => publish(plan, { failAfterAssetIndex: 4 }) });
  const a = open(desk);
  machine.start(a);
  await assert.rejects(machine.step(a, req => desk.submit(req)), /Injected/);
  assert.equal(machine.status().uncertain, true);
  assert.throws(() => machine.start(a));
  const readback = open(gestureDesk(owner));
  assert.equal(readback.depth, 1);
  assert.equal(readback.frame.date, "1942-10-03");
  machine.reopen(readback);
  assert.deepEqual(machine.status(), { pending: false, uncertain: false, running: false });
  await assert.rejects(machine.step(readback, () => assert.fail()), /Unconfirmed/);
  assert.equal(read("snapshots").length, 1);
});

test("pause in flight accepts one confirmation, never queues another day", async () => {
  const machine = dayWatch(), desk = gestureDesk(owner);
  const a = open(desk);
  machine.start(a);
  let deliver;
  const wait = machine.step(a, req => new Promise(resolve => {
    assert.deepEqual(req, { token: a.frame.token, tool: "step", formationIds: [], points: [] });
    deliver = () => resolve(picture(desk.submit(req).frame));
  }));
  await assert.rejects(machine.step(a, () => assert.fail()), /Unconfirmed/);
  machine.pause();
  assert.throws(() => machine.start(a));
  deliver();
  const { running, result, events } = await wait;
  assert.equal(running, false);
  assert.ok(events.some(e => e.kind === "contact"));
  await assert.rejects(machine.step(result, () => assert.fail()), /Unconfirmed/);
  assert.equal(read("snapshots").length, 1);
});

test("completed orders stop a run even when the fight remains in the same sector", async () => {
  const desk = gestureDesk(owner), a = nextDay(desk, desk.refresh());
  const machine = dayWatch();
  machine.start(a);
  const r = await machine.step(a, req => picture(desk.submit(req).frame));
  assert.ok(r.events.some(e => e.kind === "order-ended"));
  assert.equal(r.running, false);
  assert.equal(r.events.some(e => e.kind === "contact"), false);
});

test("lost command, mismatched morning, missing report and exercise horizon fail closed", async () => {
  const desk = gestureDesk(owner), a = open(desk), b = nextDay(desk, a.frame);
  const lost = structuredClone(b);
  lost.frame.own.pop();
  lost.report.units.pop();
  assert.ok(morningEvents(a, lost).some(e => e.kind === "left-command" && e.unit === "f4"));
  const machine = dayWatch();
  machine.start(a);
  await assert.rejects(machine.step(a, () => ({ ...b, report: a.report })), /Unconfirmed/);
  assert.throws(() => machine.reopen(b));
  machine.reopen(open(desk));
  assert.throws(() => machine.start({ ...b, report: null }));
  assert.throws(() => machine.start({ ...b, depth: 7 }));
  assert.throws(() => morningEvents(a, { ...b, status: "duplicate" }));
});
