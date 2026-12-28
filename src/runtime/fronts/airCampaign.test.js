/*! erafield - autonomous air campaign tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { beginAirDay, skyOfWings, wearWings } from "./air.js";
import { campaignSnapshot, normalizeAirCampaign } from "./airCampaign.js";
import { createFrontRun, runFronts } from "./engine.js";
import { readMilitary } from "./military.js";
import { frontInput, syntheticMap } from "./syntheticMap.js";

const wing = (id, owner = "Aland", values = {}) => ({ id, owner, arm: true, strength: 100, lng: 22, lat: 51, ...values });
const plane = (id, values = {}) => ({ id, type: "air", ownerCode: "Aland", strength: 100, lng: 22, lat: 51, ...values });
const map = () => syntheticMap({
  layout: Array(4).fill("AAAABBBB"), legend: { A: "Aland", B: "Borduria" },
  west: 20, north: 52, step: 1, stepLat: 0.5, key: "air-campaign",
});
const input = (extra = {}) => frontInput(map(), {
  airCampaign: {}, airArms: true, days: 1, landSeed: "air", steering: { weather: "clear" },
  mechanics: { air: true, military: true, weather: true }, ...extra,
});
const sorties = (rows) => rows.reduce((sum, w) => sum + w.sorties, 0);
const combat = (name, lng = 22, size = 6) => ({
  name, status: "active", sides: [["Aland"], ["Borduria"]], orders: [], gone: [new Set(), new Set()],
  field: { cols: 40, rows: 40 }, place: { toLngLat: () => [lng, 51] },
  troops: [0, 1].map(() => Array.from({ length: size }, () => ({ owner: 0, strength: 100, x: 10, y: 10 }))),
});
const scenario = (battles, extra = {}) => ({
  input: { airCampaign: {}, airArms: true, ...extra }, mech: { air: true }, era: 3, day: 1,
  wars: new Map([["one", { status: "active", sides: [["Aland"], ["Borduria"]] }]]),
  militaryOf: () => readMilitary(null), battles, dateOf: () => "2024-03-02",
});
const fight = (run) => {
  beginAirDay(run, 1);
  for (const battle of run.battles) if (battle.status === "active") {
    skyOfWings(run, battle, 1);
    wearWings(run, battle);
  }
  return campaignSnapshot(run);
};

test("campaign reads bounded finite data, keeps exhausted slots and discards duplicate IDs and invalid orders", () => {
  const plan = { owner: "Aland", battlefield: "East", priority: "support" };
  const saved = normalizeAirCampaign({
    wings: [wing("one", "Aland", { strength: 0, unknown: true }), wing("one"), null,
      wing("two", "Aland", { lat: 91 }), wing("three", "Aland", { lng: Infinity }),
      wing("four", "Aland", { strength: -1 }), wing("five", "Aland", { strength: NaN })],
    priorities: [plan, { ...plan, owner: "ALAND", priority: "conserve" }, { ...plan, battlefield: "West", priority: "x" }],
    report: [{ owner: "Aland", mission: "support", sorties: 1, battlefield: "East", loss: 0.25, forged: true }],
  });
  assert.equal(saved.wings.length, 1);
  assert.equal(saved.wings[0].strength, 0);
  assert.equal(saved.wings[0].unknown, undefined);
  assert.deepEqual(saved.priorities, [plan]);
  assert.equal(saved.report[0].forged, undefined);
  assert.deepEqual(normalizeAirCampaign(saved), saved);
  assert.equal(normalizeAirCampaign({ wings: Array.from({ length: 20 }, (_, i) => wing(String(i))) }).wings.length, 8);
});

test("one roster is shared by all fronts and preserves casualties through split, truce and resumption", () => {
  const first = fight(scenario([combat("Center")]));
  const west = combat("West"), east = combat("East", 24);
  const second = fight(scenario([west, east], { airCampaign: first }));
  assert.deepEqual(second, fight(scenario([combat("East", 24), combat("West")], { airCampaign: first })));
  assert.equal(second.wings.length, first.wings.length);
  assert.equal(sorties(second.report), second.wings.length);
  assert.ok(second.wings.every((w, i) => w.sorties === 1 && w.strength < first.wings[i].strength));
  assert.equal(new Set(second.wings.map((w) => w.battlefield)).size, 2);
  second.wings[0].strength = 0;
  const quiet = fight(scenario([{ ...west, status: "frozen" }], { airCampaign: second }));
  assert.deepEqual(quiet.wings.map((w) => w.strength), second.wings.map((w) => w.strength));
  const resumed = fight(scenario([combat("New")], { airCampaign: quiet }));
  assert.equal(resumed.wings[0].reason, "depleted");
  assert.equal(sorties(resumed.report), resumed.wings.length - 1);
});

test("explicit map bases constrain range and replace fallback arms, even after the last wing is lost", () => {
  const far = fight(scenario([combat("Distant", 60)], { units: [plane("A")] }));
  assert.equal(far.wings.filter((w) => w.owner === "Aland").length, 1);
  assert.equal(far.wings.find((w) => w.id === "A").reason, "range");
  const missing = fight(scenario([combat("Near")], { airCampaign: far }));
  assert.equal(missing.wings.find((w) => w.id === "A").strength, 0);
  assert.equal(missing.wings.some((w) => w.owner === "Aland" && w.arm), false);
  const noAir = scenario([combat("Empty")]);
  noAir.militaryOf = () => readMilitary({ air: 0 });
  assert.deepEqual(fight(noAir).wings, []);
  assert.deepEqual(fight({ ...scenario([combat("Old")]), era: 1 }).wings, []);
});

test("the legacy arm migrates its losses once, and pending or destroyed map aircraft never unlock a duplicate arm", () => {
  const front = combat("Center");
  front.armStrength = [[[0, 40]], [[]]];
  const first = fight(scenario([front]));
  const own = (result) => result.wings.filter((w) => w.owner === "Aland");
  assert.equal(own(first).length, 2);
  assert.equal(own(first)[0].strength, 0);
  assert.ok(own(first)[1].strength < 40);
  const pending = fight(scenario([combat("New")], { airCampaign: first, units: [plane("next", { status: "pending" })] }));
  assert.deepEqual(own(pending).map((w) => [w.id, w.reason]), [["next", "grounded"]]);
  const dead = fight(scenario([combat("New")], { airDestroyed: [plane("lost")] }));
  assert.deepEqual(own(dead).map((w) => [w.id, w.reason]), [["lost", "depleted"]]);
  const invalid = fight(scenario([combat("New")], { units: [plane("bad", { lng: NaN })] }));
  assert.equal(own(invalid).length, 0);
});

test("weather grounds a sortie without attrition, and each battle counts each day once", () => {
  const result = runFronts(input({ days: 3, steering: { weather: "storm" } }));
  assert.ok(result.airCampaign.wings.length > 0);
  assert.ok(result.airCampaign.wings.every((w) => w.reason === "weather" && w.strength === 100));
  assert.deepEqual(result.battlefields[0].brief.weather.days, { storm: 3 });
  assert.equal(result.battlefields[0].brief.air, undefined);
  assert.equal(result.airCampaign.report.length, 0);
});

test("policy and pressure affect allocation, reconnaissance, suppression, support and interdiction", () => {
  const run = (priority) => {
    const front = combat("Center");
    const choices = { priorities: [{ owner: "Aland", battlefield: "Center", priority }] };
    const sim = scenario([front], { airCampaign: choices });
    const readiness = skyOfWings(sim, front, 1);
    wearWings(sim, front);
    return { readiness, sky: front.wings, campaign: campaignSnapshot(sim) };
  };
  const auto = run("auto"), cover = run("superiority"), support = run("support"), rest = run("conserve");
  assert.ok(auto.sky.effects[0].recon > 0 && auto.readiness.legs[1] < 1 && auto.readiness.guard[0] > 1);
  assert.ok(cover.sky.effects[0].intercept > support.sky.effects[0].intercept);
  assert.ok(cover.sky.effects[1].support < support.sky.effects[1].support);
  assert.ok(cover.sky.losses[1] > support.sky.losses[1]);
  assert.ok(support.readiness.punch[0] > cover.readiness.punch[0]);
  assert.equal(rest.sky.sorties[0], 2);
  assert.equal(rest.campaign.wings.filter((w) => w.reason === "conserve").length, 2);
  const pressure = fight(scenario([combat("Quiet", 22, 1), combat("Busy", 23, 18)]));
  assert.equal(pressure.wings.every((w) => w.battlefield === "Busy"), true);
});

test("station patrols share one assignment per day, screen nearby ground and respect manual missions", () => {
  const station = (id, type, lng) => ({ id, owner: "Aland", type, lng, lat: 51, threat: true });
  const assign = (lng) => {
    const front = combat("Line");
    const wings = [wing("home"), wing("fleet"), wing("line"), wing("manual"), wing("b", "Borduria")];
    const sim = scenario([front], {
      airCampaign: { wings, priorities: [{ owner: "Borduria", battlefield: "Line", priority: "support" }] },
      airStations: [station("1", "defense", lng), station("2", "naval", 23)],
      airCommittedCountries: ["Aland"], airCommittedLosses: [{ owner: "Aland", loss: 12 }],
    });
    return { campaign: fight(sim), effects: front.wings.effects };
  };
  const near = assign(22), far = assign(30);
  assert.ok(near.effects[1].support < far.effects[1].support);
  assert.equal(near.campaign.wings.filter((w) => w.reason === "reserve" && w.strength === 88).length, 1);
  assert.equal(near.campaign.wings.filter((w) => w.station && !w.battlefield).length, 2);
  assert.equal(sorties(near.campaign.report), 4);
});

test("an explicit support order takes precedence over a routine naval patrol", () => {
  const run = (priority) => fight(scenario([combat("Line")], {
    airCampaign: { wings: [wing("one"), wing("two"), wing("three", "Borduria")],
      priorities: [{ owner: "Aland", battlefield: "Line", priority }] },
    airStations: [{ id: "port", type: "naval", owner: "Aland", lng: 22, lat: 51, threat: true }],
  })).wings.filter((w) => w.owner === "Aland");
  assert.equal(run("auto").filter((w) => w.station === "port").length, 1);
  assert.equal(run("support").filter((w) => w.mission === "support").length, 2);
  assert.equal(run("conserve").filter((w) => w.battlefield === "Line").length, 1);
});

test("a real turn preserves fractional attrition and calendar assignments when saved in two pieces", () => {
  const units = [plane("one")];
  const full = runFronts(input({ units, days: 5 }));
  const first = runFronts(input({ units, days: 2 }));
  const saved = JSON.parse(JSON.stringify(first.airCampaign));
  const rest = runFronts(input({
    units: [plane("one", { strength: first.unitChanges.find((u) => u.unitId === "one").strength })],
    days: 3, fromDate: first.airCampaign.asOf, airCampaign: saved, battlefields: first.battlefields,
  }));
  const persistent = (s) => s.wings.map(({ sorties, loss, ...w }) => w);
  assert.deepEqual(persistent(rest.airCampaign), persistent(full.airCampaign));
  assert.equal(sorties(first.airCampaign.report) + sorties(rest.airCampaign.report), sorties(full.airCampaign.report));
  assert.deepEqual(saved, first.airCampaign);
});

test("engine calls station providers once per real day, including an idle day, and snapshots stay isolated", () => {
  const days = [], flights = [];
  const run = createFrontRun(input({
    days: 3, units: [plane("one")], airCommitted: ["one"],
    airStationsForDay: (day) => { days.push(day); return [{ owner: "Aland", type: "naval", id: "fleet", lng: day + 20, lat: 51 }]; },
    onAirDay: (day, rows) => flights.push([day, rows.find((w) => w.id === "one").reason]),
  }));
  run.advance(1);
  const first = run.snapshot();
  const result = run.finish();
  assert.deepEqual(days, [1, 2, 3]);
  assert.deepEqual(flights, [[1, "reserve"], [2, ""], [3, ""]]);
  assert.equal(first.airCampaign.wings.find((w) => w.id === "one").strength, 100);
  assert.equal(result.airCampaign.wings.find((w) => w.id === "one").sorties, 2);
});
