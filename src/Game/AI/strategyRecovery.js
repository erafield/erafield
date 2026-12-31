/*! erafield (generated strategy operation recovery) - AGPL-3.0-or-later (see LICENSE). */
import { DEFAULT_STAT_INDEX_ROWS } from "../../runtime/statIndexDefinitions.js";
import { POLITICAL_STRATEGY_CLAIM_FIELDS } from "./politicalClaimWire.js";

const fields = new Set([...POLITICAL_STRATEGY_CLAIM_FIELDS,"domesticPressures"]);
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const only = (value,key) => record(value) && Object.keys(value).length === 1 && Object.hasOwn(value,key);
const text = value => typeof value === "string" && value.trim().length > 0;

const indices = new Set(DEFAULT_STAT_INDEX_ROWS.map(row => row.key));

// Some providers repeat a country's stat reading as a strategy patch on
// the same event. Discard only an exact, redundant copy. Never create a
// new stat write, change its target or remove a conflicting measurement.
export function duplicatesCountryStat(packed,event) {
  if (packed?.op !== "set-strategy" || !text(packed.polityKey) || !text(packed.argsJson) ||
      Object.keys(packed).some(key=>!["op","polityKey","argsJson"].includes(key)) ||
      event?.scriptedBeat || event?.politicalClaims || !Array.isArray(event?.impacts?.polityChanges)) return false;
  let args;
  try { args = JSON.parse(packed.argsJson); } catch { return false; }
  if (!only(args,"patch") || !record(args.patch) ||
      Object.keys(args.patch).length !== 1 || memberCount(packed.argsJson) !== 2) return false;
  const [[key,value]] = Object.entries(args.patch);
  if (!indices.has(key) || fields.has(key) || !Number.isFinite(value) || value < 0 || value > 100) return false;
  const changes = event.impacts.polityChanges.filter(row => row?.code === packed.polityKey);
  if (changes.length !== 1 || changes[0].operation !== "update") return false;
  const stats = changes[0].stats;
  const sources = [stats?.customStats,stats?.indices].filter(row => record(row) && Object.hasOwn(row,key));
  return sources.length === 1 && sources[0][key] === value;
}

const memberCount = json => json.replace(/"(?:\\.|[^"\\])*"/g,"").split(":").length-1;

// Generated operations only. The caller still checks native shape, authority,
// target and claim coverage. A failed operation supplies no partial patch.
export function recoverGeneratedStrategy(packed) {
  if (typeof packed?.op !== "string" || packed.op.trim() !== "set-strategy") return {packed,error:""};
  const reject = error => ({packed,error});
  if (!text(packed.polityKey) || !text(packed.argsJson)
    || Object.keys(packed).some(key => !["op","polityKey","argsJson"].includes(key))) {
    return reject("Invalid set-strategy operation envelope.");
  }
  let args;
  try { args = JSON.parse(packed.argsJson); }
  catch { return reject("Invalid set-strategy JSON."); }

  // Accept the fields directly or inside one strategy wrapper, optionally
  // under the standard patch. Never merge siblings or extract part of a list.
  const wrapped = only(args,"patch");
  const body = wrapped ? args.patch : args;
  const nested = only(body,"strategy");
  const patch = nested ? body.strategy : body;
  const keys = record(patch) ? Object.keys(patch) : [];
  if (!keys.length || keys.some(key => !fields.has(key))) {
    return reject("A strategy patch can contain only goals, fears, ambitions and domesticPressures.");
  }
  // JSON.parse silently accepts repeated members, including escaped spellings.
  // Count object separators outside quoted strings before trusting the result.
  const members = memberCount(packed.argsJson);
  if (members !== keys.length + Number(wrapped) + Number(nested)) {
    return reject("Ambiguous set-strategy fields.");
  }
  for (const key of keys) {
    // Match the native actor limit. An explicit [] clears this field.
    const values = patch[key];
    if (!Array.isArray(values) || values.length > 32 || !values.every(text)) {
      return reject("Strategy values must be arrays of up to 32 non-empty strings.");
    }
  }
  if (wrapped && !nested) return {packed,error:""};
  return {packed:{...packed,argsJson:JSON.stringify({patch})},error:""};
}
