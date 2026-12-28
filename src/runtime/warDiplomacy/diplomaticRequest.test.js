import test from "node:test";
import assert from "node:assert/strict";
import { caseFor, handover, reply, offerText, postal, taunt } from "./handoverFixture.js";
import { council } from "./correspondenceFixture.js";
import { diplomaticRequest } from "./diplomaticRequest.js";

for (const caller of ["direct", "idle"]) {
  const make = mode => caseFor("push", caller, mode);
  test(caller + " private command never changes the recipient's sections", () => {
    for (const name of ["hold","route","push"]) {
      const x = caseFor(name, caller);
      const before = diplomaticRequest(x);
      const after = diplomaticRequest(handover(x, true));
      assert.deepEqual(after.sections, before.sections);
      assert.doesNotMatch(JSON.stringify(after.sections), /PRIVATE|receipt|takeover|117|halt-ordered|history-|ARCHIVED/);
      assert.match(after.sections.decision.military, name === "push" ? /Controller Baltic/ : /Controller Soviet/);
      assert.deepEqual(after.sections.otherConversation, [{ date: x.current.date, text: postal }]);
    }
  });

  test(caller + " exact same words without a proposal confer no review", () => {
    for (const [mode, body] of [["taunt", taunt], ["words", offerText]]) {
      const x = make(mode);
      const pending = diplomaticRequest(x);
      assert.equal(pending.sections.decision.correspondence[0].text, body);
      assert.equal(pending.sections.decision.review, null);
      assert.equal(pending.review(x, reply(make("offer"))), null);
    }
    const x = make("offer");
    const pending = diplomaticRequest(x);
    assert.equal(pending.sections.decision.correspondence[0].text, offerText);
    assert.equal(pending.sections.decision.review.offerId, "return");
    const check = pending.review(x, reply(x));
    assert.equal(check.kind, "review-commitment");
    assert.equal(check.intent, "withdraw-for-recognition");
    assert.equal(x.snapshot.owner.pendingOffer.status, "open");
  });

  test(caller + " old reply is inert on recapture, revocation, replacement, Undo and Council reroute", () => {
    const x = make("offer"), pending = diplomaticRequest(x), old = reply(x);
    for (const mode of ["late","recaptured","revoked","replaced"]) {
      const fresh = make(mode);
      const next = diplomaticRequest(fresh);
      assert.equal(pending.review(fresh, old), null);
      assert.equal(next.review(fresh, old), null);
      assert.equal(next.sections.decision.review?.offerId, mode === "replaced" ? "annex" : undefined);
      assert.equal(next.sections.otherConversation[0].text, postal);
      if (mode === "recaptured") assert.match(next.sections.decision.military, /Controller Soviet Union/);
      if (mode === "late") assert.deepEqual(next.sections.decision.sources.controller,
        { seen: "1942-10-05", received: "1942-10-06", access: "bilateral" });
    }
    const undone = make("offer");
    undone.current.receipt = "undo";
    assert.equal(pending.review(undone, old), null);
    const shared = council(make("offer"));
    assert.equal(pending.review(shared, old), null);
    const out = diplomaticRequest(shared).sections;
    assert.deepEqual(out.otherConversation, []);
    assert.deepEqual(out.decision.correspondence, []);
    assert.equal(out.decision.review, null);
    assert.match(out.decision.military, /Controller unknown, sovereign Soviet Union/);
  });

  test(caller + " reject wrong prompt, changed terms, role and issue position", () => {
    const x = make("offer"), pending = diplomaticRequest(x);
    for (const change of [r => r.requestId = "old", r => r.promptId = "wrong", r => r.command.payload.terms.pop(),
      r => r.command.actor = "Baltic Union", r => r.command.expectedRevision++]) {
      const r = reply(x);
      change(r);
      assert.equal(pending.review(x, r), null);
    }
    const changed = make("offer");
    changed.snapshot.owner.exchange.letters[0].position.controller = "Soviet Union";
    assert.equal(pending.review(changed, reply(x)), null);
  });

  test(caller + " unrelated archive needs its own live authorization", () => {
    for (const change of [x => x.archive[0].messages[0].text = "changed", x => x.current.archiveGrant.state = "revoked",
      x => x.archive.push(x.archive[0]), x => x.current.archiveGrant.sourceReceipt = "discarded"]) {
      const x = make("offer");
      const pending = diplomaticRequest(x);
      change(x);
      assert.deepEqual(diplomaticRequest(x).sections.otherConversation, []);
      assert.equal(pending.review(x, reply(x)), null);
    }
  });
}

test("new journal identity invalidates pending work without changing authorized text", () => {
  const x = caseFor("push", "idle", "offer");
  const pending = diplomaticRequest(x);
  const fresh = handover(structuredClone(x), true);
  const { snapshot: s, current: c } = fresh;
  for (const row of [s.pin, s.owner, s.profile, s.historyGrant, s.delivery, c, c.reviewGrant,
    c.archiveGrant, ...s.battlefield.history, ...s.battlefield.reports]) row.receipt = "PRIVATE-REBOUND";
  for (const report of s.battlefield.reports) report.deliveryReceipt = s.pin.receipt;
  c.archiveGrant.sourceReceipt = s.historyGrant.sourceReceipt = s.pin.receipt;
  assert.deepEqual(diplomaticRequest(fresh).sections, pending.sections);
  assert.equal(pending.stillCurrent(fresh), false);
  assert.equal(pending.review(fresh, reply(x)), null);
});

test("only an authorized observed loss enters the decision, independent of command", () => {
  const x = caseFor("push", "idle");
  const field = x.snapshot.battlefield;
  const before = diplomaticRequest(x).sections;
  field.reports.push({ ...field.reports[0], field: "losses", sourceId: "exercise-loss",
    subject: field.scope.subject, value: 12 });
  assert.deepEqual(diplomaticRequest(x).sections, before);
  x.current.reportIds.push("exercise-loss");
  const after = diplomaticRequest(x).sections;
  assert.match(after.decision.military, /losses on observation day 12/);
  assert.deepEqual(diplomaticRequest(handover(x, true)).sections, after);
  assert.doesNotMatch(diplomaticRequest(council(x)).sections.decision.military, /day 12/);
});
