/*! erafield | Campaign regression tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { addGameDays } from "../gameDates.js";
import {
  beginGroundDay, endGroundDay, groundDayOf, groundDefence, groundReadiness, groundSnapshot,
  hasGroundRules, normalizeGroundEquipment, normalizeGroundRules, takeGroundCargoLoss, takeGroundLoss,
} from "./groundEquipment.js";

const start = "2024-02-26";
const rule = {
  owner: "West", stock: { armour: 200, transport: 0, airDefence: 0, artillery: 50 },
  templates: { infantry: { transport: 20, airDefence: 5 }, armour: { armour: 100 }, artillery: { artillery: 50 } },
};
const order = { donor: "South", recipient: "West", date: start, war: "1", front: "Coast", kit: "vehicles" };
function front(name, warId = "1") {
  return { name, openedDate: start, warId, status: "active", sides: [["East", "WEST"], ["North"]],
    troops: [[{ strength: 100, kind: 1, owner: 1 }, { strength: 100, kind: 0, owner: 1 }], []] };
}
function fixture(rules = [rule], prior, offset = 0, battles = [front("Coast"), front("Hills", "2")]) {
  const dateOf = day => addGameDays(start, offset + day);
  return { dateOf, battles, input: { fromDate: dateOf(0), warSettings: { groundEquipment: rules },
    groundEquipment: prior, militaryAid: [order, order, { ...order, donor: "Bridge", kit: "airDefence" }] } };
}
const stock = (run, kind = "armour") => groundSnapshot(run).stocks.find(r => r.kind === kind);
function balanced(snapshot) {
  for (const r of snapshot.stocks) {
    assert.equal(r.initial + r.received, r.stock + r.serviceable + r.damaged + r.destroyed);
    assert.ok(r.destroyed >= r.captured);
    assert.equal(r.damaged, r.queue.reduce((sum, pair) => sum + pair[1], 0));
    assert.equal(r.issued, r.serviceable + r.returned + r.destroyed + r.damaged + r.repaired);
  }
  assert.deepEqual(normalizeGroundEquipment(JSON.parse(JSON.stringify(snapshot))), snapshot);
}

test("unconfigured legacy stays unknown, zero day is inert, invalid templates never create defaults", () => {
  const run = fixture([]);
  beginGroundDay(run, 1);
  const battle = run.battles[0], t = battle.troops[0][0];
  assert.equal(groundReadiness(battle, 0, t), 1);
  assert.equal(takeGroundLoss(battle, 0, t, 100, 0), undefined);
  assert.deepEqual(groundDayOf(battle), [null, null]);
  assert.deepEqual(groundSnapshot(run).stocks, []);
  assert.equal(groundDefence(run, "West"), 0);
  const idle = fixture();
  beginGroundDay(idle, 0);
  assert.deepEqual(groundSnapshot(idle).stocks, []);
  assert.deepEqual(normalizeGroundRules([{ ...rule, stock: { armour: -20, transport: 9.5 } }]), []);
  assert.deepEqual(normalizeGroundRules([rule, { ...rule, owner: "west" }]), [rule]);
  assert.equal(hasGroundRules([rule], "west", "transport"), true);
  assert.equal(hasGroundRules([rule], "north", "armour"), false);
});

test("one national issue across two wars, gross hits before refill, delayed repairs once", () => {
  const run = fixture();
  run.input.militaryAid = [];
  const [a, b] = run.battles;
  beginGroundDay(run, 1);
  assert.equal(stock(run).serviceable, 200);
  assert.equal(stock(run).stock, 0);
  const t = a.troops[0][0];
  assert.equal(groundReadiness(a, 0, t), 1);
  assert.equal(takeGroundLoss(a, 0, t, 100, 80).armour, 12);
  assert.equal(takeGroundLoss(a, 0, t, 80, 90), undefined);
  assert.equal(groundDayOf(a)[0].destroyed.armour, 12);
  assert.equal(groundDayOf(b)[0].destroyed.armour, 0);
  assert.equal(groundDayOf(a)[1], null);
  endGroundDay(run, 1);
  assert.equal(stock(run).damaged, 8);
  assert.equal(stock(run).destroyed, 12);
  for (let d = 2; d <= 8; d++) {
    beginGroundDay(run, d);
    assert.ok(groundReadiness(b, 0, b.troops[0][0]) < 1);
    const repairs = run.battles.reduce((n, f) => n + groundDayOf(f)[0].repaired.armour, 0);
    assert.equal(repairs, d < 8 ? 0 : 8);
    endGroundDay(run, d);
    balanced(groundSnapshot(run));
  }
  assert.equal(stock(run).serviceable, 188);
  assert.equal(stock(run).repaired, 8);
  assert.equal(stock(run).damaged, 0);
});

test("aid ready only once, no expiry debit, interrupted and uninterrupted runs agree", () => {
  function simulate(segments) {
    let prior, offset = 0;
    for (const days of segments) {
      const run = fixture([rule], prior, offset);
      for (let day = 1; day <= days; day++) {
        const d = day + offset;
        beginGroundDay(run, day);
        beginGroundDay(run, day);
        const [a, b] = run.battles;
        const delivered = groundDayOf(a)[0].delivered;
        assert.equal(delivered.armour, d === 4 ? 12 : 0);
        assert.equal(delivered.airDefence, d === 5 ? 4 : 0);
        assert.equal(groundDayOf(b)[0].delivered.armour, 0);
        assert.equal(stock(run, "armour").received, d >= 4 ? 12 : 0);
        assert.equal(stock(run, "airDefence").received, d >= 5 ? 4 : 0);
        assert.equal(groundDefence(run, "West") > 0, d >= 5);
        for (const f of run.battles) {
          takeGroundLoss(f, 0, f.troops[0][0], 100, 99.41);
          takeGroundLoss(f, 0, f.troops[0][0], 99.41, 98.36, .12);
        }
        endGroundDay(run, day);
        endGroundDay(run, day);
        balanced(groundSnapshot(run));
      }
      prior = JSON.parse(JSON.stringify(groundSnapshot(run)));
      offset += days;
    }
    return prior;
  }
  const whole = simulate([60]);
  assert.deepEqual(simulate([1, 3, 1, 7, 11, 37]), whole);
  assert.deepEqual(simulate(Array(60).fill(1)), whole);
  assert.equal(whole.stocks.find(r => r.kind === "armour").received, 12);
  assert.equal(whole.stocks.find(r => r.kind === "airDefence").received, 4);
  const replay = fixture([rule], whole, 3);
  beginGroundDay(replay, 1);
  endGroundDay(replay, 1);
  assert.deepEqual(groundSnapshot(replay), whole);
});

test("moving, boarding and returning do not count as losses, cargo debit uses discarded tail", () => {
  const run = fixture(), [a, b] = run.battles;
  beginGroundDay(run, 1);
  a.troops[0][0].strength = 0;
  b.troops[0].push({ kind: 1, owner: 1, strength: 100 });
  endGroundDay(run, 1);
  assert.equal(stock(run).serviceable, 200);
  beginGroundDay(run, 2);
  b.troops[0].pop();
  const trip = { owner: "West", status: "moving", warId: "2", battlefield: "Hills", load: [[100, 1]] };
  run.transports = [trip];
  endGroundDay(run, 2);
  assert.equal(stock(run).destroyed, 0);
  assert.equal(stock(run).serviceable, 200);
  beginGroundDay(run, 3);
  takeGroundCargoLoss(run, trip, 1);
  trip.status = "lost";
  trip.load = [];
  endGroundDay(run, 3);
  assert.equal(groundDayOf(b)[0].destroyed.armour, 100);
  assert.equal(stock(run).destroyed, 100);
  assert.equal(stock(run).serviceable, 100);
  assert.equal(stock(run).damaged, 0);
  balanced(groundSnapshot(run));
});

test("captured is a subset of permanent losses, overkill clamps, malformed carry is rejected", () => {
  const run = fixture();
  const a = run.battles[0], t = a.troops[0][0];
  beginGroundDay(run, 1);
  assert.equal(takeGroundLoss(a, 0, t, 100, -200, true).armour, 100);
  t.strength = 0;
  endGroundDay(run, 1);
  const snapshot = groundSnapshot(run);
  assert.equal(stock(run).captured, 100);
  assert.equal(stock(run).destroyed, 100);
  assert.equal(snapshot.losses[0].captured, 100);
  balanced(snapshot);
  snapshot.stocks.find(r => r.kind === "armour").stock = 1;
  assert.equal(normalizeGroundEquipment(snapshot).stocks.some(r => r.kind === "armour"), false);
});

test("one configured category is not evidence for the other three", () => {
  const run = fixture([{ ...rule, stock: { transport: 0 } }]);
  beginGroundDay(run, 1);
  const a = run.battles[0];
  assert.deepEqual(groundDayOf(a)[0].destroyed, { transport: 0 });
  assert.equal(groundReadiness(a, 0, a.troops[0][0]), 1);
  assert.ok(groundReadiness(a, 0, a.troops[0][1]) < 1);
  assert.equal(stock(run, "armour"), undefined);
  assert.equal(stock(run, "transport").required, 40);
});

import { frontInput, syntheticMap } from "./syntheticMap.js";
import { battlefieldOn } from "./testKit.js";
import { runFronts } from "./engine.js";
import { normalizeWarSettings } from "../warSettings.js";
import { reportMateriel } from "./materiel.js";

test("native fronts: single 30-day run vs 15 + JSON reload + 15 match exactly, including front report", () => {
  const map = syntheticMap({ layout: ["AABB", "AABB"], legend: { A: "Aland", B: "Borduria" },
    west: 20, north: 52, step: 1 });
  const record = battlefieldOn(map, { troops: [
    [{ lng: 21.98, lat: 51, kind: 1 }], [{ lng: 22.02, lat: 51, kind: 1 }],
  ] });
  record.openedDate = record.asOf;
  // Deliberately large template so even small amounts of exposure settle
  // as whole units in a short synthetic simulation.
  const warSettings = normalizeWarSettings({ groundEquipment: [
    { owner: "Aland", stock: { armour: 9000 }, templates: { armour: { armour: 9000 } } },
  ] });
  const simulate = (days, old) => runFronts(frontInput(map, {
    landSeed: "test", days, warSettings, groundEquipment: old?.groundEquipment,
    battlefields: old?.battlefields ?? [record], fromDate: old?.groundEquipment?.asOf ?? record.asOf,
  }));
  const whole = simulate(30);
  const resumed = simulate(15, JSON.parse(JSON.stringify(simulate(15))));
  assert.deepEqual(resumed.groundEquipment, whole.groundEquipment);
  const { stocks, asOf } = whole.groundEquipment;
  assert.ok(stocks[0].destroyed > 0);
  for (const result of [whole, resumed]) {
    const report = reportMateriel(result.battlefields[0], asOf);
    assert.equal(report[0].destroyed.armour, stocks[0].destroyed);
    assert.equal(report[1]?.destroyed?.armour, undefined);
    balanced(result.groundEquipment);
  }
});
