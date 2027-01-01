/*! erafield | Existing land formations outside a command. AGPL-3.0-or-later (see LICENSE). */
import { assertActorStamp } from "../../server/runtimeActorTransition.js";
import { inSharedGame } from "../multiplayer/client/sharedGameBridge.js";
import { activateStanding, applyPost } from "./foreignForces.js";
import { unitSpeedCalendar } from "./militaryModifiers.js";
import { diffGameDays } from "./gameDates.js";
import { activeWars } from "./gameFeatures.js";
import { mutateWorldState, readGameData } from "./gameState.js";
import { kmOnMap, kmPerDay, seaShareOf } from "./unitMotion.js";
import { LAND_UNIT_TYPES, normalizeUnitTypes, unitFigures } from "./unitTypes.js";
import { eraSettingOf } from "./warSettings.js";

const fold = name => String(name || "").trim().toLowerCase();
const point = row => Number.isFinite(row?.lng) && Math.abs(row.lng) <= 180
  && Number.isFinite(row.lat) && Math.abs(row.lat) <= 90 && (row.lng !== 0 || row.lat !== 0);
const changed = "The formation or its orders changed. Check the roster and try again.";

// Keep expeditionary units on the map. Only a single eligible, uniquely
// identified formation can be handed to the native home forces adapter.
export function unassignedForces(world, country) {
  if (!fold(country)) return [];
  const units = world?.units ?? [];
  const hidden = new Set(), seen = new Set();
  for (const unit of units) {
    if (seen.has(unit?.id)) hidden.add(unit?.id);
    seen.add(unit?.id);
  }
  for (const front of world?.battlefields ?? []) {
    if (front?.status !== "closed") for (const entry of front?.named ?? []) hidden.add(entry.unitId);
  }
  const reserved = new Set();
  for (const front of world?.scenarioFronts ?? []) {
    for (const slot of front?.deployment ?? []) for (const id of slot?.ids ?? []) reserved.add(id);
  }
  const orders = new Map((world?.pendingUnitOrders ?? []).map(order => [order.unitId, order]));
  return units.filter(unit => unit?.id && !hidden.has(unit.id) && !unit.committedTo && !unit.covert
    && fold(unit.ownerCode ?? unit.owner) === fold(country) && point(unit)
    && LAND_UNIT_TYPES.includes(unit.type) && unit.status !== "pending" && unit.status !== "defeated" && (unit.strength ?? 100) > 0)
    .map(unit => {
      const order = orders.get(unit.id);
      const reason = order ? (order.targetLabel ? "Under orders · " + order.targetLabel : "Under orders")
        : reserved.has(unit.id) ? "Reserved for a front"
        : (unit.source === "ai" && !unit.frontService) || unit.raisedForWar ? "Under standing command"
        : unit.status && unit.status !== "idle" ? unit.status : "";
      return { unit, reason };
    });
}

// One destination, chosen from held cities on the current map. Use the same
// era, water share and scenario speed as advanceStandingOrders.
export function previewUnassigned(world, game, id, chart) {
  const row = unassignedForces(world, game.country).find(entry => entry.unit.id === id);
  if (!row || row.reason) throw new Error(changed);
  const { unit } = row;
  if (unit.frontService?.post) throw new Error(changed);
  const map = chart?.landingMap;
  const ownerAt = entry => {
    const region = map?.locate(entry.lng, entry.lat);
    return region && fold(map.holderOf(region));
  };
  const here = ownerAt(unit), country = fold(game.country);
  if (!here) throw new Error("Cannot verify who holds this position. Check the map and try again.");
  if (unit.frontService?.readyOn && (!game.gameDate || diffGameDays(unit.frontService.readyOn,game.gameDate) < 0))
    throw new Error("Training must finish before this formation can move.");
  const identity = { id, snapshot: JSON.stringify(unit), kind:unit.frontService?.kind, personnel:unit.frontService?.personnel };
  if (here === country) return { ...identity, action: "assign" };
  if (unit.type === "garrison") throw new Error("A fixed garrison stays at its post abroad.");
  let target, priority = -1;
  for (const city of map.cities ?? []) {
    if (!point(city) || !city.name || (city.capitalOwner && fold(city.capitalOwner) !== country)) continue;
    const rank = city.capitalOwner ? 2 : city.capital ? 1 : 0;
    if (rank < priority || (rank === priority && (city.population ?? 0) <= (target.population ?? 0))) continue;
    if (ownerAt(city) === country) { target = city; priority = rank; }
  }
  if (!target) throw new Error("No home city under your control could be found.");
  const km = kmOnMap(unit.lat, unit.lng, target.lat, target.lng);
  const seaShare = seaShareOf(unit, target, chart.sea ? ([x,y]) => !chart.sea(x,y) : null);
  const speed = kmPerDay(unit.type, game.gameDate || game.startDate, { era: eraSettingOf(world), seaShare, remainingKm: km })
    * unitFigures(normalizeUnitTypes(world.unitTypes), unit).speed;
  if (!(km > 0 && speed > 0)) throw new Error("This formation cannot travel to the selected city.");
  const days = unitSpeedCalendar(world, game.startDate)?.journeyDays(unit.ownerCode, game.gameDate || game.startDate, km, speed) ?? Math.ceil(km / speed);
  if (!Number.isFinite(days)) throw new Error("Unit speed is zero. This formation cannot move until the penalty lifts.");
  return { ...identity, action: "return", toLng: target.lng, toLat: target.lat, targetLabel: target.name,
    seaShare, days, distance: Math.round(km) };
}

export async function applyUnassigned(world, game, review, chart, absorb) {
  const current = previewUnassigned(world, game, review.id, chart);
  if (JSON.stringify(current) !== JSON.stringify(review)) throw new Error(changed);
  if (current.action === "assign") {
    const next = await absorb(world, game, current.id);
    const matches = next?.units?.filter(row => row.id === current.id) ?? [];
    if (matches.length !== 1 || !matches[0].committedTo) throw new Error("No home command can accept this formation here.");
    return next;
  }
  const { id, toLng, toLat, targetLabel, seaShare } = current;
  const issuedAt = new Date().toISOString();
  const order = { id: "return-" + id + "-" + issuedAt, unitId: id, kind: "move", toLng, toLat, targetLabel, seaShare,
    issuedAt, issuedRound: game.round ?? 0, targetId: "", radiusKm: 0, untilRound: 0, note: "" };
  return { ...world, pendingUnitOrders: [...(world.pendingUnitOrders ?? []), order],
    units: world.units.map(unit => unit.id === id ? { ...unit, status: "moving", posture: "", updatedAt: issuedAt } : unit) };
}

export async function sendUnassigned(review, { expectedActor, expectedGameId, expectedDate, turnRunning, readChart, absorb }) {
  const check = () => {
    if (!expectedActor || !expectedGameId || inSharedGame() || turnRunning() || !activeWars().battlefields)
      throw new Error("Return to an idle local campaign to change this formation’s orders.");
  };
  check();
  await mutateWorldState(async world => {
    const game = await readGameData({ force: true, strict: true });
    assertActorStamp(expectedActor, game);
    if (!expectedDate || expectedDate !== (game.gameDate || game.startDate)) throw new Error(changed);
    check();
    const chart = await readChart({ world, game });
    const next = review.rosterId ? activateStanding(world,game,chart,review.rosterId)
      : review.request ? applyPost(world, game, review, chart) : await applyUnassigned(world, game, review, chart, absorb);
    check();
    return next;
  }, { strictRead: true, matchWorld: true, expectedActor, expectedGameId });
}
