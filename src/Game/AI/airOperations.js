/*! erafield - connect an air campaign to the dated fleet ledger. AGPL-3.0-or-later (see LICENSE). */
import { fittingUntilDate } from "../../runtime/naval/fleetRegistry.js";
import { wingTrainingUntil } from "../../runtime/fronts/airReadiness.js";
import { AIR_ARM_UNIT } from "../../runtime/fronts/airStrike.js";
import { hostilities } from "../../runtime/naval/engine.js";
import { kmBetween, measureOptions } from "../../runtime/fronts/worldGrid.js";

const fold = (s) => String(s ?? "").trim().toLowerCase();
const position = (v) => Number.isFinite(v?.lng) && Number.isFinite(v?.lat) && Math.abs(v.lat) <= 90;

export { homeStations } from "../../runtime/fronts/airPatrol.js";

export const airStations = ({ wars, units, refitting, homes, map, date }) => {
  const { enemies, hostile } = hostilities(wars);
  const ships = (units ?? []).filter((u) => u?.type === "naval" && u.id && u.strength > 0 && position(u)
    && enemies.has(fold(u.ownerCode)) && !refitting?.has(u.id) && u.posture !== "withdrawing"
    && !u.storyVessel && !fittingUntilDate(u, date) && !["pending", "defeated"].includes(u.status));
  const options = measureOptions(map);
  const near = (a, b) => kmBetween(a.lng, a.lat, b.lng, b.lat, options) < 450;
  const stations = [];
  for (const home of homes) if (enemies.has(fold(home.owner))) {
    const threat = (units ?? []).some((u) => u?.type === "air" && u.strength > 0 && position(u)
      && !wingTrainingUntil(u, date) && u.status !== "pending" && hostile(fold(home.owner), fold(u.ownerCode)) && near(home, u));
    stations.push({ ...home, threat });
  }
  for (const u of ships) {
    const threat = ships.some((v) => hostile(fold(u.ownerCode), fold(v.ownerCode)) && near(u, v));
    stations.push({ owner: u.ownerCode, type: "naval", id: u.id, name: u.name, lng: u.lng, lat: u.lat, threat });
  }
  return stations;
};

// Prior saves may already have raids committed on the opening day. Debit
// that one assignment once. A missing, captured or out-of-range wing did
// not fly. Real units already carry the loss in their revised strength.
export const legacyAirCommitments = ({ strikes, unitChanges }) => {
  const active = strikes.filter((s) => !["gone", "out of reach"].includes(s.outcome));
  const real = new Set(unitChanges.map((c) => c.unitId).filter((id) => !id.startsWith(AIR_ARM_UNIT)));
  const losses = new Map();
  for (const row of active) {
    if (row.unitId.startsWith(AIR_ARM_UNIT)) losses.set(row.owner, (losses.get(row.owner) ?? 0) + row.lost);
    else real.add(row.unitId);
  }
  return {
    airCommitted: [...real],
    airCommittedCountries: [...losses.keys()],
    airCommittedLosses: [...losses].map(([owner, loss]) => ({ owner, loss })),
  };
};

// A fighter assigned to cover a fleet cannot support another one, even
// when both stations occupy the same sea cell. Supply a bounded strength
// fraction for the engagement and blockade calculations of this day alone.
export const navalAirCover = (rows, units, refitting, date) => {
  const fleets = new Map(units.filter((u) => u?.type === "naval" && !u.storyVessel && !fittingUntilDate(u, date) && !refitting.has(u.id)).map((u) => [u.id, u]));
  const cover = new Map();
  for (const wing of rows ?? []) {
    const fleet = fleets.get(wing.station);
    if (!fleet || wing.reason || wing.mission !== "naval" || fold(fleet.ownerCode) !== fold(wing.owner)
      || !(wing.strength > 0) || !Number.isFinite(wing.strength)) continue;
    const factor = Number.isFinite(wing.flown) ? Math.min(1, wing.flown / 12) : 1;
    if (factor > 0) cover.set(wing.station, Math.min(1, (cover.get(wing.station) ?? 0) + factor * wing.strength / 100));
  }
  return cover;
};
