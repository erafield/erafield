/*! erafield - direct land contact and replay privacy regressions. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { describeBattlefield } from "./brief.js";
import { createFrontRun, runFronts } from "./engine.js";
import { frontEngagements } from "./frontEngagement.js";
import { battlefieldsAsSeen, battlefieldsAtDay, normalizeBattlefield } from "./record.js";
import { frontInput, syntheticMap } from "./syntheticMap.js";
import { battlefieldOn } from "./testKit.js";

const input = ({ days = 2, order = "advance", defence = "dig in", quality = [1, 1], count = 1, vacant = false, ...rest } = {}) => {
  const world = syntheticMap({ layout: ["AABB", "AABB"], legend: { A: "Aland", B: "Borduria" }, west: 10, north: 50 });
  const troops = [
    Array.from({ length: count }, (_, index) => ({ lng: 11.92, lat: 49, named: index === count - 1 })),
    vacant ? [] : [{ lng: 12.08, lat: 49, named: true }],
  ];
  const named = [{ s: 0, i: count - 1, name: "Guards", unitId: "a" }];
  if (!vacant) named.push({ s: 1, i: 0, name: "Lancers", unitId: "b" });
  const orders = [order, defence].map((word, s) => ({ s, sector: "all", order: word, since: "2024-02-25" }));
  const record = battlefieldOn(world, { troops, named, orders, quality });
  return frontInput(world, { battlefields: [record], days, steering: { even: true, wander: 0 }, ...rest });
};
const run = (options) => runFronts(input(options)).battlefields[0];

test("daily reports show actual named formations, defensive works and end-of-day strength on both sides", () => {
  const seen = [];
  const record = run({ watch: ({ day, troops }) => { seen[day] = troops.map((side) => side[0].strength); } });
  const ours = frontEngagements(record, " ALAND ");
  const theirs = frontEngagements(record, "Borduria");
  assert.deepEqual(ours.map((event) => [event.day, event.date, event.ours]), [[1, "2024-03-02", "attacker"], [2, "2024-03-03", "attacker"]]);
  assert.deepEqual(theirs.map((event) => event.ours), ["defender", "defender"]);
  assert.deepEqual(theirs.map((event) => event.id), ours.map((event) => event.id));
  const contact = ours[0];
  assert.ok(contact.works && !contact.advanced && contact.km === 0);
  assert.ok(Math.abs(contact.lat - 49) < 0.1 && Math.abs(contact.lng - 12) < 0.3);
  assert.equal(contact.attacker.units[0].name, "Guards");
  assert.equal(contact.defender.units[0].name, "Lancers");
  assert.deepEqual(contact.defender.members, ["Borduria"]);
  for (const event of ours) {
    for (const [side, force] of [event.attacker, event.defender].entries()) {
      assert.equal(force.count, 1);
      assert.equal(force.strength, Math.round(seen[event.day][side] * 10) / 10);
      assert.ok(force.before > force.strength);
      assert.equal(force.units[0].strength, force.strength);
    }
  }
  assert.deepEqual(frontEngagements(normalizeBattlefield(JSON.parse(JSON.stringify(record))), "Aland"), ours);
});

test("quiet attrition, unopposed movement, and day zero are not assaults", () => {
  const quiet = run({ order: "hold", defence: "hold" });
  assert.deepEqual(quiet.engagements, []);
  assert.deepEqual(frontEngagements(run({ vacant: true }), "Aland"), []);
  assert.deepEqual(frontEngagements(run({ days: 0 }), "Aland"), []);
  assert.deepEqual(frontEngagements({ ...quiet, engagements: undefined }, "Aland"), []);
});

test("an advance is measured in contested steps and a large formation list is sampled with names first", () => {
  const record = run({ days: 1, count: 10, defence: "hold", quality: [5, 1] });
  const hits = frontEngagements(record, "Aland");
  assert.ok(hits.length && hits.some((event) => event.advanced && event.km > 0));
  const largest = hits.reduce((a, b) => a.attacker.count > b.attacker.count ? a : b);
  assert.equal(largest.attacker.count, 10);
  assert.equal(largest.attacker.units.length, 6);
  assert.equal(largest.attacker.units[0].name, "Guards");
  assert.equal(largest.defender.count, 1, "a defender in reach of ten attackers counts once");
});

test("participation, cut dates and an interrupted run restrict private reports, with no change to the AI brief", () => {
  const campaign = createFrontRun(input({ days: 3 }));
  campaign.advance(1);
  const first = campaign.snapshot().battlefields[0];
  const record = campaign.finish().battlefields[0];
  assert.deepEqual(frontEngagements(record, "Aland", 1), frontEngagements(first, "Aland"));
  assert.equal(first.engagements.length, 1, "the first snapshot was not mutated");
  assert.deepEqual(frontEngagements(record, "Aland", 0), []);
  assert.deepEqual(frontEngagements(record, "Nonparticipant"), []);
  const allied = { ...record, sides: [["Aland", "Neutralia"], ["Borduria"]] };
  assert.deepEqual(frontEngagements(allied, "Neutralia"), [], "an ally away from this fight cannot inspect it");
  assert.deepEqual(frontEngagements(record, "Aland", NaN), []);
  assert.deepEqual(frontEngagements(record, "Aland", null, "2024-03-02"), frontEngagements(first, "Aland"));
  assert.deepEqual(frontEngagements({ ...record, asOf: "2024-03-02" }, "Aland"), frontEngagements(first, "Aland"));
  assert.deepEqual(frontEngagements(record, "Aland", 3, "2024-02-28"), []);
  assert.deepEqual(frontEngagements(record, "Aland", 3, "invalid"), []);
  for (const then of [battlefieldsAtDay([record], 1)[0], battlefieldsAsSeen([record], "2024-03-02")[0]]) {
    assert.equal(then.engagements.length, 1);
    assert.deepEqual(frontEngagements(then, "Aland", 99), frontEngagements(first, "Aland"));
    assert.deepEqual(frontEngagements({ ...record, replay: then.replay }, "Aland"), frontEngagements(first, "Aland"));
  }
  assert.equal(record.brief.engagements, undefined);
  assert.equal(describeBattlefield(record), describeBattlefield({ ...record, engagements: undefined }));
});

test("invalid save data cannot append unbounded samples, invalid days, owners or strengths", () => {
  const record = run();
  const valid = record.engagements[0];
  const normalize = (rows) => normalizeBattlefield({ ...record, engagements: rows }).engagements;
  for (const change of [
    (item) => { item[0] = 3; }, (item) => { item[0] = -1; }, (item) => { item[1] = 2; },
    (item) => { item[2] = NaN; }, (item) => { item[3] = 91; }, (item) => { item[5] = "x".repeat(101); },
    (item) => { item[6] = -3; }, (item) => { item[7] = 16; }, (item) => { item[8][0] = 0; },
    (item) => { item[8][2] = 101; }, (item) => { item[8][3] = [50]; }, (item) => { item[9][4][0] = 1; },
    (item) => { item[8][4] = new Array(90).fill(0); }, (item) => item.push({ secret: "hidden" }),
  ]) {
    const bad = structuredClone(valid);
    change(bad);
    assert.deepEqual(normalize([bad]), []);
  }
  assert.ok(normalize(Array(500).fill(valid)).length <= 6);
  assert.deepEqual(normalize([null, {}, "bad", valid]), [valid]);
  assert.equal(normalizeBattlefield({ ...record, replay: null }).engagements, undefined);
});

test("the largest retained report list is bounded by both count and serialized size, most recent first in priority", () => {
  const record = run();
  const engagements = Array.from({ length: 240 }, (_, index) => {
    const row = structuredClone(record.engagements[0]);
    row[0] = index + 1;
    row[5] = "x".repeat(100);
    return row;
  });
  const kept = normalizeBattlefield({ ...record, asOf: "2025-03-01", replay: { ...record.replay, e: 240, n: 240 }, engagements }).engagements;
  assert.ok(kept.length > 1 && kept.length <= 180);
  assert.ok(JSON.stringify(kept).length <= 24000);
  assert.equal(kept.at(-1)[0], 240);
});
