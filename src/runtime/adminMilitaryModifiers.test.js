/*! erafield | Campaign military modifier tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { previewMilitaryModifier } from "./adminMilitaryModifiers.js";
import {
  activeMilitaryModifiers, militaryEffects, normalizeMilitaryModifierChanges,
  unitSpeedCalendar, withMilitaryModifier,
} from "./militaryModifiers.js";
import { normalizeWarSettings } from "./warSettings.js";
import { PROJECT_BENEFIT_VERSION } from "./projectEngine.js";
import { availableMilitaryReforms, completeMilitaryReform, reviewedMilitaryReform } from "./militaryReform.js";

const owner = "Latvia", startDate = "2026-01-01", game = { startDate, gameDate: startDate };
const fuel = { id: "fuel", name: "Fuel shortage", owner, durationDays: 14, effects: { speed: -20 } };
const world = {
  polityOverrides: { Latvia: { name: owner } },
  countryStats: { Latvia: { population: { total: 1900000 }, military: { land: 60, sea: 20, readiness: 55, quality: 42, spending: 50 } } },
  warSettings: { mechanics: { military: true }, militaryModifiers: [fuel] },
};
const offensive = {
  kind: "modifier", op: "add", id: "offensive", name: "Baltic offensive", icon: "swords", durationDays: 30,
  description: "Test", remedy: "Negotiate", effects: { attack: 10000, speed: 50 },
};
const plan = (current, change, date = startDate) => previewMilitaryModifier(current, { ...game, gameDate: date }, owner, change);
const active = (current, date) => activeMilitaryModifiers(current, owner, date, startDate);
const remove = item => ({ kind: "modifier", op: "remove", id: item.id, instance: item.instance });

test("the Latvia preview combines the dated penalty with unrestricted land attack and speed", () => {
  const snapshot = structuredClone(world);
  const review = plan(world, offensive);
  assert.deepEqual(world, snapshot);
  assert.deepEqual(plan(snapshot, offensive), review);
  assert.equal(review.totals.at(-1).before, review.totals.at(-1).after);
  assert.deepEqual(review.totals.slice(0, -1).map(({ key, before, after }) => [key, before, after]),
    [["attack", "×1", "×101"], ["speed", "×0.8", "×1.3"]]);
  const changed = review.world;
  assert.deepEqual(militaryEffects(changed, owner, startDate), { attack: 10000, speed: 30 });
  assert.deepEqual(militaryEffects(changed, owner, "2026-01-15"), { attack: 10000, speed: 50 });
  assert.deepEqual(militaryEffects(changed, owner, "2026-01-31"), {});
  assert.deepEqual(militaryEffects(changed, "Estonia", startDate), {});
  assert.equal(availableMilitaryReforms(changed, owner, startDate, startDate)[0].id, offensive.id);
  assert.throws(() => plan(changed, offensive), /already exists/);
});

test("replacing a modifier preserves old turns, event targets and future scripted reactivation", () => {
  const first = plan(world, offensive).world;
  const before = active(first, startDate)[1];
  const [approval] = availableMilitaryReforms(first, owner, startDate, startDate);
  const edit = { ...offensive, op: "edit", instance: before.instance, effects: { defence: 17 }, durationDays: 0 };
  const date = "2026-01-10";
  const updated = plan(first, edit, date).world;
  const restored = {
    ...updated, warSettings: normalizeWarSettings(updated.warSettings),
    militaryModifierChanges: normalizeMilitaryModifierChanges(JSON.parse(JSON.stringify(updated.militaryModifierChanges))),
  };
  assert.deepEqual(active(restored, startDate)[1], before);
  const after = active(restored, date)[1];
  assert.deepEqual(after.effects, { defence: 17 });
  assert.equal(after.until, "");
  assert.notEqual(after.instance, before.instance);
  assert.throws(() => reviewedMilitaryReform(restored, owner, date, startDate, approval));
  assert.throws(() => plan(restored, remove(before), date), /changed or expired/);
  const removed = plan(restored, remove(after), date);
  assert.ok(removed.removing);
  assert.equal(active(removed.world, date).length, 1);
  assert.equal(active(removed.world, startDate).length, 2);
  const again = withMilitaryModifier(removed.world, { owner, id: after.id, ref: "story", date, op: "activate" });
  assert.deepEqual(active(again, date)[1].effects, offensive.effects);
});

test("edits to starting conditions split movement and upkeep on the actual revision dates", () => {
  const initial = { ...world, warSettings: { militaryModifiers: [{ ...fuel, effects: { quality: -5 } }] } };
  assert.equal(unitSpeedCalendar(initial, startDate), null);
  const edit = { ...remove(active(initial, startDate)[0]), op: "edit",
    icon: "warning", name: "Shortage", durationDays: 2, effects: { speed: -100, supplyUse: 20 } };
  const changed = plan(initial, edit, "2026-01-03").world;
  const calendar = unitSpeedCalendar(changed, startDate);
  assert.equal(calendar.movementDays(owner, "2026-01-06", 5), 3);
  assert.equal(calendar.journeyDays(owner, startDate, 3, 1), 5);
  assert.deepEqual(calendar.upkeepPeriods(owner, startDate, 5).map(row => [row.days, row.effects.supplyUse ?? 0]),
    [[1, 0], [2, 20], [2, 0]]);
  assert.deepEqual(calendar.effects(owner, startDate), { quality: -5 });
  assert.deepEqual(calendar.effects(owner, "2026-01-05"), {});
});

test("ratings report effective values without writing over the baseline", () => {
  const review = plan(world, { ...offensive, effects: { land: 10000, readiness: -80 } });
  assert.deepEqual(review.totals.map(({ key, before, after }) => [key, before, after]).slice(0, 2),
    [["land", "60", "100"], ["readiness", "55", "0"]]);
  assert.equal(review.world.countryStats, world.countryStats);
});

test("reject malformed effects, expired, foreign and stale edits", () => {
  for (const bad of [{ attack: 0 }, {}, { attack: 1.1 }, { tank: 20 }, { speed: Infinity }, { attack: "10" }]) {
    assert.throws(() => plan(world, { ...offensive, effects: bad }));
  }
  for (const bad of [{ durationDays: -1 }, { durationDays: Number.MAX_SAFE_INTEGER }, { icon: "unknown" }, { name: "" }]) {
    assert.throws(() => plan(world, { ...offensive, ...bad }));
  }
  const action = remove(active(world, startDate)[0]);
  assert.throws(() => plan(world, action, "2026-01-15"));
  assert.throws(() => previewMilitaryModifier(world, game, "Estonia", action));
  assert.throws(() => plan(plan(world, action).world, action));
});

test("approved removal projects stay bound to the exact condition through same-day edits", () => {
  const beginning = plan(world, offensive).world;
  const [approval] = availableMilitaryReforms(beginning, owner, startDate, startDate);
  const project = {
    id: "lat-reform", status: "active", ownerCode: owner, militaryReform: approval,
    plan: { plannedAt: startDate, benefitVersion: PROJECT_BENEFIT_VERSION },
  };
  const underway = { ...beginning, projects: [project] };
  const change = { ...offensive, instance: approval.instance, op: "edit", effects: { defence: 12 } };
  const edited = plan(underway, change);
  assert.match(edited.description, /project/);
  const date = "2026-01-03";
  const complete = { ...project, status: "complete", progress: 100, completedAt: date };
  const outcome = { owner, type: "complete", projectId: project.id, date };
  assert.notEqual(completeMilitaryReform(underway, complete, outcome, owner), underway);
  assert.equal(completeMilitaryReform(edited.world, complete, outcome, owner), edited.world);
  assert.equal(militaryEffects(edited.world, owner, date).defence, 12);
});

test("revisions are restricted to World Tools activations of the same country and condition", () => {
  const valid = { owner, id: fuel.id, date: startDate, ref: "tools:1", op: "activate", revision: fuel };
  for (const patch of [
    { owner: "Estonia" }, { id: "different" }, { ref: "scripted:one" }, { op: "remove" },
    { revision: { ...fuel, effects: { speed: Infinity } } },
  ]) assert.deepEqual(normalizeMilitaryModifierChanges([{ ...valid, ...patch }]), []);
  assert.equal(normalizeMilitaryModifierChanges([valid])[0].revision.effects.speed, -20);
});
