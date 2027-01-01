/*! erafield | Campaign military modifier edits. AGPL-3.0-or-later (see LICENSE). */
import { addGameDays, compareGameDates, formatGameDateReadable, isCanonicalGameDate } from "./gameDates.js";
import {
  EFFECT_LABELS, MILITARY_EFFECTS, MILITARY_RATINGS, militaryCalendar, militaryFactor,
  normalizeMilitaryModifiers, withMilitaryModifier,
} from "./militaryModifiers.js";
import { militaryOverview } from "./militaryOverview.js";
import { openMilitaryReforms } from "./militaryReform.js";

const rows = value => Array.isArray(value) ? value : [];
const factor = percent => "×" + Number(militaryFactor(percent).toFixed(2));
const expiry = until => until ? formatGameDateReadable(until) : "No expiry";

function definition(owner, change, date) {
  const { id, name, icon, effects, durationDays, description = "", remedy = "" } = change;
  if (typeof name !== "string" || !name.trim() || name.trim().length > 80) {
    throw new Error("Enter a modifier name of up to 80 characters.");
  }
  if ([description, remedy].some(text => typeof text !== "string" || text.trim().length > 500)) {
    throw new Error("Keep the description and removal project to 500 characters each.");
  }
  if (!Number.isSafeInteger(durationDays) || durationDays < 0
      || (durationDays && !addGameDays(date, durationDays))) {
    throw new Error("Choose a whole number of days within the campaign calendar.");
  }
  if (!effects || typeof effects !== "object" || Array.isArray(effects) || !Object.keys(effects).length) {
    throw new Error("Add at least one effect.");
  }
  for (const [key, value] of Object.entries(effects)) {
    if (!MILITARY_EFFECTS.includes(key)) throw new Error("Choose a listed military effect.");
    if (!Number.isSafeInteger(value) || !value) throw new Error("Use a non-zero whole number for each effect.");
  }
  const [item] = normalizeMilitaryModifiers([{
    id, owner, name, icon, description, remedy, durationDays, effects, activation: "event",
  }]);
  if (!item || item.owner !== owner || item.icon !== icon) throw new Error("Choose a valid modifier and icon.");
  return item;
}

// Use the same dated ratings and public score as the Military tab. Percentage
// effects stack before the floor is applied and do not enter the ranking.
export function combinedMilitaryEffects(before, after, game, owner, keys) {
  const date = game.gameDate, startDate = game.startDate;
  const snapshot = world => {
    const effects = militaryCalendar(world, startDate).effects(owner, date);
    const { profile, readiness } = militaryOverview(world, owner, { date, startDate });
    return key => {
      if (key === "power") return Number.isFinite(profile.power)
        ? profile.power.toLocaleString(undefined, { maximumFractionDigits: 1 }) + " pts" : "—";
      if (!MILITARY_RATINGS.includes(key)) return factor(effects[key]);
      const value = key === "readiness" ? readiness : profile.figures[key];
      return Number.isFinite(value) ? String(value) : "—";
    };
  };
  const old = snapshot(before), next = snapshot(after);
  const fields = MILITARY_EFFECTS.filter(key => keys.includes(key));
  fields.push("power");
  return fields.map(key => ({
    key, label: key === "power" ? "Military potential" : EFFECT_LABELS[key],
    before: old(key), after: next(key),
  }));
}

export function previewMilitaryModifier(world, game, owner, change) {
  const date = game?.gameDate, startDate = world?.militaryModifierStartDate || game?.startDate;
  if (!isCanonicalGameDate(date) || !isCanonicalGameDate(startDate) || compareGameDates(date, startDate) < 0) {
    throw new Error("The campaign date is unavailable.");
  }
  if (!owner || change?.kind !== "modifier" || !["add", "edit", "remove"].includes(change.op)) {
    throw new Error("Choose a country and a modifier.");
  }
  const adding = change.op === "add", removing = change.op === "remove", id = change.id;
  const active = militaryCalendar(world, startDate).active(owner, date);
  const previous = active.find(row => row.id === id);
  const definitions = rows(world.warSettings?.militaryModifiers);
  if (adding) {
    if (definitions.some(item => item?.id === id) || rows(world.militaryModifierChanges).some(row => row?.id === id)) {
      throw new Error("This modifier already exists. Create a new one.");
    }
  } else if (!previous || previous.instance !== change.instance) {
    throw new Error("This modifier has changed or expired. Select it again.");
  }
  const next = removing ? null : definition(owner, change, date);
  if (next && active.some(item => item.id !== id && item.name.toLowerCase() === next.name.toLowerCase())) {
    throw new Error("Another active modifier has this name.");
  }

  // Never rewrite scenario definitions or receipts. Replacing an activation
  // keeps scripted references valid and cannot retarget an approved reform.
  let updated = adding ? {
    ...world, warSettings: { ...world.warSettings, militaryModifiers: [...definitions, next] },
  } : world;
  const receipt = (op, fields) => {
    const ref = "tools:" + date + ":" + rows(updated.militaryModifierChanges).length + ":" + op;
    const result = withMilitaryModifier(updated, { owner, id, date, startDate, op, ref, ...fields });
    if (result === updated) throw new Error("This modifier has changed. Check its dates and try again.");
    updated = result;
  };
  if (previous) receipt("remove", { instance: previous.instance });
  if (next) receipt("activate", adding ? {} : { revision: next });

  const until = next?.durationDays ? addGameDays(date, next.durationDays) : "";
  const fields = [...new Set([...Object.keys(previous?.effects ?? {}), ...Object.keys(next?.effects ?? {})])];
  const details = [];
  const detail = (label, before, after) => {
    if (before !== after) details.push({ label, before: before || "—", after: after || "—" });
  };
  detail("Name", previous?.name, next?.name);
  detail("Icon", previous?.icon, next?.icon);
  detail("Ends", previous && expiry(previous.until), next && expiry(until));
  detail("Description", previous?.description, next?.description);
  detail("Removal project", previous?.remedy, next?.remedy);
  const signed = (item, key) => {
    const n = item?.effects[key];
    return n ? (n > 0 ? "+" : "") + n + (MILITARY_RATINGS.includes(key) ? " pts" : "%") : "";
  };
  for (const key of fields) detail(EFFECT_LABELS[key], signed(previous, key), signed(next, key));
  if (!details.length) throw new Error("Change a field before reviewing this modifier.");
  const totals = combinedMilitaryEffects(world, updated, game, owner, fields);
  const reform = previous && openMilitaryReforms(world, owner).has(previous.instance);
  return {
    world: updated, removing, totals, icon: next?.icon || previous.icon,
    title: (adding ? "Add " : removing ? "Remove " : "Edit ") + (next?.name || previous.name),
    description: (removing ? "Ends today" : until
      ? next.durationDays + (next.durationDays === 1 ? " day" : " days") + " · Ends " + expiry(until)
      : "No expiry")
      + (reform ? ". The existing removal project will continue but can no longer remove this modifier." : ""),
    rows: [...(adding || removing ? [] : details), ...totals.map(({ label, before, after }) => ({
      label: adding || removing ? label : "Combined · " + label, before, after,
    }))],
  };
}
