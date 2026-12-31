// E009/1, no game or network. Prove what survives a cold desktop read.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planLandTurn } from "../tools/e009/landTurn.js";

const dir = mkdtempSync(join(tmpdir(), "e009-letters-"));
process.env.OH_DATA_DIR = dir;
const { sample, seedContest, session, advance, current, step, undo, feed, read, publish, briefing } =
  await import("../tools/e009/landTurnFixture.js");
const { region, offer } = sample;
before(seedContest);
after(() => rmSync(dir, { recursive: true, force: true }));

function cold(days, fork) {
  const script = 'import { step } from ' + JSON.stringify(new URL("../tools/e009/landTurnFixture.js", import.meta.url).href)
    + ';step(' + days + ',' + JSON.stringify(fork) + ');';
  execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: process.env, timeout: 90000 });
}

function causal(state) {
  const { receipts, positionTag, ...landProof } = state.world.landProof;
  const { round, canonicalCommitRevision, ...game } = state.game;
  return { ...state, game, world: { ...state.world, landProof } };
}

for (const fork of ["counter", "revision", "recapture"]) {
  test("native capture, private letters and cold recapture are skip invariant: " + fork, () => {
    let reference;
    for (const schedule of sample.schedules) {
      const initial = current();
      assert.equal(initial.world.control[region.id], region.sovereign);
      for (const days of schedule) {
        if (days === 4) {
          const saved = current();
          assert.equal(saved.game.gameDate, "1942-10-05");
          assert.equal(saved.world.control[region.id], region.controller);
          assert.equal(saved.world.pendingOffer.id, fork === "recapture" ? offer.id : "offer-b");
          assert.equal(saved.world.pendingOffer.status, "open");
          assert.deepEqual(saved.world.landProof.exchange.replies, []);
          cold(days, fork);
        } else step(days, fork);
      }
      const state = current();
      const { world } = state;
      const { letters, replies } = world.landProof.exchange;
      assert.deepEqual(world.flips.map(f => [f.date, f.regionId, f.from, f.to]), [
        ["1942-10-02", region.id, region.sovereign, region.controller],
        ["1942-10-06", region.id, region.controller, region.sovereign],
      ]);
      assert.equal(world.sovereignty[region.id], region.sovereign);
      assert.equal(world.control[region.id], region.sovereign);
      assert.equal(world.wars[0].status, "active");
      assert.deepEqual(state.chat, [sample.message]);
      assert.equal(replies.length, 1);
      const [answer] = replies;
      assert.deepEqual(answer.confirmedEffects, []);
      assert.deepEqual(answer.payload, { offerId: offer.id, version: offer.version, from: offer.from,
        to: offer.to, regionId: offer.regionId, terms: offer.terms, verdict: "accept" });
      assert.equal(letters[0].position.controller, region.controller);
      assert.equal(letters[0].position.sovereign, region.sovereign);
      if (fork === "recapture") {
        assert.equal(letters.length, 1);
        assert.equal(answer.before, "eligible");
        assert.equal(answer.outcome, "needs-review");
        assert.equal(answer.reason, "control-changed");
      } else {
        assert.equal(letters.length, 2);
        assert.equal(letters[0].offer.status, "superseded");
        assert.equal(letters[1].replaces, letters[0].promptId);
        assert.equal(letters[1].offer.from, fork === "counter" ? offer.to : offer.from);
        assert.deepEqual(letters[1].offer.terms, ["permanent-annexation"]);
        assert.equal(answer.outcome, "superseded");
        assert.equal(answer.reason, "stale-offer");
      }
      assert.equal(world.pendingOffer.status, "expired");
      assert.doesNotMatch(JSON.stringify(briefing(state, { campaignId: sample.campaignId, country: sample.parties[2] })),
        /offer-a|offer-b|prompt-|withdraw-occupying|annexation|reply-a|strength|seat/);
      reference ??= causal(state);
      assert.deepEqual(causal(state), reference);
      console.log(JSON.stringify({ fork, schedule, flips: world.flips.map(f => [f.date, f.to]),
        offers: letters.map(l => [l.offer.id, l.offer.status]), reply: [answer.before, answer.outcome, answer.reason] }));
      undo(schedule.length - 1);
      assert.deepEqual(causal(current()), causal(initial));
    }
  });
}

test("journal recovery, duplicate Retry, Undo across B and reapply preserve the exact binding", () => {
  step(2, "counter");
  const a = current();
  assert.deepEqual(a.world.pendingOffer, offer);
  step(1, "counter");
  const b = current();
  const cmd = advance(b, 1);
  const plan = planLandTurn(b, cmd, session, feed("counter"));
  assert.throws(() => publish(plan, { failAfterAssetIndex: 4 }), /Injected/);
  const restored = current();
  assert.deepEqual(restored.world, plan.world);
  assert.equal(restored.world.pendingOffer.status, "open");
  assert.equal(restored.world.pendingOffer.id, "offer-b");
  assert.equal(restored.world.landProof.exchange.replies[0].reason, "stale-offer");
  assert.equal(planLandTurn(restored, cmd, session, feed("counter")).status, "duplicate");
  assert.deepEqual(current(), restored);
  assert.equal(read("snapshots").length, 3);
  undo(1);
  const back = current();
  assert.deepEqual(causal(back), causal(a));
  assert.throws(() => publish(plan), /actor|revision|control/i);
  cold(2, "counter");
  assert.deepEqual(causal(current()), causal(restored));
  undo(1);
});

test("unknown prompt, altered authority, duplicate response and stale world have no write", () => {
  step(3, "revision");
  const b = current();
  const cmd = advance(b, 1);
  for (const patch of [{ seat: "home" }, { promptId: "absent" }, { campaignId: "other" },
    { warId: "foreign" }, { date: "1942-10-03" }, { verdict: "invented" }]) {
    const invalid = date => ({ reply: { ...feed("revision")(date).reply, ...patch } });
    assert.throws(() => planLandTurn(b, cmd, session, invalid), /correspondence/);
  }
  const plan = planLandTurn(b, cmd, session, feed("revision"));
  const edited = structuredClone(b);
  edited.world.landProof.exchange.letters[0].offer.terms.reverse();
  assert.throws(() => planLandTurn(edited, cmd, session, feed("revision")), /position changed/);
  assert.deepEqual(current(), b);
  publish(plan);
  const state = current();
  const same = date => ({ reply: { ...feed("revision")(cmd.date).reply, id: "another", date } });
  assert.throws(() => planLandTurn(state, advance(state, 1), session, same), /duplicate reply/);
  assert.deepEqual(current(), state);
  undo(1);
});
