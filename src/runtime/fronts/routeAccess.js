/*! erafield | Frontline movement boundaries. AGPL-3.0-or-later (see LICENSE). */
import { decodeMask } from "./codec.js";
import { nearestOnRoute } from "./command.js";
import { HOLDER_WALL, ROUTE_JOIN_KM } from "./constants.js";
import { cellIndexAt, projectorOf } from "./frame.js";

export const ROUTE_BLOCKED = "Keep the whole route on land in this battle. Draw around neutral territory or water.";

// All routes on existing fronts, including older Board orders, stay on
// combat ground. Home forces and standing borders mobilize separately.
export const activeRoute = (battle, order) => (battle?.status === "active" || battle?.status === "frozen") && !battle.home
  && order?.chosen && order.way?.length > 0;

// The approach to a drawn route starts at each formation, not the group's
// centre. Share the join rule with giveRoute so a skipped waypoint cannot
// silently turn the first leg into a shortcut across a border.
export function routeStart(troop, way, kmAt, lagless) {
  if (way.length <= 1) return 0;
  if (lagless) {
    if (Number.isInteger(troop.next) && troop.next >= 0) return Math.min(troop.next, way.length - 1);
    const { at, part } = nearestOnRoute(way, troop.x, troop.y);
    return at === 0 && part === 0 ? 0 : at + 1;
  }
  const dx = way[1][0] - way[0][0];
  const dy = way[1][1] - way[0][1];
  const fromX = troop.x - way[0][0];
  const fromY = troop.y - way[0][1];
  return fromX * dx + fromY * dy > 0 || Math.sqrt(fromX * fromX + fromY * fromY) * kmAt(troop.y) <= ROUTE_JOIN_KM ? 1 : 0;
}

// Walk every crossed grid cell. Point sampling alone can miss short cuts
// through the corner of a wall. Ties touch the shared corner only.
export function allowedLeg(frame, allowed, [x, y], [u, v]) {
  const start = cellIndexAt(frame, x, y), last = cellIndexAt(frame, u, v);
  if (start < 0 || last < 0 || !allowed(start)) return false;
  let col = Math.floor(x), row = Math.floor(y);
  const endCol = Math.floor(u), endRow = Math.floor(v);
  const sx = Math.sign(u - x), sy = Math.sign(v - y);
  const dx = Math.abs(u - x), dy = Math.abs(v - y);
  while (col !== endCol || row !== endRow) {
    // Compare times to the next grid lines by cross multiplication.
    const tx = col === endCol ? Infinity : Math.abs(col + (sx > 0 ? 1 : 0) - x) * dy;
    const ty = row === endRow ? Infinity : Math.abs(row + (sy > 0 ? 1 : 0) - y) * dx;
    if (tx <= ty) col += sx;
    if (ty <= tx) row += sy;
    if (!allowed(row * frame.cols + col)) return false;
  }
  return true;
}

export function routeOnLand(frame, holders, place, way, troops = [], lagless = false, transfer = null, ownSide = null) {
  if (!frame || !holders || !Array.isArray(way) || !way.length) return false;
  const allowed = cell => ownSide != null ? holders[cell] === ownSide : holders[cell] < HOLDER_WALL || (transfer && transfer(cell));
  const cells = [];
  for (const point of way) {
    if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite) || Math.abs(point[1]) > 90) return false;
    const cell = place.toCell(...point);
    if (!allowedLeg(frame, allowed, cells.at(-1) ?? cell, cell)) return false;
    cells.push(cell);
  }
  for (const troop of troops) {
    if (!troop || !allowedLeg(frame, allowed, [troop.x, troop.y], cells[routeStart(troop, cells, place.kmAt, lagless)])) return false;
  }
  return true;
}

// The same signed ownership grid the native engine reloads. No drawing,
// country bounding box or visible colour confers movement permission.
export function routeArea(record, ownSide = null) {
  const frame = record?.frame;
  if (!frame || !record.field?.mask) return () => false;
  const holders = decodeMask(record.field.mask, frame.cols * frame.rows);
  const place = projectorOf(frame);
  return (way, troops) => routeOnLand(frame, holders, place, way, troops, false, null, ownSide);
}
