/*! erafield | Scenario military modifier drafts. AGPL-3.0-or-later (see LICENSE). */
import { MILITARY_EFFECT_LIMITS, normalizeMilitaryModifiers, applyMilitaryRatingEffects } from "../../runtime/militaryModifiers.js";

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
  if (!["quality", "technology", "land", "air", "sea", "readiness"].includes(key)
    || !Number.isInteger(change) || !change
    || Math.abs(change) > MILITARY_EFFECT_LIMITS[key]) return null;
  const base = military?.[key] ?? (key === "readiness" ? null : 50);
  return { base, current: applyMilitaryRatingEffects({ [key]: base }, { [key]: change })[key] };
}

function applicableEffects(entry) {
  const effects = {};
  for (const [field, raw] of Object.entries(entry.effects)) {
    const cap = MILITARY_EFFECT_LIMITS[field], value = Number(raw);
    if (!Object.hasOwn(MILITARY_EFFECT_LIMITS, field) || !Number.isInteger(value) || !value || Math.abs(value) > cap) return null;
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
  if (other.length + draft.rows.length > 512) return { error: "A scenario can have up to 512 military modifiers." };
  const names = new Set(), normalized = [];
  for (const item of draft.rows) {
    const name = item.name.trim().toLowerCase();
    if (!name || names.has(name)) return { error: "Give each modifier in this profile a distinct name." };
    names.add(name);
    const effects = applicableEffects(item);
    const durationDays = Number(item.durationDays);
    if (!effects) return { error: "Give every effect a non-zero whole number within its range." };
    if (item.durationDays === "" || !Number.isInteger(durationDays) || durationDays < 0 || durationDays > 36500) {
      return { error: "Set a whole number of days from 1 to 36,500, or use 0 for no expiry." };
    }
    const [valid] = normalizeMilitaryModifiers([{ ...item, effects, durationDays }]);
    if (!valid || valid.owner !== draft.owner) return { error: "Check the selected country's modifier." };
    normalized.push(valid);
  }
  const removed = new Set(draft.baseline.filter(old => !normalized.some(row => row.id === old.id)).map(row => row.id));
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
