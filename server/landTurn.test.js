// erafield E009/1. This file alone opts into the desktop land proof.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { evaluate } from "../src/runtime/warDiplomacy/offers.js";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeForces } from "../src/runtime/forces/state.js";
import { planLandTurn } from "../tools/e009/landTurn.js";
import { CANONICAL_TURN_ASSETS } from "./canonicalTurnSourceIfMatch.js";
import { runtimeAssetEtag } from "./runtimeAssetEtags.js";

const dir = mkdtempSync(join(tmpdir(), "e009-land-"));
process.env.OH_DATA_DIR = dir;
const { sample, seed, briefing, session, advance, current, step, undo, feed, read, publish } = await import("../tools/e009/landTurnFixture.js");
const journal = join(dir, "games", sample.campaignId, "storage", "turn-commit-journal.json");
before(seed);
after(() => rmSync(dir, { recursive: true, force: true }));

// Reopen in a different process with only the profile path and fresh command.
// No JS object, checkpoint, result or cursor is passed back to the owner.
function reopen(days, fork) {
  const script = 'import { step } from ' + JSON.stringify(new URL("../tools/e009/landTurnFixture.js", import.meta.url).href)
    + ';step(' + days + ',' + JSON.stringify(fork) + ');';
  execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: process.env, timeout: 90000 });
}

function causal(state) {
  const { receipts, positionTag, ...landProof } = state.world.landProof;
  const { round, canonicalCommitRevision, ...game } = state.game;
  return { ...state, game, world: { ...state.world, landProof } };
}

function checkFinal(state, fork) {
  const { game, world: w, chat } = state;
  assert.equal(game.gameDate, sample.endExclusive);
  const owner = briefing(state, session);
  assert.equal(owner.fighting.state, ({ talk: "active", halt: "own-halt", ceasefire: "ceasefire" })[fork]);
  assert.equal(owner.formations.length, 2);
  assert.deepEqual(owner.commitments, []);
  const observer = briefing(state, { campaignId: session.campaignId, country: sample.parties[2] });
  assert.equal(observer.fighting.state, fork === "ceasefire" ? "ceasefire" : "active");
  assert.deepEqual(observer.formations, []);
  assert.equal(observer.army, null);
  assert.equal(observer.visibleOffer, null);
  assert.deepEqual(observer.correspondence, []);
  assert.doesNotMatch(JSON.stringify(observer), /offer-a|strength|withdraw-occupying|Northern Army|Ready to talk/);
  assert.throws(() => briefing(state, { ...session, revision: 0 }), /Stale/);
  assert.deepEqual(chat, [sample.message]);
  assert.deepEqual(w.pendingOffer, { ...sample.offer, status: "expired" });
  assert.equal(w.control[sample.region.id], sample.region.controller);
  assert.equal(w.sovereignty[sample.region.id], sample.region.sovereign);
  const forces = normalizeForces(w.forces);
  assert.equal(forces.clock, 7);
  assert.deepEqual(forces.armies, [sample.army]);
  for (const f of sample.formations) {
    const unit = forces.formations.find(u => u.id === f.id);
    assert.equal(unit.owner, f.owner);
    assert.equal(unit.army, f.army);
    assert.equal(unit.name, f.name);
    assert.ok(unit.strength > 0 && unit.strength < 100);
    if (fork !== "ceasefire") {
      const order = forces.orders.find(o => o.id === unit.order);
      assert.equal(order.kind, fork === "halt" ? "hold" : "take");
      assert.ok(order.units.includes(f.id));
    }
  }
  assert.equal(w.losses.length, 2);
  assert.equal(w.drawn.length, 2);
  for (const { owner, men } of w.drawn) {
    assert.ok(men > 0);
    assert.equal(w.manpower[owner], w.landProof.opening.manpower[owner] - men);
    assert.ok(w.losses.find(l => l.owner === owner).men > 0);
  }
  const action = sample.alternatives.find(a => a.id === "halt");
  const later = w.battles.filter(b => b.toDate >= action.date);
  assert.equal(w.wars[0].status, fork === "ceasefire" ? "ceasefire" : "active");
  if (fork === "ceasefire") assert.deepEqual(later, []);
  else {
    assert.ok(later.length);
    for (const battle of later) {
      assert.equal(battle.sides.find(s => s.owner === sample.viewer).attacked, fork !== "halt");
      assert.equal(battle.sides.find(s => s.owner === sample.offer.to).attacked, true);
    }
  }
  if (fork === "halt") {
    assert.equal(forces.orders.filter(o => o.kind === "hold").length, 1);
    assert.ok(forces.orders.some(o => o.kind === "take" && o.state === "stopped" && o.closed === action.date));
  }
}

for (const fork of ["talk", "halt", "ceasefire"]) {
  test("same seven mornings, durable orders and accounting across three schedules: " + fork, () => {
    let reference;
    for (const schedule of sample.schedules) {
      const initial = current();
      assert.equal(initial.game.gameDate, sample.date);
      assert.deepEqual(read("snapshots"), []);
      for (const days of schedule) {
        if (days === 4) {
          const saved = current();
          assert.deepEqual(saved.world.pendingOffer, sample.offer);
          assert.equal(saved.game.gameDate, "1942-10-05");
          assert.deepEqual(saved.world.landProof.decisions, []);
          reopen(days, fork);
          if (fork === "ceasefire") assert.deepEqual(current().world.losses, saved.world.losses);
        } else step(days, fork);
      }
      const final = current();
      checkFinal(final, fork);
      assert.equal(final.game.canonicalCommitRevision, initial.game.canonicalCommitRevision + schedule.length);
      assert.equal(read("snapshots").length, schedule.length);
      reference ??= causal(final);
      assert.deepEqual(causal(final), reference);
      console.log(JSON.stringify({ fork, schedule, losses: final.world.losses, drawn: final.world.drawn,
        bytes: Buffer.byteLength(JSON.stringify(final)), battles: final.world.battles }));
      undo(schedule.length - 1);
      const restored = current();
      assert.deepEqual(causal(restored), causal(initial));
      assert.equal(restored.game.canonicalCommitRevision, final.game.canonicalCommitRevision + 1);
      assert.deepEqual(read("snapshots"), []);
    }
  });
}

test("owner refuses stale generation, all six stale documents, foreign actor and fabricated preimage before acceptance", () => {
  const state = current();
  const cmd = advance(state, 3);
  const plan = planLandTurn(state, cmd, session, feed("talk"));
  for (const key of CANONICAL_TURN_ASSETS) {
    const ifMatch = { ...plan.ifMatch, [key]: runtimeAssetEtag({ stale: key }) };
    assert.throws(() => publish({ ...plan, ifMatch }), new RegExp(key + " document changed"));
  }
  assert.throws(() => publish({ ...plan, baseRevision: plan.baseRevision - 1 }), /revision conflict/);
  assert.throws(() => publish(plan, { landProof: { ...session, country: sample.offer.to } }), /controlling actor/);
  assert.throws(() => publish({ ...plan, expectedGameId: "another" }), /belongs to game/);
  assert.throws(() => publish(plan, { landProof: { ...session, revision: 0 } }), /controlling actor/);
  const fake = structuredClone(plan);
  fake.restorePoint.snapshot.state.world.forces.clock++;
  assert.throws(() => publish(fake), /snapshot differs/);
  assert.throws(() => planLandTurn(state, { ...cmd, kind: "ceasefire" }, session, feed("talk")), /invalid advance/);
  assert.equal(existsSync(journal), false);
  assert.deepEqual(current(), state);
  assert.deepEqual(read("snapshots"), []);
});

test("recovered acceptance, Retry and two-turn Undo/reapply never duplicate losses or the private letter", () => {
  const state = current();
  const cmd = advance(state, 3);
  const plan = planLandTurn(state, cmd, session, feed("talk"));
  assert.throws(() => publish(plan, { failAfterAssetIndex: 2 }), /Injected turn-commit failure/);
  assert.equal(existsSync(journal), true);
  const saved = current();
  assert.equal(existsSync(journal), false);
  assert.equal(read("snapshots").length, 1);
  assert.deepEqual(saved.world, plan.world);
  assert.deepEqual(saved.chat, [sample.message]);
  assert.deepEqual(planLandTurn(saved, cmd, session, feed("talk")), {
    status: "duplicate", commandId: cmd.commandId, revision: cmd.expectedRevision + 1, effects: [],
  });
  assert.throws(() => planLandTurn(saved, { ...cmd, payload: { days: 1 } }, session, feed("talk")), /reused/);
  assert.throws(() => publish(plan), /actor|revision|control/i);
  assert.deepEqual(current(), saved);
  for (const change of ["transfer", "disband", "annex"]) {
    const edited = structuredClone(saved);
    const f = edited.world.forces.formations;
    if (change === "transfer") f[0][1] = sample.offer.to;
    if (change === "disband") f.shift();
    if (change === "annex") edited.world.wars = [];
    assert.throws(() => planLandTurn(edited, advance(saved, 4), session, feed("halt")), /position changed/);
  }
  for (const mode of ["partial", "conflict", "foreign"]) {
    const invalid = date => {
      const e = feed("ceasefire")(date);
      if (e.agreement) {
        if (mode === "partial") e.agreement.consents = [sample.viewer];
        if (mode === "conflict") e.halt = feed("halt")(date).halt;
        if (mode === "foreign") return { halt: { ...feed("halt")(date).halt,
          payload: { armyId: sample.army.id, formationIds: ["f1", "f3"] } } };
      }
      return e;
    };
    assert.throws(() => planLandTurn(saved, advance(saved, 4), session, invalid), /consent|conflicting|formation/);
  }
  assert.deepEqual(current(), saved);
  step(2, "halt");
  step(2);
  const final = current();
  checkFinal(final, "halt");
  undo(1);
  assert.deepEqual(causal(current()), causal(saved));
  step(4, "halt");
  assert.deepEqual(causal(current()), causal(final));
  undo(1);
  assert.deepEqual(causal(current()), causal(state));
});

test("failure to accept the journal leaves the previous generation and archive unchanged", t => {
  const state = current();
  const plan = planLandTurn(state, advance(state, 3), session, feed("talk"));
  const rename = fs.renameSync;
  const fault = t.mock.method(fs, "renameSync", (from, to) => {
    if (to === journal) throw new Error("Blocked journal rename");
    return rename(from, to);
  });
  assert.throws(() => publish(plan), /Blocked journal rename/);
  fault.mock.restore();
  assert.equal(existsSync(journal), false);
  assert.deepEqual(current(), state);
  assert.deepEqual(read("snapshots"), []);
});

test("committed A supplies a fixed reply binding, even with a fresh revision at B", () => {
  const initial = current();
  const before = briefing(initial, session);
  assert.equal(before.visibleOffer, null);
  assert.deepEqual(before.correspondence, []);
  step(1);
  assert.equal(briefing(current(), session).visibleOffer, null);
  assert.deepEqual(current().chat, [sample.message]);
  step(1);
  const a = briefing(current(), session).visibleOffer;
  const { id: offerId, version, from, to, regionId, terms } = a;
  const payload = { offerId, version, from, to, regionId, terms, verdict: "accept" };
  const counter = sample.alternatives.find(x => x.id === "counter");
  const b = { ...a, id: counter.newId, terms: counter.newTerms, issuedOn: counter.date, from: to, to: from };
  step(1);
  const saved = current();
  const view = briefing(saved, session);
  assert.equal(view.date, counter.replyOn);
  // A separate evaluator fork. B is proposed, not written to this military world.
  const table = { contract: sample.contract, campaignId: sample.campaignId, revision: view.revision,
    date: view.date, region: view.region, position: view.region, parties: sample.parties, war: view.war,
    offer: b, authorizedParty: to, usedIds: [a.id, b.id] };
  const reply = { contract: table.contract, campaignId: table.campaignId, commandId: "reply-A",
    actor: to, warId: view.war.id, expectedRevision: view.revision, date: view.date, kind: "reply", payload };
  const result = evaluate(table, reply);
  assert.equal(result.outcome, "superseded");
  assert.equal(result.reason, "stale-offer");
  assert.deepEqual(result.proposedEffects, []);
  assert.equal(b.status, "open");
  assert.deepEqual(current(), saved);
  undo(2);
  assert.deepEqual(causal(current()), causal(initial));
});
