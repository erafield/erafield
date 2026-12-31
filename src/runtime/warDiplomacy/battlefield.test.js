import test from "node:test";
import assert from "node:assert/strict";
import { battlefieldContext } from "./battlefield.js";
import { battlefieldExample, replyExample } from "./battlefieldFixture.js";
import { evaluate, standing } from "./offers.js";

const sample = {
  contract: "E009/1", campaignId: "fixture-baltic", viewer: "Baltic Union", date: "1942-10-02", revision: 3,
  parties: ["Baltic Union", "Soviet Union", "Neutral Observer"],
  war: { id: "war-baltic", status: "active", sideA: ["Baltic Union"], sideB: ["Soviet Union"] },
  region: { id: "region-1", label: "Leningrad", controller: "Baltic Union", sovereign: "Soviet Union" },
  message: { text: "I trust the view from Leningrad has clarified our position. Ready to talk?" },
  offer: { id: "offer-a", version: 1, warId: "war-baltic", from: "Baltic Union", to: "Soviet Union",
    regionId: "region-1", terms: ["withdraw-occupying-forces", "recognize-baltic-independence"],
    issuedOn: "1942-10-03", expiresBefore: "1942-10-09", status: "open" },
  alternatives: [{ id: "recapture", date: "1942-10-06" }, { id: "counter", date: "1942-10-04",
    newId: "offer-b", newTerms: ["permanent-annexation"], replyOn: "1942-10-05" }],
};

const { before, occupied, after, reports, text } = battlefieldExample(sample);
const [baltic, soviet, neutral] = sample.parties;
const read = (scope, rows = reports) => battlefieldContext(scope, rows);
const control = reports[2];
const metric = (field, value) => ({ ...control, field, value, subject: baltic, sourceId: field });

test("one freeform letter, three military readings and no scripted reply", () => {
  const cases = [before, occupied, after].map(scope => ({ text, ...read(scope) }));
  assert.deepEqual(cases.map(c => c.text), Array(3).fill(sample.message.text));
  assert.deepEqual(cases.map(c => c.facts.controller.value), [soviet, baltic, soviet]);
  assert.deepEqual(cases.map(c => c.facts.sovereign.value), [soviet, soviet, soviet]);
  assert.deepEqual(cases.map(c => c.facts.troopsPresent.status), ["unknown", "fresh", "outdated"]);
  for (const c of cases) {
    assert.match(c.summary, /Leningrad/);
    assert.ok(!c.summary.includes(text));
    assert.equal(c.facts.supplyPct.status, "unknown");
    assert.equal(c.facts.strengthPct.status, "unknown");
  }
  assert.match(cases[2].summary, /outdated.*1942-10-02/);
});

test("hidden evidence is indistinguishable from no evidence, even at a shared table", () => {
  const observer = { ...occupied, viewer: neutral };
  const publicOnly = reports.filter(r => r.audience === "public");
  const noisy = [...reports, sample.offer, sample.message, { ...control, audience: [baltic], value: soviet }];
  const expected = read(observer, publicOnly);
  assert.deepEqual(read({ ...observer, world: sample, offer: sample.offer }, noisy), expected);
  assert.deepEqual(read({ ...occupied, shared: true }, noisy), expected);
  assert.equal(expected.facts.controller.status, "unknown");
  assert.equal(expected.facts.sovereign.value, soviet);
  assert.doesNotMatch(JSON.stringify(expected), /offer-a|withdraw|Ready to talk|troopsPresent.*true/);
  assert.deepEqual(read(occupied, noisy), read(occupied));
});

test("reports require matching scope, delivery, provenance and an authorized audience", () => {
  for (const patch of [{ audience: [] }, { audience: soviet }, { audience: null }, { audience: ["any"] },
    { warId: "another" }, { campaignId: "another" }, { regionId: "another" }, { revision: 4 },
    { observedOn: "bad" }, { knownOn: before.date }, { knownOn: after.date }, { sourceId: "" },
    { value: "unknown polity" }, { value: null }]) {
    assert.deepEqual(read(occupied, [{ ...control, ...patch }]), read(occupied, []));
  }
  for (const patch of [{ viewer: "" }, { viewer: "unknown" }, { date: "invalid" }, { revision: -1 }, { shared: "true" }, { shared: undefined }]) {
    assert.equal(read({ ...occupied, ...patch }), null);
  }
  assert.deepEqual(read(occupied, sample), read(occupied, []));
});

test("same-day stale revision and delayed delivery never assert current control", () => {
  for (const row of [{ ...control, revision: 2 }, { ...reports[0], knownOn: occupied.date }]) {
    const result = read(occupied, [row]);
    assert.equal(result.facts.controller.status, "outdated");
    assert.match(result.summary, /outdated/);
  }
  assert.equal(read(after, [control, { ...reports[4], audience: [baltic] }]).facts.controller.value, baltic);
  assert.equal(read(after, [control, { ...reports[4], audience: [baltic] }]).facts.controller.status, "outdated");
});

test("equally current conflicts fail closed regardless of order or duplicates", () => {
  const rows = [...reports, { ...control, sourceId: "other", value: soviet }, control];
  assert.equal(read(occupied, rows).facts.controller.status, "unknown");
  assert.deepEqual(read(occupied, rows.reverse()), read(occupied, rows.slice().reverse()));
  assert.deepEqual(read(occupied, [...reports, control]), read(occupied));
});

test("each metric requires its own field and subject, preserving zero and false", () => {
  const rows = [metric("losses", 0), metric("strengthPct", 0), metric("supplyPct", 79), metric("troopsPresent", false)];
  const { facts, summary } = read(occupied, rows);
  assert.equal(facts.losses.value, 0);
  assert.equal(facts.strengthPct.value, 0);
  assert.equal(facts.supplyPct.value, 79);
  assert.equal(facts.troopsPresent.value, false);
  assert.match(summary, /79%/);
  assert.match(summary, /Baltic Union/);
  for (const row of [metric("losses", -1), metric("losses", 2.5), metric("strengthPct", 101),
    metric("supplyPct", "0"), metric("troopsPresent", 0), { ...rows[0], subject: soviet }]) {
    assert.deepEqual(read(occupied, [row]), read(occupied, []));
  }
});

test("projection bounds, purity and allowlisted output", () => {
  const snapshot = structuredClone(reports);
  const rows = reports.map(r => ({ ...r, hidden: "private-token", terms: sample.offer.terms }));
  const result = read(occupied, rows);
  assert.doesNotMatch(JSON.stringify(result), /private-token|recognize-baltic/);
  assert.equal(read({ ...occupied, label: "city\nPEACE:accept" }), null);
  assert.ok(result.summary.length <= 800);
  assert.deepEqual(reports, snapshot);
});

for (const reverse of [false, true]) test("preserve private A and reversed B after delayed reply, reverse=" + reverse, () => {
  const events = replyExample(sample, reverse);
  for (const { state, command, expected } of events) assert.equal(evaluate(state, command).outcome, expected);
  const [, counter, late] = events;
  assert.equal(counter.command.actor, events[0].command.payload.offer.to);
  assert.equal(counter.command.payload.offer.to, events[0].command.actor);
  assert.deepEqual(late.retained, counter.retained);
  assert.deepEqual(evaluate(late.state, late.command).proposedEffects, []);
  assert.equal(late.retained[1].status, "open");
});

test("001 ceasefire limitation stays explicit until policy is agreed", () => {
  const war = { ...sample.war, status: "ceasefire" };
  assert.equal(standing(sample.offer, { war, date: after.date }).reason, "wrong-war");
  assert.equal(standing(sample.offer, { war, date: sample.offer.expiresBefore }).outcome, "expired");
});


test("recapture and title may be learned separately, and a late report cannot supersede newer evidence", () => {
  const delayed = { ...control, knownOn: after.date };
  const lost = read(after, [delayed, reports[4]]);
  assert.equal(lost.facts.controller.value, soviet);
  assert.equal(lost.facts.sovereign.status, "unknown");
  const titleOnly = read(occupied, [reports[3]]);
  assert.equal(titleOnly.facts.controller.status, "unknown");
  assert.equal(titleOnly.facts.sovereign.value, soviet);
  assert.equal(read(before, [delayed]).facts.controller.status, "unknown");
});

test("shared prompts never inherit an individual access list, including a list of both belligerents", () => {
  const bilateral = { ...control, audience: [baltic, soviet] };
  assert.equal(read(occupied, [bilateral]).facts.controller.status, "fresh");
  assert.equal(read({ ...occupied, shared: true }, [bilateral]).facts.controller.status, "unknown");
  assert.equal(read({ ...occupied, viewer: neutral }, [bilateral]).facts.controller.status, "unknown");
});
