import test from "node:test";
import assert from "node:assert/strict";
import { decisionEvidence } from "./decisionEvidence.js";
import { idleFixture, inspectIdle, combinedCouncil } from "./decisionFixture.js";
import { example, legacyInput, moscow, baltic, neutral, letter, positions } from "./conversationFixture.js";
import { evaluate } from "./offers.js";

test("idle projection distinguishes hidden input fields from rendered text", () => {
  const bundle = idleFixture();
  const observer = inspectIdle(bundle, neutral);
  assert.equal(observer.control["region-1"], baltic);
  assert.equal(observer.weariness[0].value, 82);
  assert.deepEqual(observer.offers, []);
  assert.equal(observer.statistics, "");
  assert.match(observer.political, /REVOKED-BRIEFING/);
  const own = inspectIdle(bundle, moscow);
  assert.equal(bundle.world.peaceOffers[1].status, "superseded");
  assert.equal(own.offers.find(o => o.id === "pair").status, "open");
  assert.match(own.statistics, /PRIVATE-PAIR-RAIL/);
  assert.match(own.statistics, /Baltic Union's 82/);
  const combined = combinedCouncil(bundle.world);
  assert.match(combined, /PRIVATE-Soviet Union/);
  assert.match(combined, /REVOKED-BRIEFING/);
});

test("same committed instant, different idle and council audiences", () => {
  for (const [i, [, , owner]] of positions.entries()) {
    const raw = idleFixture();
    const read = (audience, viewer) => decisionEvidence({
      audience, input: { ...example(i, audience === "idle" ? undefined : "runChatActionBatch", viewer), ...raw, letter },
    });
    const direct = read("idle", moscow);
    const observer = read("idle", neutral);
    const shared = read("council", moscow);
    assert.ok(direct.military.includes("Controller " + owner + ", sovereign " + moscow));
    assert.deepEqual(observer, shared);
    assert.match(shared.military, /Controller unknown, sovereign Soviet Union/);
    for (const output of [direct, observer, shared]) {
      assert.doesNotMatch(JSON.stringify(output), /PRIVATE-|REVOKED|\b82\b|Ready to talk|peaceAnswers/);
      assert.equal(output.pressure, null);
    }
  }
});

function disclosed() {
  const input = example(1, undefined, neutral);
  const { campaignId, warId, regionId, parties, revision, date } = input.scope;
  const war = legacyInput().world.wars[0];
  const region = { id: regionId, controller: baltic, sovereign: moscow };
  const offer = { id: "proposal-b", version: 1, warId, regionId, from: baltic, to: moscow,
    status: "open", issuedOn: date, expiresBefore: "1942-10-09", terms: ["permanent-annexation"] };
  const common = { campaignId, date, contract: "E009/1" };
  const result = evaluate({ ...common, revision, authorizedParty: baltic, parties, war, region, usedIds: [] },
    { ...common, commandId: "propose-b", expectedRevision: revision, actor: baltic, warId, kind: "propose", payload: { offer } });
  assert.equal(result.outcome, "open");
  const base = { actor: neutral, campaignId, warId, regionId };
  const mandate = { ...base, id: "mandate", backed: "withdraw-for-recognition" };
  const disclosure = { ...base, revision, date, state: "active", receipt: input.history.at(-1).receipt,
    offerId: offer.id, version: 1, terms: offer.terms, sourceId: "briefing" };
  return { audience: "idle", input, proposal: result.proposedEffects[0], mandate, disclosure };
}

test("mandate and disclosure permit review only, no automatic decision or shared text", () => {
  const request = disclosed();
  const original = structuredClone(request);
  const result = decisionEvidence(request);
  assert.equal(result.pressure.kind, "review-objection");
  assert.equal(result.pressure.actor, neutral);
  assert.deepEqual(Object.keys(result), ["military", "pressure"]);
  assert.deepEqual(request, original);
  assert.equal(decisionEvidence({ ...request, disclosure: null }).pressure, null);
  const council = decisionEvidence({ ...request, audience: "council", input: example(1, "runChatActionBatch", neutral) });
  assert.equal(council.pressure, null);
  assert.doesNotMatch(council.military, /annexation|proposal-b|briefing/);
});

test("rescinded disclosure, replacement and Undo including same revision fail closed", () => {
  const request = disclosed();
  for (const patch of [{ state: "rescinded" }, { actor: moscow }, { receipt: "abandoned" }, { revision: 3 },
    { terms: ["withdraw-occupying-forces"] }, { offerId: "proposal-a" }, { version: 2 }, { sourceId: "" }]) {
    assert.equal(decisionEvidence({ ...request, disclosure: { ...request.disclosure, ...patch } }).pressure, null);
  }
  const input = structuredClone(request.input);
  input.history.at(-1).receipt = "alternate";
  const undone = decisionEvidence({ ...request, input });
  assert.equal(undone.pressure, null);
  assert.match(undone.military, /Controller unknown, sovereign unknown/);
  assert.equal(decisionEvidence({ ...request, audience: "council" }), null);
  assert.equal(decisionEvidence({ ...request, audience: "chair" }), null);
});
test("expired or future material cannot raise a current objection", () => {
  const request = disclosed();
  for (const patch of [{ issuedOn: "1942-10-04" }, { expiresBefore: "1942-10-03" }]) {
    assert.equal(decisionEvidence({ ...request, proposal: { ...request.proposal, ...patch } }).pressure, null);
  }
  const legacy = idleFixture();
  legacy.world.peaceOffers[1].status = "lapsed";
  assert.doesNotMatch(inspectIdle(legacy, moscow).statistics, /PRIVATE-PAIR-RAIL/);
});
