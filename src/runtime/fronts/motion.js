// Private continuation of an active front. The record owns the roster, commands and
// territory. These refinements cannot name new troops, add a route or change a cell.
import { hashSeed } from "../unitMotion.js";
import { bandIndices, encodeLevels, encodeMask, encodeTroops } from "./codec.js";
import { AIR_ARM_TROOPS } from "./air.js";
import {
  ADRIFT_DAYS, BAND_UNITS, BREAK_OUT_DAYS, CLOSE_DAYS_MOST, CONTROL_RADIUS_MAX_KM, CONTROL_RADIUS_MIN_KM,
  FAR_CELLS, HAND_STALL_DAYS, HOLDER_SIDE_A, HOLDER_SIDE_B, MAX_TROOPS_PER_SIDE, REDISTANCE_NEAR_CELLS,
  REDISTANCE_REACH_CELLS, ROUTE_STOPS_SHORT_MOST, TROOP_UNITS,
} from "./constants.js";
import { motionOrdersKey } from "./command.js";
import { KIND_ARTILLERY, STATE_ENCIRCLED } from "./troops.js";
import { legsOf } from "./way.js";

const between = (x, a, b) => Number.isFinite(x) && x >= a && x <= b;
const point = (p, frame) => Array.isArray(p) && p.length === 2
  && between(p[0], 0, frame.cols) && between(p[1], 0, frame.rows);
const inCell = (x) => Math.min(Math.floor(x) + 1 - 1 / TROOP_UNITS, Math.round(x * TROOP_UNITS) / TROOP_UNITS);

// Local redistancing reaches beyond the packed band, and an untouched
// distance can survive even after the line has moved away. Both the hatch
// and future edits read these cells. Keep just the exceptions to FAR_CELLS.
// A line closer than the edit neighbourhood could not have moved away
// without the cell being measured again.
const outerDistance = (v) => Number.isFinite(v)
  && Math.abs(v) >= REDISTANCE_NEAR_CELLS && Math.abs(v) <= REDISTANCE_REACH_CELLS;

// Bind the refinements to the remaining frame metrics and the record
// without changing the existing v1 identity for older saves.
const outerId = (id, frame, outer) => hashSeed(JSON.stringify([
  id, frame.km, frame.flat, frame.scale, frame.proj, frame.factor, outer,
]));

const saveOuter = (phi, cells) => {
  const outer = [];
  let next = 0;
  for (let cell = 0; cell < phi.length; cell += 1) {
    if (cell === cells[next]) next += 1;
    else if (outerDistance(phi[cell])) outer.push(cell, phi[cell]);
  }
  return outer;
};

// Validate every pair before writing. A changed play area, a duplicate,
// or a request to override even a saturated band cell voids the list.
const loadOuter = (field, cells, record, motion) => {
  const { holders, phi } = field;
  const { outer } = motion;
  if (!Array.isArray(outer) || !outer.length || outer.length % 2
      || outer.length > 2 * (phi.length - cells.length) || encodeMask(holders) !== record.field.mask) return;
  let next = 0;
  for (let i = 0; i < outer.length; i += 2) {
    const cell = outer[i];
    const v = outer[i + 1];
    if (!Number.isInteger(cell) || cell < 0 || cell >= phi.length || (i > 0 && cell <= outer[i - 2])
        || !outerDistance(v) || phi[cell] !== Math.sign(v) * FAR_CELLS
        || holders[cell] !== (v < 0 ? HOLDER_SIDE_A : HOLDER_SIDE_B)) return;
    while (next < cells.length && cells[next] < cell) next += 1;
    if (cells[next] === cell) return;
  }
  if (motion.outerId !== outerId(motion.id, record.frame, outer)) return;
  for (let i = 0; i < outer.length; i += 2) phi[outer[i]] = outer[i + 1];
};

// Invalidation keys only. Revalidate individual values even on a hit.
const identity = (r) => hashSeed(JSON.stringify([r.warId, r.name, r.openedDate, r.asOf, r.sides,
  r.frame.lng0, r.frame.lat0, r.frame.cell, r.frame.cols, r.frame.rows, r.field.key, r.field.mask, r.field.band, r.troops,
  r.named.map(({ s, i, unitId }) => [s, i, unitId])]));
export const saveMotion = (battle, record, day) => {
  const { holders, cols, rows, phi } = battle.field;
  const cells = bandIndices(holders, cols, rows);
  const outer = saveOuter(phi, cells);
  const id = identity(record);
  // A hand order measures distance from the last significant movement,
  // not from the point where a player happened to end a turn.
  const marks = battle.troops.map((side, s) => side.map((t, i) => {
    const o = t.order?.kind === "reduce" ? t.order.resume : t.order;
    if (!(t.strength > 0) || o?.kind !== "way" || o.done || !o.standing?.chosen
        || !record.orders[record.brief.carry.under?.[s]?.[i]]?.chosen
        || !Number.isInteger(o.markDay) || !point([o.markX, o.markY], battle.field)) return null;
    return [o.markX, o.markY, Math.min(HAND_STALL_DAYS, day - o.markDay)];
  }));
  return {
    v: 1, id, orders: [0, 1].map((s) => motionOrdersKey(record, s)),
    radii: battle.radiusKm.slice(),
    ...(marks.some((side) => side.some(Boolean)) ? { marks } : {}),
    band: Array.from(cells, (i) => phi[i]),
    ...(outer.length ? { outer, outerId: outerId(id, record.frame, outer) } : {}),
    arms: battle.sides.map((side, s) => side.map((_, i) =>
      battle.arms?.[s]?.[i]?.map((wing) => wing.strength) ?? battle.armStrength?.[s]?.[i] ?? [])),
    // A formation still out of reach on the next day can be overrun.
    // Cap the counter once the threshold is met, even during a long siege.
    ...(battle.troops.some((side) => side.some((t) => t.strength > 0 && t.adrift > 0)) ? {
      adrift: battle.troops.map((side) => side.map((t) => t.strength > 0 ? Math.min(t.adrift, ADRIFT_DAYS) : 0)),
    } : {}),
    rows: battle.troops.map((side) => side.map((t) => {
      const closing = t.strength > 0 && t.order?.kind === "reduce" && !t.order.done ? t.order : null;
      const o = closing ? closing.resume : t.order;
      // A line advance keeps its heading while hostile ground lies ahead
      // (way.js aimOut). Re-aiming at every save changes the combat.
      const outward = o?.own && !o.done && o.kind === "way" ? o.legs[o.leg] : null;
      const path = outward ? ["out", outward.ax, outward.ay, outward.ox, outward.oy, outward.length, Math.max(0, o.since - day), o.slot]
        : o?.word === "path" && !o.done && o.origin
        ? [o.origin, o.skip, o.leg, o.slot, o.stop, Math.max(0, o.since - day)] : null;
      // Keep the interrupted heading with the temporary assignment. A
      // reassignment clears both together via command.js keepRouteProgress.
      const progress = closing ? ["closing", Math.min(day - closing.day, CLOSE_DAYS_MOST), closing.entered, path]
        : t.strength > 0 && o?.kind === "breakout" && !o.done ? ["breakout", day - o.day] : path;
      return [t.x, t.y, t.strength, t.dig, t.fatigue ?? 0, t.hx, t.hy, t.still === true,
        t.slid, t.dug, t.fallback, Math.max(-1000, t.gave - day), Math.max(-9, t.pinned - day),
        Math.max(0, t.rested - day), Math.max(0, t.spent - day), progress];
    })),
  };
};

export const loadMotion = (battle, record, troops) => {
  const motion = record.brief?.carry?.motion;
  if (!record.field || motion?.v !== 1 || motion.id !== identity(record) || battle.arena.key !== record.field.key) return;
  const { holders, cols, rows, phi } = battle.field;
  const cells = bandIndices(holders, cols, rows);
  if (Array.isArray(motion.band) && motion.band.length === cells.length) {
    loadOuter(battle.field, cells, record, motion);
    cells.forEach((cell, i) => {
      const v = motion.band[i];
      // The byte in packField saturates at 127. Preserve a farther distance
      // only if it fits the field and encodes to exactly the same signed byte.
      if (!between(v, -FAR_CELLS, FAR_CELLS) || v * phi[cell] <= 0) return;
      const packed = Math.sign(v) * Math.max(1, Math.min(127, Math.abs(Math.round(v * BAND_UNITS))));
      if (packed === phi[cell] * BAND_UNITS) phi[cell] = v;
    });
  }
  // No wings fly on a frozen front. Retain the last strength through
  // a save during the truce, including destroyed wings at zero strength.
  battle.armStrength = battle.sides.map((side, s) => side.map((_, i) => {
    const saved = motion.arms?.[s]?.[i];
    return Array.isArray(saved) && saved.length <= Math.ceil(MAX_TROOPS_PER_SIDE / AIR_ARM_TROOPS)
      && saved.every((strength) => between(strength, 0, 100)) ? saved.slice() : [];
  }));
  if (motion.supply) battle.savedSupply = { record, troops };
  const same = [0, 1].map((s) => motion.orders?.[s] === motionOrdersKey(record, s));
  if (Array.isArray(motion.radii) && motion.radii.length === 2
      && motion.radii.every((r) => between(r, CONTROL_RADIUS_MIN_KM, CONTROL_RADIUS_MAX_KM))) {
    battle.priorRadii = motion.radii;
  }
  troops.forEach((side, s) => side.forEach((t, i) => {
    const row = motion.rows?.[s]?.[i];
    // The packed roster owns casualties. A legacy zero cannot prove that a
    // formation survived, so even a positive private row cannot restore it.
    if (!Array.isArray(row) || row.length !== 16 || !(t.strength > 0)) return;
    const [x, y, strength, dig, fatigue, hx, hy, still, slid, dug, back, gave, pinned, rested, spent, path] = row;
    if (!point([x, y], battle.field) || inCell(x) !== t.x || inCell(y) !== t.y
        || !between(strength, 0, 100) || !between(dig, 0, 1) || !between(fatigue, 0, 1)
        || encodeTroops([{ ...t, strength, dig }]) !== encodeTroops([t])
        || encodeLevels([fatigue]) !== encodeLevels([t.fatigue])) return;
    Object.assign(t, { x, y, strength, dig, fatigue });
    if (between(hx, -1, 1) && between(hy, -1, 1)) Object.assign(t, { hx, hy });
    const counts = motion.adrift?.[s];
    if (Array.isArray(motion.adrift) && motion.adrift.length === 2 && Array.isArray(counts)
        && counts.length === side.length && Number.isInteger(counts[i]) && between(counts[i], 0, ADRIFT_DAYS)) {
      t.adrift = counts[i];
    }
    t.still = still === true;
    t.slid = slid === true;
    if (Number.isInteger(gave) && between(gave, -1000, 0)) t.gave = gave;
    if (Number.isInteger(pinned) && between(pinned, -9, 0)) t.pinned = pinned;
    if (Number.isInteger(rested) && between(rested, 0, 30)) t.rested = rested;
    if (Number.isInteger(spent) && between(spent, 0, 30)) t.spent = spent;
    if (same[s]) {
      const marks = motion.marks?.[s];
      const mark = Array.isArray(motion.marks) && motion.marks.length === 2
        && Array.isArray(marks) && marks.length === side.length ? marks[i] : null;
      t.motion = { dug, back, path, state: t.state, mark };
    }
  }));
};

// Run after the normal assignment. Only continue a matching, still served route.
// Rebuild its legs from the authoritative points, never a saved destination.
export const resumeMotion = (battle) => {
  if (battle.priorRadii) {
    battle.radiusKm = battle.priorRadii.slice();
    battle.troops.forEach((side, s) => side.forEach((t) => { t.radiusKm = battle.radiusKm[s]; }));
    delete battle.priorRadii;
  }
  for (const [index, side] of battle.troops.entries()) for (const t of side) {
    if (!t.motion) continue;
    // A pursuit serves the other side's retreat. Normal assignment
    // addresses only the retreating side. Rejoin its existing pursuers
    // before drawIn can mistake them for idle reserves after a reload.
    const retreat = battle.orders[t.serves];
    if (!t.order && !t.heldOrder && !t.dug && t.strength > 0 && retreat?.s === 1 - index
        && retreat.order === "fall back" && !retreat.chosen) {
      t.order = { kind: "pursue", standing: retreat, day: 0, since: 0 };
    }
    const { dug, back, state, mark } = t.motion;
    let { path } = t.motion;
    if (battle.status === "frozen") t.state = state;
    delete t.motion;
    if (typeof dug === "boolean") t.dug = dug;
    if (point(back, battle.field)) t.fallback = back;
    const o = t.order;
    // Range limits the start of a breakout, not its continuation. Keep the
    // original four-day clock. moveDay rechecks the pocket and siege before
    // stepping and finds the way out from today's ground.
    if (Array.isArray(path) && path.length === 2 && path[0] === "breakout"
        && Number.isInteger(path[1]) && between(path[1], 0, BREAK_OUT_DAYS - 1)
        && state === STATE_ENCIRCLED && !t.dug && t.kind !== KIND_ARTILLERY && t.spent === 0
        && (!o || (o.kind !== "withdraw" && o.standing && o.standing === battle.orders[t.serves]))) {
      t.order = { kind: "breakout", since: -path[1], day: -path[1] };
      continue;
    }
    // The engine finds the pocket again from the current ground. Never
    // restore a target, a replacement standing order, or a stale route.
    if (Array.isArray(path) && path.length === 4 && path[0] === "closing"
        && Number.isInteger(path[1]) && between(path[1], 0, CLOSE_DAYS_MOST) && typeof path[2] === "boolean"
        && (path[3] === null || (Array.isArray(path[3]) && (path[3].length === 6 || path[3].length === 8)))
        && (o ? !o.done && o.standing && o.standing === battle.orders[t.serves] : t.serves < 0)) {
      t.order = { kind: "reduce", since: -path[1], day: -path[1], entered: path[2], resume: o ?? null };
      path = path[3];
    }
    if (o?.kind === "way" && !o.done && o.standing?.chosen && o.standing === battle.orders[t.serves]
        && Array.isArray(mark) && mark.length === 3 && point([mark[0], mark[1]], battle.field)
        && Number.isInteger(mark[2]) && between(mark[2], 0, HAND_STALL_DAYS)) {
      Object.assign(o, { markX: mark[0], markY: mark[1], markDay: -mark[2] });
    }
    if (o?.own && o.kind === "way" && o.standing === battle.orders[t.serves]
        && Array.isArray(path) && path.length === 8 && path[0] === "out") {
      const [, ax, ay, ox, oy, length, delay, offset] = path;
      const reach = o.legs[0]?.length ?? 0;
      const { cols, rows } = battle.field;
      const span = Math.sqrt(cols * cols + rows * rows);
      if ([ax, ay, ox, oy].every(Number.isFinite) && between(Math.sqrt(ax * ax + ay * ay), 1 - 1e-9, 1 + 1e-9) && between(offset, -span, span)
          && between(length, 0.01, 2 * (reach + span)) && point([ox - length * ax, oy - length * ay], battle.field)
          && Number.isInteger(delay) && between(delay, 0, 5)) {
        Object.assign(o, { legs: [{ ax, ay, ox, oy, length }], leg: 0, since: delay, slot: offset });
      }
      continue;
    }
    if (o?.word !== "path" || !Array.isArray(path) || path.length !== 6
        || o.standing !== battle.orders[t.serves] || !Array.isArray(o.standing?.way)) continue;
    const [origin, skip, leg, slot, stop, since] = path;
    if (!point(origin, battle.field) || !Number.isInteger(skip) || skip < 0
        || !Number.isInteger(leg) || leg < 0 || !between(t.next - skip - leg, 0, 1)
        || !between(slot, -battle.field.cols, battle.field.cols) || !between(stop, 1 - ROUTE_STOPS_SHORT_MOST, 1)
        || !Number.isInteger(since) || !between(since, 0, 5)) continue;
    const points = o.standing.way.slice(skip).map(([lng, lat]) => battle.place.toCell(lng, lat));
    const legs = legsOf(origin, points);
    if (leg < legs.length) Object.assign(o, { origin, legs, skip, leg, slot, stop, since });
  }
};
