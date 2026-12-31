/*! erafield - front reconnaissance and finite interdiction strikes. AGPL-3.0-or-later (see LICENSE). */
import { airTally } from "./materiel.js";
import { addGameDays, diffGameDays, isGameDate } from "../gameDates.js";
import { MAX_FRONT_LIMIT } from "../warfareLimits.js";
import { BATTLEFIELD_NAME_MAX, MAX_SIDE_MEMBERS } from "./constants.js";
import { count } from "./airInventory.js";

const key = (owner, field, war) => JSON.stringify([owner.toLowerCase(), field.toLowerCase(), war ?? ""]);
const clean = (v, max) => typeof v === "string" ? v.trim().slice(0, max) : "";
const cap = (v, max) => Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : 0;
const date = v => typeof v === "string" && v.length <= 40 && isGameDate(v) ? v : "";

export function readOperations(rows) {
  const ops = new Map();
  if (Array.isArray(rows)) for (const row of rows) {
    const owner = clean(row?.owner, 120), battlefield = clean(row?.battlefield, BATTLEFIELD_NAME_MAX);
    const warId = clean(row?.warId, 200);
    if (!owner || !battlefield || !date(row.date)) continue;
    const missiles = Math.min(4, count(row.missiles));
    const drones = Math.min(6, count(row.drones));
    const intercepted = Math.min(missiles, count(row.intercepted));
    const strikeDate = date(row.strikeDate);
    const repairs = missiles > intercepted && strikeDate && diffGameDays(strikeDate, row.repairs) === 3
      && diffGameDays(strikeDate, row.date) >= 0 ? date(row.repairs) : "";
    ops.set(key(owner, battlefield, warId), {
      owner, battlefield, warId, date: row.date, drones, down: Math.min(drones, count(row.down)),
      recon: drones ? cap(row.recon, .09) : 0, defence: cap(row.defence, 1),
      missiles, intercepted, strikeDate, repairs,
      disruption: missiles > intercepted ? cap(row.disruption, .18) : 0,
    });
    if (ops.size >= MAX_FRONT_LIMIT * MAX_SIDE_MEMBERS * 2) break;
  }
  return ops;
}

// One national sortie group and at most one salvo a day. Prefer a pressured
// front, then the stable name order set by the planner. Interdiction targets
// military movement only. The damage lasts through the next two days.
export function planModern(run, nations, day, enabled) {
  const previous = run.airOps;
  run.airOps = new Map();
  const date = run.dateOf(day);
  if (!enabled || !isGameDate(date)) return;
  for (const { owner, stock, rule, fronts } of nations) {
    if (!stock) continue;
    let drones = rule.droneEffect > 0 ? Math.max(0, rule.drones - stock.droneLosses) : 0;
    let missiles = rule.missileEffect > 0 ? Math.max(0, rule.missiles - stock.launches) : 0;
    for (const front of [...fronts].sort((a, b) => b.score - a.score)) {
      const { battle, side, policy, weather } = front;
      const battlefield = battle.name, warId = battle.warId ?? "";
      const id = key(owner, battlefield, warId);
      const prior = previous.get(id);
      const defence = battle.screen[1 - side];
      const row = { ...prior, owner, battlefield, warId, date, defence, drones: 0, down: 0, recon: 0 };
      const impact = battle.modern[side];
      if (drones && policy?.drones !== false && weather > 0 && front.mission !== "grounded") {
        row.drones = Math.min(6, drones);
        drones = 0;
        const risk = stock.exposure + row.drones * defence * .25;
        row.down = Math.floor(risk);
        stock.exposure = risk - row.down;
        stock.droneLosses += row.down;
        airTally(battle,side,"destroyed","drones",row.down);
        row.recon = Math.min(.09 - impact.recon,
          .008 * row.drones * rule.droneEffect * (1 - defence) * Math.min(1, weather));
        impact.recon += row.recon;
      }
      const repairing = diffGameDays(date, prior?.repairs) > 0;
      if (missiles && policy?.missiles !== false && !repairing && front.mission !== "grounded") {
        row.missiles = Math.min(4, missiles);
        missiles = 0;
        stock.launches += row.missiles;
        airTally(battle,side,"missilesExpended",null,row.missiles);
        const screen = stock.interception + row.missiles * defence;
        row.intercepted = Math.floor(screen);
        stock.interception = screen - row.intercepted;
        row.strikeDate = date;
        row.disruption = Math.min(.18, .035 * (row.missiles - row.intercepted) * rule.missileEffect);
        row.repairs = row.disruption ? addGameDays(date, 3) : "";
      }
      if (diffGameDays(date, row.repairs) > 0) impact.disruption = Math.max(impact.disruption, row.disruption);
      if (row.drones || row.missiles) run.airOps.set(id, row);
    }
  }
}

export function modernEffects(battle, air) {
  if (!battle.modern?.some(m => m.recon || m.disruption)) return air;
  const result = air ?? { punch: [1, 1], guard: [1, 1], legs: [1, 1] };
  for (const side of [0, 1]) {
    result.punch[side] += battle.modern[side].recon;
    result.legs[1 - side] *= 1 - battle.modern[side].disruption;
  }
  return result;
}
