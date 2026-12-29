/*! erafield | Daily front equipment and deliveries. AGPL-3.0-or-later (see LICENSE). */
import { diffGameDays, isCanonicalGameDate } from "../gameDates.js";

// Only public counts can appear in dated reports. No reserve or future orders.
const ground = ["armour", "artillery", "transport", "airDefence"];
const keys = [["replacements"], ["missilesExpended"],
  ...["destroyed","repaired","delivered"].flatMap(k =>
    [...ground, ...(k === "destroyed" ? ["aircraft","drones"] : k === "delivered" ? ["aircraft"] : [])].map(type => [k,type]))];
const read = (o,[k,t]) => t ? o?.[k]?.[t] : o?.[k];
const put = (o,[k,t],v) => { if (t) (o[k] ??= {})[t] = v; else o[k] = v; };
const valid = n => Number.isSafeInteger(n) && n >= 0;
const pack = o => keys.map(k => read(o,k) ?? null);
function unpack(row) {
  const out = {};
  keys.forEach((key,i) => { if (valid(row[i])) put(out,key,row[i]); });
  return Object.keys(out).length ? out : null;
}
export function cleanMateriel(raw) { return unpack(pack(raw)); }

const book = new WeakMap();
const identity = name => name.trim().toLowerCase();
export function beginMateriel(battle, run, record, groundRules, airRules) {
  if (battle.home || !isCanonicalGameDate(run.input?.fromDate)) return;
  const prior = record && readMateriel(record.materiel,record);
  const old = prior?.rows.at(-1);
  const first = battle.sides.map((names,i) => {
    if (old) return old[i+1].slice();
    const known = names.map(name => groundRules.find(r => identity(r.owner) === identity(name)));
    const wings = names.map(airRules);
    return keys.map(([k,t]) => {
      if (k === "replacements") return 0;
      if (!names.length) return null;
      if (t === "aircraft") return wings.every(w => w?.aircraft != null) ? 0 : null;
      if (t === "drones") return wings.every(w => w?.drones > 0) ? 0 : null;
      if (k === "missilesExpended") return wings.every(w => w?.missiles > 0) ? 0 : null;
      return known.every(r => r?.stock?.[t] != null) ? 0 : null;
    });
  });
  const partial = prior?.partial || (!old && record?.warId && record.status !== "standing" && record.openedDate !== record.asOf);
  book.set(battle, { base: run.input.fromDate, first, rows: [], partial: !!partial });
}

// Per-front air operations are assigned by the engine before the troops move.
// Never copy a country's aggregate aircraft losses to every war.
const flight = new WeakMap();
export function clearAirTally(battle) { flight.delete(battle); }
export function airTally(battle,side,field,kind,n) {
  if (!valid(n) || !battle || !book.has(battle)) return;
  if (!flight.has(battle)) flight.set(battle,[{},{}]);
  const obj = flight.get(battle)[side], key = [field,kind];
  put(obj,key,(read(obj,key) ?? 0)+n);
}

export function recordMateriel(battle,day,gear,recruits) {
  const ledger = book.get(battle);
  if (!ledger || !battle.warId || battle.home || battle.status === "standing") return;
  const rows = ledger.rows;
  if (rows.at(-1)?.[0] === day) rows.pop();
  const prior = rows.at(-1);
  const values = [0,1].map(s => {
    const before = prior?.[s+1] ?? ledger.first[s];
    if (!day || day === battle.openedDay) return before.slice();
    const air = flight.get(battle)?.[s];
    return keys.map((key,i) => {
      if (before[i] === null) return null;
      const delta = key[0] === "replacements" ? recruits?.[s]?.delivered : read(gear?.[s],key) ?? read(air,key);
      return before[i] + (valid(delta) ? delta : 0);
    });
  });
  rows.push([day,...values]);
  if (rows.length > 732) rows.shift();
}
export function saveMateriel(battle,record) {
  const ledger = book.get(battle);
  if (ledger?.rows.length && record.warId && !record.home)
    record.materiel = { war:record.warId,base:ledger.base,rows:ledger.rows.slice(),...(ledger.partial ? {partial:true} : {}) };
}
export function readMateriel(raw,record) {
  if (!record?.warId || record.home || record.status === "standing" || raw?.war !== record.warId ||
      !isCanonicalGameDate(raw.base) || !Array.isArray(raw.rows) || raw.rows.length > 732) return null;
  let end = diffGameDays(raw.base,record.asOf);
  if (!Number.isFinite(end) || end < 0) return null;
  if (Number.isFinite(record.replay?.until)) {
    const offset = diffGameDays(raw.base,record.replay.d);
    if (!Number.isFinite(offset)) return null;
    end = Math.min(end, offset + record.replay.until);
  }
  const rows = [];
  for (const r of raw.rows) {
    if (!Array.isArray(r) || r.length !== 3 || !valid(r[0])) return null;
    if (r[0] > end) break;
    const prev = rows.at(-1);
    if (prev && prev[0] >= r[0]) return null;
    for (const s of [1,2]) {
      if (!Array.isArray(r[s]) || r[s].length !== keys.length) return null;
      for (let i=0;i<keys.length;i++) {
        const n = r[s][i];
        if (n !== null && !valid(n)) return null;
        if (prev && ((prev[s][i] === null) !== (n === null) || prev[s][i] > n)) return null;
      }
    }
    rows.push([r[0],r[1].slice(),r[2].slice()]);
  }
  return rows.length ? { war:raw.war,base:raw.base,rows,...(raw.partial === true ? {partial:true} : {}) } : null;
}
export function reportMateriel(record,date,daily=false) {
  const ledger = readMateriel(record?.materiel,record);
  if (!ledger || !isCanonicalGameDate(date) || (!daily && ledger.partial)) return null;
  const day = diffGameDays(ledger.base,date);
  const i = ledger.rows.findLastIndex(r => r[0] <= day);
  if (i < 0 || (daily && (ledger.rows[i][0] !== day || ledger.rows[i-1]?.[0] !== day-1))) return null;
  return [1,2].map(s => unpack(ledger.rows[i][s].map((n,k) => daily && n != null ? n - ledger.rows[i-1][s][k] : n)));
}
