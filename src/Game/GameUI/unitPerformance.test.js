/*! erafield | Unit library projections. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { divisionRatings, formationPlan } from "../../runtime/fronts/recruitment.js";
import { ARMS } from "../../runtime/fronts/divisionDesigns.js";
import { normalizeUnitTypes } from "../../runtime/unitTypes.js";
import { unitPerformance } from "./unitPerformance.js";

const date = "2026-01-01";
const variant = base => normalizeUnitTypes([{ id: "guard", name: "Guard", base, attack: 1.5, toughness: 2, speed: 1.25 }])[0];

test("all land classes match a standard line division in the Division Designer", () => {
  for (const base of ARMS) {
    const type = variant(base);
    const plan = formationPlan({ base, specialty: "line", support: "none", kit: "standard" });
    const ordinary = unitPerformance({ base }, date);
    assert.equal(ordinary.attack, plan.attackRating);
    assert.equal(ordinary.defence, plan.defenceRating);
    assert.equal(ordinary.days, plan.days);
    assert.equal(ordinary.reserve, plan.reserve);
    const edited = unitPerformance(type, date);
    assert.equal(edited.attack, Math.round(plan.attackRating * 1.5));
    assert.equal(edited.defence, plan.defenceRating * 2);
    assert.equal(edited.advance, ordinary.advance * 1.25);
    assert.equal(edited.travel, ordinary.travel * 1.25);
  }
  assert.equal(unitPerformance(variant("garrison"), date).travel, 0);
});

test("kit, role and support stay specific to a division design", () => {
  const type = variant("armor");
  const draft = { base: type.base, specialty: "breakthrough", support: "recon", kit: "reinforced", unitType: type.id };
  const rating = divisionRatings(draft, [type]);
  const ordinary = unitPerformance(type, date);
  assert.equal(rating.attack, Math.round(formationPlan(draft).attackRating * type.attack));
  assert.equal(rating.speed, type.speed);
  assert.ok(rating.attack > ordinary.attack);
  assert.ok(rating.plan.days > ordinary.days);
});

test("map order pace, fleet and wing reach use the scenario date and its explicit era", () => {
  const old = { era: 0 };
  assert.equal(unitPerformance({ base: "armor" }, "1800-01-01").advance, 35);
  assert.equal(unitPerformance({ base: "armor" }, date, old).advance, 30);
  assert.deepEqual(unitPerformance({ base: "naval" }, date), { travel: 750, patrol: 250, reach: 900, fitting: 10 });
  assert.deepEqual(unitPerformance(variant("naval"), date, old), { travel: 162.5, patrol: 250, reach: 150, fitting: 10 });
  assert.deepEqual(unitPerformance({ base: "air" }, date), { travel: 5000, patrol: 300, reach: 900 });
  assert.equal(unitPerformance({ base: "air" }, date, old).reach, 0);
  assert.deepEqual(unitPerformance(variant("air"), date, old), { travel: 875, patrol: 300, reach: 500 });
});
