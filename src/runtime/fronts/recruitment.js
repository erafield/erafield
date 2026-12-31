/*! erafield | Home divisions. AGPL-3.0-or-later (see LICENSE). */
import { unitFigures } from "../unitTypes.js";
import { addGameDays, diffGameDays, isCanonicalGameDate } from "../gameDates.js";
import { normalizeWarResources, resourcesOf } from "../warResources.js";
import { TROOP_ATTACK, TROOP_DEFENCE, MAX_COMMANDS, REINFORCE_MOST } from "./constants.js";
import { decodeTroops } from "./codec.js";

import { validPattern, pattern, kitScale } from "./divisionDesigns.js";

export function formationPlan(raw = {}) {
  if (!validPattern(raw)) return null;
  const { base, specialty, support } = raw;
  const kind = base === "garrison" ? 0 : ["infantry", "armor", "artillery"].indexOf(base);
  const heavy = specialty === "breakthrough", guard = specialty === "defensive";
  const engineers = support === "engineers", recon = support === "recon";
  const scale = kitScale(raw);
  const reserve = Math.ceil(([8,22,15][kind] + (heavy ? 12 : guard ? 3 : 0) + (engineers ? 5 : recon ? 4 : 0)) * scale);
  const monthly = Math.ceil(([3,9,6][kind] + (heavy ? 6 : guard ? 1 : 0) + (engineers ? 3 : recon ? 2 : 0)) * scale);
  const days = Math.ceil(([7,17,12][kind] + (heavy ? 7 : guard ? 2 : 0) + (engineers ? 4 : recon ? 3 : 0)) * scale);
  const power = scale < 1 ? 0.8 : scale > 1 ? 1.15 : 1;
  const attack = ((heavy ? 1.35 : guard ? 0.8 : 1) + (recon ? 0.15 : 0)) * power;
  const defence = ((heavy ? 0.8 : guard ? 1.25 : 1) + (engineers ? 0.3 : 0)) * power;
  return { kind, reserve, monthly, days, attack, defence,
    attackRating: Math.round(100 * attack * TROOP_ATTACK[kind]),
    defenceRating: Math.round(100 * defence * TROOP_DEFENCE[kind]) };
}

// The Unit library, Division Designer and recruitment forecast all show the
// same trained ratings. Keep the two rounding steps of the original preview.
export function divisionRatings(draft, types) {
  const plan = formationPlan(draft);
  if (!plan) return null;
  const { attack, toughness, speed } = unitFigures(types, draft);
  return {
    plan, speed,
    attack: Math.round(plan.attackRating * attack),
    defence: Math.round(plan.defenceRating * toughness),
  };
}

export function recruitOf(raw, kind) {
  const plan = raw && formationPlan(raw);
  if (!plan || plan.kind !== kind || !isCanonicalGameDate(raw.raised)) return null;
  const name = divisionName(raw.name);
  return { ...pattern(raw), raised: raw.raised, ...(name ? { name } : {}) };
}

export const DIVISION_NAME_MAX = 68;
export const RECRUIT_BATCH_MAX = REINFORCE_MOST;

// A training place is paid for and committed to the roster immediately.
// The division can be assigned a line in advance, but cannot leave early.
export function trainingOf(recruit, date) {
  const total = formationPlan(recruit)?.days;
  if (!total || !isCanonicalGameDate(recruit?.raised)) return { ready: null, days: 0, total: 0, percent: 100 };
  const ready = addGameDays(recruit.raised, total);
  const days = Math.min(total, Math.max(0, diffGameDays(date, ready) ?? total));
  return { ready, days, total, percent: Math.floor((total - days) * 100 / total) };
}

export const trainedForDuty = (troop, date) => !troop?.recruit || trainingOf(troop.recruit, date).days === 0;
export const divisionName = raw => typeof raw === "string"
  ? [...raw.normalize("NFC").replace(/[\p{Cc}\p{Cf}<>]/gu, " ").replace(/\s+/gu, " ").trim()].slice(0, DIVISION_NAME_MAX).join("").trim()
  : "";

export function batchSize(count = 1) {
  if (!Number.isInteger(count) || count < 1 || count > RECRUIT_BATCH_MAX) throw new Error("Choose between 1 and 60 divisions.");
  return count;
}

export function recruitDraft(raw) {
  if (!raw || !formationPlan(raw) || !Number.isInteger(raw.count) || raw.count < 1 || raw.count > RECRUIT_BATCH_MAX) return null;
  const { count, command, point } = raw;
  const names = Array.isArray(raw.names) && raw.names.length === count ? raw.names.map(divisionName) : [];
  return { ...pattern(raw), count, name: divisionName(raw.name),
    ...(names.length && names.every(Boolean) ? { names } : {}),
    ...(Number.isInteger(command) && command >= 0 && command < MAX_COMMANDS ? { command } : {}),
    ...(Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)
      && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90 ? { point: [...point] } : {}) };
}

export function batchNames({ count, names, name }, startIndex, used = []) {
  const taken = new Set(used.map(s => divisionName(s).toLowerCase()).filter(Boolean));
  const stem = divisionName(name);
  return Array.from({ length: batchSize(count) }, (_, index) => {
    const number = startIndex + index + 1;
    let candidate = (Array.isArray(names) && divisionName(names[index])) || (stem ? (count > 1 ? divisionName(number + ". " + stem) : stem) : "");
    if (candidate && taken.has(candidate.toLowerCase())) {
      const base = candidate;
      let serial = number;
      do { candidate = divisionName(serial++ + ". " + base); } while (taken.has(candidate.toLowerCase()));
    }
    taken.add(candidate.toLowerCase());
    return candidate;
  });
}

// Keep troop indexes, orders and command references intact. The saved per-unit
// recruitment metadata travels with the formation when it transfers to war.
export function renameRecruit(record, player, side, index, input) {
  const carry = record?.brief?.carry;
  const name = divisionName(input);
  const rows = carry?.recruits;
  const troop = (side === 0 || side === 1) && Number.isInteger(index) && index >= 0
    ? decodeTroops(record?.troops?.[side])[index] : null;
  const recruit = troop && recruitOf(rows?.[side]?.[index], troop.kind);
  if (!recruit || !name || troop.strength <= 0 || record.sides[side]?.[troop.owner] !== player ||
      !["standing", "active"].includes(record.status)) throw new Error("Choose one of your recruited divisions and enter a name.");
  const recruits = rows.map((list, at) => at !== side ? list : list.map((unit, i) => i === index ? { ...recruit, name } : unit));
  return { ...record, brief: { ...record.brief, carry: { ...carry, recruits } } };
}

export function trainFormation(troop, date, shortage = 0) {
  const plan = formationPlan(troop.recruit);
  const elapsed = Math.max(0, diffGameDays(troop.recruit.raised, date) || 0);
  troop.training = Math.min(1, elapsed / plan.days);
  troop.shortage = shortage;
}

// Shortages hit the formations that depend most on equipment hardest.
export function formationPower(troop, attacking) {
  if (!troop.recruit) return 1;
  const plan = formationPlan(troop.recruit);
  const supply = Math.max(0, Math.min(1, troop.supply ?? 1, 1 - (troop.shortage ?? 0)));
  const demand = Math.min(1, plan.monthly / 15);
  return (attacking ? plan.attack : plan.defence) * (0.25 + 0.75 * (troop.training ?? 0))
    * (1 - demand * (1 - supply));
}

export function savedRecruits(battle) {
  const rows = battle.troops.map(list => list.map(t => t.strength > 0 ? t.recruit ?? null : null));
  return rows.some(list => list.some(Boolean)) ? { recruits: rows } : {};
}

export function serviceCosts(records) {
  const costs = new Map();
  for (const record of records ?? []) {
    const rows = record?.brief?.carry?.recruits;
    if (!rows || record.status === "closed") continue;
    for (const side of [0, 1]) {
      decodeTroops(record.troops[side]).forEach((troop, index) => {
        const recruit = recruitOf(rows[side]?.[index], troop.kind);
        const owner = record.named?.find(e=>e.s===side && e.i===index)?.sender || record.sides[side]?.[troop.owner];
        if (!recruit || !owner || troop.strength <= 0) return;
        const key = owner.toLowerCase();
        costs.set(key, { country: owner, monthly: (costs.get(key)?.monthly ?? 0) + formationPlan(recruit).monthly });
      });
    }
  }
  return costs;
}

export function equipFormation(resources, country, plan, count = 1) {
  const after = resourcesOf(resources, country) - plan.reserve * batchSize(count);
  if (after < 0) throw new Error("Insufficient war resources for this division.");
  const kept = normalizeWarResources(resources).filter(row => row.country.toLowerCase() !== country.toLowerCase());
  const next = normalizeWarResources([...kept, { country, value: after }]);
  if (next.length !== kept.length + 1) throw new Error("The resource ledger is full.");
  return next;
}
