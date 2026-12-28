/*! erafield | Sea control regressions. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { syntheticMap } from "../fronts/syntheticMap.js";
import { buildWorldGrid } from "../fronts/worldGrid.js";
import { runNaval } from "./engine.js";
import { dayPressure } from "./blockade.js";
import { seaSector, controlBalance, warRegions, blockadeControl } from "./seaControl.js";

const wars = [{ id: "bay", sideA: ["A", "B"], sideB: ["C"] },
  { id: "ended", sideA: ["A"], sideB: ["D"], status: "ended" }];
const ship = (ownerCode, strength, patch = {}) => ({ ownerCode, key: ownerCode.toLowerCase(), type: "naval",
  id: "f" + ownerCode, lng: 20, lat: 57, strength, ...patch });
const units = [ship("A", 32), ship("B", 24), ship("C", 44), ship("D", 88), ship("E", 12)];
const regions = (country, override = {}) => warRegions({ wars, warId: "bay", units, country, ...override });

test("sea colour matches air at both boundaries, including unreported activity", () => {
  assert.deepEqual([44, 45, 50, 55, 56].map(n => controlBalance(n, 100 - n).state),
    ["enemy", "contested", "contested", "contested", "friendly"]);
  assert.deepEqual(controlBalance(0, 0), { friendly: 0, enemy: 0, share: null, state: "unknown" });
});

test("viewpoint reverses, counts coalition fleets once, ignores neutral, pending and departed fleets", () => {
  const [ours] = regions(" a ");
  assert.equal(ours.state, "friendly");
  assert.equal(ours.fleets.length, 3);
  assert.equal(ours.share, .56);
  assert.equal(regions("C")[0].state, "enemy");
  assert.deepEqual(regions("D"), []);
  assert.deepEqual(regions("A", { warId: "ended" }), []);
  const [zone] = regions("B", { units: [ship("A", 40, { posture: "withdrawing" }),
    ship("A", 10, { status: "pending" }), ship("B", 15, { type: "army" }),
    ship("C", 8, { committedTo: "invasion" })] });
  assert.equal(zone.state, "unknown");
  assert.equal(zone.fleets.length, 2);
});

test("a recent naval action marks an empty region only for that war's participants", () => {
  const battle = { warId: "bay", lng: 22, lat: 56, sides: [["A"], ["C"]] };
  const blank = { units: [], battles: [battle, { ...battle, warId: "other", lng: 0 }] };
  assert.equal(regions("C", blank)[0].state, "unknown");
  assert.equal(regions("A", blank).length, 1);
  assert.deepEqual(regions("B", blank), []);
});

test("stable sector edges, aliases across world copies, invalid positions excluded", () => {
  assert.equal(seaSector(20, 57).id, seaSector(-340, 57).id);
  assert.notEqual(seaSector(24.99, 57).id, seaSector(25, 57).id);
  assert.equal(seaSector(179.99, 57).east, 180);
  assert.equal(seaSector(-179.99, 57).west, -180);
  assert.equal(seaSector(undefined, 57), null);
  assert.equal(seaSector(20, 91), null);
});

test("regional share caps only the part of a blockade within reach", () => {
  const control = blockadeControl(units[0], units, wars);
  assert.equal(control, regions("A")[0].share);
  const twoWars = [...wars, { id: "strait", sideA: ["A"], sideB: ["E"] }];
  assert.equal(blockadeControl(units[0], units, twoWars, "bay"), control);
  assert.equal(blockadeControl(units[0], units, twoWars, "strait"), 32 / (32 + 12));
  assert.equal(blockadeControl(units[0], [units[0], ship("C", 95, { lng: 9 })], wars), 1);
  const pressure = (weight, share) => dayPressure({ stations: [[20, 57], [10, 57]], km: (x, y, a) => Math.abs(x-a),
    reach: 1, blockaders: [{ ...units[0], weight, control: share }] });
  assert.deepEqual(pressure(200, control), { pressure: .28, covered: .5 });
  assert.deepEqual(pressure(200), { pressure: .5, covered: .5 });
  assert.deepEqual(pressure(2, control), pressure(2));
});

test("a distant enemy patrol in the same sector limits daily pressure without triggering combat", () => {
  const world = syntheticMap({ layout: Array(6).fill("AAA~~~~~~~~BBBNN"),
    legend: { A: "A", B: "C", N: "D", "~": null }, west: 13, north: 60, step: 1, key: "channel" });
  const grid = buildWorldGrid(world.regions, { step: .5 });
  const guard = ship("A", 100, { name: "Guard", lng: 23.5, lat: 57.25, posture: "blockade" });
  const rival = ship("C", 100, { name: "Patrol", lng: 16.25, lat: 54.25, posture: "patrol" });
  const simulate = list => runNaval({ fromDate: "1800-08-01", days: 1, seed: "channel", wars: wars.slice(0, 1),
    units: list, strengthOf: () => 13, grid, controllerOf: world.controllerOf,
    raised: ["A", "B", "C"].map(country => ({ country, date: "1800-07-01" })) });
  const free = simulate([guard]);
  const contested = simulate([guard, rival]);
  assert.equal(contested.battles.length, 0);
  assert.ok(free.blockades[0].pressure > contested.blockades[0].pressure);
  assert.equal(free.blockades[0].covered, contested.blockades[0].covered);
  assert.ok(contested.blockades[0].pressure <= .5);
});
