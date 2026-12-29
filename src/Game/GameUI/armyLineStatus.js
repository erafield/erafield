/*! erafield | Player-facing plan state. AGPL-3.0-or-later (see LICENSE). */
import { trainingOf } from "../../runtime/fronts/recruitment.js";

// The existence of a drawn plan never proves its troops are in position.
// Keep the training/assignment count distinct from individual and held orders.
export function armyLineStatus(record,side,g,manual,date) {
  const carry = record.brief?.carry;
  const assigned = g.troops.filter(i=>!manual.has(i));
  const training = [], moving = [], holding = [];
  for (const index of assigned) {
    const recruit = carry?.recruits?.[side]?.[index];
    if (recruit && trainingOf(recruit,date).days) {
      training.push(index);
      continue;
    }
    const order = record.orders?.[carry?.under?.[side]?.[index]];
    if (!order?.mark?.startsWith("army:"+g.command+":")) continue;
    if (order.order === "hold") holding.push(index);
    else if (order.way?.length) moving.push(index);
  }
  return {assigned,training,moving,holding};
}
