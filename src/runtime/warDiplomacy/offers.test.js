import test from "node:test";
import assert from "node:assert/strict";
import { addGameDays } from "../gameDates.js";
import { evaluate, standing, objectionFor } from "./offers.js";

const from = "Baltic Union", to = "Soviet Union", observer = "Neutral Observer";
const war = { id: "war-baltic", status: "active", sideA: [from], sideB: [to] };
const region = { id: "region-1", controller: from, sovereign: to };
const offer = {
  id: "offer-a", version: 1, warId: war.id, from, to, regionId: region.id,
  terms: ["withdraw-occupying-forces", "recognize-baltic-independence"],
  issuedOn: "1942-10-03", expiresBefore: "1942-10-09", status: "open",
};
const counter = { ...offer, id: "offer-b", from: to, to: from, issuedOn: "1942-10-04", terms: ["permanent-annexation"] };
const board = {
  contract: "E009/1", campaignId: "fixture-baltic", revision: 3, date: "1942-10-08",
  parties: [from, to, observer], war, region, authorizedParty: to, offer,
  recognition: { term: offer.terms[1], beneficiary: from }, position: region, usedIds: [offer.id],
};
const binding = (o) => ({
  offerId: o.id, version: o.version, from: o.from, to: o.to, regionId: o.regionId, terms: [...o.terms],
});
const request = (state, kind, payload) => ({
  contract: state.contract, campaignId: state.campaignId, commandId: "cmd-1", expectedRevision: state.revision,
  actor: state.authorizedParty, date: state.date, warId: war.id, kind, payload,
});
const reply = (state = board, patch = {}) => evaluate(state, request(state, "reply", {
  ...binding(offer), verdict: "accept", ...patch,
}));
const blocked = (result) => {
  assert.ok(["refused", "needs-review", "expired", "superseded"].includes(result.outcome));
  assert.deepEqual(result.proposedEffects, []);
};

test("a private taunt opens no offer or halt, even if sent before issuance", () => {
  const state = { ...board, date: "1942-10-02", authorizedParty: from, offer: null, usedIds: [] };
  const result = evaluate(state, request(state, "message", { text: "Ready to talk?", recipient: to }));
  assert.equal(result.offerId, null);
  assert.deepEqual(result.proposedEffects, []);
  blocked(reply({ ...board, date: state.date }));
  const issued = { ...state, date: offer.issuedOn };
  assert.equal(evaluate(issued, request(issued, "propose", { offer })).outcome, "open");
});

test("exclusive morning deadline across three schedules, including an overshoot", () => {
  for (const steps of [[7], [3, 4], Array(7).fill(1), [10]]) {
    let date = "1942-10-02";
    for (const days of steps) {
      date = addGameDays(date, days);
      const result = standing(offer, { date, war });
      if (date < offer.expiresBefore) assert.equal(result.outcome, "open");
      else {
        assert.equal(result.outcome, "expired");
        assert.equal(result.effectiveOn, offer.expiresBefore);
      }
    }
  }
  assert.equal(reply().outcome, "eligible");
  assert.equal(reply({ ...board, date: offer.expiresBefore }).outcome, "expired");
});

test("native undated offers retain the four-round rule, partial dates never fall back", () => {
  const legacy = { id: "legacy", from, to, warId: war.id, round: 7, date: "1942-10-02", terms: {}, status: "open" };
  assert.equal(standing(legacy, { war, round: 10 }).outcome, "open");
  assert.equal(standing(legacy, { war, round: 11 }).outcome, "expired");
  for (const expiresBefore of [null, undefined, "1942-02-31", offer.issuedOn]) {
    blocked(reply({ ...board, offer: { ...offer, expiresBefore } }));
  }
});

test("a counter has a fresh identity, delayed A cannot answer B in either direction", () => {
  const state = { ...board, date: counter.issuedOn };
  const propose = (o) => evaluate(state, request(state, "propose", { offer: o, replaces: binding(offer) }));
  const result = propose(counter);
  assert.equal(result.outcome, "open");
  assert.equal(result.offerId, counter.id);
  assert.equal(result.proposedEffects[0].replaces, offer.id);
  blocked(propose({ ...counter, id: offer.id }));
  blocked(evaluate(state, request(state, "propose", { offer: counter })));
  for (const replacement of [counter, { ...counter, from, to }]) {
    const current = { ...board, offer: replacement, authorizedParty: replacement.to, date: "1942-10-05" };
    assert.equal(reply(current).outcome, "superseded");
    blocked(reply(current, { verdict: "decline" }));
    assert.equal(reply(current, binding(replacement)).outcome, "eligible");
  }
});

test("an unbound, altered, duplicate or mismatched verdict cannot settle", () => {
  for (const patch of [{ offerId: "" }, { version: 2 }, { from: to }, { to: observer }, { terms: [] },
    { terms: [...offer.terms].reverse() }, { regionId: "another" }, { verdict: "yes" }]) blocked(reply(board, patch));
  for (const patch of [{ parties: [from] }, { authorizedParty: observer }, { war: { ...war, sideB: [observer] } },
    { war: { ...war, status: "ended" } }, { offer: { ...offer, status: "accepted" } },
    { offer: { ...offer, warId: "another" } }, { offer: null }]) blocked(reply({ ...board, ...patch }));
  const cmd = request(board, "reply", { ...binding(offer), verdict: "accept" });
  for (const patch of [{ actor: from }, { warId: "another" }, { expectedRevision: 2 }, { date: "1942-10-07" },
    { campaignId: "another" }, { kind: "resolution" }, { payload: { verdict: "accept" } }]) {
    blocked(evaluate(board, { ...cmd, ...patch }));
  }
  assert.equal(reply(board, { verdict: "decline" }).reason, "declined");
});

test("post-combat recapture, title change, unrelated ground and unsupported clauses require review", () => {
  for (const patch of [{ controller: to }, { sovereign: observer }, { id: "missing" }, { controller: observer, sovereign: from }]) {
    const result = reply({ ...board, region: { ...region, ...patch } });
    assert.equal(result.outcome, "needs-review");
    blocked(result);
  }
  const odd = { ...offer, terms: ["transfer-all"] };
  blocked(reply({ ...board, offer: odd }, binding(odd)));
});

test("same ground, distinct conditional records, only informed dissent reaches a briefing", () => {
  const before = structuredClone(board);
  const a = reply().proposedEffects[0];
  const b = reply({ ...board, authorizedParty: from, offer: counter }, binding(counter)).proposedEffects[0];
  assert.deepEqual(board, before);
  assert.equal(a.kind, "review-commitment");
  assert.equal(a.intent, "withdraw-for-recognition");
  assert.equal(b.intent, "seek-annexation");
  assert.deepEqual(a.knownTo, [from, to]);
  const mandate = { campaignId: board.campaignId, id: "m1", actor: "cabinet", warId: war.id, regionId: region.id, backed: a.intent };
  assert.equal(objectionFor(b, mandate, null), null);
  const disclosure = { campaignId: board.campaignId, warId: war.id, actor: "cabinet", offerId: counter.id, version: 1, sourceId: "briefing" };
  assert.equal(objectionFor(b, mandate, { ...disclosure, campaignId: "foreign" }), null);
  assert.equal(objectionFor(b, mandate, disclosure).actor, "cabinet");
  assert.equal(objectionFor(b, mandate, { ...disclosure, offerId: offer.id }), null);
  assert.equal(objectionFor(a, mandate, disclosure), null);
  assert.equal(objectionFor(a, { ...mandate, actor: from, backed: b.intent }, null).actor, from);
  assert.equal(objectionFor(a, { ...mandate, actor: observer, backed: b.intent }, null), null);
  assert.equal(objectionFor(a, { ...mandate, actor: from }, null), null);
  assert.equal(objectionFor(a, { ...mandate, actor: from, backed: b.intent, warId: "other" }, null), null);
  assert.equal(JSON.stringify(a).includes("applied"), false);
});

test("recognition needs a trusted beneficiary, with no extra transfer", () => {
  blocked(reply({ ...board, recognition: null }));
  blocked(reply({ ...board, recognition: { ...board.recognition, beneficiary: to } }));
  blocked(reply({ ...board, offer: { ...offer, transfer: true } }));
  blocked(reply(board, { offerId: "unknown" }));
});

test("a post-commit Council request is no reply, even with copied terms", () => {
  const cmd = request(board, "reply", { ...binding(offer), verdict: "accept" });
  blocked(evaluate({ ...board, authorizedParty: null }, cmd));
  blocked(evaluate(board, { ...cmd, actor: "Council" }));
  blocked(evaluate(board, { ...cmd, kind: "resolution" }));
  blocked(evaluate({ ...board, date: "1942-10-09" }, cmd));
});

test("a proposed annexation alone can prompt a private objection, with no transfer", () => {
  const state = { ...board, date: counter.issuedOn, authorizedParty: from };
  const next = { ...counter, from, to };
  const propose = (o) => evaluate(state, request(state, "propose", { offer: o, replaces: binding(offer) }));
  blocked(propose({ ...next, consent: true }));
  blocked(propose({ ...next, issuedOn: offer.issuedOn }));
  blocked(propose({ ...next, to: observer }));
  const [record] = propose(next).proposedEffects;
  assert.equal(record.kind, "record-offer");
  const mandate = { campaignId: state.campaignId, id: "m2", actor: to, warId: war.id, regionId: region.id, backed: "withdraw-for-recognition" };
  assert.equal(objectionFor(record, mandate, null).proposed, "seek-annexation");
  assert.deepEqual(state.offer, offer);
  assert.equal(state.region.sovereign, to);
});

test("game calendar handles the missing year zero", () => {
  const ancient = { ...offer, issuedOn: "-0001-12-30", expiresBefore: "0001-01-01" };
  assert.equal(standing(ancient, { war, date: "-0001-12-31" }).outcome, "open");
  assert.equal(standing(ancient, { war, date: "0001-01-01" }).outcome, "expired");
});
