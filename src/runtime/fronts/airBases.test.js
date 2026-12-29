/*! erafield | Airfield and placement invariants. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { airCharts } from "./campaignBases.js";
import { rehearsal } from "./engine.js";
import { normalizeWarSettings } from "../warSettings.js";
import {
  airBasePlan, applyBasingOrder, damageAirBase, indexAirCities, normalizeAirBases, normalizeBasing,
} from "./airBases.js";

const player = "Aland", date = "2026-03-01";
const capital = { capital: true, name: "Capital", lng: 1, lat: 50, capitalOwner: player };
const city = { population: 120000, name: "Port", lng: 3, lat: 50 };
const cities = [city, capital, { name: "Village", lng: 2, lat: 50, population: 100 }];
const chart = { cities, controllerOf: (lng, lat) => lat < 49 ? "" : lng > 4 ? "Borduria" : player };
test("only rehearsals reuse city lists, until local control changes", () => {
  const town = { ...capital };
  const input = { map: { cities: [town] }, airRegions: [["1,50", "r"]] };
  let owner = player;
  const live = { input, controllerOf: () => owner, taken: new Set() };
  const battle = { field: {} };
  const trial = rehearsal(live, battle).run;
  const other = rehearsal(live, battle).run;
  const index = airCharts(trial);
  assert.deepEqual(index(player).cities, [town]);
  assert.equal(airCharts(trial), index);
  trial.setController("r", "Borduria");
  assert.deepEqual(airCharts(trial)(player).cities, []);
  assert.deepEqual(airCharts(trial)("Borduria").cities, [town]);
  assert.deepEqual(airCharts(other)(player).cities, [town]);
  assert.deepEqual(airCharts(live)(player).cities, [town]);
  owner = "Borduria";
  assert.deepEqual(airCharts(live)(player).cities, []);
});

const placed = { id: "A", owner: player, name: "North", lng: 2, lat: 51, capacity: 40, condition: 50 };
const marker = { kind: "airfield", id: "runway", ownerCode: player, lng: 2, lat: 52, name: "Station" };
const scenario = (airBases, aircraft = 40) => ({
  warSettings: normalizeWarSettings({ airBases, capabilities: [{ aircraft }] }),
});
const plan = (world, options) => airBasePlan(world, { player, date, chart, ...options });
const send = (world, action, op, options) => applyBasingOrder(world, { op: "airbase", action, ...op },
  { player, date, chart, ...options });
function issue(world, action, op) {
  const change = send(world, action, op);
  assert.ifError(change.error);
  return change.world;
}

test("air settings keep deliberate zeroes, prune malformed rows and preserve slot identities", () => {
  const world = scenario({ capacity: -2, mode: "mixed", reach: 500, superiority: 0,
    bases: [placed, placed, { ...placed, id: "water", lat: "2" }],
    countries: [{ country: " Aland ", readiness: 0, reach: 400, excluded: ["B", "B"],
      wings: [null, { name: "  Cloud   2 ", role: "fighter", readiness: 101, patrol: { ...city, radius: 0 } }] },
    { country: "ALAND", readiness: 100 }] });
  const raw = world.warSettings.airBases;
  assert.deepEqual(normalizeAirBases(structuredClone(raw)), raw);
  assert.deepEqual(raw.bases, [placed]);
  assert.deepEqual(raw.countries[0].wings, [{}, { name: "Cloud 2", role: "fighter" }]);
  assert.deepEqual(raw.countries[0].excluded, ["B"]);
  const { rule, wings } = plan(world);
  assert.equal(rule.superiority, 0);
  assert.equal(rule.capacity, 120);
  assert.deepEqual(wings.map(w => [w.ready, w.reach, w.role]), [[0, 400, "auto"], [0, 400, "fighter"]]);
  assert.equal(normalizeAirBases({ mode: "invalid" }), null);
  assert.deepEqual(normalizeBasing({ orders: [{ owner: player, wingId: "", baseId: "A" }],
    fields: [placed] }), { fields: [], orders: [] });
});

test("indexed and direct plans agree across city order, ownership, marker condition and deliberate exclusions", () => {
  const world = { ...scenario({ bases: [placed] }), markers: [{ ...marker, status: "damaged" }] };
  const expected = plan(world);
  const indexed = indexAirCities({ ...chart, cities: [...cities].reverse() })(player);
  assert.deepEqual(plan(world, { chart: indexed }), expected);
  assert.deepEqual(expected.bases.map(b => b.id), ["A", "marker:runway", "city:1,50", "city:3,50"]);
  assert.equal(expected.bases[1].available, 60);
  assert.deepEqual(expected.wings.map(w => w.id), [0, 1, 2, 3].map(i => "national-air|aland|" + i));
  assert.equal(expected.bases.reduce((n, b) => n + b.used, 0), 40);
  world.warSettings.airBases.mode = "auto";
  assert.deepEqual(plan(world).bases.map(b => b.id), ["city:1,50", "city:3,50"]);
  world.warSettings.airBases.countries = [{ country: player, mode: "placed", excluded: ["A", "marker:runway"] }];
  const empty = plan(world);
  assert.equal(empty.legacy, false);
  assert.equal(empty.bases.length, 0);
  assert.ok(empty.wings.every(w => !w.baseId && w.ready === 0));
  assert.equal(plan({}, { chart: null }).legacy, true);
});

test("controlled map wings use their own locations, while placement-only worlds enforce authored runways", () => {
  const world = { ...scenario(), units: [{ id: "u", ownerCode: player, type: "air", lng: 2, lat: 50,
    name: "Cloud", strength: 100 }] };
  assert.equal(plan(world).wings[0].baseId, "unit:u");
  world.warSettings.airBases = { mode: "placed", bases: [placed] };
  assert.equal(plan(world).wings[0].baseId, "A");
  const effective = plan(world, { wings: [{ id: "u", strength: 100, owner: player }] });
  assert.equal(effective.wings[0].ready, 1);
  assert.equal(effective.wings[0].aircraft, undefined);
  assert.equal(plan(scenario({}, 0)).wings.length, 0);
});

test("aircraft, aid and losses stay in one finite national pool with no double readiness penalty on preview", () => {
  const world = scenario({ countries: [{ country: player, wings: [{ readiness: 50 }, { role: "support" }] }] });
  world.airCampaign = { stocks: [{ owner: player, lost: 10, delivered: 11, aidLost: 2 }] };
  const before = structuredClone(world);
  const first = plan(world).wings;
  assert.deepEqual(first.map(w => [w.slot, w.aircraft, w.ready]), [[-1, 9, 9], [0, 15, 8], [1, 15, 15]]);
  assert.deepEqual(world, before);
  world.airCampaign.wings = first.map(w => ({ ...w, strength: 100 }));
  assert.deepEqual(plan(world).wings, first);
});

test("capacity is shared once, manual placements take precedence and losses follow captured sites", () => {
  const world = scenario({ mode: "placed", bases: [placed] });
  const first = plan(world);
  assert.equal(first.bases[0].available, 20);
  assert.equal(first.wings.reduce((n, w) => n + w.ready, 0), 20);
  const basing = damageAirBase(null, first.bases[0], 25);
  world.airCampaign = { basing: damageAirBase(basing, first.bases[0], 10) };
  assert.equal(basing.fields[0].condition, 25);
  assert.equal(plan(world).bases[0].available, 6);
  const occupied = { controllerOf: () => "Borduria" };
  assert.equal(plan(world, { chart: occupied }).bases.length, 0);
  const held = plan(world, { chart: occupied, player: "Borduria" }).bases[0];
  assert.equal(held.condition, 15);
  assert.equal(held.owner, "Borduria");
  assert.ok(send(world, "repair", { baseId: "A" }, { chart: occupied }).error);
});

test("works charge controlled land only and refuse invalid, duplicate, unaffordable or disabled requests", () => {
  const start = scenario({ mode: "placed", bases: [placed] });
  const site = { ...city, owner: "Borduria" };
  const built = issue(start, "build", site);
  assert.equal(start.warResources, undefined);
  assert.equal(built.warResources[0].value, 80);
  const field = plan(built).bases.find(b => b.source === "built");
  assert.equal(field.id, "built:3,50");
  assert.equal(field.owner, player);
  assert.ok(send(built, "build", site).error);
  assert.ok(send(start, "build", { ...site, lng: 7 }).error);
  assert.ok(send(start, "build", { ...site, lat: 30 }).error);
  assert.ok(send(start, "build", site, { chart: null }).error);
  assert.ok(send(start, "build", site, { enabled: false }).error);
  assert.ok(send(start, "build", site, { date: "1849-01-01" }).error);
  assert.ok(send({ ...start, warResources: [{ country: player, value: 3 }] }, "build", site).error);
  const repaired = issue(built, "repair", { baseId: "A" });
  assert.ok(send(repaired, "repair", { baseId: "A" }).error);
  const expanded = issue(repaired, "expand", { baseId: "A" });
  assert.equal(expanded.warResources[0].value, 65);
  assert.equal(plan(expanded).bases.find(b => b.id === "A").available, 100);
  assert.deepEqual(normalizeBasing(expanded.airCampaign.basing), expanded.airCampaign.basing);
});

test("manual basing and a patrol over water round-trip, fail closed after capture and release independently", () => {
  const world = scenario({ reach: 300 });
  const [a, b] = plan(world).wings;
  const target = { wingId: a.id, lng: 3, lat: 48, radius: 20 };
  const based = issue(world, "rebase", { wingId: a.id, baseId: "city:3,50" });
  assert.ok(send(based, "patrol", { ...target, radius: 100 }).error);
  assert.ok(send(based, "rebase", { wingId: "foreign", baseId: "city:3,50" }).error);
  const patrol = issue(based, "patrol", target);
  const next = plan(JSON.parse(JSON.stringify(patrol))).wings[0];
  assert.equal(next.baseId, "city:3,50");
  assert.deepEqual(next.patrol, { lng: 3, lat: 48, radius: 20 });
  assert.equal(next.manual, true);
  const captured = plan(patrol, { chart: { cities, controllerOf: lng => lng >= 3 ? "Borduria" : player } });
  assert.equal(captured.wings[0].ready, 0);
  assert.equal(captured.wings[0].blocked, true);
  const many = issue(patrol, "rebase", { wingId: b.id, baseId: "city:1,50" });
  const cleared = issue(many, "clear", { wingId: a.id });
  assert.deepEqual(cleared.airCampaign.basing.orders.map(o => o.wingId), [b.id]);
  assert.deepEqual(issue(cleared, "delegate").airCampaign.basing.orders, []);
});

test("national slots remain pinned as map units arrive and supply order changes", () => {
  const world = scenario({ countries: [{ country: player, wings: [{ name: "First" }, { name: "Second" }] }] });
  const units = [{ id: "local", arm: false, strength: 100 }, { id: "national-air|aland|1", arm: true, strength: 100 }];
  const first = plan(world, { wings: units });
  const reverse = plan(world, { wings: [...units].reverse() });
  assert.equal(first.wings[1].name, "Second");
  assert.deepEqual([...first.wings].reverse(), reverse.wings);
});

test("delegated geography resolves region ids through the same map used by home air", () => {
  const world = scenario();
  const landingMap = { cities, locate: lng => lng < 2 ? "A" : "B", holderOf: id => id === "A" ? player : "Borduria" };
  const indirect = { chart: { landingMap } };
  assert.deepEqual(plan(world, indirect).bases.map(b => b.id), ["city:1,50"]);
  assert.ok(send(world, "build", { lng: 1.5, lat: 52 }, indirect).world);
  assert.ok(send(world, "build", { lng: 2, lat: 52 }, indirect).error);
});

test("preview distinguishes peacetime inventory from abstract wartime arms, respecting stats and legacy losses", () => {
  const world = { countryStats: { [player]: { military: { air: 35 } } } };
  assert.deepEqual(plan(world).wings, []);
  assert.equal(plan(world, { designer: true }).wings.length, 3);
  world.wars = [{ status: "active", sideA: [player], sideB: ["Borduria"] }];
  assert.equal(plan(world).wings.length, 3);
  world.battlefields = [{ status: "active", sides: [[player], ["Borduria"]],
    brief: { carry: { motion: { arms: [[[0, 40]], [[]]] } } } }];
  assert.deepEqual(plan(world).wings.map(w => w.ready), [0, 1]);
  const start = { ...scenario({}, 135), countryStats: { [player]: { military: { air: 44 } } } };
  assert.deepEqual(plan(start).wings.map(w => w.aircraft), [34, 34, 34, 33]);
});

test("patrol centres may cover water and active war zones without violating neutral airspace", () => {
  const world = scenario();
  const wingId = plan(world).wings[0].id;
  const target = { wingId, lng: 5, lat: 50, radius: 25 };
  assert.ok(send(world, "patrol", target).error);
  world.wars = [{ status: "ceasefire", sideA: [player], sideB: ["Borduria"] }];
  assert.ok(send(world, "patrol", target).error);
  world.wars[0].status = "active";
  assert.ok(send(world, "patrol", target).world);
});
