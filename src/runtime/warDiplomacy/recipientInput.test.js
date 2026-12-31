import test from "node:test";
import assert from "node:assert/strict";
import { recipientInput as project } from "./recipientInput.js";
import { snapshot, toCouncil, routeControl } from "./recipientFixture.js";
import { moscow, baltic, neutral, letter } from "./conversationFixture.js";

function publicOnly(output) {
  assert.match(output.military, /Controller unknown, sovereign Soviet Union/);
  assert.deepEqual(output.correspondence, []);
  assert.equal(output.review, null);
  assert.equal(output.pressure, null);
  assert.doesNotMatch(JSON.stringify(output), /offer-|annexation|recognition|Ready to talk|PRIVATE-|REVOKED|\b82\b|Occupied and Contested/);
}

test("actual legacy helpers combine an eligible Council route with obsolete bilateral terms", () => {
  const raw = routeControl();
  assert.equal(raw.route, "council");
  assert.equal(raw.offers.find(o => o.id === "pair").status, "open");
  assert.match(raw.statistics, /PRIVATE-PAIR-RAIL/);
  assert.match(raw.statistics, /PRIVATE-OTHER-PORT/);
  assert.match(raw.statistics, /Baltic Union's 82/);
  assert.match(raw.combined, /REVOKED-BRIEFING/);
});

for (const viewer of [baltic, moscow]) {
  test(viewer + " can read the original letter while only B remains for private review", () => {
    for (const caller of ["direct", "idle"]) {
      for (const reversed of [true, false]) {
        const input = snapshot(4, viewer, caller, reversed);
        const before = structuredClone(input);
        const output = project(input);
        assert.deepEqual(input, before);
        assert.match(output.military, /Controller Baltic Union, sovereign Soviet Union/);
        assert.deepEqual(output.correspondence, [{ date: "1942-10-02", text: letter }]);
        assert.equal(output.review.offerId, "offer-b");
        assert.equal(output.review.from, reversed ? moscow : baltic);
        assert.deepEqual(output.review.terms, ["permanent-annexation"]);
        assert.equal(output.pressure.kind, "review-objection");
        assert.doesNotMatch(JSON.stringify(output), /offer-a|recognize-baltic-independence|withdraw-occupying|confirmedEffects|prompt-|accepted/);
      }
    }
  });
}

test("control changes, title persists and recapture suppresses review without erasing history", () => {
  for (const day of [2,3,4,5,6,7,9]) {
    const output = project(snapshot(day));
    assert.ok(output.military.includes("Controller " + (day < 3 || day >= 7 ? moscow : baltic) + ", sovereign " + moscow));
    assert.equal(output.review?.offerId ?? null, day < 3 || day >= 7 ? null : day === 3 ? "offer-a" : "offer-b");
    assert.equal(output.correspondence[0].text, letter);
    if (!output.review) assert.equal(output.pressure, null);
  }
});

test("rerouting after preparation rebuilds the audience, even with cached private fields", () => {
  const input = snapshot(4, moscow, "idle");
  const privateText = project(input);
  assert.equal(privateText.review.offerId, "offer-b");
  publicOnly(project({ ...toCouncil(input), prepared: privateText }));
  input.audience.bilateralOnly = false;
  publicOnly(project(input));
  input.audience.caller = "batch";
  publicOnly(project(input));
  publicOnly(project(snapshot(4, neutral)));
  const redirected = snapshot();
  redirected.audience.listeners = [neutral];
  publicOnly(project(redirected));
});

test("terms, correspondence and political evidence are independently revocable", () => {
  const input = snapshot();
  input.disclosure.state = "rescinded";
  assert.equal(project(input).pressure, null);
  assert.equal(project(input).review.offerId, "offer-b");
  input.delivery.state = "rescinded";
  const revoked = project(input);
  assert.equal(revoked.review, null);
  assert.equal(revoked.pressure, null);
  assert.equal(revoked.correspondence[0].text, letter);
  const hidden = snapshot();
  hidden.historyGrant.state = "revoked";
  assert.deepEqual(project(hidden).correspondence, []);
  assert.equal(project(hidden).review.offerId, "offer-b");
  const stale = snapshot();
  stale.proposal.offerId = "offer-a";
  assert.equal(project(stale).pressure, null);
  stale.chat.messages.push({ ...stale.chat.messages[0], text: "PRIVATE-DUPLICATE" });
  assert.deepEqual(project(stale).correspondence, []);
});

test("Undo at the same revision cannot reuse a report, letter grant or offer grant", () => {
  const saved = snapshot();
  const prior = project(saved);
  saved.pin.receipt = "undo-4";
  assert.equal(project(saved), null);
  saved.battlefield.history.at(-1).receipt = saved.pin.receipt;
  saved.owner.receipt = saved.pin.receipt;
  const undone = project(saved);
  assert.match(undone.military, /Controller unknown, sovereign unknown/);
  assert.deepEqual(undone.correspondence, []);
  assert.equal(undone.review, null);
  assert.equal(undone.pressure, null);
  for (const r of saved.battlefield.reports) r.receipt = saved.pin.receipt;
  assert.equal(project(saved).review, null);
  for (const grant of [saved.historyGrant, saved.delivery, saved.disclosure]) grant.receipt = saved.pin.receipt;
  assert.deepEqual(project(saved), prior);
});

test("alternative fields and private markers cannot reconstruct missing evidence", () => {
  const raw = routeControl();
  const input = snapshot();
  const expected = project(input);
  const noisy = { ...input, world: raw, memory: raw.statistics, politicalContext: raw.combined,
    lookups: raw.offers, events: [raw], reports: [raw], documentKnowledge: "PRIVATE-DOCUMENT" };
  noisy.chat.summary = raw.statistics;
  noisy.chat.messages.push({ ...noisy.chat.messages[0], id: "another", text: raw.combined });
  noisy.chat.messages[0].reaction = raw.statistics;
  noisy.owner.peaceOffers = raw.offers;
  noisy.battlefield.scope.regionOwnershipOverrides = { "region-1": "PRIVATE-CONTROLLER" };
  assert.deepEqual(project(noisy), expected);
  publicOnly(project(toCouncil(noisy)));
  noisy.battlefield.reports.shift();
  const missing = project(noisy);
  assert.match(missing.military,/Controller unknown/);
  assert.equal(missing.review, null);
  assert.equal(missing.pressure, null);
});

test("grant for a different caller, private actor or date is never reused", () => {
  const input = snapshot();
  input.audience.caller = "idle";
  const changed = project(input);
  assert.deepEqual(changed.correspondence, []);
  assert.equal(changed.review, null);
  assert.equal(changed.pressure, null);
  for (const patch of [{date:"1942-10-02"}, {campaignId:"other"}, {warId:"other"}, {viewer:neutral}]) {
    assert.equal(project({ ...input, pin: { ...input.pin, ...patch } }), null);
  }
});

test("a tighter sharing limit on the source cannot be widened by a private destination", () => {
  const request = snapshot();
  request.battlefield.scope.shared = true;
  publicOnly(project(request));
  delete request.battlefield.scope.shared;
  publicOnly(project(request));
});

test("an observation visible only to the speaker cannot be relayed via a bilateral offer", () => {
  const request = snapshot();
  request.battlefield.reports[0].audience = [moscow];
  const result = project(request);
  assert.match(result.military, /Controller unknown, sovereign Soviet Union/);
  assert.equal(result.review, null);
  assert.equal(result.pressure, null);
  assert.equal(result.correspondence[0].text, letter);
});

test("a fresh term grant cannot silently reuse the previous role's pressure evidence", () => {
  const request = snapshot();
  for (const record of [request.pin, request.owner, request.delivery]) record.roleEpoch++;
  const result = project(request);
  assert.equal(result.review.offerId, "offer-b");
  assert.deepEqual(result.correspondence, []);
  assert.equal(result.pressure, null);
});

test("distinct histories on 7 October cannot share private grants at the same date", () => {
  const input = snapshot(7);
  const old = structuredClone(input);
  const { scope, history, reports } = input.battlefield;
  scope.revision = 5;
  input.battlefield.history = [history[0], history[1], { date: scope.date, revision: 5, receipt: "position-5" }];
  input.pin.revision = 5;
  input.pin.receipt = "position-5";
  for (const row of reports) {
    row.revision = 5;
    row.receipt = "position-5";
  }
  publicOnly(project(input));
  Object.assign(input.owner, input.pin);
  const projected = project(input);
  assert.match(projected.military, /Controller Soviet Union, sovereign Soviet Union/);
  assert.deepEqual(projected.correspondence, []);
  assert.equal(projected.review, null);
  assert.equal(project(old).correspondence[0].text, letter);
});
