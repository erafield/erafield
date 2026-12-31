/*! erafield | Country, ranking and scenario military integration. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { initializeMilitaryConditions } from "../../server/gameFeatures.js";
import { renamePolityInWorld } from "../../server/polityRename.js";
import { buildRanking } from "../Game/GameUI/countryRanking.js";
import { militaryOverview } from "./militaryOverview.js";
import { militaryEffects, withMilitaryModifier } from "./militaryModifiers.js";

const owner = "Aland";
const start = "1946-01-01", second = "1946-01-02", third = "1946-01-03";
function scenario() {
  const definition = { id: "officers", owner, name: "Corrupt Officers", remedy: "Audit promotions",
    effects: { quality: -15, readiness: -10 } };
  return {
    polityOverrides: { Aland: { name: owner } },
    countryStats: { Aland: { population: { total: 1000000 }, military: { readiness: 88, quality: 65, spending: 60, land: 75 } } },
    warSettings: {
      militaryModifiers: [definition, { id: "veterans", owner, name: "Veterans", effects: { quality: 10, attack: 8 }, durationDays: 2 }],
      groundEquipment: [{ owner, stock: { transport: 51 }, templates: { infantry: { transport: 2 } } }],
    },
  };
}
const view = (world, date = start, viewer = owner) => militaryOverview(world, owner, { viewer, date, round: 1 });
const rank = (world, date = start) => buildRanking({ world, date, metric: { key: "military" }, countries: [{ key: owner }] }).rows[0].value;
const startWorld = () => initializeMilitaryConditions(scenario(), { startDate: start });

test("fresh scenarios reset old changes while a save retains them and the underlying gains", () => {
  const original = startWorld();
  const baseline = structuredClone(original);
  const own = view(original);
  assert.equal(own.readiness, 78);
  assert.equal(own.profile.figures.quality, 60);
  assert.equal(own.baseline.quality, 65);
  assert.equal(own.forces.equipment.rows[0].initial, 51);
  assert.equal(own.modifiers[1].until, third);
  assert.equal(view(original, second).effects.attack, 8);
  assert.equal(view(original, third).effects.attack, undefined);
  assert.equal(view(original, third).profile.figures.quality, 50);
  assert.deepEqual(original, baseline);
  const trained = structuredClone(original);
  trained.countryStats.Aland.military.quality += 3;
  const removed = withMilitaryModifier(trained, { owner, op: "remove", date: second, id: "officers",
    ref: "reform-1", instance: own.modifiers[0].instance });
  const restored = JSON.parse(JSON.stringify(removed));
  assert.equal(view(restored, second).profile.figures.quality, 78);
  assert.equal(view(restored, third).profile.figures.quality, 68);
  assert.equal(view(restored, third).readiness, 88);
  const restarted = initializeMilitaryConditions(restored, { startDate: third });
  assert.equal(view(restarted, third).profile.figures.quality, 63);
  assert.equal(view(restarted, third).modifiers.length, 2);
  assert.equal(restored.militaryModifierChanges.length, 1);
});

test("base potential follows today's underlying ratings and keeps direct effects out of the score", () => {
  const w = startWorld();
  const base = () => rank({ ...w, warSettings: { ...w.warSettings, militaryModifiers: [] } });
  const first = view(w);
  assert.equal(Math.round(first.baselinePower * 10) / 10, base());
  assert.ok(first.profile.power < first.baselinePower);
  assert.equal(view(w, start, "Borduria").baselinePower, undefined);
  w.countryStats.Aland.military.quality += 10;
  const improved = view(w);
  assert.ok(improved.baselinePower > first.baselinePower);
  assert.equal(Math.round(improved.baselinePower * 10) / 10, base());
  w.warSettings.militaryModifiers = [{ id: "drill", owner, name: "Drill", durationDays: 2,
    effects: { readiness: 8, attack: 20, supplyUse: 10 } }];
  const active = view(w);
  assert.equal(active.readiness, 96);
  assert.equal(active.profile.power, active.baselinePower);
  assert.equal(rank(w), base());
  assert.equal(view(w, third).baselinePower, undefined);
  delete w.countryStats.Aland.military.spending;
  assert.equal(view(w).baselinePower, null);
  assert.equal(view(w).profile.power, null);
});

test("public rankings agree with the host without exposing reforms or trusting stale guest ratings", () => {
  const host = startWorld();
  const guest = { ...host, warSettings: { militaryModifiers: [], projectedMilitaryEffectsDate: start,
    projectedMilitaryEffects: { Aland: { quality: -5, readiness: -10 } } } };
  const foreign = view(guest, start, "Borduria");
  assert.equal(foreign.readiness, 78);
  assert.equal(foreign.forces, null);
  assert.equal(foreign.modifiers, undefined);
  assert.equal(foreign.profile.power, view(host).profile.power);
  assert.equal(rank(host), Math.round(foreign.profile.power * 10) / 10);
  assert.equal(rank(host), rank(guest));
  assert.notEqual(rank(guest, second), rank(guest));
  assert.equal(view(guest, second, "Borduria").readiness, 88);
  assert.deepEqual(militaryEffects(guest, owner, start), {});
  assert.doesNotMatch(JSON.stringify(view(host, start, "Borduria")), /Corrupt Officers|Audit promotions|Veterans/);
});

test("a country rename preserves removed conditions, project targets and equipment ownership", () => {
  const before = withMilitaryModifier(startWorld(), { owner, op: "remove", date: second, id: "officers", ref: "event-2" });
  before.projects = [{ ownerCode: owner, militaryReform: { id: "officers", owner } }];
  before.groundEquipment = { stocks: [{ owner }], losses: [{ owner }] };
  const to = "Republic of Aland";
  const { world: renamed } = renamePolityInWorld(before, owner, to);
  assert.equal(renamed.warSettings.militaryModifiers[0].owner, to);
  assert.equal(renamed.warSettings.groundEquipment[0].owner, to);
  assert.equal(renamed.groundEquipment.stocks[0].owner, to);
  assert.equal(renamed.groundEquipment.losses[0].owner, to);
  assert.equal(renamed.projects[0].militaryReform.owner, to);
  assert.equal(renamed.militaryModifierChanges[0].owner, to);
  assert.deepEqual(militaryEffects(renamed, to, second), { quality: 10, attack: 8 });
  assert.deepEqual(militaryEffects(renamed, owner, second), {});
});
