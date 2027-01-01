/*! erafield | Military modifier authoring. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { modifierRatingPreview, modifierDraft, modifierDraftDirty, modifierPatch, newModifier } from "./designerModifierDraft.js";
import { compactWarSettings, withWarSettings } from "./scenarioWarSettings.js";
import { scriptedSaveIssue } from "./scriptedEventAuthoring.js";

const mud = { ...newModifier("Alba"), id: "mud", name: "Spring mud", description: "Heavy rain", activation: "event",
  effects: { attack: -15, supplyUse: 10 }, durationDays: 30, remedy: "Repair the roads" };
const world = { warSettings: { militaryModifiers: [mud] },
  polityOverrides: { Alba: { name: "Alba", code: "Alba", status: "active", formerNames: ["Old Alba"] } } };
const change = { type: "military_modifier", polity: "Old Alba", modifierId: "mud", operation: "activate" };
const event = { date: "2026-01-15", text: "Rain", outcomes: [{ text: "Flood", impactRows: [change] }] };

test("modifier previews preserve the draft and use the same service and readiness floors as a campaign", () => {
  const profile = Object.freeze({ quality: 65, land: 3, air: 0, technology: 98, readiness: 0 });
  assert.deepEqual(modifierRatingPreview(profile, "quality", "-15"), { base: 65, current: 50 });
  assert.deepEqual(modifierRatingPreview(profile, "technology", 10), { base: 98, current: 100 });
  assert.deepEqual(modifierRatingPreview(profile, "land", -20), { base: 3, current: 1 });
  assert.deepEqual(modifierRatingPreview(profile, "air", 10), { base: 0, current: 0 });
  assert.deepEqual(modifierRatingPreview(profile, "readiness", 10), { base: 0, current: 10 });
  assert.deepEqual(modifierRatingPreview(null, "readiness", 10), { base: null, current: null });
  assert.deepEqual(modifierRatingPreview(null, "quality", -8), { base: 50, current: 42 });
  assert.equal(modifierRatingPreview(profile, "attack", 10), null);
  assert.deepEqual(modifierRatingPreview(profile, "quality", "10000"), { base: 65, current: 100 });
  for (const invalid of ["", Infinity, 0, -2.5]) assert.equal(modifierRatingPreview(profile, "quality", invalid), null);
});

test("a modifier can stand alone and survives changes to other war rules", () => {
  const clean = modifierDraft({}, "Alba");
  assert.equal(modifierDraftDirty(clean), false);
  assert.deepEqual(modifierPatch(clean, {}), {});
  const created = modifierPatch({ ...clean, rows: [{ ...mud, durationDays: "30", effects: { attack: "-15", supplyUse: "10" } }] }, {});
  const compact = compactWarSettings(created.warSettings);
  assert.deepEqual(compact.militaryModifiers, [mud]);
  assert.deepEqual(withWarSettings(compact, { menPerCounter: 2000 }).militaryModifiers, [mud]);
  const cleared = modifierPatch({ ...modifierDraft(world, "Alba"), rows: [] }, world);
  assert.equal(compactWarSettings(cleared.warSettings), null);
});

test("profile edits preserve other countries and reject stale edits to the same country", () => {
  const draft = { ...modifierDraft(world, "Alba"), rows: [{ ...mud, name: "Flood" }] };
  const sibling = { ...mud, owner: "Beta", id: "another" };
  const updated = { warSettings: { menPerCounter: 4200, militaryModifiers: [mud, sibling] } };
  const patch = modifierPatch(draft, updated);
  assert.equal(patch.warSettings.menPerCounter, 4200);
  assert.deepEqual(patch.warSettings.militaryModifiers, [sibling, draft.rows[0]]);
  assert.match(modifierPatch(draft, patch).error, /changed elsewhere/);
  assert.match(modifierPatch({ ...draft, rows: [{ ...mud, id: sibling.id }] }, updated).error, /duplicate/);
});

test("all twelve effects and long durations survive a large scenario draft and reopen", () => {
  const effects = { quality: 500, technology: -500, land: 400, sea: -600, air: 450, readiness: -700,
    attack: 10000, defence: -10000, speed: 10000, reinforcement: 200, supplyUse: -120, deliveries: 15000 };
  const draft = modifierDraft({}, "Latvia");
  const rows = Array.from({ length: 513 }, (_, i) => ({
    ...mud, owner: draft.owner, id: "training-" + i, name: "Training " + i, durationDays: "50000",
    effects: Object.fromEntries(Object.entries(effects).map(([k, v]) => [k, String(v)])),
  }));
  const patch = modifierPatch({ ...draft, rows }, {});
  const reopened = modifierDraft({ warSettings: compactWarSettings(patch.warSettings) }, draft.owner);
  assert.equal(reopened.rows.length, rows.length);
  assert.deepEqual(reopened.rows.at(-1).effects, effects);
  assert.equal(reopened.rows.at(-1).durationDays, 50000);
});

test("invalid effects, duration and duplicate names fail without silently clipping author input", () => {
  const draft = modifierDraft(world, "Alba");
  for (const effects of [{}, { attack: Number.MAX_SAFE_INTEGER + 1 }, { quality: "-Infinity" }, { quality: 0 }, { air: 2.5 }, { damage: 1 }]) {
    assert.match(modifierPatch({ ...draft, rows: [{ ...mud, effects }] }, world).error, /every effect/);
  }
  for (const durationDays of ["", -1, 0.6, Number.MAX_SAFE_INTEGER + 1]) {
    assert.match(modifierPatch({ ...draft, rows: [{ ...mud, durationDays }] }, world).error, /days/);
  }
  assert.match(modifierPatch({ ...draft, rows: [mud, { ...mud, id: "duplicate", name: " SPRING MUD " }] }, world).error, /distinct/);
});

test("scripted branches resolve aliases and protect referenced definitions", () => {
  const draft = { ...modifierDraft(world, "Alba"), rows: [] };
  assert.match(modifierPatch(draft, world, { worldDirection: { scriptedEvents: [event] } }).error, /scripted events/);
  assert.equal(scriptedSaveIssue([event], world), "");
  assert.match(scriptedSaveIssue([{ ...event, impactRows: [change] }], world), /only once/);
  for (const invalid of [{ operation: "delete" }, { polity: "Beta" }, { modifierId: "missing" }]) {
    assert.match(scriptedSaveIssue([{ ...event, impactRows: [{ ...change, ...invalid }] }], world), /saved military modifier/);
  }
});
