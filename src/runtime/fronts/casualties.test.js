/*! erafield | Ground casualty accounting regressions. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { beginPersonnel, frontDayCasualties, frontPersonnel, recordPersonnel, savePersonnel, takeLoss } from "./casualties.js";
import { runFronts } from "./engine.js";
import { frontEngagements } from "./frontEngagement.js";
import { battlefieldsAtDay, normalizeBattlefield } from "./record.js";
import { frontInput, syntheticMap } from "./syntheticMap.js";
import { battlefieldOn } from "./testKit.js";
import { battlefieldForViewer } from "./view.js";

const start = "2024-03-01";
const first = "2024-03-02";
const second = "2024-03-03";
const run = ({ pool = [12, 12], count = 1, legacy = false, ...rest } = {}) => {
  const map = syntheticMap({ layout: ["AABB", "AABB"], legend: { A: "Aland", B: "Borduria" }, west: 10, north: 50 });
  const troops = [Array.from({ length: count }, () => ({ lng: 11.92, lat: 49 })), [{ lng: 12.08, lat: 49 }]];
  const orders = ["advance", "hold"].map((order, s) => ({ s, sector: "all", order, since: "2024-02-25" }));
  const record = battlefieldOn(map, { troops, orders, pool });
  if (!legacy) record.openedDate = start;
  const input = frontInput(map, { battlefields: [record], landSeed: 6, days: 1, steering: { even: true, wander: 0 }, ...rest });
  return runFronts(input).battlefields[0];
};

test("a successful advance reports casualties on both sides before replacements", () => {
  const record = run({ count: 2 });
  const [event] = frontEngagements(record, "Aland");
  assert.ok(event.advanced);
  assert.equal(event.attacker.strength, event.attacker.before);
  assert.ok(event.attacker.materiel.replacements > 0);
  const [control] = frontEngagements(run({ count: 2, pool: [0, 0] }), "Aland");
  const totals = frontPersonnel(record);
  for (const [side, key] of ["attacker", "defender"].entries()) {
    const n = event[key].casualties;
    assert.ok(n > 0);
    assert.equal(n, control[key].casualties);
    assert.equal(n, totals[side].casualties);
    assert.equal(totals[side].committed, totals[side].current + n);
  }
  assert.deepEqual(frontDayCasualties(record, first), [event.attacker.casualties, event.defender.casualties]);
  assert.equal(frontPersonnel(record, start)[0].current, 20000);
  assert.equal(frontPersonnel(record, start)[0].casualties, 0);
});

test("sustained combat reports the first day's loss before trained replacements arrive", () => {
  const record = run({ count: 2, warSettings: { sustainedCombat: true } });
  const [event] = frontEngagements(record, "Aland");
  assert.ok(event.attacker.casualties > 0);
  assert.ok(event.attacker.strength < event.attacker.before);
  assert.equal(event.attacker.materiel.replacements, 0);
});

test("a defender sharing two contacts loses men once across those battles", () => {
  const record = run({ count: 8 });
  const events = frontEngagements(record, "Borduria");
  assert.equal(events.length, 2);
  assert.ok(events.every(e => e.ours === "defender" && e.defender.casualties > 0));
  const sum = events.reduce((n, e) => n + e.defender.casualties, 0);
  assert.ok(Math.abs(sum - frontPersonnel(record)[1].casualties) <= 1);
});

test("cumulative people survive a save, a separate turn and a replay cut without future losses", () => {
  const whole = run({ days: 2 });
  const saved = normalizeBattlefield(JSON.parse(JSON.stringify(run())));
  const continued = run({ battlefields: [saved], fromDate: first });
  assert.deepEqual(frontPersonnel(continued), frontPersonnel(whole));
  assert.deepEqual(continued.personnel.rows[0], [0, ...saved.personnel.rows[1].slice(1)]);
  const [cut] = battlefieldsAtDay([whole], 1);
  assert.deepEqual(frontPersonnel(cut), frontPersonnel(saved));
  assert.equal(frontDayCasualties(cut, second), null);
  const sums = [first, second].map(date => frontDayCasualties(whole, date));
  assert.deepEqual(frontPersonnel(whole).map(row => row.casualties), sums[0].map((n, s) => n + sums[1][s]));
});

test("incomplete campaigns show new daily reports without fabricating earlier totals or leaking to observers", () => {
  const record = run({ legacy: true });
  assert.equal(frontPersonnel(record)[0].casualties, null);
  assert.ok(frontDayCasualties(record, first).every(n => n > 0));
  assert.equal(frontDayCasualties(record, start), null);
  assert.equal(battlefieldForViewer(record, "observer").personnel, undefined);
  assert.equal(battlefieldForViewer(record, "observer").engagements, undefined);
  assert.ok(battlefieldForViewer(record, "Aland").personnel);
  const old = structuredClone(record);
  delete old.personnel;
  for (const row of old.engagements) for (const force of row.slice(-2)) force.length = 5;
  assert.equal(frontEngagements(normalizeBattlefield(old), "Aland")[0].attacker.casualties, undefined);
  for (const personnel of [{ ...record.personnel, war: "different" }, { ...record.personnel, rows: [[1, 0, 0, -1, 0]] }]) {
    assert.equal(normalizeBattlefield({ ...record, personnel }).personnel, undefined);
  }
});

test("counter-specific manpower, overkill and transfers stay separate from the cost of fighting", () => {
  const troops = [[{ owner: 0, strength: 10 }, { owner: 1, strength: 100 }], [{ owner: 0, strength: 50 }]];
  const battle = { status: "active", warId: "id", troops, sides: [["A", "B"], ["C"]] };
  const people = { A: 1000, B: 2000, C: 5000 };
  beginPersonnel(battle, { input: { fromDate: start }, mech: { military: true }, militaryOf: name => ({ menPerCounter: people[name] }) });
  recordPersonnel(battle, 0);
  takeLoss(battle, 0, troops[0][0], -20);
  takeLoss(battle, 0, troops[0][1], 95);
  troops[1][0].strength = 0; // alive, transferred off this front
  recordPersonnel(battle, 1);
  const record = { warId: "id", status: "active", asOf: first };
  savePersonnel(battle, record);
  assert.deepEqual(frontPersonnel(record), [
    { current: 1900, casualties: 200, committed: 2100 },
    { current: 0, casualties: 0, committed: 0 },
  ]);
});
