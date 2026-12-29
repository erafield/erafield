import test from "node:test";
import assert from "node:assert/strict";
import { readDecisionOffer as read } from "./offerRead.js";
import { sequence, legacyAt, legacyControl } from "./offerReadFixture.js";
import { baltic, moscow, neutral } from "./conversationFixture.js";
import { evaluate } from "./offers.js";

test("negative control: legacy normalization reopens unsupported status, native lapsed stays closed", () => {
  const { raw, normalized, statistics } = legacyControl();
  assert.equal(raw.status, "superseded");
  assert.equal(normalized.status, "open");
  assert.match(statistics, /PRIVATE-PAIR-RAIL/);
  assert.doesNotMatch(legacyControl("lapsed").statistics, /PRIVATE-PAIR-RAIL/);
  const input = legacyAt(7);
  input.owner.legacy = input.delivery.offer = raw;
  assert.equal(read(input), null);
});

for (const reversed of [false, true]) {
  test("A then B, late A, recapture and deadline, reversed=" + reversed, () => {
    assert.equal(read(sequence(3)).offerId, "offer-a");
    for (const day of [4, 5, 6]) {
      const input = sequence(day, reversed);
      const before = structuredClone(input);
      const output = read(input);
      assert.deepEqual(output, { kind: "review", offerId: "offer-b", version: 1, warId: "war-baltic",
        from: reversed ? moscow : baltic, to: reversed ? baltic : moscow, regionId: "region-1",
        terms: ["permanent-annexation"], issuedOn: "1942-10-04", expiresBefore: "1942-10-09" });
      assert.doesNotMatch(JSON.stringify(output), /prompt-|offer-a|withdraw|accepted|confirmedEffects/);
      output.terms.push("mutated");
      assert.deepEqual(input, before);
      assert.equal(input.owner.exchange.letters[0].offer.status, "superseded");
    }
    for (const day of [7, 8, 9]) assert.equal(read(sequence(day, reversed)), null);
  });

  test("a reply bound to A cannot sign B at a fresh authority revision, reversed=" + reversed, () => {
    const { owner } = sequence(5, reversed);
    const late = sequence(6, reversed).owner.exchange.replies[0];
    const state = { ...owner, contract: "E009/1", authorizedParty: moscow, position: owner.region,
      offer: owner.pendingOffer, usedIds: owner.exchange.letters.map(l => l.offer.id) };
    const result = evaluate(state, { contract: state.contract, campaignId: owner.campaignId,
      commandId: late.id, date: late.date, expectedRevision: owner.revision, warId: owner.warId,
      actor: late.actor, kind: "reply", payload: late.payload });
    assert.equal(result.outcome, "superseded");
    assert.deepEqual(result.proposedEffects, []);
  });
}

test("no exchange fallback, prompt reuse, chain gap, multiple open letters or answered prompt", () => {
  for (const alter of [
    o => delete o.exchange, o => delete o.pendingOffer, o => delete o.exchange.replies,
    o => o.exchange.letters.pop(), o => o.exchange.letters[0].offer.status = "open",
    o => o.exchange.letters[1].replaces = null, o => o.exchange.letters[1].promptId = "prompt-a",
    o => o.pendingOffer.terms = ["withdraw-occupying-forces"],
    o => o.exchange.replies.push({ promptId: "prompt-b", outcome: "eligible" }),
    o => o.exchange.replies.push({ promptId: "unknown" }), o => o.legacy = legacyAt(7).owner.legacy,
    o => o.war.status = "ceasefire", o => o.region.sovereign = neutral,
  ]) {
    const input = sequence();
    alter(input.owner);
    assert.equal(read(input), null, String(alter));
  }
});

test("no private terms in joint, Council, redirected, unproved or unrelated decisions", () => {
  const input = sequence();
  for (const patch of [{ caller: "idle", bilateralOnly: false }, { caller: "batch" }, { caller: "council" },
    { listeners: [baltic, neutral] }, { listeners: [neutral] }, { viewer: neutral }, { threadId: "other" },
    { bilateralOnly: undefined }, { listeners: [] }]) {
    assert.equal(read({ ...input, audience: { ...input.audience, ...patch } }), null);
  }
  for (const part of ["owner", "delivery", "audience"]) assert.equal(read({ ...input, [part]: null }), null);
  const stranger = sequence();
  stranger.audience.viewer = stranger.owner.viewer = stranger.delivery.viewer = neutral;
  assert.equal(read(stranger), null);
  const privateIdle = sequence();
  privateIdle.audience.caller = "idle";
  assert.equal(read(privateIdle), null);
  privateIdle.delivery.caller = "idle";
  assert.equal(read(privateIdle).offerId, "offer-b");
});

test("same date and authority do not rescue a stale binding or withdrawn grant", () => {
  const input = sequence();
  for (const patch of [{ promptId: "prompt-a" }, { listener: neutral }, { roleEpoch: 2 },
    { state: "rescinded" }, { date: "1942-10-04" }, { receipt: "" }, { revision: 99 },
    { campaignId: "other" }, { offer: sequence(3).owner.pendingOffer },
    { offer: { ...input.delivery.offer, version: 2 } }, { offer: { ...input.delivery.offer, terms: [] } }]) {
    assert.equal(read({ ...input, delivery: { ...input.delivery, ...patch } }), null);
  }
});

test("Undo removes B, restored A needs fresh delivery, replayed date and revision do not grant access", () => {
  const prior = sequence(3), current = sequence(4);
  const restored = structuredClone(prior);
  restored.owner.receipt = "undo-a";
  assert.equal(read({ ...restored, delivery: current.delivery }), null);
  assert.equal(read(restored), null);
  restored.delivery.receipt = restored.owner.receipt;
  assert.equal(read(restored).offerId, "offer-a");
  current.owner.receipt = "reapplied-b";
  assert.equal(read(current), null);
  current.delivery.receipt = current.owner.receipt;
  assert.equal(read(current).offerId, "offer-b");
});

test("exclusive morning applies even if status publication is late and control holds", () => {
  for (const day of [8, 9]) {
    const input = sequence(day);
    for (const o of [input.owner.pendingOffer, input.delivery.offer, input.owner.exchange.letters.at(-1).offer]) o.status = "open";
    input.owner.region.controller = baltic;
    assert.equal(read(input)?.offerId ?? null, day === 8 ? "offer-b" : null);
  }
});

test("legacy four-round compatibility requires explicit raw open and same thread", () => {
  for (const round of [7, 8, 9, 10]) {
    const view = read(legacyAt(round));
    assert.equal(view.kind, "legacy-review");
    assert.deepEqual(view.terms.conditions, ["PRIVATE-PAIR-RAIL"]);
  }
  assert.equal(read(legacyAt(11)), null);
  for (const patch of [{ status: "lapsed" }, { status: undefined }, { issuedOn: null },
    { version: 1 }, { chatId: "elsewhere" }, { round: 99 }]) {
    const input = legacyAt(7);
    Object.assign(input.owner.legacy, patch);
    input.delivery.offer = structuredClone(input.owner.legacy);
    assert.equal(read(input), null);
  }
});

test("raw legacy provenance, complete terms and caller are required before normalizing", () => {
  const grant = legacyAt(7);
  delete grant.owner.source;
  assert.equal(read(grant), null);
  const normalized = legacyAt(7);
  normalized.owner.source = "projected-world";
  normalized.owner.legacy = normalized.delivery.offer = legacyControl().normalized;
  assert.equal(read(normalized), null);
  for (const patch of [{ terms: { unsupported: true } }, { answeredRound: 7 }, { terms: { conditions: ["", "term"] } }]) {
    const input = legacyAt(7);
    Object.assign(input.owner.legacy, patch);
    input.delivery.offer = structuredClone(input.owner.legacy);
    assert.equal(read(input), null);
  }
});

test("incomplete or contradictory dated evidence does not expose a decision", () => {
  for (const patch of [{ extraClause: "transfer" }, { expiresBefore: null }, { terms: [] }]) {
    const input = sequence();
    for (const o of [input.owner.pendingOffer, input.owner.exchange.letters[1].offer, input.delivery.offer]) Object.assign(o, patch);
    assert.equal(read(input), null);
  }
  const input = sequence();
  input.owner.exchange.letters[0].offer.issuedOn = "1942-10-08";
  assert.equal(read(input), null);
});
