/*! erafield | Carrier decks use the fleet ledger. AGPL-3.0-or-later (see LICENSE). */
import { addGameDays, diffGameDays } from "./gameDates.js";
import { eraOf } from "./unitMotion.js";
import { HOME_WATERS_KM, REFIT_DAYS } from "./naval/engine.js";
import { fleetRegistry, fittingUntilDate } from "./naval/fleetRegistry.js";
import { normalizeWarResources, resourcesOf } from "./warResources.js";
import { baseKey, baseId, readCarriers, MAX_BASES } from "./fronts/airBasesConfig.js";

export const DECK_COST = 40;
export const DECK_DAYS = 90;
export const DECK_SIZE = 48;
const rows = value => Array.isArray(value) ? value : [];
export const carrierOrders = world => [
  ...readCarriers(world?.warSettings?.airBases?.carriers),
  ...readCarriers(world?.airCampaign?.basing?.carriers, true),
];
export const deckId = fleetId => baseId("carrier:" + fleetId);

function fleetBusy(world, ship, date) {
  return fittingUntilDate(ship, date) || ship.posture === "withdrawing" ||
    rows(world?.navalRefits).some(r => {
      if (r?.id !== ship.id || r.owner !== ship.ownerCode) return false;
      const age = diffGameDays(r.date, date);
      return age != null && age >= 0 && age + 1 < REFIT_DAYS;
    });
}

// One observation for each live carrier at dawn. The location in a saved air
// report can be out of date by a day. It can never put a lost deck back at sea.
export function deckStations(world, date, units = world?.units, refitting) {
  const orders = carrierOrders(world);
  if (!orders.length || eraOf(date, world?.warSettings?.era) < 2) return [];
  const byHull = new Map();
  for (const order of orders) if (!byHull.has(order.fleetId)) byHull.set(order.fleetId, order);
  const stations = [];
  for (const ship of fleetRegistry(units)) {
    const order = byHull.get(ship.id);
    if (!order || baseKey(ship.ownerCode) !== baseKey(order.owner)) continue;
    const fitting = order.readyOn && !(diffGameDays(order.readyOn, date) >= 0);
    const busy = fitting || refitting?.has(ship.id) || fleetBusy(world, ship, date);
    const condition = busy ? 0 : Math.max(0, Math.min(100, Math.floor(ship.strength)));
    stations.push({ id: deckId(ship.id), type: "deck", source: "carrier", owner: ship.ownerCode,
      fleetId: ship.id, name: ship.name || "Carrier", lng: ship.lng, lat: ship.lat, condition,
      ...(fitting ? { readyOn: order.readyOn } : {}), capacity: order.capacity,
      available: Math.floor(order.capacity * condition / 100), used: 0 });
  }
  return stations;
}

export function commissionDeck(world, state, fleetId, { player, date, naval, chart }) {
  const ship = fleetRegistry(world.units).find(u => u.id === fleetId && baseKey(u.ownerCode) === baseKey(player));
  if (!naval || !ship || ship.id.length > 190 || ship.strength < 50 || eraOf(date, world?.warSettings?.era) < 2
      || fleetBusy(world, ship, date) || carrierOrders(world).some(o => o.fleetId === ship.id))
    return { error: "Select an available fleet without a carrier." };
  if (!chart?.sea?.(ship.lng, ship.lat) || !chart.landNear?.(player, ship.lng, ship.lat, HOME_WATERS_KM)
    || !chart.coastOff?.(player, [ship.lng, ship.lat])) return { error: "Return the fleet to home waters first." };
  const warResources = normalizeWarResources(world.warResources);
  const value = resourcesOf(warResources, player) - DECK_COST;
  if (value < 0) return { error: "Insufficient war resources for a carrier." };
  const others = warResources.filter(row => baseKey(row.country) !== baseKey(player));
  const funded = normalizeWarResources([...others, { country: player, value }]);
  const readyOn = addGameDays(date, DECK_DAYS);
  if (!readyOn || funded.length !== others.length + 1 || rows(state.carriers).length >= MAX_BASES)
    return { error: "This carrier order cannot be recorded." };
  const carriers = [...rows(state.carriers), { fleetId, owner: player, capacity: DECK_SIZE, readyOn }];
  const airCampaign = { ...world.airCampaign, basing: { ...state, carriers } };
  return { world: { ...world, airCampaign, warResources: funded } };
}
