/*! erafield - the return from a frontal assault. AGPL-3.0-or-later. */
import { MAX_TROOPS_PER_SIDE } from "./constants.js";

// Keep references inside this run only. Renumbering an order during a
// replacement or a loss must not credit a neighbour with the result.
export const watchAssault = (battle) => {
  if (battle.status !== "active" || !battle.served) return;
  const slots = new Map();
  for (const [s, troops] of battle.troops.entries()) {
    for (const troop of troops) {
      const o = battle.orders[troop.serves];
      if (!o?.chosen || o.s !== s || o.order !== "advance" || o.mark !== "frontage" || o.way?.length !== 1) continue;
      const owner = battle.sides[s][troop.owner];
      if (slots.has(o) || !owner || !o.by || owner.toLowerCase() !== o.by.toLowerCase()) slots.set(o, null);
      else slots.set(o, owner);
    }
  }
  if (slots.size) battle.openingAssault = slots;
};

// Only the original issuer gets totals. No destination, formation ID,
// sector or opponent order is copied to the report. It never steers play.
export const saveAssault = (battle, record, orders, stuck, day) => {
  if (!battle.openingAssault || day < 1 || record.status !== "active") return;
  const rows = new Map(), kept = new Set(orders);
  for (const [order, owner] of battle.openingAssault) {
    if (!owner || !record.sides[order.s].includes(owner)) continue;
    if (!rows.has(owner)) rows.set(owner, { owner, date: record.asOf, held: 0, moving: 0, stalled: 0, ended: 0 });
    const row = rows.get(owner);
    if (stuck.has(order) || order.stalled) row.stalled++;
    else if (kept.has(order) && order.order === "hold" && !order.mark) row.held++;
    else if (kept.has(order) && order.mark === "frontage" && order.way?.length) row.moving++;
    else row.ended++;
  }
  if (rows.size) record.assaults = [...rows.values()];
};

export const readAssaults = (rows, record, viewer) => {
  if (!Array.isArray(rows) || !record.asOf || record.status !== "active") return [];
  const replay = record.replay;
  if (!replay || replay.e < 1 || (replay.until ?? replay.e) < replay.e) return [];
  const allowed = new Set(record.sides.flat());
  const result = [];
  for (const row of rows.slice(0, allowed.size)) {
    if (row?.date !== record.asOf || !allowed.has(row.owner)) continue;
    if (viewer !== undefined && row.owner !== viewer) continue;
    const { owner, date, held, moving, stalled, ended } = row;
    if (![held, moving, stalled, ended].every(n => Number.isSafeInteger(n) && n >= 0)) continue;
    const total = held + moving + stalled + ended;
    if (total < 1 || total > MAX_TROOPS_PER_SIDE) continue;
    allowed.delete(owner);
    result.push({ owner, date, held, moving, stalled, ended });
  }
  return result;
};
