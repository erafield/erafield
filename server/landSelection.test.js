// E009/1, local desktop journal only. No UI, provider or real save.
import test, { after, afterEach, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runtimeAssetEtag } from "./runtimeAssetEtags.js";
import { CANONICAL_TURN_ASSETS } from "./canonicalTurnSourceIfMatch.js";
import { normalizeForces } from "../src/runtime/forces/state.js";
import { planLandTurn, startLandProof } from "../tools/e009/landTurn.js";

const dir = mkdtempSync(join(tmpdir(), "e009-selected-"));
process.env.OH_DATA_DIR = dir;
const store = new URL("../tools/e009/landTurnFixture.js", import.meta.url).href;
const fixture = new URL("../tools/e009/landSelectionFixture.js", import.meta.url).href;
const { sample, current, briefing, session, advance, publish, read, undo } = await import(store);
const { seedMarch, quiet, orderTurn, submitSelection, march } = await import(fixture);
before(() => seedMarch());
afterEach(() => {
  const count = read("snapshots").length;
  if (count) undo(count - 1);
  assert.equal(current().game.gameDate, sample.date);
});
after(() => rmSync(dir, { recursive: true, force: true }));

function cold(script, root = dir) {
  const code = 'import { seedMarch, march, submitSelection } from ' + JSON.stringify(fixture)
    + '; import { current, briefing, session, seed } from ' + JSON.stringify(store) + ';' + script;
  return execFileSync(process.execPath, ["--input-type=module", "-e", code],
    { encoding: "utf8", timeout: 90000, env: { ...process.env, OH_DATA_DIR: root } });
}

const own = () => briefing(current(), session);
const get = (s, id) => s.formations.find(t => t.id === id);
const point = t => [t.lng, t.lat];
const order = (state, id) => state.world.forces.orders.find(o => o.id === id);

test("shared drawn advance splits cleanly, resumes from saved waypoint in another process and survives Undo", () => {
  march();
  const day1 = current();
  const [a, b] = own().formations;
  assert.equal(a.order, b.order);
  const old = order(day1, a.order);
  assert.deepEqual(old.passed, { f1: 1, f2: 1 });
  const { turn, selection, plan } = orderTurn(day1, "halt", ["f1"]);
  assert.deepEqual(current(), day1);
  const answer = submitSelection(turn, selection);
  const day2 = current();
  const [held, moving] = own().formations;
  assert.deepEqual(answer, { status: "applied", commandId: selection.commandId,
    revision: day2.game.canonicalCommitRevision, effects: [{ unit: "f1", previous: a.order, orderId: held.order }] });
  assert.equal(own().fighting.state, "active");
  assert.equal(held.currentOrder, "hold");
  assert.deepEqual(point(held), point(a));
  assert.equal(moving.order, b.order);
  assert.ok(moving.lng > b.lng);
  assert.deepEqual(order(day2, b.order).passed, { f1: 1, f2: 2 });
  assert.deepEqual(submitSelection(turn, selection), { ...answer, status: "duplicate", effects: [] });
  assert.equal(submitSelection(turn, { ...selection, kind: "resume" }).status, "rejected");
  assert.throws(() => planLandTurn(day2, turn, session, quiet), /reused/);
  assert.throws(() => publish(plan), /actor|revision|control/i);
  assert.deepEqual(current(), day2);
  const resume = orderTurn(day2, "resume", ["f1"]);
  cold('march("resume", ["f1"])');
  const day3 = current();
  const [resumed, other] = own().formations;
  const fresh = order(day3, resumed.order);
  assert.equal(resumed.currentOrder, "move");
  assert.equal(resumed.mode, a.mode);
  assert.ok(resumed.lng > held.lng);
  assert.equal(other.order, b.order);
  assert.deepEqual(fresh.arrows, { f1: old.arrows.f1 });
  assert.deepEqual(fresh.slots, { f1: old.slots.f1 });
  assert.deepEqual(fresh.passed, { f1: 2 });
  assert.deepEqual(fresh.units, ["f1"]);
  assert.deepEqual(order(day3, b.order).arrows.f2, old.arrows.f2);
  assert.equal(submitSelection(turn, selection).status, "duplicate");
  assert.equal(read("snapshots").length, 3);
  undo(0);
  assert.deepEqual(current().world, day2.world);
  assert.equal(submitSelection(resume.turn, resume.selection).status, "rejected");
  march("resume", ["f1"]);
  assert.deepEqual(current().world.forces, day3.world.forces);
  console.log("SELECTED " + JSON.stringify({ start: point(a), held: point(held), resumed: point(resumed),
    companion: [b, moving, other].map(point), answer }));
});

test("whole selection, individual resume and a second halt keep army and war status separate", () => {
  march("halt", ["f1", "f2"]);
  assert.equal(own().fighting.state, "own-halt");
  assert.equal(own().war.status, "active");
  const observer = briefing(current(), { campaignId: sample.campaignId, country: sample.parties[2] });
  assert.deepEqual(observer.formations, []);
  assert.equal(observer.fighting.state, "active");
  assert.equal(observer.fighting.armyId, null);
  march("resume", ["f2"]);
  assert.equal(own().fighting.state, "active");
  assert.equal(get(own(), "f1").currentOrder, "hold");
  assert.equal(get(own(), "f2").currentOrder, "move");
  march("halt", ["f2"]);
  assert.equal(own().fighting.state, "own-halt");
  march("resume", ["f1", "f2"]);
  assert.equal(own().fighting.state, "active");
  assert.ok(own().formations.every(t => t.currentOrder === "move"));
});

test("reject an entire selection on transfer, bad membership, authority, duplicate ID or a forged route", () => {
  const s = current();
  const { selection, turn } = orderTurn(s, "halt", ["f1", "f2"]);
  const { payload } = selection;
  for (const patch of [
    { actor: sample.parties[1] }, { date: "1942-10-04" }, { expectedRevision: 0 },
    { warId: "other" }, { campaignId: "other" }, { commandId: turn.commandId }, { kind: "resume" },
    { payload: { ...payload, armyId: "other" } }, { payload: { ...payload, path: [[0, 0]] } },
    ...[[], ["f1", "f1"], ["f1", "ghost"]].map(formationIds => ({ payload: { ...payload, formationIds } })),
  ]) {
    const reply = submitSelection(turn, { ...selection, ...patch });
    assert.equal(reply.status, "rejected");
    assert.deepEqual(reply.effects, []);
  }
  for (const mutation of [{ army: "" }, { owner: sample.parties[1], army: "", order: "" }]) {
    const opening = structuredClone(s.world.landProof.opening);
    const forces = normalizeForces(opening.forces);
    Object.assign(get(forces, "f2"), mutation);
    // The opening boundary takes the canonical wire representation.
    opening.forces = JSON.parse(JSON.stringify(forces));
    const transferred = { ...s, world: startLandProof(opening) };
    const before = structuredClone(transferred);
    assert.throws(() => planLandTurn(transferred, turn, session, quiet, selection), /unavailable formation/);
    assert.deepEqual(transferred, before);
  }
  assert.deepEqual(current(), s);
  assert.equal(read("snapshots").length, 0);
});

test("all six source tags, controlling epoch, interrupted write and exact Retry", () => {
  const s = current();
  const { selection, plan, turn } = orderTurn(s, "halt", ["f1"]);
  for (const key of CANONICAL_TURN_ASSETS) {
    const ifMatch = { ...plan.ifMatch, [key]: runtimeAssetEtag({ stale: key }) };
    assert.throws(() => publish({ ...plan, ifMatch }), new RegExp(key + " document changed"));
  }
  assert.throws(() => publish(plan, { landProof: { ...session, revision: 0 } }), /controlling actor/);
  assert.deepEqual(current(), s);
  assert.throws(() => publish(plan, { failAfterAssetIndex: 4 }), /Injected/);
  cold('current()');
  const recovered = current();
  assert.deepEqual(recovered.world, plan.world);
  assert.equal(submitSelection(turn, selection).status, "duplicate");
  assert.equal(read("snapshots").length, 1);
  const fake = structuredClone(recovered);
  fake.world.landProof.receipts.at(-1).selection.orders[0].orderId = "fake";
  assert.throws(() => planLandTurn(fake, turn, session, quiet, selection), /position changed/);
  assert.deepEqual(current(), recovered);
});

for (const style of ["route", "line", "combat"]) {
  test("resume only the prior " + style + " assignment while the other formation continues", () => {
    const root = mkdtempSync(join(dir, style + "-"));
    const output = cold((style === "combat" ? "seed();" : 'seedMarch("' + style + '");') + `
      for (const kind of [null, "halt", "resume"]) {
        march(kind, ["f1"]);
        const state = current();
        const view = briefing(state, session);
        const first = state.world.forces.orders.find(o => o.id === view.formations[0].order);
        console.log("POSITION " + JSON.stringify({ first, units: view.formations, war: view.fighting.state,
          lost: state.world.losses.reduce((sum, loss) => sum + loss.men, 0) }));
      }`, root);
    const [start, held, after] = output.split(/\r?\n/).filter(s => s.startsWith("POSITION ")).map(s => JSON.parse(s.slice(9)));
    assert.equal(held.war, "active");
    assert.equal(held.first.kind, "hold");
    assert.equal(held.first.slots, undefined);
    assert.deepEqual(point(held.units[0]), point(start.units[0]));
    assert.equal(after.units[1].order, start.units[1].order);
    assert.deepEqual(after.first.units, ["f1"]);
    assert.equal(after.first.kind, start.first.kind);
    if (style === "combat") {
      assert.equal(held.units[0].mode, "defend");
      assert.equal(after.units[0].mode, "conquer");
      assert.deepEqual(after.first.regions, start.first.regions);
      assert.ok(held.lost > start.lost);
    } else {
      assert.ok(held.units[1].lng > start.units[1].lng);
      assert.ok(after.units[0].lng > held.units[0].lng);
      if (style === "route") {
        assert.deepEqual(after.first.via, start.first.via);
        assert.deepEqual(after.first.to, start.first.to);
        assert.equal(start.first.passed.f1, 1);
        assert.equal(after.first.passed.f1, 2);
      } else {
        assert.deepEqual(after.first.path, start.first.path);
        assert.deepEqual(after.first.slots, { f1: start.first.slots.f1 });
      }
    }
  });
}

test("resume three days at once or daily with identical native results", () => {
  march();
  march("halt", ["f1"]);
  const held = current();
  march("resume", ["f1"], 3);
  const once = current();
  undo(0);
  assert.deepEqual(current().world, held.world);
  march("resume", ["f1"]);
  march();
  march();
  const daily = current();
  for (const field of ["forces", "battles", "control", "sovereignty", "wars", "losses", "manpower", "drawn", "flips"]) {
    assert.deepEqual(daily.world[field], once.world[field]);
  }
  assert.equal(daily.game.gameDate, once.game.gameDate);
});

test("a conflicting order or ceasefire on the same morning leaves no partial selection", () => {
  const s = current();
  const { turn, selection } = orderTurn(s, "halt", ["f1"]);
  const cease = date => ({ agreement: { date, kind: "agreement", warId: sample.war.id,
    consents: [...sample.war.sideA, ...sample.war.sideB] } });
  assert.throws(() => planLandTurn(s, turn, session, cease, selection), /conflicting/);
  const opening = structuredClone(s.world.landProof.opening);
  opening.maneuvers = [{ date: turn.date, kind: "move", units: ["f1"], owner: sample.viewer,
    regions: [sample.region.id], to: point(get(own(), "f1")) }];
  const moved = { ...s, world: startLandProof(opening) };
  assert.throws(() => planLandTurn(moved, turn, session, quiet, selection), /order changed/);
  assert.deepEqual(current(), s);
  assert.equal(read("snapshots").length, 0);
});
