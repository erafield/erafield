/*! erafield | Naval invasion planning. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { runFronts } from "./engine.js";
import { frontInput, syntheticMap } from "./syntheticMap.js";
import { battlefieldOn } from "./testKit.js";
import { applyWarRoomOp, cleanWarRoomOp } from "./warRoomOps.js";
import { buildWorldGrid } from "./worldGrid.js";
import { landingPorts, previewLanding } from "./landingPlan.js";
import { normalizeTransports } from "./transports.js";

const owner = "Aland";
const date = "2024-03-01";
const port = { name: "Westport", lng: 21.995, lat: 50.6 };
const target = [26.005, 50.6];
const units = [{ type: "naval", status: "idle", id: "n1", name: "Home fleet", strength: 100,
  ownerCode: owner, lng: 22.4, lat: 50.7 }];
const world = syntheticMap({
  layout: ["AAAABBBB","AAAABBBB","AA~~~~BB","AA~~~~BB","AA~~~~BN"],
  legend: { A: owner, B: "Borduria", N: "Neutralia", "~": null }, west: 20, north: 55, step: 1,
  cities: [port, { name: "Inland", lng: 21, lat: 51 }], key: "chosen-port"
});
const arenas = new Map();
const row = (lng, n) => Array.from({ length: n }, (_, i) => ({ lng, lat: 53.1 + (i + 0.5) * 1.8 / n }));
const run = extra => runFronts(frontInput(world, { units, arenas, ...extra }));
const battlefields = run({ days: 0, battlefields: [battlefieldOn(world, { troops: [row(23.9, 30), row(24.1, 12)], pool: [300, 300] })] }).battlefields;
const op = { op: "transport", medium: "sea", invasion: true, battlefield: battlefields[0].name, troops: [0, 1, 2, 3],
  from: [port.lng, port.lat], port: port.name, to: target, name: "Borduria" };
const wars = frontInput(world).wars;
const ordered = applyWarRoomOp(battlefields, cleanWarRoomOp(op, { local: true }), { player: owner, date, wars });
const transports = normalizeTransports(ordered.transports);

test("explicit invasion previews and sails from the selected port with the selected divisions", () => {
  const map = { grid: buildWorldGrid(world.regions), holderOf: world.controllerOf, cities: world.map.cities };
  assert.deepEqual(landingPorts(map, owner), [port]);
  const preview = previewLanding(map, { owner, units, from: port, target, year: 2024, hostile: name => name === "Borduria" });
  assert.equal(preview.error, undefined);
  assert.equal(preview.fleet.id, units[0].id);
  assert.equal(ordered.error, undefined);
  assert.equal(transports[0].invasion, true);
  assert.deepEqual(transports[0].embark.troops, op.troops);
  const result = run({ battlefields, transports, days: 3 });
  assert.deepEqual(result.voyages.map(v => v.k), ["sailed", "landed"], JSON.stringify(result.voyages));
  assert.deepEqual(result.transports[0].from, port);
  assert.deepEqual(result.transports[0].way, preview.way);
  assert.equal(result.transports[0].load.length, 4);
  assert.deepEqual(result.joins, []);
});

test("restricted orders cannot silently become ordinary transports or substitute a neutral coast, fleet, war or port", () => {
  assert.equal(cleanWarRoomOp(op), null);
  assert.equal(cleanWarRoomOp({ ...op, from: [0, NaN] }, { local: true }), null);
  assert.ok(applyWarRoomOp(battlefields, op, { player: owner, date, wars: [] }).error);
  assert.ok(applyWarRoomOp(battlefields, op, { player: owner, date, wars, transports }).error);
  for (const [changes, cover, why] of [
    [{}, [], "no-navy"],
    [{}, [{ ...units[0], posture: "withdrawing" }], "no-navy"],
    [{ warId: "stale" }, units, "no-war"],
    [{ from: { ...port, name: "Wrong city" } }, units, "no-origin"],
    [{ to: { lng: 27.1, lat: 50.005 } }, units, "no-shore"],
    [{ to: { lng: 26.6, lat: 51 } }, units, "no-shore"]
  ]) {
    const result = run({ battlefields, units: cover, transports: [{ ...transports[0], ...changes }], days: 1 });
    assert.equal(result.transports[0].note, why);
    assert.deepEqual(result.joins, []);
    assert.deepEqual(result.voyages.map(v => v.k), ["refused"]);
  }
});

test("trained division identity and specialty survive a crossing, including convoy serialization", () => {
  const fronts = structuredClone(battlefields);
  const division = { name: "Bay Guards", base: "infantry", specialty: "breakthrough", support: "engineers", raised: "2023-01-01" };
  fronts[0].brief.carry.recruits = [[division], []];
  const result = run({ battlefields: fronts, transports, days: 1 });
  const [ship] = normalizeTransports(result.transports);
  assert.deepEqual(ship.marines[0].recruit, division);
  assert.equal(ship.marines.length, 4);
  const recruits = result.battlefields[0].brief.carry.recruits[0];
  assert.deepEqual(recruits.slice(-4)[0], division);
});
