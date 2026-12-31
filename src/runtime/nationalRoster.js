/*! erafield | Standing land forces in new campaigns. AGPL-3.0-or-later. */
import { MAX_TROOPS_PER_SIDE } from "./fronts/constants.js";
import { addGameDays, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { applyMilitaryRatingEffects, militaryCalendar } from "./militaryModifiers.js";
import { hashKey } from "./fronts/codec.js";

const rows = value => Array.isArray(value) ? value : [];
const fold = name => typeof name === "string" ? name.trim().toLowerCase() : "";
const validCount = n => Number.isInteger(n) && n >= 0 && n <= 64;

export function standingSettings(value) {
  const seen = new Set(), overrides = [];
  for (const {country,count,readiness} of rows(value?.overrides).filter(Boolean)) {
    const key = fold(country);
    if (!key || seen.has(key) || !validCount(count)) continue;
    overrides.push({country:country.trim(),count,...(Number.isInteger(readiness) && readiness >= 0 && readiness <= 100 ? {readiness} : {})});
    seen.add(key);
  }
  return value?.automatic === false || overrides.length ? {automatic:value?.automatic !== false, overrides} : null;
}

// A spent slot stays spent, even if its division is subsequently destroyed.
// Never repair malformed counters by resetting the cursor to zero.
export function normalizeRosters(value) {
  const countries = new Set(), ids = new Set(), result = [];
  for (const row of rows(value)) {
    if (!row) continue;
    const {country,key,count,ready,used,personnel,readyOn} = row;
    if (!fold(country) || countries.has(fold(country)) || ids.has(key) || typeof key !== "string" ||
        !/^[a-z0-9_-]{1,48}$/i.test(key) || !validCount(count) || !validCount(ready) || !validCount(used) ||
        ready > count || used > count || !Number.isInteger(personnel) || personnel <= 0 ||
        personnel > 1000000 || !isCanonicalGameDate(readyOn)) continue;
    countries.add(fold(country));
    ids.add(key);
    result.push({country,key,count,ready,used,personnel,readyOn});
  }
  return result;
}

export function seedRosters(world, date, readers, rules, sizeOf) {
  if (world?.rosterPending !== true || !isCanonicalGameDate(date)) return world;
  const next = {...world};
  delete next.rosterPending;
  if (Array.isArray(world.nationalRosters)) return next;
  const settings = standingSettings(rules.standingForces);
  const calendar = rules.mechanics.military && rules.militaryModifiers?.length
    ? militaryCalendar(world, world.militaryModifierStartDate || date) : null;
  const overrides = new Map(rows(settings?.overrides).map(r => [fold(r.country),r]));
  const engaged = new Set();
  for (const f of rows(world.battlefields)) if (!f.home && f.status !== "closed") {
    for (const name of rows(f.sides).flat()) engaged.add(fold(name));
  }
  for (const war of rows(world.wars)) if (!war.ended && (!war.status || war.status === "active")) {
    for (const name of [...rows(war.sideA), ...rows(war.sideB)]) engaged.add(fold(name));
  }
  const countries = Object.keys({...world.polityOverrides, ...world.countryStats});
  const result = [], seen = new Set();
  for (const country of countries) {
    const key = fold(country), record = world.polityOverrides?.[country];
    if (!key || seen.has(key) || engaged.has(key) || ["dissolved","dormant"].includes(record?.status) ||
        readers.isGroup?.(country)) continue;
    seen.add(key);
    const raw = readers.militaryOf(country) ?? {}, population = readers.peopleOf(country);
    const stats = calendar ? applyMilitaryRatingEffects(raw, calendar.effects(country, date)) : raw;
    const standard = sizeOf(country), override = overrides.get(key)?.count;
    if (!(population > 0) || !Number.isFinite(population) || stats.land === 0 || !standard) continue;
    // A balance estimate, not historical headcounts. Readiness affects timing
    // only. Missing land data cannot create a force without an author's count.
    if (override == null && (settings?.automatic === false || !rules.mechanics.military ||
        !raw.land || stats.spending === 0)) continue;
    const estimate = population * 0.004 * (stats.land / 60) * (0.5 + (stats.spending ?? 60) / 120);
    // Below a division, field one smaller formation when a battalion is
    // supportable. Combat scales by its actual personnel, not the counter.
    const personnel = override == null && estimate < standard && estimate >= 500
      ? Math.floor(estimate / 100) * 100 : standard;
    const cap = Math.floor(population * (stats.manpowerShare ?? rules.manpowerShare ?? 12) / 100 / personnel);
    const existing = rows(world.units).filter(u => fold(u.ownerCode) === key && !u.covert &&
      u.status !== "defeated" && ["infantry","armor","artillery","garrison"].includes(u.type)).length;
    let count = Math.min(MAX_TROOPS_PER_SIDE,64,cap,override ?? Math.floor(estimate / personnel)) - existing;
    const kit = rows(rules.groundEquipment).find(row => fold(row.owner) === key);
    for (const [kind, cost] of Object.entries(kit?.templates?.infantry ?? {})) {
      if (cost > 0) count = Math.min(count, Math.floor((kit.stock?.[kind] ?? 0) / cost) - existing);
    }
    if (!(count > 0)) continue;
    const readiness = overrides.get(key)?.readiness ?? stats.readiness ?? 50;
    result.push({country,key:String(hashKey(["standing",key,date])),count,personnel,used:0,
      ready:Math.round(count * readiness / 100),
      readyOn:addGameDays(date, 7 + Math.round(21 * (100-readiness) / 100))});
  }
  return {...next,nationalRosters:normalizeRosters(result)};
}

export const rosterOf = (world, country) => rows(world?.nationalRosters).find(r => fold(r.country) === fold(country));
export function availableSlots(row, date) {
  if (!row) return 0;
  const days = diffGameDays(row.readyOn,date);
  return Math.max(0, (days != null && days >= 0 ? row.count : row.ready) - row.used);
}
export const slotId = row => "standing-" + row.key + "-" + (row.used + 1);
export function standingUnit(row, lng, lat) {
  return {id:slotId(row),ownerCode:row.country,source:"scenario",type:"infantry",
    name:"Standing Infantry " + (row.used + 1),status:"idle",strength:100,lng,lat,
    frontService:{kind:"home",personnel:row.personnel}};
}
export function callUp(world, country, date, id, lng, lat) {
  const row = rosterOf(world,country);
  if (rows(world.units).filter(u=>fold(u.ownerCode)===fold(country) &&
    ["infantry","armor","artillery","garrison"].includes(u.type)).length >= MAX_TROOPS_PER_SIDE) return null;
  if (!availableSlots(row,date) || slotId(row) !== id || rows(world.units).some(u => u.id === id) ||
      !Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return {...world, nationalRosters:world.nationalRosters.map(r => r === row ? {...row,used:r.used+1} : r),
    units:[...rows(world.units),standingUnit(row,lng,lat)]};
}
