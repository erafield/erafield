/*! erafield | Division assignments for standing plans. AGPL-3.0-or-later (see LICENSE). */
import { MAX_TROOPS_PER_SIDE } from "./constants.js";

export const planIndex = n => Number.isInteger(n) && n >= 0 && n < MAX_TROOPS_PER_SIDE;
export const validDivisionList = list => Array.isArray(list) && list.length > 0
  && list.length <= MAX_TROOPS_PER_SIDE && list.every(planIndex) && new Set(list).size === list.length;

// The original plan follows the command's unassigned divisions, including
// replacements. Explicit assignments reserve their troops even while paused.
export function armyPlanTroops(plans,plan,indices) {
  if (plan.troops) {
    const picked = new Set(plan.troops);
    return indices.filter(i => picked.has(i));
  }
  const reserved = new Set();
  for (const other of plans) {
    if (other.by === plan.by && other.command === plan.command && other.troops) {
      for (const i of other.troops) reserved.add(i);
    }
  }
  return indices.filter(i => !reserved.has(i));
}

// An empty explicit plan must never turn into a whole-army order. The new
// indices come from the very same map used for named formations on reload.
export function remapPlanTroops(plans,lookup) {
  return plans.flatMap(plan => {
    if (!plan.troops) return [plan];
    const troops = plan.troops.map(i => lookup(i,plan)).filter(planIndex);
    return troops.length ? [{ ...plan, troops }] : [];
  });
}
