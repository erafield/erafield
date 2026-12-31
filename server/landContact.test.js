import test, { after, afterEach, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gestureDesk } from "../tools/e009/landGesture.js";
import { contactOpening, contactPin, readContact } from "../tools/e009/landContact.js";
import { planLandTurn } from "../tools/e009/landTurn.js";
import { CANONICAL_TURN_ASSETS } from "./canonicalTurnSourceIfMatch.js";

const dir = mkdtempSync(join(tmpdir(), "e009-contact-"));
process.env.OH_DATA_DIR = dir;
const { sample, session, initialize, current, advance, publish, undo, read } = await import("../tools/e009/landTurnFixture.js");
const [home, away, neutral] = sample.parties;
const armyId = sample.army.id;
const owner = { session, current, publish, armyId, warId: sample.war.id };
const attack = { tool: "push", formationIds: ["f1", "f2"], points: [[20.375, 51.475], [21.275, 51.475]] };
const halt = { tool: "halt", formationIds: ["f2"], points: [] };
const split = [{ ...attack, formationIds: ["f1"] }, halt];
const request = (v, orders) => ({ viewToken: v.token, planId: "test", date: v.date, expectedRevision: v.revision, orders });
const view = (viewer = home, shared = false, observed = true) => {
  const state = current();
  return readContact(state, sample, contactPin(state), { viewer, shared, observed });
};
function apply(orders = [attack]) {
  const desk = gestureDesk(owner);
  const intent = request(desk.refresh(), orders);
  const r = desk.submit(intent);
  assert.equal(r.status, "applied", r.reason);
  return { desk, intent, frame: r.frame };
}
before(() => initialize(contactOpening(sample)));
afterEach(() => {
  const n = read("snapshots").length;
  if (n) undo(n - 1);
  assert.equal(current().game.gameDate, sample.date);
});
after(() => rmSync(dir, { recursive: true, force: true }));

test("contact and control are distinct from title and from the two armies' loss reports", () => {
  const start = view();
  assert.equal(start.report.objective.controller, away);
  assert.deepEqual(start.report.objective.at, [20.825, 51.325]);
  const { desk, intent } = apply();
  const saved = current();
  const { report, context } = view();
  assert.equal(report.date, "1942-10-03");
  assert.equal(report.objective.controller, home);
  assert.equal(report.objective.sovereign, away);
  assert.equal(report.units[0].state, "fighting");
  assert.equal(report.units[1].state, "moving");
  assert.equal(report.contacts[0].through, sample.date);
  assert.ok(report.losses > 0);
  for (const viewer of [home, away]) {
    const seen = view(viewer);
    assert.equal(seen.report.losses, saved.world.losses.find(l => l.owner === viewer).men);
    assert.match(seen.context.military, /Controller Baltic Union, sovereign Soviet Union/);
    assert.equal(seen.context.review, null);
    assert.equal(seen.context.pressure, null);
    assert.deepEqual(seen.context.correspondence, []);
  }
  assert.doesNotMatch(JSON.stringify({ report, context }), /"f3"|"f4"|formationIds|strength":|orders|manpower|positionTag|history|commandId|offer-/);
  assert.equal(desk.submit(intent).status, "duplicate");
  assert.deepEqual(current(), saved);
  assert.equal(read("snapshots").length, 1);
});

test("holding just f2 prevents occupation without stopping combat", () => {
  const { frame } = apply(split);
  assert.ok(frame.own[1].held);
  assert.deepEqual(frame.own[1].at, [20.375, 51.325]);
  const { report } = view();
  assert.equal(report.objective.controller, away);
  assert.equal(report.war, "active");
  assert.ok(report.contacts.length && report.losses > 0);
});

test("a halt does not prevent an enemy attack or establish a ceasefire", () => {
  const { desk, frame } = apply([{ ...halt, formationIds: attack.formationIds }]);
  assert.ok(frame.own.every(u => u.held));
  assert.equal(view().report.contacts.length, 0);
  const next = desk.submit({ token: frame.token, tool: "step", formationIds: [], points: [] });
  assert.equal(next.status, "applied", next.reason);
  const { report } = view();
  assert.equal(report.war, "active");
  assert.equal(report.units[0].state, "fighting");
  assert.ok(report.contacts.length && report.losses > 0);
  assert.equal(report.objective.controller, away);
});

test("neutral or collective view never inherits private observations or party totals", () => {
  apply();
  for (const args of [[neutral], [home, true], [away, true]]) {
    const { report, context } = view(...args);
    assert.equal(report.objective.controller, null);
    assert.equal(report.objective.sovereign, away);
    assert.equal(report.units, null);
    assert.equal(report.contacts, null);
    assert.equal(report.losses, null);
    assert.match(context.military, /Controller unknown, sovereign Soviet Union/);
  }
  const unseen = view(home, false, false);
  assert.equal(unseen.report.objective.controller, null);
  assert.match(unseen.context.military, /Controller unknown/);
  assert.throws(() => view("unknown"), /Unverified/);
});

test("source checks reject altered assets, forged control, wrong date and abandoned branches", () => {
  apply();
  const saved = current();
  const pin = contactPin(saved);
  const get = (s, p) => readContact(s, sample, p, { viewer: home, observed: true });
  assert.throws(() => get(saved, { ...pin, date: sample.date }), /Unverified/);
  for (const k of CANONICAL_TURN_ASSETS) {
    const changed = structuredClone(saved);
    if (Array.isArray(changed[k])) changed[k].push(1);
    else changed[k].changed = true;
    assert.throws(() => get(changed, pin), /Unverified/);
  }
  const corrupted = structuredClone(saved);
  corrupted.world.control[sample.region.id] = away;
  assert.throws(() => contactPin(corrupted), /Unverified/);
  undo(0);
  apply(split);
  assert.equal(current().game.gameDate, pin.date);
  assert.throws(() => get(current(), pin), /Unverified/);
  assert.notEqual(view().report.receipt, pin.receipt);
  assert.equal(view().report.objective.controller, away);
});

test("recover a partial journal and exact retry without repeating losses or transfer", () => {
  const before = current();
  const turn = advance(before, 1);
  const run = () => planLandTurn(current(), turn, session, () => ({}), null, null,
    { planId: "interrupted", armyId, orders: [attack] });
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

test("real idle decision helper receives current standing without inventing city combat", () => {
  apply();
  for (const viewer of [home, away]) {
    const { context, idle, report } = view(viewer);
    assert.ok(report.contacts.length > 0);
    assert.notDeepEqual(report.contacts[0].at, report.objective.at);
    assert.equal(idle.military, context.military);
    assert.match(idle.political, /belligerents \| war active/);
    assert.equal(idle.sources.controller.access, "bilateral");
    assert.equal(idle.sources.controller.seen, report.date);
    assert.equal(idle.sources.sovereign.access, "public");
    assert.equal(idle.contact, null);
    assert.equal(idle.order, null);
    assert.equal(idle.review, null);
    assert.doesNotMatch(JSON.stringify(idle), /fighting-observed|halt-ordered|commandId|unit"|casualties/);
  }
  for (const result of [view(neutral), view(home, true), view(away, true)]) {
    assert.equal(result.idle.political, "");
    assert.deepEqual(Object.keys(result.idle.sources), ["sovereign"]);
    assert.equal(result.idle.contact, null);
  }
});
