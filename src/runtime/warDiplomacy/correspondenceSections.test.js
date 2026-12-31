import test from "node:test";
import assert from "node:assert/strict";
import { correspondenceCase, unfiltered, council } from "./correspondenceFixture.js";
import { prepareCorrespondence } from "./correspondenceSections.js";
import { claim, agenda, negotiation } from "./outcomeFixture.js";

for (const caller of ["direct", "idle"]) {
  const fixture = () => correspondenceCase("split", caller);
  test(caller + " selects unrelated war and region before rendering", () => {
    const x = fixture();
    const before = unfiltered(x);
    assert.match(before.territory, /Leningrad/);
    assert.match(before.wars, /ARCHIVED-PORT/);
    assert.match(JSON.stringify(before.conversation), /ARCHIVED-PORT/);
    const { sections } = prepareCorrespondence(x);
    assert.match(sections.territory, /North Harbour/);
    assert.doesNotMatch(sections.territory, /Leningrad/);
    assert.match(sections.wars, /Northern Republic/);
    assert.doesNotMatch(sections.wars, /Baltic Union/);
    assert.doesNotMatch(JSON.stringify(sections), /ARCHIVED-PORT/);
    assert.equal(sections.decision.agenda, agenda);
    assert.match(sections.decision.military, /Controller Soviet Union/);
    assert.deepEqual(sections.decision.correspondence, [{ date: x.current.date, text: claim }]);
  });

  test(caller + " revoked observation never falls back to global control", () => {
    const x = fixture();
    const prepared = prepareCorrespondence(x);
    x.current.reportIds.pop();
    assert.equal(prepared.stillCurrent(x), false);
    const { sections } = prepareCorrespondence(x);
    assert.match(sections.decision.military, /Controller unknown, sovereign Soviet Union/);
    assert.doesNotMatch(JSON.stringify(sections), /controller Baltic Union|ARCHIVED-PORT/);
    assert.match(sections.wars, /Northern Republic/);
  });

  test(caller + " Undo interrupts pending generation even with identical visible text", () => {
    const x = fixture();
    const prepared = prepareCorrespondence(x);
    assert.equal(prepared.stillCurrent(structuredClone(x)), true);
    x.current.receipt = "undo";
    assert.equal(prepared.stillCurrent(x), false);
    assert.equal(prepareCorrespondence(x), null);
    const replay = fixture();
    replay.current.requestId = "reissued";
    assert.deepEqual(prepareCorrespondence(replay).sections, prepared.sections);
    assert.equal(prepared.stillCurrent(replay), false);
  });

  test(caller + " Council loses private material and keeps the public agenda", () => {
    const x = fixture();
    const prepared = prepareCorrespondence(x);
    council(x);
    assert.equal(prepared.stillCurrent(x), false);
    const { sections } = prepareCorrespondence(x);
    assert.equal(sections.wars, "");
    assert.equal(sections.territory, "");
    assert.equal(sections.decision.agenda, agenda);
    assert.deepEqual(sections.decision.correspondence, []);
    assert.match(sections.decision.military, /Controller unknown/);
    assert.doesNotMatch(JSON.stringify(sections), /ARCHIVED|Northern|talk|belligerents/);
  });
}

test("duplicate IDs, incomplete coverage and mismatched grants cannot render assumptions", () => {
  for (const edit of [x => x.world.wars.push(x.world.wars[1]), x => x.catalog.push(x.catalog[1]),
    x => x.current.legacyGrant.complete = false, x => x.current.legacyGrant.receipt = "old",
    x => x.current.legacyGrant.otherWarId = x.current.warId, x => x.world.warWeariness.pop(),
    x => x.current.legacyGrant.otherRegionId = x.current.regionId]) {
    const x = correspondenceCase();
    edit(x);
    assert.equal(prepareCorrespondence(x).sections.wars, "");
  }
});

test("reordered inputs, unapproved records and archived same-pair offers are inert", () => {
  const x = correspondenceCase();
  const before = prepareCorrespondence(x);
  x.world.wars.reverse();
  x.catalog.reverse();
  x.world.peaceOffers.push({ ...x.world.peaceOffers[0], id: "new", status: "open" });
  x.world.regionClaimants = { city: ["OLD-CLAIM"] };
  x.world.wars.push({ ...x.world.wars[0], id: "other" });
  assert.deepEqual(prepareCorrespondence(x).sections, before.sections);
});

// Standalone prior negotiation control. No position from it enters the four-unit exercise.
test("only the current prompt can present B and its pressure, even with cached matching delivery", () => {
  const x = negotiation("direct");
  const { snapshot, current } = x;
  const { delivery } = snapshot;
  current.requestId = "isolated";
  current.reportIds = snapshot.battlefield.reports.map(r => r.sourceId);
  current.reviewGrant = { ...snapshot.pin, state: "active", regionId: current.regionId,
    promptId: delivery.promptId, offerId: delivery.offer.id, version: delivery.offer.version };
  const pending = prepareCorrespondence(x);
  assert.equal(pending.sections.decision.review.offerId, "revision-b");
  assert.equal(pending.sections.decision.pressure.kind, "review-objection");
  assert.doesNotMatch(JSON.stringify(pending.sections.decision.review), /withdrawal/);
  for (const edit of [{ state: "revoked" }, { promptId: "a" }, { version: 2 },
    { offerId: "withdrawal" }, { receipt: "prior" }]) {
    const changed = structuredClone(x);
    Object.assign(changed.current.reviewGrant, edit);
    assert.equal(pending.stillCurrent(changed), false);
    const { decision } = prepareCorrespondence(changed).sections;
    assert.equal(decision.review, null);
    assert.equal(decision.pressure, null);
    assert.equal(decision.correspondence[0].text, claim);
  }
  assert.equal(pending.stillCurrent(council(x)), false);
  assert.doesNotMatch(JSON.stringify(prepareCorrespondence(x).sections), /annexation|revision-b|talk/);
});

test("old observation receipt, duplicate sources and changed observer do not reauthorize evidence", () => {
  for (const edit of [x => x.snapshot.battlefield.reports[1].receipt = "previous",
    x => x.snapshot.battlefield.reports.push({ ...x.snapshot.battlefield.reports[1] }),
    x => x.snapshot.owner.receipt = "previous"]) {
    const x = correspondenceCase("both");
    edit(x);
    assert.match(prepareCorrespondence(x).sections.decision.military, /Controller unknown/);
  }
});

test("stale prompt cannot finish when a grant moves to a different thread or a letter changes", () => {
  const x = correspondenceCase();
  const request = prepareCorrespondence(x);
  const fresh = structuredClone(x);
  fresh.current.route.threadId = "replacement";
  assert.equal(request.stillCurrent(fresh), false);
  assert.equal(prepareCorrespondence(fresh).sections.wars, "");
  x.snapshot.chat.messages[0].text = "Changed";
  assert.equal(request.stillCurrent(x), false);
  assert.deepEqual(prepareCorrespondence(x).sections.decision.correspondence, []);
});
