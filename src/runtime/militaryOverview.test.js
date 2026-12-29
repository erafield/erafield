/*! erafield | Country military overview regressions. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { encodeTroops } from "./fronts/codec.js";
import { militaryPower } from "./militaryPower.js";
import { militaryOverview, publicMilitaryWorld } from "./militaryOverview.js";

const date = "2026-01-01";
const country = "Ukraine";
const self = { date, viewer: country };
const own = (world, day = date) => militaryOverview(world, country, { date: day, viewer: country }).forces;
const unit = (id, fields = {}) => ({
  id, ownerCode: country, type: "infantry", strength: 100, lat: 50, lng: 30,
  source: "scenario", personnel: 200, ...fields,
});
const sheet = {
  population: { total: 1000000 },
  military: { readiness: 0, spending: 60, land: 75, menPerCounter: 1000, manpowerShare: 20 },
};
const world = () => ({ countryStats: { Ukraine: sheet }, units: [], battlefields: [], nationalRosters: [] });
const front = (troops, fields = {}) => ({
  status: "active", name: "East", asOf: date,
  frame: { lng0: 30, lat0: 50, cols: 4, rows: 4, km: 10, cell: 0.1 },
  sides: [[country, "Poland"], ["Russia"]], troops: [encodeTroops(troops), ""], ...fields,
});

test("public potential and rankings disclose no private supply, reserves or movements", () => {
  const full = world();
  const depleted = { ...full, warResources: [{ country, value: 0 }], units: [unit("quiet")] };
  const saved = structuredClone(depleted);
  const external = militaryOverview(depleted, country, { date, viewer: "Poland" });
  assert.deepEqual(external, militaryOverview(full, country));
  assert.equal(external.forces, null);
  assert.equal(external.profile.refill, null);
  assert.equal(external.readiness, 0);
  for (const key of ["own", "figures", "factors"]) assert.ok(!("resources" in external.profile[key]));
  const internal = militaryOverview(depleted, country, self);
  assert.equal(internal.profile.figures.resources, 0);
  assert.equal(internal.profile.power, external.profile.power);
  assert.ok(internal.profile.power > militaryPower(depleted, country));
  assert.equal(internal.profile.power, militaryPower(publicMilitaryWorld(depleted), country));
  assert.deepEqual(internal, militaryOverview(depleted, country, { date, omniscient: true }));
  assert.deepEqual(depleted, saved);
});

test("canonical keys survive a renamed state and an ambiguous alias cannot grant access", () => {
  const w = { ...world(), polityOverrides: {
    Ukraine: { name: "New Ukraine", aliases: ["Shared"] }, Poland: { aliases: ["Shared"] },
  }, units: [unit("real")] };
  const renamed = militaryOverview(w, "New Ukraine", self);
  assert.equal(renamed.country, country);
  assert.equal(renamed.forces.formations, 1);
  assert.equal(militaryOverview(w, country, { date, viewer: "Shared" }).forces, null);
  assert.equal(militaryOverview(w, country, { date, omniscient: "false" }).forces, null);
});

test("a counter replaces the map marker, including its losses, death and foreign sender", () => {
  const w = world();
  w.units = [unit("wounded"), unit("lost"), unit("loan", { ownerCode: "Poland" }),
    unit("unassigned", { strength: 50 }), unit("committed", { committedTo: "East" }),
    unit("pending", { status: "pending" }), unit("defeated", { status: "defeated" }), unit("covert", { covert: true })];
  const live = front([
    { strength: 100 / 3, named: true }, { strength: 0, named: true }, { strength: 100, named: true },
    { strength: 100, owner: 1 }, { strength: 100 },
  ], { named: [
    { s: 0, i: 0, unitId: "wounded", personnel: 300 }, { s: 0, i: 1, unitId: "lost" },
    { s: 0, i: 2, unitId: "loan", sender: "Poland", personnel: 450 },
  ] });
  w.battlefields = [live, { ...live, name: "Old", status: "closed" }];
  const forces = own(w);
  assert.equal(forces.formations, 3);
  assert.equal(forces.mapFormations, 1);
  assert.equal(forces.personnel, 1200);
  const poland = militaryOverview(w, "Poland", { date, viewer: "Poland" }).forces;
  assert.equal(poland.formations, 2);
  assert.equal(poland.mapFormations, 0);
  assert.equal(poland.personnel, 450 + 10000);
});

test("standing slots stay separate from paid formations and reserve charges each once", () => {
  const w = world();
  const readyOn = "2026-01-08";
  w.nationalRosters = [{ country, key: "army", count: 6, ready: 3, used: 1, personnel: 200, readyOn }];
  w.units = [unit("called"), unit("raising", { frontService: { kind: "recruit", personnel: 300, readyOn } })];
  const recruit = { base: "infantry", specialty: "line", support: "none", raised: date };
  w.battlefields = [front([{ strength: 100 }], { status: "standing", brief: { carry: { recruits: [[recruit], []] } } })];
  const today = own(w);
  assert.equal(today.standingRemaining, 5);
  assert.equal(today.standingReady, 2);
  assert.equal(today.trainingFormations, 2);
  assert.equal(today.readyFormations, 1);
  assert.equal(today.personnel, 1500);
  assert.equal(today.reserveMen, 200000 - 1000 - 1500);
  const later = own(w, readyOn);
  assert.equal(later.readyFormations, 3);
  assert.equal(later.standingReady, 5);
  assert.equal(later.reserveMen, today.reserveMen);
});

test("air inventory respects dated ceilings, losses and deliveries, fleets exclude pending and sunk", () => {
  const w = world();
  w.warSettings = { capabilities: [{ country, year: 2026, aircraft: 30 }, { country, year: 2027, aircraft: 50 }] };
  w.airCampaign = { stocks: [{ owner: country, lost: 11, delivered: 8, aidLost: 2 }] };
  w.units = [unit("fleet", { type: "naval", committedTo: "East" }), unit("sunk", { type: "naval", sunk: true }),
    unit("pending", { type: "naval", pending: true }), unit("wing", { type: "air", aircraft: 80 })];
  const current = own(w);
  assert.equal(current.fleets, 1);
  assert.equal(current.aircraft, 25);
  assert.equal(current.formations, 0);
  assert.equal(own(w, "2027-01-01").aircraft, 45);
  assert.equal(own(w, "2025-01-01").aircraft, null);
});

test("ground stocks distinguish issued, spare and written-off equipment as of the selected date", () => {
  const row = {
    owner: country, kind: "armour", initial: 50, stock: 0, serviceable: 40, required: 50, damaged: 0,
    destroyed: 10, captured: 0, received: 0, repaired: 0, returned: 0, issued: 40, exposure: 0, seizure: 0, repairShare: 0,
  };
  const w = { ...world(), groundEquipment: { asOf: date, stocks: [row, { ...row, owner: "Poland" }] } };
  assert.deepEqual(own(w).equipment, { stage: "issued", date, rows: [
    { kind: "armour", stock: 0, serviceable: 40, required: 50, damaged: 0, destroyed: 10 },
  ] });
  assert.equal(own(w, "2025-12-31").equipment, null);
  assert.equal(own({ ...w, battlefields: [{ replay: { until: 1, n: 2 } }] }).equipment, null);
  assert.equal(own({ ...w, groundEquipment: { asOf: date, stocks: [{ ...row, stock: 99 }] } }).equipment, null);
});

test("missing records, unknown personnel and invalid dates are not fabricated zeros", () => {
  const missing = militaryOverview({}, country, self);
  for (const value of Object.values(missing.forces)) assert.equal(value, null);
  assert.equal(missing.readiness, null);
  assert.equal(missing.profile.power, null);
  const empty = own(world());
  assert.equal(empty.formations, 0);
  assert.equal(empty.personnel, 0);
  assert.equal(empty.standingReady, 0);
  const unknown = own({ ...world(), units: [unit("map", { source: "ai" })] }, "");
  assert.equal(unknown.formations, 1);
  assert.equal(unknown.personnel, null);
  assert.equal(unknown.reserveMen, null);
  assert.equal(unknown.readyFormations, null);
});

test("legacy display-name sheets feed stable-key ratings and give way to a canonical sheet", () => {
  const name = "Russian Federation";
  const w = { ...world(), polityOverrides: { RUS: { name } }, countryStats: { [name]: sheet },
    units: [unit("home", { ownerCode: name })] };
  const display = militaryOverview(w, name, { date, viewer: "RUS" });
  assert.equal(display.country, "RUS");
  assert.equal(display.profile.power, militaryPower(w, name));
  assert.equal(display.profile.power, militaryPower(publicMilitaryWorld(w), "RUS"));
  assert.equal(display.forces.formations, 1);
  assert.equal(display.forces.reserveMen, 199800);
  assert.equal(display.readiness, 0);
  assert.ok(!Object.hasOwn(w.countryStats, "RUS"));
  w.countryStats.RUS = { ...sheet, population: { total: 2000000 } };
  assert.equal(militaryOverview(w, name).profile.power, 2 * display.profile.power);
});
