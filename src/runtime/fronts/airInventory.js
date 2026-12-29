/*! erafield - counted aircraft and national stocks. AGPL-3.0-or-later (see LICENSE). */
import { groundDefence, hasGroundRules } from "./groundEquipment.js";
import { airTally } from "./materiel.js";
import { warCapabilitiesOf } from "../warSettings.js";
import { gameDateYear } from "../gameDates.js";

const fold = name => name.trim().toLowerCase();
export const count = value => Number.isSafeInteger(value) && value >= 0 ? Math.min(value, 10000000) : 0;
const fraction = value => value >= 0 && value < 1 && Number.isFinite(value) ? value : 0;

// Configured quantities are ceilings before losses. A date change or a new
// front must not restore expended stocks. Aid is cumulative, never a delta.
export function readStocks(rows) {
  const result = new Map();
  if (Array.isArray(rows)) for (const row of rows) {
    const owner = typeof row?.owner === "string" ? row.owner.trim().slice(0, 120) : "";
    if (!owner || result.has(fold(owner))) continue;
    result.set(fold(owner), {
      owner, delivered: count(row.delivered), aidLost: count(row.aidLost), lost: count(row.lost),
      droneLosses: count(row.droneLosses), launches: count(row.launches),
      exposure: fraction(row.exposure), interception: fraction(row.interception),
    });
    if (result.size >= 4096) break;
  }
  return result;
}

export function nationalInventory(run, nation, day) {
  const { owner } = nation;
  const key = fold(owner);
  const date = run.dateOf(day);
  const year = gameDateYear(date);
  if (run.airYear !== year) {
    run.airYear = year;
    run.airRules = new Map();
  }
  if (!run.airRules.has(key)) run.airRules.set(key,
    warCapabilitiesOf({ warSettings: run.input.warSettings }, date, owner));
  const rule = run.airRules.get(key);
  const aid = run.input.airAidForDay?.(owner, day);
  const shield = hasGroundRules(run.input.warSettings?.groundEquipment, owner, "airDefence")
    ? groundDefence(run,owner) : Number.isFinite(aid?.airDefence) ? Math.max(0,aid.airDefence) : 0;
  const defence = Math.min(1, rule.airDefence + shield);
  const delivered = count(aid?.aircraft);
  let stock = run.airStocks.get(key);
  if (!stock && (delivered || rule.aircraft != null || rule.drones || rule.missiles) && run.airStocks.size < 4096) {
    stock = readStocks([{ owner }]).get(key);
    run.airStocks.set(key, stock);
  }
  if (stock && delivered > stock.delivered) {
    // A follow-up shipment has its own ready crews. Do not repair worn
    // survivors for free or revive a spent wing on a duplicate receipt.
    const wing = nation.wings.find(w => w.delivery);
    const survivors = Math.max(0, stock.delivered - stock.aidLost);
    const arrived = delivered - stock.delivered;
    if (wing) wing.strength = (survivors * wing.strength + arrived * 100) / (survivors + arrived);
    const place = nation.fronts[0];
    if (place) airTally(place.battle,place.side,"delivered","aircraft",arrived);
    stock.delivered = delivered;
  }
  Object.assign(nation, { rule, stock, defence });
  for (const { battle, side } of nation.fronts) {
    battle.screen[side] = Math.max(battle.screen[side], defence);
  }
}

export function wingCounts(wing) {
  if (!Number.isSafeInteger(wing.aircraft) || wing.aircraft < 0) return {};
  return {
    aircraft: count(wing.aircraft),
    ...(Number.isSafeInteger(wing.ready) && wing.ready >= 0 ? { ready: Math.min(count(wing.aircraft), count(wing.ready)) } : {}),
    flown: count(wing.flown), assigned: count(wing.assigned), attrition: fraction(wing.attrition),
  };
}

// Aircraft are pooled between live bases each morning. Readiness is today's
// capacity only. Historical fractional strength loss never becomes a casualty.
export function allocateAircraft(nation) {
  const { stock, rule, wings } = nation;
  let left = stock ? Math.max(0, rule.aircraft - stock.lost) : 0;
  // A deployment request has no crews or aircraft until confirmed. The existing
  // wings retain their shares even while the player has a placement pending.
  let slots = wings.filter(w => !w.delivery && !w.pending && w.strength > 0).length;
  for (const wing of wings) {
    wing.effect = rule.airEffect;
    if (!wing.delivery && rule.aircraft == null) {
      // A scenario can remove a dated count. Never reuse yesterday's
      // assignment as evidence of a current flight.
      delete wing.aircraft;
      delete wing.ready;
      delete wing.stock;
      continue;
    }
    wing.stock = stock;
    const aircraft = wing.delivery ? Math.max(0, (stock?.delivered ?? 0) - (stock?.aidLost ?? 0))
      : !wing.pending && wing.strength > 0 ? Math.ceil(left / slots--) : 0;
    if (!wing.delivery) left -= aircraft;
    wing.aircraft = aircraft;
    wing.assigned = wing.flown = 0;
    wing.ready = wing.pending || wing.strength <= 0 ? 0 : Math.ceil(aircraft * wing.strength / 100);
    wing.effect *= Math.min(1, wing.ready / 12);
  }
}

export function flyAircraft(wing, wear) {
  if (!wing.stock || !wing.ready) return 0;
  wing.flown = wing.ready;
  // Only new exposure counts. Carry sub-aircraft risk across saves, then
  // book whole casualties. A destroyed wing loses its remaining aircraft.
  const risk = (wing.attrition ?? 0) + wing.flown * wear / 100;
  const lost = wing.strength > 0 ? Math.min(wing.flown, Math.floor(risk)) : wing.aircraft;
  wing.attrition = wing.strength > 0 ? risk - Math.floor(risk) : 0;
  wing.aircraft -= lost;
  wing.ready = Math.min(wing.aircraft, Math.ceil(wing.aircraft * wing.strength / 100));
  wing.stock[wing.delivery ? "aidLost" : "lost"] += lost;
  return lost;
}
