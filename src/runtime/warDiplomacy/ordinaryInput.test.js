import test from "node:test";
import assert from "node:assert/strict";
import { reading, delayed, negotiation, claim, agenda } from "./outcomeFixture.js";
import { ordinaryInput } from "./ordinaryInput.js";
import { neutral } from "./conversationFixture.js";

for (const caller of ["direct", "idle"]) {
  test(caller + " preserves the cable verbatim beside independent control", () => {
    const both = ordinaryInput(reading("both", "away", caller));
    const split = ordinaryInput(reading("split", "away", caller));
    assert.deepEqual(both.correspondence, [{ date: "1942-10-03", text: claim }]);
    assert.deepEqual(split.correspondence, both.correspondence);
    assert.equal(both.agenda, agenda);
    assert.match(both.military, /Controller Baltic Union, sovereign Soviet Union/);
    assert.match(split.military, /Controller Soviet Union, sovereign Soviet Union/);
    assert.equal(split.review, null);
    assert.equal(both.pressure, null);
  });

  test(caller + " shows observation and delivery separately, rejects abandoned source or delivery", () => {
    const x = delayed(caller);
    const out = ordinaryInput(x);
    assert.match(out.military, /unknown now .*1942-10-03 said Baltic Union/);
    assert.deepEqual(out.sources.controller, { seen: "1942-10-03", received: "1942-10-04", access: "bilateral" });
    assert.equal(out.correspondence[0].text, claim);
    x.snapshot.battlefield.reports[1].deliveryReceipt = "discarded";
    assert.equal(ordinaryInput(x).sources.controller, undefined);
    const undone = delayed(caller, true);
    for (const r of undone.snapshot.battlefield.reports) r.deliveryReceipt = undone.current.receipt;
    const clean = ordinaryInput(undone);
    assert.deepEqual(clean.sources, {});
    assert.deepEqual(clean.correspondence, []);
    assert.match(clean.military, /Controller unknown, sovereign unknown/);
  });

  test(caller + " outside listener or Council loses all private slots including B", () => {
    for (const route of ["outside", "council"]) {
      const x = negotiation(caller);
      const before = ordinaryInput(x);
      assert.equal(before.review.offerId, "revision-b");
      assert.equal(before.pressure.kind, "review-objection");
      x.snapshot.cached = before;
      x.current.route.listeners = route === "outside" ? [neutral] : [...x.current.route.listeners, neutral];
      if (route === "council") x.current.route.caller = "council";
      const out = ordinaryInput(x);
      assert.equal(out.agenda, agenda);
      assert.match(out.military, /Controller unknown, sovereign Soviet Union/);
      assert.deepEqual(out.correspondence, []);
      assert.equal(out.review, null);
      assert.equal(out.pressure, null);
      assert.doesNotMatch(JSON.stringify(out), /revision-b|withdrawal|annexation|talk|belligerents/);
    }
  });

  test(caller + " rejects cached branch at identical date and revision, revoked or edited cable", () => {
    const x = negotiation(caller);
    x.current.receipt = "other-branch";
    assert.equal(ordinaryInput(x), null);
    x.current.receipt = x.snapshot.pin.receipt;
    x.snapshot.chat.messages[0].text = "Changed";
    assert.deepEqual(ordinaryInput(x).correspondence, []);
    x.snapshot.chat.messages[0].text = claim;
    x.snapshot.historyGrant.state = "revoked";
    assert.deepEqual(ordinaryInput(x).correspondence, []);
    x.snapshot.delivery.state = "revoked";
    assert.equal(ordinaryInput(x).review, null);
    assert.equal(ordinaryInput(x).pressure, null);
  });

  test(caller + " stale world, contacts, old terms and summary cannot restore a city battle or occupation", () => {
    const x = reading("stop", "away", caller);
    const out = ordinaryInput(x);
    x.snapshot.world = { regionOwnershipOverrides: { "qa-city": "Baltic Union" } };
    x.snapshot.cachedSummary = "Battle in Leningrad";
    x.snapshot.chat.messages.push({ id: "archive", text: "STALE-TERMS" });
    x.snapshot.contact = { ...x.snapshot.profile, kind: "fighting-observed", regionId: "north" };
    assert.deepEqual(ordinaryInput(x), out);
    assert.doesNotMatch(JSON.stringify(out), /ceasefire|377|170|STALE|Battle|fighting-observed/);
    if (caller === "idle") assert.match(out.political, /war active/);
  });
}
test("restored position with surviving source but undone delivery stays unknown", () => {
  const x = delayed("direct");
  const head = x.snapshot.battlefield.history.at(-1);
  for (const row of [head, x.current, x.snapshot.pin, x.snapshot.owner]) row.receipt = "restored";
  const out = ordinaryInput(x);
  assert.deepEqual(out.sources, {});
  assert.deepEqual(out.correspondence, []);
  assert.match(out.military, /Controller unknown, sovereign unknown/);
});

test("origin and destination remain distinct on Council redirection", () => {
  for (const caller of ["direct", "idle"]) {
    const x = reading("both", "council", caller);
    const out = ordinaryInput(x);
    assert.equal(Object.hasOwn(out, "political"), caller === "idle");
    assert.equal(out.sources.controller, undefined);
  }
});

test("a new thread cannot reuse the same pair's proposal or letter", () => {
  const x = negotiation("direct");
  x.current.route.threadId = "other";
  x.current.access = "revoked";
  const out = ordinaryInput(x);
  assert.equal(out.agenda, "");
  assert.equal(out.review, null);
  assert.equal(out.pressure, null);
  assert.deepEqual(out.correspondence, []);
  assert.equal(out.sources.controller, undefined);
});
