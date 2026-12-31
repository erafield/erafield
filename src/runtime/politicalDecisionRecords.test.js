import test from "node:test";
import assert from "node:assert/strict";
import {
  applyPoliticalRecords, normalizePoliticalOutcomes, normalizePoliticalRecords, resolveGovernmentDecision,
} from "./politicalDecisionRecords.js";

const polityKey = "Coastal Republic", date = "1923-01-05", actionId = "order-17";
const game = { country: polityKey };
const world = { politicalActors: { byPolity: { [polityKey]: {} } } };
const order = { id: actionId, status: "planned", text: "Create a fishing credit fund.", title: "Fishing communities" };
const event = {
  id: "event-a", date, impacts: { actionIds: [actionId] },
  agency: { principal: polityKey, principalKind: "polity", sovereignPolity: polityKey,
    authority: "player-order", authorityRef: actionId },
};
const proposal = { kind: "decision", decisionType: "programme", scope: "national",
  disposition: "enacted", name: "fishing credit fund", polityKey, actionId };
const context = { game, date, event, actions: [order] };
const resolve = (patch, options, state = world) =>
  resolveGovernmentDecision(state, { ...proposal, ...patch }, { ...context, ...options });
const outcome = (patch = {}) => ({ ...resolve(), kind: "decision", polityKey, date, actionId, eventId: event.id, ...patch });
const apply = (state, row, patch) => applyPoliticalRecords(state, [{ ...event, ...patch, politicalOutcomes: [row] }]);

test("adoption is a separately recorded national act without actor, military or financial writes", () => {
  const receipt = resolve();
  assert.equal(receipt.status, "confirmed");
  assert.deepEqual(receipt.operations, []);
  const next = apply(world, outcome());
  assert.equal(next.politicalActors, world.politicalActors);
  assert.equal(world.politicalRecords, undefined);
  assert.deepEqual(next.politicalRecords, normalizePoliticalRecords(JSON.parse(JSON.stringify([outcome()]))));
  assert.equal(resolve({}, {}, next).reason, "decision-already-recorded");
  const replay = apply(next, outcome({ status: "pending" }));
  assert.deepEqual(replay, next);
  assert.equal(replay.politicalRecords[0], next.politicalRecords[0]);
  assert.equal(apply(world, outcome({ status: "pending" }), { impacts: { actionIds: ["other"] } }), world);
  assert.deepEqual(apply(next, outcome({ result: { ...receipt.result, name: "another programme" } })), next);
  assert.equal(resolve({ name: order.title, decisionType: "policy" }).status, "confirmed");
  assert.equal(resolve({ name: "沿岸漁業基金" }, { actions: [{ ...order, text: "沿岸漁業基金を創設" }] }).status, "confirmed");
});

test("a citation, title or political claim cannot independently prove an enacted programme", () => {
  for (const patch of [
    { decisionType: "election" }, { decisionType: "party-policy" }, { scope: "local" },
    { disposition: "proposed" }, { name: "other fund" }, { name: "" }, { actionId: "other" },
    { operations: [] }, { seats: 10 }, { amount: 25 }, { leader: "Someone" }, { partyId: "a" },
  ]) assert.equal(resolve(patch).status, "pending");
  for (const patch of [
    { actions: [] }, { actions: [order, order] }, { actions: [{ ...order, status: "resolved" }] },
    { actions: [{ ...order, ownerCode: "Somewhere else" }] }, { game: { country: "Somewhere else" } },
    { actions: [{ ...order, kind: "chat" }] }, { actions: [{ ...order, unitRevert: {} }] },
    { date: "1923-01-06" }, { event: { ...event, scriptedBeat: "b" } },
  ]) assert.equal(resolve({}, patch).status, "pending");
  assert.equal(resolve({}, {}, {}).status, "pending");
  assert.equal(resolve({}, {}, { ...world, polityOverrides: { [polityKey]: { status: "dissolved" } } }).status, "pending");
  for (const patch of [
    { principalKind: "person" }, { authorityRef: "missing" }, { authority: "autonomous" },
    { sovereignPolity: "Elsewhere" }, { principal: "Elsewhere" },
    { sovereignActors: [{ polity: polityKey, authority: "player-order", authorityRef: "wrong" }] },
  ]) assert.equal(resolve({}, { event: { ...event, agency: { ...event.agency, ...patch } } }).status, "pending");
  for (const patch of [
    { actionIds: [] }, { politicalActorOps: [{ op: "dissolve-party" }] },
    { politicalActorOps: [{ op: "form-coalition" }] }, { unitOps: [{}] },
    { regionTransfers: [{}] }, { polityChanges: [{}] }, { strikes: ["strike"] },
  ]) assert.equal(resolve({}, { event: { ...event, impacts: { ...event.impacts, ...patch } } }).status, "pending");
});

test("a later correction resolves only the matching outstanding record; a confirmed result is immutable", () => {
  const record = { id: "election-1", kind: "election", polityKey, status: "pending", date, reason: "missing-seats" };
  const pending = apply(world, record);
  const result = { seats: [{ id: "party", total: 15 }], share: 20.25, winner: null, majority: false };
  const accepted = { ...record, status: "confirmed", date: "1923-01-09", result, reason: "" };
  const correct = patch => apply(pending, { ...accepted, ...patch }, { id: "later", date: patch.date || accepted.date });
  for (const patch of [{ date: "1923-01-04" }, { polityKey: "Elsewhere" }, { kind: "government" }])
    assert.deepEqual(correct(patch), pending);
  const next = correct({});
  assert.deepEqual(next.politicalRecords, [{ ...accepted, eventId: "later" }]);
  result.seats[0].total = 900;
  assert.equal(next.politicalRecords[0].result.seats[0].total, 15);
  assert.deepEqual(apply(next, record), next);
  assert.deepEqual(apply(next, accepted, { id: "other", date: accepted.date }), next);
  assert.deepEqual(normalizePoliticalRecords(JSON.parse(JSON.stringify(next.politicalRecords))), next.politicalRecords);
});

test("private, stale and damaged outcomes cannot leak into public records", () => {
  for (const patch of [{ hidden: true }, { audience: [polityKey] }, { historyEvidenceExcluded: true },
    { classified: true }, { id: "moved" }, { date: "1923-01-08" }, { agency: null }])
    assert.deepEqual(apply(world, outcome(), patch), world);
  const cyclic = {};
  cyclic.loop = cyclic;
  for (const result of [cyclic, { seats: Infinity }, { seats: Array(1200).fill(1) },
    { secret: "x".repeat(9000) }, JSON.parse('{"__proto__":{"bad":true}}'), { constructor: "x" }]) {
    assert.deepEqual(normalizePoliticalOutcomes([outcome({ kind: "election", result })]), []);
  }
  assert.deepEqual(normalizePoliticalRecords([null, "raw", outcome({ id: "forged" }),
    outcome({ actionId: "other" }), outcome({ kind: "custom" }), outcome({ status: "imaginary" })]), []);
});

test("partial electoral accounting and separate reactions survive large results and advance monotonically", () => {
  const base = { id: "count-3", kind: "election", polityKey, date, status: "pending" };
  const partial = { ...base, status: "partial", result: { counted: 30 } };
  const seats = Array.from({ length: 400 }, (_, i) => ({ id: "party-" + i, seats: i, share: i / 800 }));
  const complete = { ...base, status: "confirmed", result: { seats } };
  const reaction = { ...base, id: "protest-1", kind: "reaction", status: "confirmed", result: { grievance: "lost seats" } };
  const pending = normalizePoliticalRecords([base, partial, base]);
  assert.equal(pending[0].status, "partial");
  const final = normalizePoliticalRecords([...pending, complete, reaction, partial]);
  assert.deepEqual(final.map(row => row.result), [complete.result, reaction.result]);
});
