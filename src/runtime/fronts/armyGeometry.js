/*! erafield | Army stations and paths on the battle grid. AGPL-3.0-or-later (see LICENSE). */
import { decodeMask, savedWaypoint } from "./codec.js";
import { cellIndexAt, projectorOf } from "./frame.js";
import { MAX_WAY_POINTS } from "./constants.js";
import { readReach } from "./armyReach.js";
import { allowedLeg, routeOnLand } from "./routeAccess.js";

// A standing battlefield groups *all* neighbours on side B. The contact
// mask alone cannot tell an eastern neighbour from a southern one. Keep
// runs of foreign cells, indexed by the same members as the saved frame.
export function borderRuns(battle, sides) {
  const members = new Map(sides[1].map((name, i) => [name.toLowerCase(), i]));
  const labels = battle.arena.ids.map(id => members.get(battle.shown.get(id)?.toLowerCase()));
  const runs = [], holders = battle.field.holders;
  for (let i = 0; i < holders.length; i++) {
    if (holders[i] !== 1) continue;
    const owner = labels[battle.arena.region[i]];
    if (owner == null) continue;
    const last = runs.at(-1);
    if (last && last[1] === i && last[2] === owner) last[1]++;
    else runs.push([i, i + 1, owner]);
  }
  return runs;
}

export function terrain(record, side) {
  const { frame, home, sides } = record;
  const place = record.place ?? projectorOf(frame);
  const holders = record.place ? record.field.holders : decodeMask(record.field.mask, frame.cols * frame.rows);
  const labels = new Int16Array(holders.length).fill(-1);
  if (home && !record.place) {
    for (const run of record.brief?.carry?.armyBorders ?? []) {
      if (Array.isArray(run) && run.length === 3 && run.every(Number.isInteger) && run[0] >= 0
        && run[1] <= labels.length && run[0] < run[1] && sides[1][run[2]]) labels.fill(run[2], run[0], run[1]);
    }
  }
  const point = (x, y) => savedWaypoint(...place.toLngLat(x, y));
  const cell = p => cellIndexAt(frame, ...place.toCell(...p));
  const valid = (way, own = null, troops = []) => routeOnLand(frame, holders, place, way, troops, false, null, own);
  const neighbor = i => home ? sides[1][labels[i]] ?? "" : sides[1 - side][0] ?? "";
  const inside = (way, name) => {
    if (!home) return valid(way, 1 - side);
    const target = sides[1].indexOf(name);
    return target >= 0 && routeOnLand(frame, labels, place, way, [], false, null, target);
  };
  return { frame, place, holders, cell, side, home, neighbor, point, valid, inside };
}

const dist = ([x,y], [u,v]) => Math.sqrt((u-x)*(u-x)+(v-y)*(v-y));
const mid = (a,b,f) => [a[0]+(b[0]-a[0])*f, a[1]+(b[1]-a[1])*f];
const center = (i,w) => [i % w + .5, Math.floor(i / w) + .5];

const cache = new WeakMap();

// Immutable records can be reused for all pointer events of one gesture.
// Never cache a live battle: its holders change during the daily step.
export function planningArea(record,side) {
  let pair = cache.get(record);
  if (!pair) cache.set(record,pair = []);
  if (!pair[side]) {
    const area = terrain(record,side);
    area.reach = record.home && side === 0 ? readReach(record) : null;
    pair[side] = area;
  }
  return pair[side];
}

// Trace oriented shared edges by vertex. Keep separate components for
// two banks of an inlet, and for each country next to a tripoint.
function borders(area) {
  if (area.borders) return area.borders;
  const {frame:{cols:w,rows:h},holders,side,neighbor} = area;
  const edges = [], incident = new Map();
  function add(i,j,v,end) {
    if (holders[j] !== 1-side) return;
    const name = neighbor(j);
    const edge = { i, name, v, end };
    edges.push(edge);
    for (const vertex of [v,end]) {
      if (!incident.has(vertex)) incident.set(vertex,[]);
      incident.get(vertex).push(edge);
    }
  }
  for (let i=0; i<holders.length; i++) {
    if (holders[i] !== side) continue;
    const x = i%w, y = Math.floor(i/w), v = i+y;
    if (y > 0) add(i,i-w,v,v+1);
    if (x+1 < w) add(i,i+1,v+1,v+w+2);
    if (y+1 < h) add(i,i+w,v+w+2,v+w+1);
    if (x > 0) add(i,i-1,v+w+1,v);
  }
  const lines = [], seen = new Set();
  for (const anchor of edges) {
    if (seen.has(anchor)) continue;
    seen.add(anchor);
    const walk = (vertex,forward) => {
      const row = [];
      while (true) {
        const next = incident.get(vertex)?.find(e => e.name === anchor.name && !seen.has(e)
          && (forward ? e.v : e.end) === vertex);
        if (!next) return row;
        seen.add(next);
        row.push(next);
        vertex = forward ? next.end : next.v;
      }
    };
    lines.push([...walk(anchor.v,false).reverse(), anchor, ...walk(anchor.end,true)]);
  }
  area.borders = lines;
  area.shared = new Set(lines.map(line => line[0].name).filter(Boolean));
  return lines;
}

export function snapFront(area,way,country = "",fromObjective = false) {
  const { frame:{cols:w}, place, point } = area;
  const a = place.toCell(...way[0]), b = place.toCell(...way.at(-1));
  const full = fromObjective || way.length === 1;
  const limit = Math.max(3,60 / place.kmAt(a[1]));
  let best = Infinity, chain = null;
  // A tripoint is often closer to the first point than the intended
  // country. Pick the component nearest BOTH ends before clipping it.
  for (const line of borders(area)) {
    if (country && country !== line[0].name) continue;
    let start = 0, end = 0, left = Infinity, right = Infinity;
    line.forEach((e,i) => {
      const cell = center(e.i,w);
      const da = dist(a,cell), db = full ? da : dist(b,cell);
      if (da < left) { left = da; start = i; }
      if (db < right) { right = db; end = i; }
    });
    if (!fromObjective && Math.max(left,right) > limit) continue;
    const score = left + right + Math.max(left,right);
    if (score >= best) continue;
    best = score;
    chain = full ? line : end < start ? line.slice(end,start+1).reverse() : line.slice(start,end+1);
  }
  if (!chain) return null;
  const cells = chain.filter((e,i) => e.i !== chain[i-1]?.i);
  return { kind:"front", full, neighbor:chain[0].name, way:cells.map(e => point(...center(e.i,w))) };
}

export function borderError(area,way) {
  const nearStart = snapFront(area,[way[0]]);
  if (!nearStart) return { error:"Start on a highlighted land border.", invalid:[way[0]] };
  if (!snapFront(area,[way.at(-1)])) return { error:"End on the highlighted border.", invalid:[way.at(-1)] };
  return { error:"Both ends must be on the same continuous border.", invalid:way.slice(-2) };
}

const outside = "This point is outside the highlighted planning area.";
const notLand = "This section crosses water, neutral land or impassable terrain.";
const wrongCountry = "Keep the whole objective within one neighbouring country.";
const ownGround = "Draw a fallback line entirely on your side.";
const inactive = "Choose a neighbouring country with a shared land border.";
const friendly = "Place the objective beyond your own lines.";

// A deep objective may start on the detailed home grid and continue
// outside it. Split each stroke precisely at its edges, keeping the fine
// grid authoritative wherever it exists. Movement never reads this layer.
function pieces(area,from,to,useReach) {
  if (!useReach) return [[area,from,to]];
  const a = area.place.toCell(...from), b = area.place.toCell(...to);
  const cuts = [0,1];
  for (const [k,size] of [[0,area.frame.cols],[1,area.frame.rows]]) {
    if (b[k] === a[k]) continue;
    for (const limit of [0,size]) {
      const t = (limit-a[k])/(b[k]-a[k]);
      if (t > 0 && t < 1) cuts.push(t);
    }
  }
  cuts.sort((x,y) => x-y);
  const result = [];
  for (let i=1; i<cuts.length; i++) {
    const l=cuts[i-1], r=cuts[i];
    if (r <= l) continue;
    const onHome = cellIndexAt(area.frame,...mid(a,b,(l+r)/2)) >= 0;
    const toPoint = f => area.place.toLngLat(...mid(a,b,f));
    const eps = Math.min((r-l)/4,1e-8);
    result.push([onHome ? area : area.reach,toPoint(l+eps),toPoint(r-eps)]);
  }
  return result;
}

export function validateStroke(area,way,fallback = false) {
  const useReach = !fallback && area.reach;
  let country = "";
  borders(area);
  function check(grid,i) {
    if (i < 0) return outside;
    if (fallback) return grid.holders[i] === area.side ? "" : ownGround;
    if (grid === area) {
      if (grid.holders[i] === area.side) return friendly;
      if (grid.holders[i] !== 1-area.side) return notLand;
    }
    const name = grid.neighbor(i);
    if (!name) return notLand;
    if (country && name !== country) return wrongCountry;
    if (!area.shared.has(name)) return inactive;
    country = name;
    return "";
  }
  for (let n=0; n<way.length; n++) {
    const to = way[n], from = way[n-1] ?? to;
    const grid = useReach && area.cell(to) < 0 ? area.reach : area;
    if (n > 0) for (const [section,p,q] of pieces(area,from,to,useReach)) {
      let error = "", bad = -1;
      const a = section.place.toCell(...p), b = section.place.toCell(...q);
      const valid = allowedLeg(section.frame,i => {
        error = check(section,i); bad = i;
        return !error;
      },a,b);
      if (!valid) {
        const invalid = bad < 0 ? outsideSection(section,a,b) : invalidCellSection(section,a,b,bad);
        return { error:error || outside, invalid };
      }
    }
    const error = check(grid,grid.cell(to));
    if (error) return {error, invalid:[to]};
  }
  return {country};
}

// When a point goes beyond the outer extent, mark only the tail.
function outsideSection(grid,a,b) {
  let exit = 1;
  for (const [k,size] of [[0,grid.frame.cols],[1,grid.frame.rows]]) {
    if (b[k] === a[k]) continue;
    if (b[k] < 0 || b[k] >= size) {
      const bound = b[k] < 0 ? 0 : size;
      exit = Math.min(exit,Math.max(0,(bound-a[k])/(b[k]-a[k])));
    }
  }
  return [grid.place.toLngLat(...mid(a,b,exit)),grid.place.toLngLat(...b)];
}

// Return the actual offending piece of the stroke even when neither
// endpoint is in the offending cell.
function invalidCellSection(grid,a,b,index) {
  const x = index%grid.frame.cols, y = Math.floor(index/grid.frame.cols);
  let lo=0, hi=1;
  for (const [k,min] of [[0,x],[1,y]]) {
    if (a[k] === b[k]) continue;
    const u = (min-a[k])/(b[k]-a[k]), v = (min+1-a[k])/(b[k]-a[k]);
    lo = Math.max(lo,Math.min(u,v));
    hi = Math.min(hi,Math.max(u,v));
  }
  return [lo,hi].map(f => grid.place.toLngLat(...mid(a,b,f)));
}

// Convert a labelled cell mask to closed vertex walks. Separate owners
// share an edge but never a polygon. Collinear vertices are omitted.
function outlines(grid,label) {
  const {cols:w,rows:h} = grid.frame;
  const labels = Array.from({length:w*h},(_,i) => label(i));
  const outgoing = new Map(), rings = [], edges = [];
  function add(name,v,end) {
    if (!outgoing.has(v)) outgoing.set(v,[]);
    const edge = { name,v,end };
    outgoing.get(v).push(edge);
    edges.push(edge);
  }
  for (let i=0; i<labels.length; i++) {
    const name=labels[i];
    if (!name) continue;
    const x=i%w,y=Math.floor(i/w),v=i+y;
    if (!y || labels[i-w] !== name) add(name,v,v+1);
    if (x+1 === w || labels[i+1] !== name) add(name,v+1,v+w+2);
    if (y+1 === h || labels[i+w] !== name) add(name,v+w+2,v+w+1);
    if (!x || labels[i-1] !== name) add(name,v+w+1,v);
  }
  const point = v => grid.place.toLngLat(v%(w+1),Math.floor(v/(w+1)));
  for (const edge of edges) {
    if (edge.used) continue;
    const ring = [point(edge.v)];
    let at=edge;
    while (at && !at.used) {
      at.used = true;
      const next = outgoing.get(at.end)?.find(e => !e.used && e.name === at.name);
      if (at.end === edge.v) { ring.push(ring[0]); break; }
      if (!next || next.end-next.v !== at.end-at.v) ring.push(point(at.end));
      at=next;
    }
    if (ring.at(-1) === ring[0] && ring.length >= 4) rings.push(ring);
  }
  return rings;
}

export function eligibleLines(area,kind) {
  const lines = borders(area), w = area.frame.cols;
  if (kind === "front") {
    const point = v => area.place.toLngLat(v%(w+1),Math.floor(v/(w+1)));
    return lines.map(row => [point(row[0].v),...row.map(e => point(e.end))]);
  }
  if (kind === "fallback") return outlines(area,i => area.holders[i] === area.side);
  const local = i => area.holders[i] === 1-area.side && area.shared.has(area.neighbor(i)) ? area.neighbor(i) : "";
  const result = outlines(area,local);
  if (!area.reach) return result;
  const remote = area.reach;
  // Add only the four exterior strips. Clip at the precise home frame
  // edge, so the two grids neither overlap nor cancel in an even-odd fill.
  const [x0,y0] = remote.place.toCell(...area.place.toLngLat(0,0));
  const [x1,y1] = remote.place.toCell(...area.place.toLngLat(w,area.frame.rows));
  const width = remote.frame.cols, height = remote.frame.rows;
  for (const [left,low,right,high] of [[0,0,x0,height],[x1,0,width,height],[x0,0,x1,y0],[x0,y1,x1,height]]) {
    const startX=Math.max(0,Math.floor(left)), startY=Math.max(0,Math.floor(low));
    const cols=Math.min(width,Math.ceil(right))-startX, rows=Math.min(height,Math.ceil(high))-startY;
    if (cols<1 || rows<1) continue;
    const section = { frame:{cols,rows}, place:{toLngLat:(x,y) => remote.place.toLngLat(
      Math.max(left,Math.min(right,startX+x)),Math.max(low,Math.min(high,startY+y))) } };
    const pieces = outlines(section,i => {
      const index = startX+i%cols+(startY+Math.floor(i/cols))*width;
      const name = remote.neighbor(index);
      return area.shared.has(name) ? name : "";
    });
    for (const ring of pieces) result.push(ring);
  }
  return result;
}

function spaced(line, n) {
  const lengths = [0];
  for (let i = 1; i < line.length; i++) lengths.push(lengths.at(-1) + dist(line[i-1],line[i]));
  let end = 1;
  return Array.from({ length:n }, (_, i) => {
    const t = lengths.at(-1) * ((i + .5) / n);
    while (end < line.length-1 && t > lengths[end]) end++;
    return lengths.at(-1) ? mid(line[end-1],line[end],(t-lengths[end-1]) / (lengths[end]-lengths[end-1] || 1)) : line[0];
  });
}

// A broad offensive distributes along the target. For a single objective
// form a short line parallel to the source frontage, staying in enemy land.
// A breakthrough instead concentrates all stations on one point.
export function stations(area, plan, n) {
  const { place, holders, side, cell, point } = area;
  const attack = plan.executing && plan.attack;
  const line = (attack || plan).way.map(p => place.toCell(...p));
  if (attack?.kind === "spearhead") return Array(n).fill(attack.way[Math.floor(attack.way.length/2)]);
  if (attack && line.length === 1 && n > 1) {
    const a = place.toCell(...plan.way[0]), b = place.toCell(...plan.way.at(-1));
    const dx = dist(a,b) ? (b[0]-a[0])/dist(a,b) : 1, dy = dist(a,b) ? (b[1]-a[1])/dist(a,b) : 0;
    const [x,y] = line[0], half = Math.min(30/place.kmAt(y),n);
    line.splice(0,1,[x-dx*half,y-dy*half],[x+dx*half,y+dy*half]);
  }
  const legal = p => holders[cell(p)] === (attack ? 1-side : side);
  const usable = (attack || plan).way.filter(legal);
  return spaced(line,n).map(c => {
    const p = point(...c);
    if (legal(p)) return p;
    // A diagonal can cut a stair step on a border. Don't target the far
    // side, or automatically counterattack when a station was overrun.
    let best = Infinity, chosen = null;
    for (const candidate of usable) {
      const d = dist(c,place.toCell(...candidate));
      if (d < best) { chosen = candidate; best = d; }
    }
    return chosen;
  });
}

// The normal direct leg is cheap. Only blocked troops need the bounded
// grid search. Keep a start point so routeStart cannot skip a bend, then
// validate every saved leg after rounding, including the initial join.
export function pathTo(area, troop, target, attack) {
  const { frame, holders, side, valid, point, cell } = area;
  const own = attack ? null : side;
  if (valid([target], own, [troop])) return [target];
  const start = cellIndexAt(frame,troop.x,troop.y), finish = cell(target);
  const open = i => attack ? holders[i] < 2 : holders[i] === side;
  if (!open(start) || !open(finish)) return null;
  const w = frame.cols, previous = new Int32Array(holders.length).fill(-1);
  const queue = new Int32Array(holders.length);
  queue[0] = previous[start] = start;
  let length = 1;
  for (let head = 0; head < length && previous[finish] === -1; head++) {
    const i = queue[head];
    for (const j of [i-w,i+w,i-1,i+1]) {
      if (previous[j] !== -1 || !open(j) || Math.abs(j%w-i%w) > 1) continue;
      previous[j] = i;
      queue[length++] = j;
    }
  }
  if (previous[finish] < 0) return null;
  const path = [target];
  for (let i = finish; i !== start; i = previous[i]) path.push(point(...center(i,w)));
  path.push(point(...center(start,w)));
  const result = [point(troop.x,troop.y)];
  while (path.length && result.length < MAX_WAY_POINTS) {
    // Look ahead from the current cell. Each candidate is checked against
    // the same full grid as a player-drawn route, never a country outline.
    let j = path.length - 1;
    while (j > 0 && valid([result.at(-1),path[j-1]],own)) j--;
    result.push(path[j]); path.length = j;
  }
  return !path.length && valid(result,own,[troop]) ? result : null;
}
