/*! erafield | Dated military modifiers. AGPL-3.0-or-later (see LICENSE). */
import { addGameDays, compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";

export const MILITARY_EFFECT_LIMITS = Object.freeze({
  quality: 30, technology: 30, land: 30, sea: 30, air: 30, readiness: 30,
  attack: 50, defence: 50, reinforcement: 75, supplyUse: 75, deliveries: 75,
});
const icons = ["shield", "star", "swords", "supply", "warning", "medal"];
const text = (value, limit) => typeof value === "string" && value.trim().length <= limit ? value.trim() : "";
const slug = id => typeof id === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id);
const validDate = date => typeof date === "string" && date.trim() === date && isCanonicalGameDate(date);
const MAX_CHANGES = 8192;
const rows = value => Array.isArray(value) ? value : [];
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

export const groundDeliveryAmount = (amount, effects) => Math.round(amount * (1 + (effects?.deliveries ?? 0) / 100));
export const divisionUpkeep = (monthly, effects) => monthly * (1 + (effects?.supplyUse ?? 0) / 100);

export function normalizeMilitaryModifiers(value) {
  const result = [], seen = new Set();
  for (const raw of rows(value).slice(0, 512)) {
    const id = raw?.id, owner = text(raw?.owner, 160), name = text(raw?.name, 80);
    const activation = raw?.activation ?? "start", durationDays = raw?.durationDays ?? 0;
    if (!slug(id) || seen.has(id) || !owner || !name || !["start", "event"].includes(activation)
        || !Number.isInteger(durationDays) || durationDays < 0 || durationDays > 36500) continue;
    const effects = {};
    for (const [key, cap] of Object.entries(MILITARY_EFFECT_LIMITS)) {
      const n = raw.effects?.[key];
      if (Number.isInteger(n) && n && Math.abs(n) <= cap) effects[key] = n;
    }
    if (!Object.keys(effects).length) continue;
    seen.add(id);
    result.push({ id, owner, name, activation, durationDays, effects,
      description: text(raw.description, 500), remedy: text(raw.remedy, 500),
      icon: icons.includes(raw.icon) ? raw.icon : "shield" });
  }
  return result;
}

// Never trim the front of the history. That would resurrect removed starting
// conditions and allow old receipts to run a second time after reload.
export function normalizeMilitaryModifierChanges(raw) {
  const out = [], seen = new Set();
  for (const item of rows(raw).slice(0, MAX_CHANGES)) {
    const owner = text(item?.owner, 160), ref = text(item?.ref, 200);
    if (!owner || !ref || !slug(item.id) || !validDate(item.date) || !["activate", "remove"].includes(item.op)) continue;
    const receipt = JSON.stringify([owner, item.id, ref]);
    if (seen.has(receipt)) continue;
    seen.add(receipt);
    out.push({ owner, id: item.id, op: item.op, date: item.date, ref });
  }
  return out.sort((a, b) => compareGameDates(a.date, b.date));
}

// Compile once per simulation. Restore from the immutable history for each
// date, including old campaign dates. End dates are exclusive.
export function militaryCalendar(world, startDate) {
  const start = validDate(world?.militaryModifierStartDate) ? world.militaryModifierStartDate : startDate;
  const byOwner = new Map(), changes = new Map(), names = new Map();
  for (const item of normalizeMilitaryModifiers(world?.warSettings?.militaryModifiers)) {
    const lower = item.owner.toLowerCase();
    if (!names.has(lower)) names.set(lower, item.owner);
    else if (names.get(lower) !== item.owner) names.set(lower, null);
    if (!byOwner.has(item.owner)) byOwner.set(item.owner, []);
    byOwner.get(item.owner).push(item);
  }
  for (const row of normalizeMilitaryModifierChanges(world?.militaryModifierChanges)) {
    if (!changes.has(row.id)) changes.set(row.id, []);
    changes.get(row.id).push(row);
  }
  const active = (owner, date) => {
    const result = [];
    if (!byOwner.has(owner) || !validDate(date) || (validDate(start) && compareGameDates(date, start) < 0)) return result;
    for (const definition of byOwner.get(owner)) {
      const { id, activation, durationDays } = definition;
      let since = activation === "start" && validDate(start) ? start : "";
      let instance = id + "@" + since;
      for (const change of changes.get(id) ?? []) {
        if (compareGameDates(change.date, date) > 0) break;
        if (change.owner !== owner || (validDate(start) && compareGameDates(change.date, start) < 0)) continue;
        since = change.op === "activate" ? change.date : "";
        instance = id + "@" + since + ":" + change.ref;
      }
      if (!since) continue;
      const until = durationDays ? addGameDays(since, durationDays) : "";
      if (until && compareGameDates(until, date) <= 0) continue;
      result.push({ ...definition, since, until, instance });
    }
    return result;
  };
  const ownerKey = owner => byOwner.has(owner) ? owner : names.get(text(owner, 160).toLowerCase());
  const effects = (owner, date) => {
    const sum = {};
    // A few native combat tables use lower-case keys. Never fold the
    // identity for modifying history, nor resolve ambiguous matches.
    for (const item of active(ownerKey(owner), date)) {
      for (const [key, n] of Object.entries(item.effects)) sum[key] = (sum[key] ?? 0) + n;
    }
    for (const key of Object.keys(sum)) {
      const cap = MILITARY_EFFECT_LIMITS[key];
      if (sum[key]) sum[key] = clamp(sum[key], -cap, cap);
      else delete sum[key];
    }
    return sum;
  };

  // Split upkeep only when a source starts or ends. A long jump must
  // never turn into a separate history scan for every day and army.
  const upkeepPeriods = (owner, from, span) => {
    const key = ownerKey(owner), edges = new Set([1, span + 1]);
    const split = date => {
      const day = diffGameDays(from, date);
      if (day !== null && day > 1 && day <= span) edges.add(day);
    };
    let used = false;
    for (const def of byOwner.get(key) ?? []) {
      if (!def.effects.supplyUse) continue;
      const mark = (date, activating) => {
        if (!validDate(date)) return;
        const day = diffGameDays(from, date);
        if (day === null || day > span) return;
        if (activating) used = true;
        split(date);
        if (def.durationDays && activating) split(addGameDays(date, def.durationDays));
      };
      if (def.activation === "start") mark(start, true);
      for (const change of changes.get(def.id) ?? []) if (change.owner === key) mark(change.date, change.op === "activate");
    }
    if (!used) return [];
    const cuts = [...edges].sort((a, b) => a - b);
    return cuts.slice(1).map((end, i) => ({
      days: end - cuts[i], effects: effects(key, addGameDays(from, cuts[i])),
    }));
  };
  return { active, effects, upkeepPeriods };
}

export const activeMilitaryModifiers = (world, owner, date, startDate) =>
  militaryCalendar(world, startDate).active(owner, date);
export const militaryEffects = (world, owner, date, startDate) =>
  militaryCalendar(world, startDate).effects(owner, date);

export function withMilitaryModifier(world, change) {
  const [entry] = normalizeMilitaryModifierChanges([change]);
  if (!entry || !normalizeMilitaryModifiers(world?.warSettings?.militaryModifiers)
    .some(item => item.id === entry.id && item.owner === entry.owner)) return world;
  const { owner, id, date, op, ref } = entry;
  const start = validDate(world.militaryModifierStartDate) ? world.militaryModifierStartDate : change.startDate;
  if (start && (!validDate(start) || compareGameDates(date, start) < 0)) return world;
  const history = normalizeMilitaryModifierChanges(world.militaryModifierChanges);
  if (history.length >= MAX_CHANGES || history.some(row => row.owner === owner && row.id === id
      && (row.ref === ref || compareGameDates(row.date, date) > 0))) return world;
  const current = activeMilitaryModifiers(world, owner, date, start).find(item => item.id === id);
  if ((op === "remove") !== Boolean(current) || (change.instance !== undefined && change.instance !== current?.instance)) return world;
  return { ...world, ...(start ? { militaryModifierStartDate: start } : {}),
    militaryModifierChanges: normalizeMilitaryModifierChanges([...history, entry]) };
}

// Absent readiness stays unknown. A country without an arm cannot acquire
// one through a bonus, and a temporary penalty cannot disband an existing arm.
export function applyMilitaryRatingEffects(raw, effects) {
  let result = raw;
  for (const key of ["land", "air", "sea", "quality", "technology", "readiness"]) {
    if (!effects?.[key]) continue;
    const arm = key === "land" || key === "air" || key === "sea";
    const value = raw?.[key] ?? (key === "readiness" ? null : 50);
    if (!Number.isFinite(value) || (arm && value === 0)) continue;
    if (result === raw) result = { ...raw };
    result[key] = clamp(value + effects[key], arm ? 1 : 0, 100);
  }
  return result;
}
