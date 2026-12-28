import test from "node:test";
import assert from "node:assert/strict";
import { situation } from "./idleSituationFixture.js";
import { letter, baltic, moscow } from "./conversationFixture.js";
import { idleSituation } from "./idleSituation.js";

test("same letter and government, changed basis for review before expiry", () => {
  const before = idleSituation(situation(4));
  const after = idleSituation(situation(7));
  assert.deepEqual(before.correspondence, [{ date: "1942-10-02", text: letter }]);
  assert.deepEqual(before.correspondence, after.correspondence);
  assert.match(before.political, /active/);
  assert.equal(before.political, after.political);
  assert.equal(before.review.offerId, "offer-b");
  assert.equal(before.pressure.kind, "review-objection");
  assert.match(before.military, /Controller Baltic Union, sovereign Soviet Union/);
  assert.match(after.military, /Controller Soviet Union, sovereign Soviet Union/);
  assert.equal(after.review, null);
  assert.equal(after.pressure, null);
  assert.equal(idleSituation(situation(5)).review.offerId, "offer-b");
});

test("halt and observed fighting are independent of each other and war status", () => {
  const x = situation(6);
  const out = idleSituation(x);
  assert.equal(out.order.actor, baltic);
  assert.equal(out.contact.kind, "fighting-observed");
  assert.equal(out.review.offerId, "offer-b");
  assert.match(out.political, /active/);
  delete x.contact;
  assert.deepEqual(idleSituation(x), { ...out, contact: null });
  x.contact = situation(6).contact;
  delete x.order;
  assert.deepEqual(idleSituation(x), { ...out, order: null });
});

test("old observation delivered today cannot justify review or confirm control", () => {
  const x = situation(7, "late");
  const out = idleSituation(x);
  assert.match(out.military, /unknown now .*1942-10-06 said Baltic Union/);
  assert.equal(out.review, null);
  assert.deepEqual(out.sources.controller, { access: "bilateral", seen: "1942-10-06", received: "1942-10-07" });
  x.battlefield.reports[0].deliveryReceipt = "discarded";
  assert.equal(idleSituation(x).sources.controller, undefined);
});

test("third party and Council see public title alone", () => {
  for (const mode of ["observer", "council"]) {
    const x = situation(6, mode);
    const out = idleSituation(x);
    assert.deepEqual(out.sources, { sovereign: { access: "public", seen: x.pin.date, received: x.pin.date } });
    assert.match(out.military, /Controller unknown, sovereign Soviet Union/);
    assert.deepEqual(out.correspondence, []);
    for (const key of ["order","contact","review","pressure"]) assert.equal(out[key], null);
    if (mode === "council") assert.equal(out.political, "");
    assert.doesNotMatch(JSON.stringify(out), /offer-b|annexation|Ready to talk|halt-ordered/);
  }
});

test("unresolved route, shared source and stale role suppress private additions", () => {
  for (const edit of [x => x.audience.bilateralOnly = false, x => x.battlefield.scope.shared = true,
    x => x.pin.roleEpoch++, x => x.audience.listeners.push(moscow)]) {
    const x = situation(6);
    edit(x);
    const out = idleSituation(x);
    assert.equal(out.order, null);
    assert.equal(out.contact, null);
    assert.equal(out.political, "");
    assert.equal(out.review, null);
    assert.equal(out.sources.controller, undefined);
  }
});

test("Undo rejects stale history and independently invalidates grants", () => {
  const x = situation(6);
  x.pin.receipt = "restored";
  assert.equal(idleSituation(x), null);
  x.battlefield.history.at(-1).receipt = x.pin.receipt;
  Object.assign(x.owner, x.pin);
  const out = idleSituation(x);
  assert.deepEqual(out.sources, {});
  assert.deepEqual(out.correspondence, []);
  assert.equal(out.review, null);
  assert.equal(out.political, "");
  assert.equal(out.order, null);
  assert.equal(out.contact, null);
});

test("no ambient world, archive, generated note or implicit fallback", () => {
  const x = situation(7);
  const before = idleSituation(x);
  x.world = { peaceOffers: [x.owner.pendingOffer], memory: "old control" };
  x.cachedReply = "private";
  x.chat.messages.push({ id: "m2", text: "obsolete" });
  x.profile.domesticPressures = ["revoked"];
  x.owner.war.title = "expired";
  assert.deepEqual(idleSituation(x), before);
  x.battlefield.reports.push({ ...x.battlefield.reports[0], value: baltic });
  assert.equal(idleSituation(x).sources.controller, undefined);
  assert.match(idleSituation(x).military, /Controller unknown/);
});

test("wrong region, revoked contact and unrelated campaign cannot add private reports", () => {
  const x = situation(6);
  x.order.regionId = "elsewhere";
  x.contact.state = "revoked";
  x.profile.campaignId = "different";
  const out = idleSituation(x);
  assert.equal(out.order, null);
  assert.equal(out.contact, null);
  assert.equal(out.political, "");
  assert.equal(out.review.offerId, "offer-b");
});

test("a delayed report alone also blocks review during actual occupation", () => {
  const out = idleSituation(situation(5, "late"));
  assert.equal(out.review, null);
  assert.equal(out.pressure, null);
  assert.match(out.military, /unknown now/);
  assert.equal(out.correspondence[0].text, letter);
});
