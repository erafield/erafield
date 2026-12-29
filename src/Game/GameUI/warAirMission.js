/*! erafield - War Room air orders and mission reports. AGPL-3.0-or-later (see LICENSE). */
import { diffGameDays } from "../../runtime/gameDates.js";
import { wingTrainingUntil } from "../../runtime/fronts/airReadiness.js";
import { AIR_PRIORITIES } from "../../runtime/fronts/airCampaign.js";
import { projectorOf } from "../../runtime/fronts/frame.js";
import { foldBattlefieldName } from "../../runtime/fronts/record.js";

const list = (items) => Array.isArray(items) ? items : [];
const fold = (text) => String(text ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const points = (v) => Number.isFinite(v) && v >= 0 ? v : null;
const priorities = new Set(AIR_PRIORITIES);

// An ally's scouting bonus or an earlier flight elsewhere cannot disclose
// a staff movement. Only pre-campaign reports lack daily sortie evidence.
export function airObservedMovement(campaign, record, side, country, date) {
  const air = record?.brief?.air;
  if (!air?.effects && !air?.sorties && !campaign?.asOf && !list(campaign?.wings).length) {
    return Number(air?.wings?.[side]) > 0;
  }
  const owner = fold(country);
  const front = foldBattlefieldName(record?.name);
  if (owner && front && record?.status === "active" && diffGameDays(record.asOf, date) === 0
    && diffGameDays(campaign?.asOf, date) === 0 && list(campaign?.operations).some(row =>
      fold(row?.owner) === owner && foldBattlefieldName(row.battlefield) === front
      && row.warId === (record.warId ?? "") && diffGameDays(row.date, date) === 0
      && row.drones > 0 && row.recon >= .01)) return true;
  if (!owner || !front || record?.status !== "active" || !(air?.effects?.[side]?.recon > 0)
    || !(air?.sorties?.[side] > 0) || diffGameDays(record.asOf, date) !== 0
    || diffGameDays(campaign?.asOf, date) !== 0) return false;
  return list(campaign?.wings).some((wing) => fold(wing?.owner) === owner
    && foldBattlefieldName(wing.battlefield) === front && wing.mission === "recon"
    && !wing.reason && wing.sorties > 0);
}

// Interpret a front overview or an individual sample. A wing's
// range is not evidence that either side has control of the air.
export function airMargin(record, side) {
  const air = record?.brief?.air;
  const known = (air?.holds === 0 || air?.holds === 1) && (side === 0 || side === 1)
    && points(air.superiority) != null && air.superiority <= 1;
  // Superiority is the winning margin divided by combined weight. A tie
  // has no winner even if the simulator uses side zero to break ties.
  return known ? (air.holds === side ? 1 : -1) * air.superiority : null;
}

// A map-reading convention only. The middle ten percentage points of
// the power bar are a close contest. The actual share remains visible.
export const airControl = (margin) => !Number.isFinite(margin) ? "unknown"
  : Math.abs(margin) <= 0.1 ? "contested" : margin > 0 ? "friendly" : "enemy";

export const AIR_TINT = Object.freeze({
  friendly: "#43e18f", contested: "#ffda48", enemy: "#ff4854", unknown: "#bccbdd",
});

// The front's public observation is side-wide. Individual wings, standing
// orders and the full turn ledger belong to a country, even in a coalition.
export function airPicture({ campaign, country, record, side, units, date=record?.asOf || campaign?.asOf }) {
  const owner = fold(country);
  const own = (row) => Boolean(owner) && fold(row?.owner) === owner;
  const front = foldBattlefieldName(record?.name);
  const here = (row) => Boolean(front) && foldBattlefieldName(row?.battlefield) === front;
  const policy = list(campaign?.priorities).find(row => own(row) && here(row));
  const priority = policy?.priority;
  const stock = list(campaign?.stocks).find(own);
  const operation = list(campaign?.operations).find(row => own(row) && here(row)
    && row.warId === (record?.warId ?? "") && diffGameDays(row.date, campaign?.asOf) === 0
    && diffGameDays(row.date, record?.asOf) === 0);
  const air = record?.brief?.air;
  const margin = airMargin(record, side);
  const aircraft = list(units).filter((row) => owner && fold(row?.ownerCode) === owner && fold(row.type) === "air");
  const names = new Map(aircraft.map((row) => [row.id, row.name]));
  const wings = list(campaign?.wings).filter(own).map((row, i) => ({
    aircraft: points(row.aircraft), ready: points(row.ready), assigned: points(row.assigned),
    flown: points(row.flown), delivery: row.delivery === true,
    number: i + 1,
    id: row.id, name: row.name || names.get(row.id), arm: row.arm, strength: points(row.strength),
    mission: row.mission, reason: row.reason, battlefield: row.battlefield, station: row.station,
    lng: row.lng, lat: row.lat, targetLng: row.targetLng, targetLat: row.targetLat,
  }));
  // Include new wings even if today's flight report predates their creation.
  // Never add to national totals or duplicate a reported wing.
  const beforeFirst=!campaign?.asOf && !wings.length;
  const reported=new Set(wings.map(row=>row.id));
  for (const unit of aircraft) {
    if (!unit.id || reported.has(unit.id) || unit.covert || !(unit.strength>0) || fold(unit.status)==="defeated"
      || !Number.isFinite(unit.lng) || !Number.isFinite(unit.lat)) continue;
    const trainingUntil=wingTrainingUntil(unit,date);
    if (!beforeFirst && !trainingUntil && unit.frontService?.kind!=="wing") continue;
    reported.add(unit.id);
    wings.push({id:unit.id,name:unit.name,number:wings.length+1,mission:"pending",trainingUntil,
      strength:points(unit.strength),lng:unit.lng,lat:unit.lat});
  }
  const frame = record?.frame;
  const centre = (margin != null || operation) && frame ? projectorOf(frame).toLngLat(frame.cols / 2, frame.rows / 2) : null;
  return {
    centre, stock, policy, operation,
    priority: priorities.has(priority) ? priority : "auto",
    margin, share: margin != null ? (1 + margin) * 50 : null,
    sides: [side, 1 - side].map((s) => ({
      names: list(record?.sides?.[s]), wings: points(air?.wings?.[s]),
      sorties: points(air?.sorties?.[s]), loss: points(air?.losses?.[s]), mission: air?.missions?.[s],
    })),
    effects: air?.effects?.[side] ?? null,
    strike: air?.holds === side && air?.strike === true ? points(air.effects?.[side]?.strike) : null,
    local: wings.filter(here),
    away: wings.filter((wing) => !here(wing)),
    report: list(campaign?.report).filter(own).map((row) => ({
      mission: row.mission, battlefield: row.battlefield, station: row.station,
      sorties: points(row.sorties), loss: points(row.loss), aircraftLost: points(row.aircraftLost),
    })),
  };
}

// A scrubbed order still has a nominal sortie count. A raid turned back
// can carry the structure's pre-existing status even though no bombs fell.
// Only report the phases that actually happened.
export const airDebrief = (strike) => {
  const flew = strike.outcome !== "gone" && strike.outcome !== "out of reach";
  const reached = flew && strike.outcome !== "turned back";
  let friendly = 0;
  let other = 0;
  if (reached) {
    for (const hit of strike.hits) {
      if (hit.own) friendly += hit.n;
      else other += hit.n;
    }
  }
  return { flew, reached, friendly, other };
};
