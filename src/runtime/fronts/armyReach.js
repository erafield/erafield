/*! erafield | Country-specific planning beyond a home battlefield. AGPL-3.0-or-later (see LICENSE). */
import { arenaFor } from "./arena.js";
import { cellIndexAt, createFrame, frameBounds, normalizeFrame, projectorOf } from "./frame.js";
import { decodeStates, encodeStates, PAINT_WALL } from "./codec.js";
import { measureOptions } from "./worldGrid.js";
import { MAX_SIDE_MEMBERS, OBJECTIVE_BEYOND_KM } from "./constants.js";

// The fine home grid still governs all movement and stationing. A second,
// bounded sampling of the same regions is for *proposals* alone. Keep only
// foreign land connected to a shared border, using the existing run codec.
const REACH_KM = Math.min(800, OBJECTIVE_BEYOND_KM);
const fold = name => String(name ?? "").trim().toLowerCase();
const pages = Math.ceil(MAX_SIDE_MEMBERS / PAINT_WALL);

function neighbors(i, cols, visit) {
  if (i % cols) visit(i-1);
  if ((i+1) % cols) visit(i+1);
  visit(i-cols);
  visit(i+cols);
}

export function savedReach(battle,run,sides) {
  if (battle.status !== "standing" || !sides[1].length || !run?.input?.map) return null;
  const { map, regionTypes } = run.input;
  const frame = createFrame(frameBounds(battle.frame),{ ...measureOptions(map), marginKm:REACH_KM });
  if (!frame) return null;
  const arena = arenaFor(run.cache,map,frame,regionTypes);
  if (!arena) {
    // A turn may run from already drawn arenas without loading any map
    // polygons. Never substitute the reach of another country or roster.
    const old = run.input.battlefields?.find(r => r?.home && r.name === battle.name);
    const reach = old?.brief?.carry?.armyReach;
    return reach && sides[1].length === old.sides?.[1]?.length && sides[1].every((n,i) => n === old.sides[1][i])
      && JSON.stringify(reach.frame) === JSON.stringify(frame) ? reach : null;
  }
  const countries = new Map(sides[1].map((name,i) => [fold(name),i]));
  const owners = arena.ids.map(id => countries.get(fold(run.groupOf(id) || run.controllerOf(id))) ?? -1);
  const localOwners = battle.arena.ids.map(id => countries.get(fold(battle.shown.get(id))) ?? -1);
  const available = new Int16Array(arena.size).fill(-1);
  for (let i=0; i<arena.size; i++) {
    if (arena.speed[i] > 0 && arena.regionSpeed[arena.region[i]] > 0) available[i] = owners[arena.region[i]];
  }
  const labels = new Int16Array(arena.size).fill(-1);
  const queue = [], place = projectorOf(frame), cols = battle.frame.cols;
  function seed(i, owner) {
    if (labels[i] === -1 && available[i] === owner) {
      labels[i] = owner;
      queue.push(i);
    }
  }
  for (let i=0; i<battle.field.holders.length; i++) {
    if (battle.field.holders[i] !== 1) continue;
    const owner = localOwners[battle.arena.region[i]];
    if (owner < 0) continue;
    let shared = false;
    neighbors(i,cols,j => { if (battle.field.holders[j] === 0) shared = true; });
    if (!shared) continue;
    const p = battle.place.toLngLat(i%cols + .5, Math.floor(i/cols)+.5);
    const target = cellIndexAt(frame,...place.toCell(...p));
    if (target < 0) continue;
    seed(target,owner);
    neighbors(target,frame.cols,j => seed(j,owner));
  }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    neighbors(i,frame.cols,j => seed(j,labels[i]));
  }
  if (!queue.length) return null;
  const masks = [];
  for (let page=0; page<pages; page++) {
    const offset = page*PAINT_WALL;
    if (!labels.some(n => n >= offset && n < offset+PAINT_WALL)) continue;
    const cells = Uint8Array.from(labels, n => n >= offset && n < offset+PAINT_WALL ? n-offset : PAINT_WALL);
    masks[page] = encodeStates(cells);
  }
  return { frame, masks };
}

export function readReach(record) {
  const raw = record.brief?.carry?.armyReach;
  if (!raw || !Array.isArray(raw.masks) || raw.masks.length > pages) return null;
  const frame = normalizeFrame(raw.frame);
  if (!frame) return null;
  const place = projectorOf(frame), labels = new Int16Array(frame.cols * frame.rows).fill(-1);
  raw.masks.forEach((mask,page) => {
    if (typeof mask !== "string" || mask.length > labels.length*3 || !/^[a-zA-Z0-9_-]+$/.test(mask)) return;
    const states = decodeStates(mask,labels.length);
    for (let i=0; i<labels.length; i++) {
      const n = states[i] + page*PAINT_WALL;
      if (states[i] !== PAINT_WALL && record.sides[1]?.[n]) labels[i] = n;
    }
  });
  const neighbor = i => record.sides[1][labels[i]] ?? "";
  const cell = p => cellIndexAt(frame,...place.toCell(...p));
  return { frame, place, labels, cell, neighbor };
}
