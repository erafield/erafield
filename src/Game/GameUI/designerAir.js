/*! Shared scenario draft edits and geography for the Military air workspace. */
import { baseKey } from "../../runtime/fronts/airBasesConfig.js";
import { nameKey } from "../../../server/nameKey.js";
import { worldMeasureOf } from "../../../server/mapDistance.js";
import { gameDateYear } from "../../runtime/gameDates.js";
import { buildOwnerAliasMap, createOwnerResolver } from "../../runtime/ownerNames.js";
import { regionLocatorOf } from "../../runtime/regionLocator.js";
import { waterTypeIds } from "../../runtime/regionTypes.js";
import { withWarSettings } from "./scenarioWarSettings.js";

export function airDesignerChart(world, geojson, cities) {
  const who = createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
  const owners = new Map(), overrides = world.regionOwnershipOverrides ?? {};
  const water = waterTypeIds(world.regionTypes), anchors = new Map();
  const regions = (geojson?.features ?? []).map(feature => {
    const p = feature.properties ?? {};
    const id = String(p.id ?? feature.id ?? p.GID_1 ?? p.gid_1 ?? p.HASC_1 ?? "").trim();
    const owner = Object.hasOwn(overrides, id) ? overrides[id] : p.owner ?? p.gid0;
    const holder = who(owner), key = baseKey(holder);
    owners.set(id, holder);
    if (holder && !anchors.has(key) && !water.has(p.typeId)) {
      const shape = feature.geometry;
      const point = shape?.type === "MultiPolygon" ? shape.coordinates?.[0]?.[0]?.[0] : shape?.coordinates?.[0]?.[0];
      if (Number.isFinite(point?.[0]) && Number.isFinite(point?.[1])) anchors.set(key, { lng: point[0], lat: point[1] });
    }
    return { id, typeId: p.typeId, geometry: feature.geometry };
  });
  const locate = regionLocatorOf(regions, { water, flat: worldMeasureOf(world).flat });
  const controllerOf = (lng, lat) => owners.get(locate(lng, lat)) ?? "";
  return { cities, controllerOf, isLand: (lng, lat) => Boolean(locate(lng, lat)), anchor: player => anchors.get(baseKey(who(player))), holds: (owner, lng, lat) => !!owner && baseKey(controllerOf(lng, lat)) === baseKey(who(owner)) };
}

export const countryAirRule = (config, nation) =>
  config?.countries?.find(row => baseKey(row.country) === baseKey(nation)) ?? { country: nation };

export function editAirRule(value, scope, fields) {
  const config = value?.airBases ?? {};
  if (!scope) return withWarSettings(value, { airBases: { ...config, ...fields } });
  const current = countryAirRule(config, scope);
  const old = config.countries ?? [];
  const row = { ...current, ...fields };
  const countries = old.includes(current) ? old.map(c => c === current ? row : c) : [...old, row];
  return withWarSettings(value, { airBases: { ...config, countries } });
}

// Inventory stays in the existing dated capability ledger. Change only the
// aircraft figure that applies at launch, leaving later eras and stocks alone.
export function aircraftEntry(settings, scope, date) {
  const year = gameDateYear(date);
  return (settings?.capabilities ?? []).reduce((entry, row) => {
    if (nameKey(row.country) !== nameKey(scope) || (row.year !== null && (year == null || row.year > year))) return entry;
    if (entry && (entry.year ?? -Infinity) >= (row.year ?? -Infinity)) return entry;
    return row.aircraft != null ? row : entry;
  }, null);
}

export function editAircraft(value, scope, date, aircraft) {
  const rows = value?.capabilities ?? [];
  const target = aircraftEntry(value, scope, date) ?? rows.find(r => nameKey(r.country) === nameKey(scope) && r.year == null);
  const capabilities = target ? rows.map(r => r === target ? { ...r, aircraft } : r) : [...rows, { country: scope, year: null, aircraft }];
  return withWarSettings(value, { capabilities });
}

export function editAirfield(value, station) {
  const config = value?.airBases ?? {};
  const old = config.bases ?? [];
  const same = b => b.id === station.id;
  const bases = old.some(same) ? old.map(b => same(b) ? station : b) : [...old, station];
  return withWarSettings(value, { airBases: { ...config, bases } });
}

// Removing an authored site also releases its assigned wings. A reset on a
// generated site restores its source identity and keeps those assignments.
export function removeAirfield(value, owner, id, action) {
  const config = value?.airBases ?? {};
  const bases = (config.bases ?? []).filter(b => b.id !== id);
  const next = withWarSettings(value, { airBases: { ...config, bases } });
  if (action === "reset") return next;
  const current = countryAirRule(config, owner);
  const excluded = (current.excluded ?? []).filter(key => key !== id);
  if (action === "exclude") excluded.push(id);
  const wings = current.wings?.map(w => w.baseId === id ? { ...w, baseId: undefined, patrol: undefined } : w);
  return editAirRule(next, owner, { excluded, wings });
}

export function wingDraft(rule, planned, count = rule.wings?.length ?? planned.length) {
  return Array.from({ length: Math.min(8, Math.max(1, count)) }, (_, i) => rule.wings?.[i] ?? {});
}

export function editWing(value, owner, planned, index, fields) {
  const rule = countryAirRule(value?.airBases, owner);
  const wings = wingDraft(rule, planned, Math.max(rule.wings?.length ?? planned.length, index + 1));
  if (!wings[index]) return value;
  wings[index] = { ...wings[index], ...fields };
  return editAirRule(value, owner, { wings });
}
