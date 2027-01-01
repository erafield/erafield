/*! erafield | Scenario military modifier drafts. AGPL-3.0-or-later (see LICENSE). */
import { MILITARY_EFFECTS, MILITARY_RATINGS, normalizeMilitaryModifiers, applyMilitaryRatingEffects } from "../../runtime/militaryModifiers.js";

const rows = value => Array.isArray(value) ? value : [];
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

export const modifierDraft = (world, owner) => {
  const baseline = normalizeMilitaryModifiers(world?.warSettings?.militaryModifiers).filter(row => row.owner === owner);
  return { owner, baseline, rows: baseline };
};

export const modifierDraftDirty = draft => !same(draft.baseline, draft.rows);

export const newModifier = owner => ({
  id: "modifier-" + crypto.randomUUID(), owner, name: "", icon: "shield", description: "",
  activation: "start", durationDays: 0, remedy: "", effects: { quality: -5 },
});

// Preview only this modifier against the editable profile. In play other
// modifiers may stack, the base can improve, or the branch might disappear.
export function modifierRatingPreview(military, key, value) {
  const change = Number(value);
  if (!MILITARY_RATINGS.includes(key) || !Number.isSafeInteger(change) || !change) return null;
  const base = military?.[key] ?? (key === "readiness" ? null : 50);
  return { base, current: applyMilitaryRatingEffects({ [key]: base }, { [key]: change })[key] };
}

function applicableEffects(entry) {
  const effects = {};
  for (const [field, raw] of Object.entries(entry.effects)) {
    const value = Number(raw);
    if (!MILITARY_EFFECTS.includes(field) || !Number.isSafeInteger(value) || !value) return null;
    effects[field] = value;
  }
  return Object.keys(effects).length ? effects : null;
}

function usedByEvent(events, ids) {
  return rows(events).some(event => [event, ...rows(event?.outcomes)].some(branch =>
    rows(branch?.impactRows).some(row => row?.type === "military_modifier" && ids.has(row.modifierId))));
}

// Scoped profile saves must never erase another country's changes, pending
// rules or unrelated fields. Resolve linked events by stable ID on both sides.
export function modifierPatch(draft, world, features) {
  if (!modifierDraftDirty(draft)) return {};
  const rules = world?.warSettings ?? {};
  const all = rows(rules.militaryModifiers);
  const current = modifierDraft(world, draft.owner);
  if (!same(current.baseline, draft.baseline)) return { error: "Military modifiers changed elsewhere. Reopen this profile." };
  const other = all.filter(item => item?.owner !== draft.owner);
  const names = new Set(), normalized = [];
  for (const item of draft.rows) {
    const name = item.name.trim().toLowerCase();
    if (!name || names.has(name)) return { error: "Give each modifier in this profile a distinct name." };
    names.add(name);
    const effects = applicableEffects(item);
    const durationDays = Number(item.durationDays);
    if (!effects) return { error: "Give every effect a non-zero whole number." };
    if (item.durationDays === "" || !Number.isSafeInteger(durationDays) || durationDays < 0) {
      return { error: "Enter a whole number of days. Use 0 for no expiry." };
    }
    const [valid] = normalizeMilitaryModifiers([{ ...item, effects, durationDays }]);
    if (!valid || valid.owner !== draft.owner) return { error: "Check the selected country's modifier." };
    normalized.push(valid);
  }
  const ids = new Set(normalized.map(row => row.id));
  const removed = new Set(draft.baseline.filter(old => !ids.has(old.id)).map(row => row.id));
  if (removed.size && usedByEvent(features?.worldDirection?.scriptedEvents, removed)) {
    return { error: "Remove this modifier from its scripted events and save them first." };
  }
  const militaryModifiers = [...other, ...normalized];
  if (normalizeMilitaryModifiers(militaryModifiers).length !== militaryModifiers.length) {
    return { error: "A modifier is invalid or has a duplicate identifier. Reopen the profile." };
  }
  const warSettings = { ...rules, militaryModifiers };
  if (!militaryModifiers.length) delete warSettings.militaryModifiers;
  return { warSettings };
}
