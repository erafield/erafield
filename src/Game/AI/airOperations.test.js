/*! erafield - joint air, fleet and land campaign checks. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { campaignFleetClock, runCampaignSea } from "./frontTurn.js";
import { airStations, homeStations, legacyAirCommitments, navalAirCover } from "./airOperations.js";
import { applyAirPriority } from "../../runtime/fronts/airPriority.js";
import { normalizeAirCampaign } from "../../runtime/fronts/airCampaign.js";
import { applyAirStrikeOp } from "../../runtime/fronts/airStrikeOps.js";

const wars = [{ id: "war", status: "active", sideA: ["A"], sideB: ["B"] }];
const field = { name: "South", warId: "war", status: "active", sides: [["A"], ["B"]] };
const world = { wars, battlefields: [field] };
const plan = { op: "airpriority", priority: "support", battlefield: "South", owner: "B" };
const me = { player: "A", date: "2026-03-01" };
const units = [
  { id: "a", name: "Riga", type: "naval", ownerCode: "A", lng: 23.375, lat: 57.375, strength: 88, posture: "blockade" },
  { id: "b", name: "Klaipeda", type: "naval", ownerCode: "B", lng: 20.875, lat: 55.625, strength: 64, posture: "blockade" },
];
const wing = { id: "cover", owner: "A", mission: "naval", station: "a", strength: 100, lng: 23, lat: 57 };
test("the selected front and actor own a standing priority across a round trip", () => {
  const prior = { ...world, airCampaign: { wings: [wing], priorities: [{ owner: "B", battlefield: "South", priority: "defense" }] } };
  const sent = applyAirPriority(prior, plan, me);
  assert(!sent.error, sent.error);
  const loaded = normalizeAirCampaign(JSON.parse(JSON.stringify(sent.world.airCampaign)));
  assert.deepEqual(loaded.priorities, [...prior.airCampaign.priorities, { owner: "A", battlefield: "South", priority: "support" }]);
  assert.equal(loaded.wings[0].strength, 100);
  const auto = applyAirPriority(sent.world, { ...plan, priority: "auto" }, me);
  assert.deepEqual(auto.world.airCampaign.priorities, prior.airCampaign.priorities);
  assert.equal(prior.airCampaign.priorities.length, 1);
});
test("no standing order leaks into truce, frozen front, observer, wrong era or disabled warfare", () => {
  for (const w of [{ ...world, battlefields: [{ ...field, status: "frozen" }] },
    { ...world, wars: [{ ...wars[0], status: "ceasefire" }] }, { ...world, battlefields: [field,field] },
    { ...world, warSettings: { mechanics: { air: false } } }]) assert.ok(applyAirPriority(w, plan, me).error);
  for (const override of [{ player: "C" }, { date: "1700-01-01" }, { enabled: false }])
    assert.ok(applyAirPriority(world, plan, { ...me, ...override }).error);
  assert.ok(applyAirPriority(world, { ...plan, priority: "bomb" }, me).error);
});
test("the old raid owner can recall a transferred order without disclosing it to the new owner", () => {
  const order = { id: "x", unit: "old", owner: "A", kind: "troops", battlefield: "South", date: me.date, lng: 22, lat: 56 };
  const w = { ...world, units: [{ id: "old", ownerCode: "B", type: "air" }], airStrikeOrders: [order] };
  const cancel = { op: "unairstrike", unit: "old" };
  assert.ok(applyAirStrikeOp(w, cancel, { ...me, player: "B" }).error);
  assert.deepEqual(applyAirStrikeOp(w, cancel, me).world.airStrikeOrders, []);
});
test("only legacy sorties actually flown are withheld from the first morning", () => {
  const c = legacyAirCommitments({ strikes: [{ unitId: "lost", outcome: "gone" }, { unitId: "real", outcome: "through" },
    { unitId: "air-arm:South", outcome: "unopposed", owner: "A", lost: 3 }], unitChanges: [{ unitId: "interceptor" }] });
  assert.deepEqual(c.airCommitted, ["interceptor", "real"]);
  assert.deepEqual(c.airCommittedLosses, [{ owner: "A", loss: 3 }]);
});
test("home stations follow controlled capitals, fleet stations respect refit and truce", () => {
  const grid = { cellOf: () => 0, ids: ["", "R"], region: [1] };
  const seat = { capital: true, name: "Riga", lng: 24, lat: 57 };
  const homes = homeStations([seat], grid, () => "A");
  assert.equal(homes[0].owner, "A");
  const alternate = { ...seat, capital: false, name: "Port", population: 1120 };
  assert.equal(homeStations([alternate, { ...alternate, name: "Town", population: 81 }], grid, () => "A")[0].name, "Port");
  assert.equal(homeStations([alternate, seat], grid, () => "A")[0].name, "Riga");
  assert.equal(homeStations([{ ...seat, capitalOwner: "B" }], grid, () => "A").length, 0);
  assert.deepEqual(airStations({ wars, units, homes, refitting: new Set(["b"]) }).map(s => s.id), ["home:A", "a"]);
  assert.deepEqual(airStations({ wars: [{ ...wars[0], status: "ceasefire" }], units, homes }), []);
});
test("only the correct flying wing and fleet receive a bounded same-day bonus", () => {
  for (const change of [{ owner: "B" }, { reason: "weather" }, { mission: "support" }, { strength: 0 }])
    assert.equal(navalAirCover([{ ...wing, ...change }], units, new Set()).size, 0);
  assert.equal(navalAirCover([wing], units, new Set(["a"])).size, 0);
  assert.deepEqual([...navalAirCover([wing, wing], units, new Set())], [["a", 1]]);
});
test("naval air cover changes an engagement once, rollbacks restore the original sea state", () => {
  const input = { units, wars, days: 7, fromDate: me.date };
  const settings = { campaign: "temporary-border-test" };
  const before = runCampaignSea(input, settings);
  const clock = campaignFleetClock(input, settings);
  assert.ok(before.battles.length);
  const day = before.battles[0].day;
  assert.equal(clock.before(day).day, day);
  clock.fly(day, [wing]);
  clock.fly(day, [wing]);
  const after = clock.finish();
  assert.equal(after.battles[0].day, day);
  assert.ok(after.battles[0].fleets[0][0].after > before.battles[0].fleets[0][0].after);
  clock.reset();
  assert.deepEqual(clock.finish(), before);
});
