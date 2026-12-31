// E009/1, no game or network. Prove what survives a cold desktop read.
import test, { after, afterEach, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planLandTurn } from "../tools/e009/landTurn.js";

const dir = mkdtempSync(join(tmpdir(), "e009-context-"));
process.env.OH_DATA_DIR = dir;
const { sample, seedContest, session, advance, current, step, undo, feed, publish, briefing } =
  await import("../tools/e009/landTurnFixture.js");
const { region, offer } = sample;
before(seedContest);
afterEach(() => {
  const count = current().world.landProof.receipts.length;
  if (count) undo(count - 1);
  assert.equal(current().game.gameDate, sample.date);
});
after(() => rmSync(dir, { recursive: true, force: true }));

function cold(days, fork) {
  const script = 'import { step } from ' + JSON.stringify(new URL("../tools/e009/landTurnFixture.js", import.meta.url).href)
    + ';step(' + days + ',' + JSON.stringify(fork) + ');';
  execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: process.env, timeout: 90000 });
}

const { readLandEvidence } = await import("../tools/e009/landEvidence.js");
const { replyExample } = await import("../src/runtime/warDiplomacy/battlefieldFixture.js");

function pin(viewer = region.sovereign, shared = false) {
  const { game } = current();
  return { campaignId: sample.campaignId, viewer, shared, date: game.gameDate, revision: game.canonicalCommitRevision };
}

test("same question across capture, cold recapture, Undo and replay", async () => {
  const before = await readLandEvidence(pin());
  step(1, "recapture");
  const occupiedPin = pin();
  const during = await readLandEvidence(occupiedPin);
  cold(4, "recapture");
  const retakenPin = pin();
  const after = await readLandEvidence(retakenPin);
  for (const [view, day, owner] of [
    [before, "02", region.sovereign], [during, "03", region.controller], [after, "07", region.sovereign],
  ]) {
    assert.equal(view.date, "1942-10-" + day);
    assert.equal(view.message, sample.message.text);
    assert.equal(view.facts.controller.value, owner);
    assert.equal(view.facts.controller.status, "fresh");
    assert.equal(view.facts.sovereign.value, region.sovereign);
    for (const field of ["strengthPct", "troopsPresent", "losses", "supplyPct"]) {
      assert.deepEqual(view.facts[field], { status: "unknown" });
    }
    assert.equal(view.context.includes("sovereign Soviet Union; controller Baltic Union"), day === "03");
    assert.doesNotMatch(view.context, /offer-a|weariness|82%|exercise-|withdraw-occupying|Northern Army/);
    console.log("LAND-READ " + JSON.stringify(view));
  }
  undo(0); // Restore the last pre-turn state, before the four-day advance.
  assert.equal(current().game.gameDate, occupiedPin.date);
  assert.ok(pin().revision > retakenPin.revision);
  await assert.rejects(readLandEvidence(retakenPin), /Unmatched/);
  await assert.rejects(readLandEvidence(occupiedPin), /Unmatched/);
  assert.equal((await readLandEvidence(pin())).context, during.context);
  step(4, "recapture");
  assert.equal((await readLandEvidence(pin())).context, after.context);
});

test("shared or neutral audience sees only public title during occupation", async () => {
  step(3, "counter");
  const neutral = sample.parties[2];
  const observer = briefing(current(), { campaignId: sample.campaignId, country: neutral });
  assert.equal(observer.region.controller, null);
  assert.equal(observer.visibleOffer, null);
  assert.deepEqual(observer.correspondence, []);
  for (const scope of [pin(neutral), pin(region.sovereign, true), pin(sample.viewer, true)]) {
    const { context, facts, message } = await readLandEvidence(scope);
    assert.equal(message, null);
    assert.deepEqual(facts.controller, { status: "unknown" });
    assert.match(context, /Controller unknown, sovereign Soviet Union/);
    assert.doesNotMatch(context, /controller Baltic Union|offer-|withdraw|weariness|82%|Northern Army/);
  }
  await assert.rejects(readLandEvidence(pin("Invalid")), /audience/);
  await assert.rejects(readLandEvidence({ ...pin(), campaignId: "other" }), /Unmatched/);
});

test("Soviet A and Baltic B retain distinct journal identities", () => {
  const state = current();
  const rows = replyExample(sample, true);
  const reverse = date => {
    const events = feed("counter")(date);
    for (const { command } of rows) {
      if (command.date !== date) continue;
      const key = command.kind === "propose" ? "proposal" : "reply";
      const event = events[key];
      event.actor = command.actor;
      event.seat = command.actor === sample.viewer ? "home" : "away";
      if (key === "proposal") event.offer = command.payload.offer;
    }
    return events;
  };
  publish(planLandTurn(state, advance(state, 4), session, reverse));
  const { letters, replies } = current().world.landProof.exchange;
  assert.deepEqual(letters.map(l => [l.offer.from, l.offer.status]), [
    [region.sovereign, "superseded"], [sample.viewer, "open"],
  ]);
  assert.equal(replies[0].payload.offerId, offer.id);
  assert.equal(replies[0].outcome, "superseded");
  assert.deepEqual(replies[0].confirmedEffects, []);
});
