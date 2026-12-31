/*! erafield | Dated battlefield geometry for the war archive. AGPL-3.0-or-later (see LICENSE). */
import { diffGameDays } from "./gameDates.js";
import { decodeTroops, PAINT_OWN_A, PAINT_OWN_B, PAINT_TICKS_PER_DAY, PAINT_WALL } from "./fronts/codec.js";
import { projectorOf } from "./fronts/frame.js";
import { replayOf, trackAt } from "./fronts/replay.js";
import { frontPersonnel } from "./fronts/casualties.js";

// These are display samples, never a new source of battlefield truth. No
// unit ids, objectives, private orders, intelligence or messages are stored.
export const MAX_LINES = 12;
export const MAX_VERTICES = 84;
export const MAX_MARKERS = 24;
export const MAX_GROUND = 100;
const rounded = n => Math.round(n * 10000) / 10000;
const cleanPoint = point => point.map(rounded);
const sample = (items, size) => items.length <= size ? items
  : Array.from({ length: size }, (_, i) => items[Math.round(i * (items.length - 1) / (size - 1))]);

// Walk shared edges between A and B. Coasts, the limits of the theatre and
// neutral boundaries must never turn into lines of contact. The two sides
// can meet on several islands, so each connected chain is a separate path.
function contactLines(grid, cols, rows, place) {
  const edges = new Map(), stride = cols + 1;
  function link(a, b) {
    if (!edges.has(a)) edges.set(a, new Set());
    edges.get(a).add(b);
  }
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] < 0) continue;
    const x = i % cols, y = Math.floor(i / cols), vertex = y * stride + x;
    if (x + 1 < cols && grid[i + 1] === 1 - grid[i]) {
      link(vertex + 1, vertex + 1 + stride);
      link(vertex + 1 + stride, vertex + 1);
    }
    if (y + 1 < rows && grid[i + cols] === 1 - grid[i]) {
      link(vertex + stride, vertex + 1 + stride);
      link(vertex + 1 + stride, vertex + stride);
    }
  }
  return trace(edges, stride, place, false);
}

// Boundary of occupied cells. An internal edge is never added. Drawing the
// resulting rings with even-odd fill leaves pockets and lakes unpainted.
function occupiedRings(held, cols, place) {
  const edges = new Map(), stride = cols + 1;
  function edge(a, b) {
    if (!edges.has(a)) edges.set(a, new Set());
    edges.get(a).add(b);
  }
  for (const cell of held) {
    const x = cell % cols, v = x + Math.floor(cell / cols) * stride;
    if (!held.has(cell - cols)) edge(v, v + 1);
    if (x + 1 === cols || !held.has(cell + 1)) edge(v + 1, v + stride + 1);
    if (!held.has(cell + cols)) edge(v + stride + 1, v + stride);
    if (x === 0 || !held.has(cell - 1)) edge(v + stride, v);
  }
  return trace(edges, stride, place, true);
}

function trace(edges, stride, place, rings) {
  const lines = [];
  function walk(start) {
    const chain = [start];
    let last = start, steps = 0, direction;
    while (edges.get(last)?.size) {
      const next = edges.get(last).values().next().value;
      edges.get(last).delete(next);
      if (!rings) edges.get(next).delete(last);
      // Exact horizontal and vertical runs need only their endpoints.
      if (next - last === direction) chain.pop();
      direction = next - last;
      chain.push(next);
      steps++;
      last = next;
      if (rings && next === start) break;
    }
    if (steps && (!rings || last === start)) lines.push({ chain, steps });
  }
  for (const [v, neighbours] of edges) if (neighbours.size === 1) walk(v);
  for (const [v, neighbours] of edges) if (neighbours.size) walk(v);
  const longest = lines.sort((a, b) => b.steps - a.steps).slice(0, MAX_LINES);
  const total = longest.reduce((n, item) => n + item.steps, 0);
  return longest.map(({ chain, steps }) => {
    const min = rings ? 5 : 2;
    const count = min + Math.floor(((rings ? MAX_GROUND : MAX_VERTICES) - min * longest.length) * steps / total);
    return sample(chain, count).map(v => cleanPoint(place.toLngLat(v % stride, Math.floor(v / stride))));
  });
}

// Read a turn once in date order. Terrain changes are measured on the full
// native grid, before reducing it for the thumbnail. A recapture counts as
// ground taken by one side and lost by the other. The grid already uses the
// map's configured scale at each latitude, including authored flat worlds.
export function archiveMap(record, reversed, after) {
  const place = projectorOf(record.frame);
  const { cols, rows } = record.frame;
  const replay = replayOf(record);
  const perspective = reversed ? [1, 0] : [0, 1];
  const names = new Set(record.sides[0]);
  const paint = replay?.paint;
  const sideOf = state => {
    if (state === PAINT_OWN_A) return perspective[0];
    if (state === PAINT_OWN_B) return perspective[1];
    if (state === PAINT_WALL || !paint.names[state - 1]) return -1;
    return perspective[names.has(paint.names[state - 1]) ? 0 : 1];
  };
  const grid = paint && record.replay.m ? Int8Array.from(paint.began, sideOf) : null;
  const held = [new Set(), new Set()];
  if (grid) {
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] >= 0 && paint.began[i] > 0 && paint.began[i] < PAINT_OWN_B) held[grid[i]].add(i);
    }
  }
  let index = 0, lines, ground;
  const baseline = (diffGameDays(replay?.date, after) ?? 0) * PAINT_TICKS_PER_DAY;
  return date => {
    const elapsed = diffGameDays(replay?.date, date);
    if ((record.closedDate && diffGameDays(record.closedDate, date) > 0) ||
        (record.openedDate && diffGameDays(record.openedDate, date) < 0) ||
        (elapsed !== null && elapsed < replay.start) ||
        (elapsed === null && diffGameDays(record.asOf, date) < 0)) return null;
    const day = elapsed == null ? null : Math.min(replay.end, record.replay.until ?? replay.end, elapsed);
    const taken = [0, 0];
    if (grid) {
      const tick = (day ?? replay.end) * PAINT_TICKS_PER_DAY;
      while (index < paint.cells.length && paint.ticks[index] <= tick) {
        const cell = paint.cells[index], side = sideOf(paint.states[index]), was = grid[cell];
        if (cell < grid.length) {
          if (was >= 0) held[was].delete(cell);
          if (side >= 0 && paint.states[index] > 0 && paint.states[index] < PAINT_OWN_B) held[side].add(cell);
          ground = null;
        }
        if (cell < grid.length && side !== was) {
          if (side >= 0 && was >= 0 && paint.ticks[index] > baseline) {
            taken[side] += place.kmAt(Math.floor(cell / cols)) ** 2;
          }
          grid[cell] = side;
          lines = null;
        }
        index++;
      }
      lines ??= contactLines(grid, cols, rows, place);
      ground ??= held.map(cells => occupiedRings(cells, cols, place));
    }
    const points = perspective.map(side => {
      const units = day !== null && replay.tracks[side].length
        ? replay.tracks[side].map(track => trackAt(track, day))
        : diffGameDays(record.asOf, date) >= 0 ? decodeTroops(record.troops[side]) : [];
      return sample(units.filter(unit => unit?.strength > 0), MAX_MARKERS)
        .map(unit => cleanPoint(place.toLngLat(unit.x, unit.y)));
    });
    const personnel = frontPersonnel(record, date);
    const battles = (record.engagements ?? []).filter(row => row[0] === elapsed)
      .map(row => ({ point: cleanPoint([row[2], row[3]]), name: row[5] || "Engagement" }));
    return {
      front: { name: record.name, lines: lines ?? [], ground: ground ?? [[], []], points, battles, personnel: perspective.map(side => personnel[side]) },
      taken: grid && elapsed !== null ? taken : null,
    };
  };
}
