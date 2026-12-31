/*! erafield | Airfield and basing save contracts. AGPL-3.0-or-later (see LICENSE). */
import { isCanonicalGameDate } from "../gameDates.js";
export const AIR_REACH_KM = Object.freeze([0, 0, 500, 900]);
export const AIR_BASE_COST = Object.freeze({ build: 20, repair: 5, expand: 10 });
export const MAX_BASES = 4096;
export const MAX_WINGS_PER_COUNTRY = 8;
const roles = ["auto", "fighter", "bomber", "support", "recon"];
const sources = ["marker", "city", "placed", "built", "unit"];
const list = value => Array.isArray(value) ? value : [];
const record = value => value && typeof value === "object" && !Array.isArray(value);
export const baseText = (value, max = 120) => {
  const clean = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  return clean.length <= max ? clean : "";
};
export const baseKey = value => baseText(value).toLowerCase();
export const baseId = value => baseText(value, 200);
export const airPosition = p => Number.isFinite(p?.lng) && Math.abs(p.lng) <= 180 &&
  Number.isFinite(p?.lat) && Math.abs(p.lat) <= 90;
const between = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const integer = (n, min, max) => Number.isInteger(n) && between(n, min, max);

export const readPatrol = value => airPosition(value) && between(value.radius, 1, 10000)
  ? { lng: value.lng, lat: value.lat, radius: value.radius } : null;

function wingSettings(value) {
  const wing = {};
  if (integer(value?.reach, 1, 10000)) wing.reach = value.reach;
  if (between(value?.readiness, 0, 100)) wing.readiness = value.readiness;
  return wing;
}

function readWing(value) {
  // Retain empty slots so a malformed entry cannot move another wing's base.
  const wing = wingSettings(value);
  if (baseText(value?.name)) wing.name = baseText(value.name);
  if (baseId(value?.baseId)) wing.baseId = baseId(value.baseId);
  if (roles.includes(value?.role)) wing.role = value.role;
  const patrol = readPatrol(value?.patrol);
  if (patrol) wing.patrol = patrol;
  return wing;
}

function settings(raw) {
  const rule = wingSettings(raw);
  if (["auto", "mixed", "placed"].includes(raw.mode)) rule.mode = raw.mode;
  if (integer(raw.capacity, 1, 20000)) rule.capacity = raw.capacity;
  for (const key of ["superiority", "interception", "support"]) {
    if (between(raw[key], 0, 3)) rule[key] = raw[key];
  }
  return rule;
}

// Deck capacity belongs to one named hull, never to its display text.
// A scenario supplies the hull and capacity. Only a paid campaign conversion
// stores a commissioning date.
export function readCarriers(rows, saved = false) {
  const valid = new Map();
  for (const row of list(rows).slice(0, MAX_BASES)) {
    const owner = baseText(row?.owner), fleetId = baseText(row?.fleetId, 190);
    if (!fleetId || !owner || valid.has(fleetId) || !integer(row.capacity, 1, 200)) continue;
    if (saved && !isCanonicalGameDate(row.readyOn)) continue;
    valid.set(fleetId, { fleetId, owner, capacity: row.capacity, ...(saved ? { readyOn: row.readyOn } : {}) });
  }
  return [...valid.values()];
}

function readFields(rows, saved) {
  const kept = new Map();
  for (const row of list(rows).slice(0, MAX_BASES)) {
    const id = baseId(row?.id), owner = baseText(row?.owner);
    if (!id || !owner || !airPosition(row) || kept.has(id)) continue;
    const field = { id, owner, name: baseText(row.name), lng: row.lng, lat: row.lat };
    if (integer(row.capacity, 1, 20000)) field.capacity = row.capacity;
    if (between(row.condition, 0, 100)) field.condition = row.condition;
    if (saved) {
      if (!sources.includes(row.source) || field.capacity == null || field.condition == null) continue;
      field.source = row.source;
    }
    kept.set(id, field);
  }
  return [...kept.values()];
}

// Scenario settings contain no live placements, sorties, stocks or map polygons.
export function normalizeAirBases(raw) {
  if (!record(raw)) return null;
  const kept = settings(raw);
  const bases = readFields(raw.bases, false);
  if (bases.length) kept.bases = bases;
  const carriers = readCarriers(raw.carriers);
  if (carriers.length) kept.carriers = carriers;
  const countries = new Map();
  for (const row of list(raw.countries).slice(0, 512)) {
    const country = baseText(row?.country), key = baseKey(country);
    if (!key || countries.has(key)) continue;
    const rule = { country, ...settings(row) };
    const excluded = [...new Set(list(row.excluded).slice(0, 1024).map(baseId).filter(Boolean))];
    if (excluded.length) rule.excluded = excluded;
    const wings = list(row.wings).slice(0, MAX_WINGS_PER_COUNTRY).map(readWing);
    if (wings.length) rule.wings = wings;
    if (Object.keys(rule).length > 1) countries.set(key, rule);
  }
  if (countries.size) kept.countries = [...countries.values()];
  return Object.keys(kept).length ? kept : null;
}

export function airBaseRule(world, player) {
  const raw = world?.warSettings?.airBases ?? {};
  const key = baseKey(player);
  const row = list(raw.countries).find(entry => key && baseKey(entry?.country) === key);
  return {
    mode: "mixed", capacity: 120, readiness: 100, superiority: 1, interception: 1, support: 1,
    ...settings(raw), ...settings(row ?? {}),
    excluded: list(row?.excluded).slice(0, 1024).map(baseId).filter(Boolean),
    wings: list(row?.wings).slice(0, MAX_WINGS_PER_COUNTRY).map(readWing),
  };
}

// A base is recorded only after construction, damage or investment. Orders
// refer to existing ids. They cannot add even one aircraft to the roster.
export function normalizeBasing(value) {
  const orders = new Map();
  for (const row of list(value?.orders).slice(0, MAX_BASES)) {
    const owner = baseText(row?.owner), wingId = baseId(row?.wingId);
    if (!owner || !wingId) continue;
    const key = JSON.stringify([baseKey(owner), wingId]);
    if (orders.has(key)) continue;
    const patrol = readPatrol(row.patrol), id = baseId(row.baseId);
    if (!id && !patrol && row.patrol !== null) continue;
    const order = { owner, wingId };
    if (id) order.baseId = id;
    if (id && baseId(row.grant) && baseText(row.host)) {
      order.grant = baseId(row.grant);
      order.host = baseText(row.host);
    }
    if (patrol || row.patrol === null) order.patrol = patrol;
    orders.set(key, order);
  }
  const carriers = readCarriers(value?.carriers, true);
  return { fields: readFields(value?.fields, true), orders: [...orders.values()], ...(carriers.length ? { carriers } : {}) };
}

export function damageAirBase(basing, base, amount) {
  const saved = normalizeBasing(basing);
  if (!Number.isFinite(amount) || amount <= 0) return saved;
  const prior = saved.fields.find(field => field.id === base?.id);
  const [field] = readFields([prior ?? base], true);
  if (!field) return saved;
  field.condition = Math.max(0, field.condition - amount);
  if (prior) prior.condition = field.condition;
  else if (saved.fields.length < MAX_BASES) saved.fields.push(field);
  return saved;
}
