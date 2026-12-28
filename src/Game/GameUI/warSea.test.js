/*! erafield - the player's naval reports and refit dates. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { addGameDays } from "../../runtime/gameDates.js";
import { withTurnBlockades } from "../../runtime/naval/blockade.js";
import { REFIT_DAYS, runNaval } from "../../runtime/naval/engine.js";
import { fleetsOf } from "../../runtime/naval/fleetOps.js";
import { withTurnSeaBattles } from "../../runtime/naval/record.js";
import { fleetRefits, seaReports } from "./warSea.js";

const date = "1914-08-31";
const country = "Albion";
const hull = (id, name, ownerCode, lng, lat, strength) => ({
  id, name, ownerCode, type: "naval", lng, lat, strength, posture: "patrol",
});
const units = [hull("u1", "Grand Fleet", country, 2, 56, 100), hull("u2", "High Seas Fleet", "Teutonia", 6, 55, 50)];
const engagement = {
  id: "action", date, place: "off the cape", lng: 4, lat: 55, winner: 1,
  sides: [[country, "Ally"], ["Teutonia"]],
  fleets: [
    [{ owner: country, name: "First Fleet", before: 30, after: 0, sunk: true },
      { owner: "Ally", name: "Other Fleet", before: 80, after: 40 }],
    [{ owner: "Teutonia", name: "First Fleet", before: 75, after: 68 }],
  ],
};

test("engine battle reaches both participants with their own strength changes and opposite outcomes", () => {
  const sea = runNaval({
    fromDate: "1914-08-01", days: 30, seed: "a seed", strengthOf: () => 13,
    wars: [{ id: "war", status: "active", sideA: [country], sideB: ["Teutonia"] }],
    units: [{ ...units[0], posture: "blockade" }, units[1]],
  });
  const battles = withTurnSeaBattles([], sea.battles, 8);
  assert.equal(battles.length, 1);
  const [ours] = seaReports({ battles, country, date });
  const [theirs] = seaReports({ battles, country: "Teutonia", date });
  assert.equal(ours.result, "won");
  assert.deepEqual(ours.battle, battles[0]);
  assert.deepEqual(theirs.battle, battles[0]);
  assert.deepEqual(ours.opponents, ["Teutonia"]);
  assert.deepEqual(theirs.opponents, [country]);
  assert.equal(theirs.result, "lost");
  assert.deepEqual(ours.fleets, battles[0].fleets[0]);
  assert.deepEqual(theirs.fleets, battles[0].fleets[1]);
  assert.equal(theirs.fleets[0].broke, true);
  assert.ok(ours.fleets[0].after < ours.fleets[0].before);
  assert.deepEqual(seaReports({ battles: withTurnSeaBattles(battles, [], 10), date, country }), []);
});

test("reports survive a total loss without guessing from current fleet names or exposing allies", () => {
  const battles = [engagement, { ...engagement, id: "earlier", date: "1914-08-30", winner: -1 }];
  const result = seaReports({ country: " ALBION ", date, battles });
  assert.deepEqual(result.map(r => [r.id, r.result]), [["action", "lost"], ["earlier", "draw"]]);
  assert.deepEqual(result[0].fleets, [engagement.fleets[0][0]]);
  assert.deepEqual([result[0].lng, result[0].lat], [4, 55]);
  for (const viewer of ["", "Bystander", undefined]) {
    assert.deepEqual(seaReports({ country: viewer, date, battles }), []);
  }
  assert.deepEqual(seaReports({ country, date, battles: [
    { ...engagement, date: "1914-09-01" }, { ...engagement, date: "" }, { ...engagement, lat: -91 },
    { ...engagement, sides: [["Ally"], ["Teutonia"]] }, { ...engagement, sides: [[country], [country]] },
    { ...engagement, fleets: [[engagement.fleets[0][1]], engagement.fleets[1]] },
  ] }), []);
});

test("only recorded blockades affecting this country appear, with total pressure and duration", () => {
  const blockades = withTurnBlockades([], [
    { country: "Teutonia", by: ["Ally", country], days: 3, pressure: .357 },
    { country, by: ["Teutonia"], days: 2, pressure: .18 },
    { country: "Far shore", by: ["Bystander"], days: 1, pressure: .42 },
  ], date);
  assert.deepEqual(seaReports({ country, date, blockades }), [
    { kind: "blockade", country: "Teutonia", home: false, cut: 36, days: 3 },
    { kind: "blockade", country, home: true, cut: 18, days: 2 },
  ]);
  assert.deepEqual(seaReports({ country, date, blockades: withTurnBlockades(blockades, [], date) }), []);
});

test("only an unexpired matching refit clock follows the hull, even across a rename", () => {
  const fleets = fleetsOf({ units }, country);
  const refits = [{ id: "u1", owner: country, date, broke: true }];
  const ready = addGameDays(date, REFIT_DAYS);
  assert.deepEqual(fleetRefits({ fleets: [{ ...fleets[0], name: "New name" }], refits, date, country }),
    new Map([["u1", ready]]));
  assert.equal(fleetRefits({ fleets, country, refits, date: addGameDays(ready, -1) }).get("u1"), ready);
  for (const change of [
    { date: ready }, { date: addGameDays(date, -1) }, { date: "" }, { refits: undefined },
    { fleets: [] }, { fleets: [{ ...fleets[0], id: "u3" }] }, { refits: [{ ...refits[0], owner: "Teutonia" }] },
  ]) {
    assert.equal(fleetRefits({ fleets, refits, date, country, ...change }).size, 0);
  }
});
