/*! erafield | Native fleet identity, shared by peacetime and wartime. AGPL-3.0-or-later. */
import { addGameDays, diffGameDays } from "../gameDates.js";
// Same up-front investment as a line armoured division.
export const FLEET_RESERVE = 22;
export const FITTING_OUT_DAYS = 10;
export function fittingUntilDate(unit,date) {
  if (unit?.type !== "naval") return null;
  const until = unit.frontService?.readyOn || (unit.commissionedOn && addGameDays(unit.commissionedOn, FITTING_OUT_DAYS));
  return until && (diffGameDays(date, until) ?? 1) > 0 ? until : null;
}
// Map placements, adviser requests and commissioned ships already share an
// identity in world.units. Consult this view without making a second save list.
const clean = value => String(value ?? "").replace(/\s+/g," ").trim();
const fold = value => clean(value).toLowerCase();
const coordinate = value => value !== null && value !== "" && Number.isFinite(Number(value));
export const pendingFleet = unit => fold(unit?.status) === "pending" || unit?.pending === true;
export function fleetRegistry(units, { includePending = false, includeCommitted = false } = {}) {
  const seen = new Set();
  const fleets = [];
  for (const unit of Array.isArray(units) ? units : []) {
    if (fold(unit?.type) !== "naval") continue;
    const id = clean(unit.id);
    // Keep the first identity in save order, including if inactive. A stale
    // duplicate must never bring back a sunk ship or bypass confirmation.
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (unit.storyVessel || !clean(unit.ownerCode) || !(Number(unit.strength) > 0) || !Number.isFinite(Number(unit.strength))
      || unit.sunk || fold(unit.status) === "defeated" || !coordinate(unit.lng) || !coordinate(unit.lat)
      || Math.abs(Number(unit.lat)) > 90 || (!includePending && pendingFleet(unit))
      || (!includeCommitted && clean(unit.committedTo))) continue;
    fleets.push(unit);
  }
  return fleets;
}
