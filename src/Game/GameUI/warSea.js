/*! erafield - the player's naval reports and refit dates. AGPL-3.0-or-later. */
import { addGameDays, compareGameDatesNewestFirst, diffGameDays, isCanonicalGameDate } from "../../runtime/gameDates.js";
import { normalizeBlockades } from "../../runtime/naval/blockade.js";
import { REFIT_DAYS } from "../../runtime/naval/engine.js";
import { normalizeSeaBattles } from "../../runtime/naval/record.js";

const fold = (name) => String(name ?? "").replace(/\s+/g, " ").trim().toLowerCase();

// The retained battle ledger has names, not hull IDs. Keep even a lost fleet in
// its dated report, never attaching the losses to a current namesake. The map
// shows all engagements, but the drawer only reports our own participants.
export function seaReports({ battles, blockades, country, date }) {
  const viewer = fold(country);
  if (!viewer) return [];
  const ours = (name) => fold(name) === viewer;
  const reports = [];
  for (const battle of normalizeSeaBattles(battles)) {
    const age = diffGameDays(battle.date, date);
    if (age === null || age < 0 || Math.abs(battle.lat) > 90) continue;
    const side = battle.sides.findIndex(names => names.some(ours));
    if (side < 0 || battle.sides[1 - side].some(ours)) continue;
    const fleets = battle.fleets[side].filter(fleet => ours(fleet.owner));
    if (!fleets.length) continue;
    reports.push({
      kind: "battle", battle, id: battle.id, date: battle.date, place: battle.place,
      lng: battle.lng, lat: battle.lat, fleets,
      opponents: battle.sides[1 - side],
      result: battle.winner < 0 ? "draw" : battle.winner === side ? "won" : "lost",
    });
  }
  reports.sort((a, b) => compareGameDatesNewestFirst(a.date, b.date));

  // Pressure is the combined effect along a coast. It cannot be credited
  // to a particular fleet, even when that fleet has a blockade order.
  for (const entry of normalizeBlockades(blockades)) {
    const home = ours(entry.country);
    if (!home && !entry.by.some(ours)) continue;
    reports.push({
      kind: "blockade", country: entry.country, home,
      cut: Math.round(entry.pressure * 100), days: entry.days,
    });
  }
  return reports;
}

// Only the authoritative campaign clock can give a refit date. The host
// doesn't project it to other seats. Missing clocks carry no readiness claim.
export function fleetRefits({ fleets, refits, country, date }) {
  const dates = new Map();
  const viewer = fold(country);
  if (!viewer || !Array.isArray(refits) || !refits.length) return dates;
  const ownIds = new Set(fleets.map(fleet => fleet.id));
  for (const entry of refits) {
    if (!ownIds.has(entry?.id) || fold(entry.owner) !== viewer || !isCanonicalGameDate(entry.date)) continue;
    const age = diffGameDays(entry.date, date);
    if (age === null || age < 0 || age >= REFIT_DAYS) continue;
    const ready = addGameDays(entry.date, REFIT_DAYS);
    if (ready) dates.set(entry.id, ready);
  }
  return dates;
}
