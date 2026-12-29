/*! erafield | Ground personnel and losses before reinforcements. AGPL-3.0-or-later (see LICENSE). */
import { groundDayOf, takeGroundLoss, normalizeGroundRules } from "./groundEquipment.js";
import { beginMateriel, recordMateriel, saveMateriel, reportMateriel } from "./materiel.js";
import { warCapabilitiesOf } from "../warSettings.js";
import { replacementsOf } from "./replacement.js";
export const frontDayMateriel = (record,date) => reportMateriel(record,date,true);
import { diffGameDays, isCanonicalGameDate } from "../gameDates.js";
import { menOf } from "./manpower.js";

// One counter can represent a different number of people on each side and
// even within a coalition. Convert points at the time of the loss. Never
// derive casualties from the two strengths in a report or the slots left
// empty after a transfer, transport, withdrawal or disbandment.
const ledgers = new WeakMap();
const MAX_ROWS = 732;
const count = n => Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER;
const points = (ledger, name, troop) => {
  if (troop.personnel) return troop.personnel / 100;
  if (!ledger.rates.has(name)) ledger.rates.set(name, menOf(ledger.run, name) / 100);
  return ledger.rates.get(name);
};

export function beginPersonnel(battle, run, record) {
  const base = run.input?.fromDate;
  if (!isCanonicalGameDate(base) || battle.home) return;
  if (Array.isArray(run.battles)) beginMateriel(battle, run, record, normalizeGroundRules(run.input.warSettings?.groundEquipment),
    owner => warCapabilitiesOf(run.input, base, owner));
  const prior = record && readPersonnel(record.personnel, record);
  const end = prior?.rows.at(-1);
  // A legacy save already in progress has no evidence for its earlier losses.
  const unknown = record?.warId && record.status !== "standing" && (!end
    ? record.openedDate !== record.asOf : prior.partial);
  ledgers.set(battle, { run, base, rates: new Map(), rows: [], partial: Boolean(unknown),
    lost: end ? end.slice(3, 5) : [0, 0] });
}

// This is the original strength write, with only the decrement accounted
// for. Clamp overkill for the report without changing combat arithmetic.
export function takeLoss(battle, side, troop, remaining, capture = false) {
  const before = troop.strength;
  troop.strength = remaining;
  const gear = takeGroundLoss(battle, side, troop, before, remaining, capture);
  const ledger = ledgers.get(battle);
  if (!ledger || !(before > 0) || !(remaining < before) || !battle.warId || battle.status !== "active") return;
  const name = battle.sides[side][troop.owner];
  ledger.lost[side] += (before - Math.max(0, remaining)) * points(ledger, name, troop);
  return gear;
}

// The recorder's day runs from 0. Keep precise totals so splitting a skip
// into separate turns and saving in between does not round every day's cost.
export function recordPersonnel(battle, day) {
  const ledger = ledgers.get(battle);
  if (!ledger || !battle.warId || battle.home || battle.status === "standing") return;
  recordMateriel(battle, day, groundDayOf(battle), replacementsOf(battle));
  const current = battle.troops.map((troops, side) => {
    let n = 0;
    for (const troop of troops) {
      if (troop.strength > 0) n += troop.strength * points(ledger, battle.sides[side][troop.owner], troop);
    }
    return Math.round(n);
  });
  const row = [day, ...current, ...ledger.lost];
  if (!row.every(count)) return;
  const rows = ledger.rows;
  if (rows.at(-1)?.[0] === day) rows.pop();
  rows.push(row);
  if (rows.length > MAX_ROWS) rows.shift();
}

export function savePersonnel(battle, record) {
  const ledger = ledgers.get(battle);
  if (!ledger?.rows.length || !record.warId || record.home) return;
  saveMateriel(battle,record);
  record.personnel = { war: record.warId, base: ledger.base, rows: ledger.rows.map(row => row.slice()),
    ...(ledger.partial ? { partial: true } : {}) };
}

export function readPersonnel(raw, record) {
  if (!record?.warId || record.home || record.status === "standing" || raw?.war !== record.warId ||
      !isCanonicalGameDate(raw.base) || !Array.isArray(raw.rows) || raw.rows.length > MAX_ROWS) return null;
  let end = diffGameDays(raw.base, record.asOf);
  if (!Number.isFinite(end) || end < 0) return null;
  if (Number.isFinite(record.replay?.until)) {
    const start = diffGameDays(raw.base, record.replay.d);
    if (!Number.isFinite(start)) return null;
    end = Math.min(end, start + record.replay.until);
  }
  const rows = [];
  for (const row of raw.rows) {
    if (!Array.isArray(row) || row.length !== 5 || !row.every(count) ||
        !row.slice(0, 3).every(Number.isSafeInteger)) return null;
    if (row[0] > end) break;
    const prev = rows.at(-1);
    if (prev && (row[0] <= prev[0] || row[3] < prev[3] || row[4] < prev[4])) return null;
    rows.push(row.slice());
  }
  return rows.length ? { war: record.warId, base: raw.base, rows, ...(raw.partial === true ? { partial: true } : {}) } : null;
}

// Separate daily reports also work for turns played after loading a save
// that predates the ledger. Never claim zero for a missing or hidden day.
export function frontDayCasualties(record, date) {
  const ledger = readPersonnel(record?.personnel, record);
  if (!ledger || !isCanonicalGameDate(date)) return null;
  const day = diffGameDays(ledger.base, date);
  const i = ledger.rows.findIndex(row => row[0] === day);
  if (i <= 0 || ledger.rows[i - 1][0] !== day - 1) return null;
  return [3, 4].map(column => Math.round(ledger.rows[i][column]) - Math.round(ledger.rows[i - 1][column]));
}

// Side order is the battlefield's. The war overview aligns it to the war.
// Committed here means current strength plus ground casualties. It cannot
// count unique people who withdrew alive to serve on a different front.
export function frontPersonnel(record, date = record?.asOf) {
  const ledger = readPersonnel(record?.personnel, record);
  const through = ledger && diffGameDays(ledger.base, date);
  const row = Number.isFinite(through) ? ledger.rows.findLast(r => r[0] <= through) : null;
  const gear = reportMateriel(record,date);
  return [0, 1].map(side => {
    const current = row ? row[1 + side] : null;
    const casualties = row && !ledger.partial ? Math.round(row[3 + side]) : null;
    return { committed: casualties == null ? null : current + casualties, current, casualties, ...(gear?.[side] ? { materiel: gear[side] } : {}) };
  });
}
