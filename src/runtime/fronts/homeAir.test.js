/*! erafield | Daily peacetime patrol checks. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { runTurnFronts } from "../../Game/AI/frontTurn.js";
import { regionLocatorOf } from "../regionLocator.js";
import { syntheticMap, frontInput } from "./syntheticMap.js";
import { createFrontRun, runFronts } from "./engine.js";
import { normalizeAirCampaign } from "./airCampaign.js";
import { patrolGeography } from "./airPatrol.js";
import { applyHomeAir, homeAirView } from "./homeAir.js";

const player = "Aland", date = "2026-03-01", capital = { name: "Seat", lng: 22.3, lat: 50.5, capital: true, capitalOwner: player };
const map = syntheticMap({ layout: ["AAABBB", "AAABBB", "AAABBB"], legend: { A: player, B: "Borduria" },
  west: 20, north: 52, step: 1, cities: [capital], key: "home-air" });
const locate = regionLocatorOf(map.regions);
const chart = { landingMap: { locate, holderOf: map.controllerOf, cities: map.map.cities } };
const scenario = (aircraft = 24) => ({ units: [], wars: [], battlefields: [],
  warSettings: { capabilities: [{ country: player, aircraft }] } });
const order = (world, patrol = true, day = date) => {
  const change = applyHomeAir(world, { op: "homeair", owner: "Borduria", patrol }, { player, date: day });
  assert.ifError(change.error);
  return change.world;
};
const view = (world, day = date) => homeAirView(world, { player, date: day, chart });
const turn = (world, extra = {}) => runTurnFronts({
  world, createFrontRun, fromDate: date, toDate: "2026-03-04", players: [player],
  map: { ...map.map, regions: null }, loadRegions: async () => map.regions, baseOwners: map.controller,
  mechanics: { air: true }, air: true, naval: false, ...extra,
});
const reload = value => normalizeAirCampaign(JSON.parse(JSON.stringify(value)));
const war = { id: "war-1", status: "active", sideA: [player], sideB: ["Borduria"] };

test("peace without a front uses one domestic base, an actual national roster and one pair each day", async () => {
  const clean = scenario();
  const first = view(clean);
  assert.deepEqual([first.total, first.ready, first.grounded, first.assigned, first.reach], [24, null, null, 0, 900]);
  assert.deepEqual(first.bases.map(b => [b.name, b.lng, b.lat, b.ready]), [["Seat", capital.lng, capital.lat, null]]);
  assert.equal(first.eligible, true);
  const world = order(order(clean));
  assert.deepEqual(world.airCampaign.patrols, [{ owner: player }]);
  assert.equal(clean.airCampaign, undefined);
  const result = await turn(world);
  const saved = { ...world, airCampaign: reload(result.airCampaign) };
  assert.deepEqual(saved.airCampaign.report, []);
  assert.deepEqual(result.airStrikes, []);
  assert.deepEqual(result.unitChanges, []);
  assert.deepEqual(result.starts, []);
  assert.deepEqual(result.battlefields, []);
  assert.equal(saved.airCampaign.wings.reduce((n, w) => n + w.aircraft, 0), 24);
  const last = view(saved, "2026-03-04");
  assert.deepEqual([last.ready, last.grounded, last.assigned, last.flown, last.bases[0].flown], [24, 0, 2, 2, 2]);
  assert.equal(last.bases[0].id, first.bases[0].id);
  const down = order(saved, false, "2026-03-04");
  assert.deepEqual(down.airCampaign.stocks, saved.airCampaign.stocks);
  assert.equal(view(down, "2026-03-04").assigned, 0);
  assert.equal(view(down, "2026-03-04").flown, 2);
  assert.equal(view(down, "2026-03-05").flown, 0);
  assert.equal(view(down, "2026-03-05").ready, null);
  const quiet = await turn(down, { fromDate: "2026-03-04", toDate: "2026-03-05" });
  const standby = view({ ...down, airCampaign: quiet.airCampaign }, "2026-03-05");
  assert.deepEqual([standby.ready, standby.assigned, standby.flown, standby.eligible], [24, 0, 0, true]);
  assert.ok(quiet.airCampaign.wings.every(w => w.mission === "reserve"));
  assert.deepEqual(quiet.airCampaign.stocks, down.airCampaign.stocks);
});

test("one serviceable aircraft can patrol, storms stop flights, repeated days never mint equipment or combat sorties", () => {
  const world = order(scenario(1));
  const options = patrolGeography({ cities: map.map.cities, locate, controllerOf: map.controllerOf, owners: new Set(["aland"]) });
  const result = runFronts(frontInput(map, { ...options, fromDate: date, wars: [], days: 3, airCampaign: world.airCampaign,
    warSettings: world.warSettings, airArms: true, mechanics: { air: true, weather: true }, steering: { weather: "storm" } }));
  const last = view({ ...world, airCampaign: result.airCampaign }, "2026-03-04");
  assert.deepEqual([last.total, last.ready, last.assigned, last.flown, last.weather], [1, 1, 1, 0, true]);
  assert.deepEqual(result.airCampaign.report, []);
  assert.ok(result.airCampaign.wings.every(w => !w.sorties && !w.loss));
});

test("domestic map wings share one finite inventory, no extra national arm or foreign base", async () => {
  const unit = { id: "a1", type: "air", ownerCode: player, name: "Field", lng: 21, lat: 51, strength: 50, status: "idle" };
  const world = order({ ...scenario(), units: [unit, { ...unit, id: "a2", status: "pending" }] });
  const result = await turn(world);
  const snap = view({ ...world, airCampaign: result.airCampaign }, "2026-03-04");
  assert.equal(result.airCampaign.wings.length, 2);
  assert.deepEqual([snap.total, snap.ready, snap.grounded, snap.flown], [24, 12, 12, 2]);
  assert.equal(result.airCampaign.wings.find(w => w.id === "a2").aircraft, 0, "a placement request does not reserve aircraft");
  const foreign = { ...world, units: [{ ...unit, lng: 24 }] };
  const grounded = await turn(foreign, { baseOwners: new Map([...map.controller].map(([id]) => [id, "Borduria"])) });
  assert.ok(grounded.airCampaign.wings.every(w => !w.flown && !w.assigned));
  assert.equal(grounded.airCampaign.wings.length, 1);
});

test("known zero, absent inventory, stale readiness, disabled campaigns and active or frozen wars stay distinct", () => {
  const on = { op: "homeair", patrol: true };
  const context = { player, date };
  const empty = scenario(0);
  assert.equal(view(empty).reason, "empty");
  assert.equal(view(empty).ready, 0);
  assert.equal(view({}).total, null);
  const missing = { ...scenario(), airCampaign: { asOf: date, wings: [
    { owner: player, arm: true, id: "a1", strength: 80, lng: 21, lat: 51, aircraft: 24 }
  ] } };
  assert.equal(view(missing).ready, null);
  const grounded = structuredClone(missing);
  grounded.airCampaign.wings[0].ready = 0;
  assert.equal(view(grounded).grounded, 24);
  for (const w of [{}, empty, grounded, { ...scenario(), wars: [war] }, { ...scenario(), wars: [{ ...war, status: "ceasefire" }] }]) {
    assert.ok(applyHomeAir(w, on, context).error);
  }
  assert.ok(applyHomeAir(scenario(), on, { ...context, enabled: false }).error);
  assert.ok(applyHomeAir(scenario(), on, { ...context, date: "1700-01-01" }).error);
  assert.ok(applyHomeAir(scenario(), { ...on, patrol: 1 }, context).error);
});

test("war takes priority over an existing patrol without duplicating aircraft, a truce does not restart policing", async () => {
  const world = order(scenario());
  const first = await turn(world);
  const roster = reload(first.airCampaign);
  for (const status of ["active", "ceasefire"]) {
    const next = { ...world, airCampaign: roster, wars: [{ ...war, status }] };
    const battle = await turn(next, { fromDate: "2026-03-04", toDate: "2026-03-05" });
    assert.ok(battle.airCampaign.wings.every(w => w.mission !== "patrol"));
    assert.deepEqual(battle.airCampaign.patrols, [{ owner: player }]);
    const wings = battle.airCampaign.wings.filter(w => w.owner === player);
    assert.deepEqual(wings.map(w => w.id), roster.wings.map(w => w.id));
    const stock = battle.airCampaign.stocks.find(s => s.owner === player);
    assert.equal(wings.reduce((n, w) => n + w.aircraft, 0) + stock.lost, 24);
  }
});
