/*! erafield | Naval presence by chart sector. AGPL-3.0-or-later. */
// Stable campaign coordinates keep regions the same across fleet movement,
// zoom, save/load and player changes. The renderer cuts these bounds back to
// navigable water using the campaign chart. Display names never pick a side.
import { fleetRegistry, fittingUntilDate } from "./fleetRegistry.js";
const clean = value => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = value => clean(value).toLowerCase();
const list = value => Array.isArray(value) ? value : [];
export function seaSector(lng, lat) {
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) > 90) return null;
  const x = ((lng + 180) % 360 + 360) % 360 - 180;
  const west = Math.floor((x + 5) / 10) * 10 - 5;
  const south = Math.min(84, Math.floor(lat / 6) * 6);
  return { id: west + "/" + south, west: Math.max(-180, west), east: Math.min(180, west + 10), south, north: south + 6 };
}

export function controlBalance(friendly, enemy) {
  const total = friendly + enemy;
  const share = total > 0 ? friendly / total : null;
  const state = share == null ? "unknown" : share > .55 ? "friendly" : share < .45 ? "enemy" : "contested";
  return { friendly, enemy, share, state };
}

// The visible balance is fleet strength on station, not estimated firepower.
// Posture, naval quality, support and weather still affect combat separately.
export function fleetPresence(fleet) {
  if (!fleet || fleet.sunk || fleet.committedTo || fleet.pending || fleet.status === "pending"
      || fleet.posture === "withdrawing") return 0;
  return Math.max(0, Math.min(100, Math.round(Number(fleet.strength) || 0)));
}

function belligerents(wars, player, warId) {
  const own = new Set(), foes = new Set();
  for (const war of list(wars)) {
    if (!player || (warId && clean(war?.id) !== clean(warId)) || fold(war?.status || "active") !== "active") continue;
    const a = list(war?.sideA).map(fold).filter(Boolean), b = list(war?.sideB).map(fold).filter(Boolean);
    if (a.includes(player) === b.includes(player)) continue;
    const [friends, enemies] = a.includes(player) ? [a, b] : [b, a];
    friends.forEach(name => own.add(name));
    enemies.forEach(name => foes.add(name));
  }
  return { own, foes };
}

export function warRegions({ wars, warId, units, country, date, battles = [] }) {
  const player = fold(country);
  const { own, foes } = belligerents(wars, player, warId);
  if (!own.size) return [];
  const sectors = new Map();
  function include(point) {
    const bounds = seaSector(point.lng, point.lat);
    if (!bounds) return null;
    if (!sectors.has(bounds.id)) {
      sectors.set(bounds.id, { ...bounds, friendly: 0, enemy: 0, fleets: [], point: [point.lng, point.lat] });
    }
    return sectors.get(bounds.id);
  }
  for (const unit of fleetRegistry(units, { includeCommitted: true })) {
    if (fittingUntilDate(unit,date)) continue;
    const owner = fold(unit?.ownerCode);
    if (own.has(owner) === foes.has(owner)) continue;
    const sector = include(unit);
    if (!sector) continue;
    const side = own.has(owner) ? "friendly" : "enemy";
    const strength = fleetPresence(unit);
    sector[side] += strength;
    sector.fleets.push({ id: unit.id, name: unit.name, side, strength });
  }
  for (const battle of list(battles)) {
    if (battle && (!warId || battle.warId === warId) &&
        list(battle.sides).some(side => list(side).some(name => fold(name) === player))) include(battle);
  }
  return [...sectors.values()].map(s => ({ ...s, ...controlBalance(s.friendly, s.enemy) }));
}

// A single blockade cannot close more of the trading routes than its side
// controls. Every belligerent on that side can screen it. The local effects
// of hostile escorts in firing range are applied by the engine as before.
export function blockadeControl(fleet, fleets, wars, warId) {
  const region = seaSector(fleet.lng, fleet.lat)?.id;
  if (!region) return 1;
  const { own, foes } = belligerents(wars, fleet.key, warId);
  let ours = 0, theirs = 0;
  for (const unit of fleets) {
    if (seaSector(unit.lng, unit.lat)?.id !== region || own.has(unit.key) === foes.has(unit.key)) continue;
    if (own.has(unit.key)) ours += fleetPresence(unit);
    else theirs += fleetPresence(unit);
  }
  return controlBalance(ours, theirs).share ?? 1;
}
