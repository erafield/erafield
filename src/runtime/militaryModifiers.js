/*! erafield | Dated military modifiers. AGPL-3.0-or-later (see LICENSE). */
import { addGameDays, compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";

export const MILITARY_RATINGS = Object.freeze(["quality", "technology", "land", "sea", "air", "readiness"]);
export const MILITARY_EFFECTS = Object.freeze([
  ...MILITARY_RATINGS, "attack", "defence", "speed", "reinforcement", "supplyUse", "deliveries",
]);
export const EFFECT_LABELS = Object.freeze({
  quality: "Troop quality",
  technology: "Technology",
  land: "Land rating",
  sea: "Naval rating",
  air: "Air rating",
  readiness: "Readiness",
  attack: "Land attack",
  defence: "Land defence",
  speed: "Unit speed",
  reinforcement: "Reinforcement rate",
  supplyUse: "Division upkeep",
  deliveries: "Equipment deliveries",
});
const icons = ["shield", "star", "swords", "supply", "warning", "medal", "winter", "fuel"];
const text = (value, limit) => typeof value === "string" && value.trim().length <= limit ? value.trim() : "";
const slug = id => typeof id === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id);
const validDate = date => typeof date === "string" && date.trim() === date && isCanonicalGameDate(date);
const rows = value => Array.isArray(value) ? value : [];
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

// Add the signed percentages first. A penalty can stop an activity, never
// reverse it (negative damage, free supplies or equipment taken away).
export const militaryFactor = (percent = 0) => Math.max(0, 1 + percent / 100);
export const groundDeliveryAmount = (amount, effects) => Math.round(amount * militaryFactor(effects?.deliveries));
export const divisionUpkeep = (monthly, effects) => monthly * militaryFactor(effects?.supplyUse);

export function normalizeMilitaryModifiers(value) {
  const result = [], seen = new Set();
  for (const raw of rows(value)) {
    const id = raw?.id, owner = text(raw?.owner, 160), name = text(raw?.name, 80);
    const activation = raw?.activation ?? "start", durationDays = raw?.durationDays ?? 0;
    if (!slug(id) || seen.has(id) || !owner || !name || !["start", "event"].includes(activation)
        || !Number.isSafeInteger(durationDays) || durationDays < 0) continue;
    const effects = {};
    for (const key of MILITARY_EFFECTS) {
      const n = raw.effects?.[key];
      if (Number.isSafeInteger(n) && n) effects[key] = n;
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
  for (const item of rows(raw)) {
    const owner = text(item?.owner, 160), ref = text(item?.ref, 200);
    if (!owner || !ref || !slug(item.id) || !validDate(item.date) || !["activate", "remove"].includes(item.op)) continue;
    const receipt = JSON.stringify([owner, item.id, ref]);
    if (seen.has(receipt)) continue;
    // A World Tools edit replaces just this activation. Keep the scenario
    // definition for past dates, later scripted activations and their IDs.
    const [revision] = item.revision ? normalizeMilitaryModifiers([item.revision]) : [];
    if (item.revision && (item.op !== "activate" || !ref.startsWith("tools:")
        || revision?.owner !== owner || revision.id !== item.id)) continue;
    seen.add(receipt);
    out.push({ owner, id: item.id, op: item.op, date: item.date, ref, ...(revision && { revision }) });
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
      const { id, activation } = definition;
      let current = definition;
      let since = activation === "start" && validDate(start) ? start : "";
      let instance = id + "@" + since;
      for (const change of changes.get(id) ?? []) {
        if (compareGameDates(change.date, date) > 0) break;
        if (change.owner !== owner || (validDate(start) && compareGameDates(change.date, start) < 0)) continue;
        current = change.revision ?? definition;
        since = change.op === "activate" ? change.date : "";
        instance = id + "@" + since + ":" + change.ref;
      }
      if (!since) continue;
      const { durationDays } = current;
      const until = durationDays ? addGameDays(since, durationDays) : "";
      if (durationDays && diffGameDays(since, date) >= durationDays) continue;
      result.push({ ...current, since, until, instance });
    }
    return result;
  };
  const ownerKey = owner => byOwner.has(owner) ? owner : names.get(text(owner, 160).toLowerCase());
  const effects = (owner, date) => {
    const sum = {};
    // A few native combat tables use lower-case keys. Never fold the
    // identity for modifying history, nor resolve ambiguous matches.
    for (const item of active(ownerKey(owner), date)) {
      for (const [key, n] of Object.entries(item.effects)) {
        const previous = sum[key] ?? 0;
        // Keep cancellation exact even if a partial sum exceeds number precision.
        sum[key] = typeof previous === "number" && Number.isSafeInteger(previous + n)
          ? previous + n : BigInt(previous) + BigInt(n);
      }
    }
    for (const key of Object.keys(sum)) {
      if (!sum[key]) delete sum[key];
      else if (typeof sum[key] === "bigint") sum[key] = Number(sum[key]);
    }
    return sum;
  };

  // Split upkeep and movement only when a source starts or ends. A long jump must
  // never turn into a separate history scan for every day and army.
  const periods = (owner, from, span, field) => {
    const key = ownerKey(owner), edges = new Set([1, span + 1]);
    const split = date => {
      const day = diffGameDays(from, date);
      if (day !== null && day > 1 && day <= span) edges.add(day);
    };
    let used = false;
    for (const def of byOwner.get(key) ?? []) {
      const history = changes.get(def.id) ?? [];
      if (!def.effects[field] && !history.some(change => change.revision?.effects[field])) continue;
      const mark = (date, activating, duration = def.durationDays) => {
        if (!validDate(date)) return;
        const day = diffGameDays(from, date);
        if (day === null || day > span) return;
        if (activating) used = true;
        split(date);
        if (duration && activating) split(addGameDays(date, duration));
      };
      if (def.activation === "start") mark(start, true);
      for (const change of history) {
        if (change.owner === key) mark(change.date, change.op === "activate", change.revision?.durationDays);
      }
    }
    if (!used) return [];
    const cuts = [...edges].sort((a, b) => a - b);
    return cuts.slice(1).map((end, i) => ({
      days: end - cuts[i], effects: effects(key, addGameDays(from, cuts[i])),
    }));
  };
  const upkeepPeriods = (owner, from, span) => periods(owner, from, span, "supplyUse");

  // A move ordered on Monday gets its first day's distance on Tuesday.
  // Count each day's multiplier once, even across a long turn or a save.
  const movementDays = (owner, to, days) => {
    if (!(days > 0) || !validDate(to)) return days;
    const slices = periods(owner, addGameDays(to, -days), days, "speed");
    return slices.length ? slices.reduce((total, slice) =>
      total + slice.days * militaryFactor(slice.effects.speed), 0) : days;
  };

  // Invert the same calendar for orders that need a date before dispatch.
  // An indefinite halt has no ETA. A temporary halt consumes time only.
  const journeyDays = (owner, from, distance, pace) => {
    const slices = periods(owner, from, Infinity, "speed");
    if (!slices.length) return Math.ceil(distance / pace);
    let elapsed = 0;
    for (const slice of slices) {
      const rate = pace * militaryFactor(slice.effects.speed);
      if (rate > 0) {
        const needed = Math.ceil(distance / rate);
        if (needed <= slice.days) return elapsed + needed;
        distance -= rate * slice.days;
      }
      elapsed += slice.days;
    }
    return Infinity;
  };
  return { active, effects, upkeepPeriods, movementDays, journeyDays };
}

// Avoid building a calendar on the ordinary path, especially on every
// review of a standing order in scenarios without movement modifiers.
export const hasUnitSpeed = world =>
  rows(world?.warSettings?.militaryModifiers).some(row => row?.effects?.speed)
  || rows(world?.militaryModifierChanges).some(row => row?.revision?.effects?.speed);
export const unitSpeedCalendar = (world, startDate) => hasUnitSpeed(world) ? militaryCalendar(world, startDate) : null;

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
  if (history.some(row => row.owner === owner && row.id === id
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
  for (const key of MILITARY_RATINGS) {
    if (!effects?.[key]) continue;
    const arm = key === "land" || key === "air" || key === "sea";
    const value = raw?.[key] ?? (key === "readiness" ? null : 50);
    if (!Number.isFinite(value) || (arm && value === 0)) continue;
    if (result === raw) result = { ...raw };
    result[key] = clamp(value + effects[key], arm ? 1 : 0, 100);
  }
  return result;
}
