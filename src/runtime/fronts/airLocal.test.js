/*! erafield | Airfield operations and local air power. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { beginAirDay, airStrikes, skyHeld, skyOfWings, wearWings } from "./air.js";
import { campaignSnapshot, normalizeAirCampaign } from "./airCampaign.js";
import { flightCovers, readAirZones, sampleAirControl } from "./airLocal.js";
import { resolveAirStrikes } from "./airStrike.js";
import { basedRaidUnits } from "./airStrikeOps.js";
import { readMilitary } from "./military.js";
import { syntheticMap, frontInput } from "./syntheticMap.js";
import { runFronts } from "./engine.js";

const owner = "Aland", enemy = "Borduria";
const own = row => row.owner === owner;
const base = { owner, id: "west", name: "West airfield", lng: 21, lat: 51, capacity: 120 };
const site = (lng, lat = 51) => ({ x: lng * 100, y: lat * 100, strength: 100, loss: 0, owner: 0 });
const field = () => ({
  name: "Line", warId: "war", status: "active", sides: [[owner], [enemy]], orders: [], gone: [new Set(), new Set()],
  field: { cols: 5500, rows: 10200 }, place: { toLngLat: (x, y) => [x / 100, y / 100],
    toCell: (lng, lat) => [lng * 100, lat * 100], kmAt: () => 1 },
  troops: [0, 1].map(side => [site(22 + side * .1), site(32 + side * .1)]),
});
function simulate({ bases = [base], wings = [{ name: "Red", role: "support", reach: 250 }],
  country = {}, fighters = 24, mode = "placed", campaign = {}, map = {}, hits = [], markers = [] } = {}) {
  const battle = field();
  const warSettings = { capabilities: [{ country: owner, aircraft: fighters }, { country: enemy, aircraft: 0 }],
    airBases: { mode, bases, countries: [{ country: owner, wings, ...country }] } };
  const run = {
    input: { warSettings, airCampaign: campaign, units: [], airArms: true, map, airFieldHits: hits, airMarkers: markers },
    mech: { air: true }, era: 3, day: 1, dateOf: n => "2026-03-0" + n,
    wars: new Map([["war", { status: "active", sides: battle.sides }]]),
    battles: [battle], militaryOf: () => readMilitary(null), controllerOf: id => map.controller?.get(id) ?? "",
  };
  beginAirDay(run, 1);
  const air = skyOfWings(run, battle, 1);
  airStrikes(battle);
  wearWings(run, battle);
  const saved = campaignSnapshot(run);
  assert.deepEqual(normalizeAirCampaign(JSON.parse(JSON.stringify(saved))), saved);
  return { run, battle, air, saved, wing: saved.wings.find(own) };
}

test("a reachable end of a long line gets support even when its centre is out of range", () => {
  const { air, battle, wing } = simulate();
  assert.equal(wing.name, "Red");
  assert.equal(wing.baseId, base.id);
  assert.equal(wing.lng, base.lng);
  assert.equal(wing.targetLng, 22);
  assert.equal(wing.flown, 24);
  assert.ok(air.atTroop(battle.troops[0][0]).punch[0] > 1);
  assert.equal(air.atTroop(battle.troops[0][1]), null);
  const { zones } = skyHeld(battle);
  assert.ok(zones.length > 0 && zones.length <= 256);
  assert.ok(zones.every(z => Object.keys(z).sort().join() === "holds,lat,lng,radius,superiority"));
  assert.equal(sampleAirControl(zones, 22, 51).holds, 0);
  assert.equal(sampleAirControl(zones, 32, 51), null);
  assert.deepEqual(readAirZones([null, { ...zones[0], radius: Infinity }, { ...zones[0], owner }]), [zones[0]]);
  assert.equal(readAirZones(Array(400).fill(zones[0])).length, 256);
  assert.ok(zones.some(z => z.lat < 50.8));
  assert.doesNotThrow(() => structuredClone(battle.wings));
});

test("rebase, limited capacity and changing owner change coverage without adding any aircraft", () => {
  const second = { ...base, id: "east", lng: 33, capacity: 12, condition: 50 };
  const bases = [base, second];
  const initial = simulate({ bases });
  const campaign = { ...initial.saved, basing: { orders: [{ owner, wingId: initial.wing.id, baseId: second.id }] } };
  const { air, battle, wing, run, saved } = simulate({ bases, campaign });
  assert.equal(wing.baseId, second.id);
  assert.equal(wing.flown, 6);
  assert.equal(wing.ready, 6);
  assert.equal(wing.aircraft + saved.stocks.find(own).lost, 24);
  assert.equal(air.atTroop(battle.troops[0][0]), null);
  assert.ok(air.atTroop(battle.troops[0][1]).guard[0] > 1);
  run.airChart = { cities: [], controllerOf: lng => lng === 33 ? enemy : owner };
  beginAirDay(run, 2);
  const grounded = campaignSnapshot(run).wings.find(own);
  assert.equal(grounded.reason, "unbased");
  assert.equal(grounded.flown, 0);
  assert.equal(grounded.aircraft, wing.aircraft);
});

test("strike sorties only hit covered formations and designer modifiers affect the local result", () => {
  const config = { wings: [{ role: "bomber", reach: 250 }] };
  const { battle } = simulate(config);
  assert.ok(battle.troops[1][0].loss > 0);
  assert.equal(battle.troops[1][1].loss, 0);
  const muted = simulate({ ...config, country: { support: 0 } });
  assert.equal(muted.battle.troops[1][0].loss, 0);
  const held = simulate({ wings: [{ reach: 25 }] });
  assert.equal(held.wing.reason, "range");
  assert.equal(held.wing.sorties, 0);
  assert.equal(held.air, null);
});

test("a directed patrol obeys its own radius and the actual base, including across the antimeridian", () => {
  const config = { reach: 300, role: "fighter", patrol: { lng: 22, lat: 51, radius: 25 } };
  const { wing } = simulate({ wings: [config] });
  assert.equal(wing.mission, "intercept");
  assert.equal(flightCovers(wing, 22.1, 51), true);
  assert.equal(flightCovers(wing, 22.8, 51), false);
  assert.equal(flightCovers({ ...wing, lng: 179, targetLng: -179.9 }, 179.99, 51), true);
  assert.equal(simulate({ wings: [{ ...config, reach: 60 }] }).wing.reason, "range");
});

test("damage to the struck field persists across save/load and does not destroy parked aircraft", () => {
  const marker = { ...base, id: "strip", kind: "airfield", ownerCode: owner };
  const config = { bases: [], markers: [marker] };
  const hit = { ...marker, kind: "structure", marker: marker.id, status: "destroyed", power: 50 };
  const { saved, wing } = simulate({ ...config, hits: [hit] });
  assert.equal(saved.basing.fields[0].condition, 0);
  assert.equal(wing.aircraft, 24);
  assert.equal(wing.flown, 0);
  assert.equal(simulate({ ...config, campaign: saved }).wing.flown, 0);
});

test("ordinary campaign uses owned city airports consistently over a split turn", () => {
  const scenario = syntheticMap({
    layout: Array(4).fill("AAAABBBB"), legend: { A: owner, B: enemy }, west: 20, north: 52, step: 1, stepLat: .5,
    cities: [{ name: "Home", lng: 21.5, lat: 51.2, population: 100000 }, { name: "East", lng: 26.5, lat: 51.2, population: 100000 }],
  });
  const options = { airCampaign: {}, airArms: true, mechanics: { air: true }, fromDate: "2026-03-01",
    warSettings: { capabilities: [{ country: owner, aircraft: 72 }, { country: enemy, aircraft: 30 }] } };
  const whole = runFronts(frontInput(scenario, { ...options, days: 2 }));
  const first = runFronts(frontInput(scenario, { ...options, days: 1 }));
  const second = runFronts(frontInput(scenario, { ...options, days: 1, fromDate: "2026-03-02",
    battlefields: first.battlefields, airCampaign: JSON.parse(JSON.stringify(first.airCampaign)) }));
  assert.ok(first.airCampaign.wings.some(w => own(w) && w.baseId === "city:21.5,51.2" && w.sorties));
  const rows = result => result.airCampaign.wings.map(({ sorties, loss, ...wing }) => wing);
  assert.deepEqual(rows(second), rows(whole));
  assert.deepEqual(second.airCampaign.stocks, whole.airCampaign.stocks);
});

test("a detached sea patrol reports local control but contributes no land bonus on a distant line", () => {
  const patrol = { lng: 21, lat: 49, radius: 50 };
  const { wing, battle, air } = simulate({ wings: [{ patrol, reach: 500 }] });
  assert.equal(wing.mission, "intercept");
  assert.equal(wing.sorties, 1);
  assert.equal(air.atTroop(battle.troops[0][0]), null);
  const { zones } = skyHeld(battle, { controllerOf: () => "" });
  assert.equal(sampleAirControl(zones, patrol.lng, patrol.lat)?.holds, 0);
  assert.deepEqual(skyHeld(battle, { controllerOf: () => "Neutral" }).zones, []);
  const map = syntheticMap({ layout: Array(4).fill("AAAABBBB"), legend: { A: owner, B: "Neutral" },
    west: 20, north: 52, step: 1, stepLat: .5 });
  const denied = simulate({ wings: [{ patrol: { lng: 25.5, lat: 51.2, radius: 30 }, reach: 800 }],
    bases: [{ ...base, lng: 21.5, lat: 51.2 }], map });
  assert.equal(denied.wing.flown, 0);
});

test("old manual raid orders use actual available bases, wing range and readiness", () => {
  const units = [{ type: "air", ownerCode: owner, id: "raid", lng: 30, lat: 51, strength: 100 }];
  const world = { units, warSettings: { airBases: { mode: "placed", reach: 100, bases: [base] } } };
  const options = { date: "2026-03-01" };
  const raid = basedRaidUnits(world, units, options);
  assert.equal(raid.units[0].lng, base.lng);
  const orders = [{ owner, kind: "city", unit: "raid", id: "attack", lng: 30, lat: 51, country: enemy, target: "Town" }];
  assert.equal(resolveAirStrikes({ ...raid, orders, wars:[] }).strikes[0].outcome, "gone");
  const wars = [{ status:"active", sideA:[owner], sideB:[enemy] }];
  assert.equal(resolveAirStrikes({ ...raid, orders, wars }).strikes[0].outcome, "out of reach");
  const lost = basedRaidUnits(world, units, { ...options, chart: { controllerOf: () => enemy } });
  assert.equal(lost.units.length, 0);
});
