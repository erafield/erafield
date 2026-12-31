/*! erafield - Preserve formation positions through camera gestures. AGPL-3.0-or-later (see LICENSE). */
import { counterLayout, intersects } from "./warCounters.js";
import { warScale } from "./warZoom.js";

// Keep the centre of each stack in map space relative to its own members.
// A camera frame must not rerun the greedy slot search. Subpixel rounding
// alone can change which neighbour wins a slot and cascade down the front.
const key = (row) => row.side + "/" + row.index;
const rank = (box) => box.picked ? 3 : box.lit ? 2 : box.own ? 1 : 0;
const savePositions = (groups, zoom) => {
  const positions = new Map();
  for (const box of groups) {
    for (const row of box.members) {
      positions.set(key(row), { row, box, zoom, dx: box.x - row.x, dy: box.y - row.y });
    }
  }
  return positions;
};

const project = (row, pose, zoom) => {
  const k = 2 ** (zoom - pose.zoom);
  return { x: row.x + k * pose.dx, y: row.y + k * pose.dy, scale: Math.min(1, k) };
};

const blocked = (row, point, edges) => edges.some(({ a, b }) => intersects(row, point.x, point.y, a, b));

// Straight movement between two valid slots can cut across a salient. In
// that case slide back along the first leader and out along the second.
const throughAnchor = (row, a, b, edges) => {
  if (!edges.length || Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < 1) return false;
  const det = (a.x - row.x) * (b.y - row.y) - (a.y - row.y) * (b.x - row.x);
  const inside = (p) => {
    const u = (p.x - row.x) * (b.y - row.y) - (p.y - row.y) * (b.x - row.x);
    const v = (a.x - row.x) * (p.y - row.y) - (a.y - row.y) * (p.x - row.x);
    return det > 0 ? u > 0 && v > 0 && u + v < det : u < 0 && v < 0 && u + v > det;
  };
  return edges.some((e) => intersects(a, b.x, b.y, e.a, e.b) || inside(e.a) || inside(e.b));
};

// Only the already drawn day may supply an origin. Resolve it in the
// destination's world copy with today's camera. If the day timer overtook
// the last frame, keep the small unfinished displacement too.
const previousPositions = ({ rows, zoom, projectPrevious, project }, visible) => {
  const previous = new Map();
  for (const row of rows) {
    const pose = visible.get(key(row));
    const old = pose?.row;
    if (!old?.at || !row.at || old.owner !== row.owner || old.command !== row.command || old.kind !== row.kind) continue;
    const at = projectPrevious ? projectPrevious(old.at, row.at) : project(old.at);
    const scale = 2 ** (zoom - pose.zoom);
    const x = at.x + (old.recorded ? old.x - old.recorded.x : 0) * scale;
    const y = at.y + (old.recorded ? old.y - old.recorded.y : 0) * scale;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const { box } = pose;
    previous.set(row, {
      box, anchor: { x, y }, x: x + pose.dx * scale, y: y + pose.dy * scale,
      dx: (box.x - box.cx) * scale, dy: (box.y - box.cy) * scale,
    });
  }
  return previous;
};

// Plan once per recorded day. Test both triangles swept out by the leader.
// Where a contact cuts across it, fold it in before moving, then unfold it
// on arrival. The formation itself stays on its recorded segment.
const playbackOrigins = (next, previous, zoom, edges) => {
  const origins = new Map();
  let moved = false;
  for (const box of next) for (const row of box.members) {
    const old = previous.get(row);
    if (!old) continue;
    const { anchor } = old;
    const dx = anchor.x - row.x, dy = anchor.y - row.y;
    const travel = Math.abs(dx) + Math.abs(dy) + Math.abs(old.x - box.x) + Math.abs(old.y - box.y) >= 0.001;
    moved ||= travel;
    const bend = travel && (throughAnchor(anchor, old, box, edges) || throughAnchor(box, anchor, row, edges));
    origins.set(key(row), { box: old.box, zoom, dx: old.x - row.x, dy: old.y - row.y, travel: { dx, dy, bend } });
  }
  return moved ? origins : null;
};

const playbackFrame = (row, start, origin, dest, zoom, t) => {
  const { dx, dy, bend } = start.travel;
  const remaining = bend ? Math.max(0, Math.min(1, (0.8 - t) / 0.6)) : 1 - t;
  const scale = 2 ** (zoom - start.zoom);
  const member = { ...row, recorded: row, x: row.x + dx * scale * remaining, y: row.y + dy * scale * remaining };
  if (!bend) return { member, x: origin.x + (dest.x - origin.x) * t, y: origin.y + (dest.y - origin.y) * t };
  const before = Math.max(0, 1 - 5 * t), after = Math.max(0, 5 * t - 4);
  return {
    member, bend,
    x: member.x + before * (origin.x - member.x) + after * (dest.x - member.x),
    y: member.y + before * (origin.y - member.y) + after * (dest.y - member.y),
  };
};

// Retain the displayed rectangles when publishing the hit targets.
const display = (input, state, t) => {
  const { rows, zoom, selected, highlight } = input;
  const groups = new Map();
  for (const row of rows) {
    const id = key(row);
    const to = state.target.get(id);
    if (!to) continue;
    const dest = project(row, to, zoom);
    const start = t < 1 && state.from?.get(id);
    const origin = start ? project(row, start, zoom) : dest;
    const p = start ? playbackFrame(row, start, origin, dest, zoom, t) : dest;
    const member = p.member ?? row;
    const box = to.box;
    const group = p.bend ? "bend/" + id : key(box.members[0]) + (start ? ">" + key(start.box.members[0]) : "");
    let out = groups.get(group);
    if (!out) {
      const w = box.width * dest.scale, h = box.height * dest.scale;
      out = { ...box, x: p.x, y: p.y, cx: 0, cy: 0, width: start ? w * t + start.box.width * origin.scale * (1 - t) : w,
        height: start ? h * t + start.box.height * origin.scale * (1 - t) : h, members: [], indices: [],
        picked: 0, strength: 0, state: row.state, kind: row.kind, lit: row.own && highlight >= 0 && row.command === highlight };
      groups.set(group, out);
    }
    out.members.push(member);
    if (row.own && highlight >= 0 && row.command === highlight) out.lit = true;
    out.indices.push(row.index);
    out.cx += member.x;
    out.cy += member.y;
    out.strength += row.strength;
    if (out.kind !== row.kind) out.kind = "mixed";
    if (out.state !== row.state) out.state = "mixed";
    if (row.own && selected.has(row.index)) out.picked++;
  }
  const boxes = [...groups.values()];
  for (const box of boxes) {
    box.cx /= box.members.length;
    box.cy /= box.members.length;
    box.strength = Math.round(box.strength / box.members.length);
  }
  return boxes.sort((a, b) => rank(a) - rank(b));
};

const onMap = (row, input) => row.x >= -32 && row.x <= input.width + 32 && row.y >= -24 && row.y <= input.height + 24;

// Solve at adjacent *map* scales, not at the last wheel event. A fractional
// zoom is a position between those layouts. Scroll faster and the same
// journey takes fewer frames. Reversing uses exactly the same positions.
// Only cache offsets, since panning changes the projected anchors.
const zoomStop = (input, stops, zoom) => {
  let poses = stops.get(zoom);
  const rows = input.rows.filter(row => !poses?.has(key(row)) && onMap(row, input));
  if (!rows.length) return poses ?? new Map();
  const k = 2 ** (zoom - input.zoom);
  const point = p => ({ ...p, x: p.x * k, y: p.y * k });
  const model = {
    ...input, zoom, face: warScale(zoom), width: input.width * k, height: input.height * k, padding: 220,
    rows: rows.map(point), edges: input.edges?.map(({ a, b }) => ({ a: point(a), b: point(b) })),
    battles: input.battles?.map(point), tips: input.tips?.map(point),
  };
  if (poses) {
    // Panning a new formation into view can never evict a visible stack.
    model.reserved = display({ ...model, rows: input.rows.map(point) }, { target: poses }, 1);
  } else {
    poses = new Map();
    stops.set(zoom, poses);
  }
  for (const [id, pose] of savePositions(counterLayout(model), zoom)) poses.set(id, pose);
  return poses;
};

// At fractional scales the shortest path between two clear slots can graze
// another face. Trim only those edges rather than displacing an entire line.
// Both faces use the same ratio, including their published hit rectangles.
const fitFaces = (boxes) => {
  const sorted = boxes.slice().sort((a, b) => a.x - b.x);
  const size = new Map();
  const span = sorted.reduce((max, box) => Math.max(max, box.width), 0);
  for (let i = 0; i < sorted.length; i++) {
    const box = sorted[i];
    for (let j = i + 1; j < sorted.length && sorted[j].x - box.x <= span + 1; j++) {
      const other = sorted[j];
      const gap = Math.max(2 * (other.x - box.x - 1) / (box.width + other.width),
        2 * (Math.abs(other.y - box.y) - 1) / (box.height + other.height));
      if (gap >= 1) continue;
      const ratio = Math.max(0.82, Math.floor(gap * 100) / 100);
      size.set(box, Math.min(size.get(box) ?? 1, ratio));
      size.set(other, Math.min(size.get(other) ?? 1, ratio));
    }
  }
  for (const [box, ratio] of size) {
    box.width *= ratio;
    box.height *= ratio;
  }
};

// Match only stacks with a shared formation. Each face can continue as
// exactly one face. Additional divisions appear at their own anchors as
// space opens, instead of sliding out from under a neighbouring counter.
// The nearest layout always owns all members and all click targets.
const blend = (input, a, b, phase) => {
  const { edges = [] } = input;
  const before = display(input, { target: a }, 1);
  const after = display(input, { target: b }, 1);
  const origins = new Map();
  for (const box of before) for (const row of box.members) origins.set(key(row), box);
  const pairs = [];
  for (const to of after) {
    const shared = new Map();
    for (const row of to.members) {
      const from = origins.get(key(row));
      if (from) shared.set(from, (shared.get(from) ?? 0) + 1);
    }
    for (const [from, count] of shared) {
      // Score at a fixed scale. Equal branches often differ by one
      // floating-point bit and must not trade places as the camera moves.
      const d = Math.round(100 * Math.hypot(from.x - to.x, from.y - to.y) / 2 ** (phase / 2)) / 100;
      pairs.push({ from, to, cost: d - 16 * count / Math.max(from.members.length, to.members.length) });
    }
  }
  pairs.sort((p, q) => p.cost - q.cost || p.to.side - q.to.side || p.to.indices[0] - q.to.indices[0]
    || p.from.indices[0] - q.from.indices[0]);
  const used = new Set();
  const t = phase * phase * (3 - 2 * phase);
  const first = phase < 0.5;
  for (const { from, to } of pairs) {
    if (used.has(from) || used.has(to)) continue;
    used.add(from);
    used.add(to);
    const box = first ? from : to;
    const x = from.x + (to.x - from.x) * t;
    const y = from.y + (to.y - from.y) * t;
    if (box.face === "nation" || !box.members.some(r => blocked(r, { x, y }, edges))) {
      box.x = x;
      box.y = y;
    }
    box.width = from.width + (to.width - from.width) * t;
    box.height = from.height + (to.height - from.height) * t;
  }
  const visible = first ? before : after;
  fitFaces(visible);
  const u = Math.min(1, Math.abs(phase - 0.5) * 4);
  if (u < 1) for (const box of visible) if (!used.has(box)) {
    box.reveal = u * u * (3 - 2 * u);
  }
  return visible;
};

const cameraFrame = (input, state) => {
  const { zoom } = input;
  const low = Math.floor(zoom * 2) / 2;
  const stops = state.stops ??= new Map();
  // Invalidate only the labels covered by a new order. Otherwise a single
  // click could shuffle the front, particularly just after a short zoom.
  const tips = (input.orders ?? []).map(order => order.way.at(-1)?.join(",")).join("|");
  if (state.tips !== tips && !input.held) {
    state.tips = tips;
    if (input.tips?.length) for (const poses of stops.values()) {
      for (const box of display(input, { target: poses }, 1)) {
        if (input.tips.some(tip => 2 * Math.abs(box.x - tip.x) < box.width + (tip.size ?? 31) + 6
            && 2 * Math.abs(box.y - tip.y) < box.height + (tip.size ?? 31) + 6)) {
          for (const member of box.members) poses.delete(key(member));
        }
      }
    }
  }
  for (const z of stops.keys()) if (Math.abs(z - zoom) > 2.5) stops.delete(z);
  const a = zoomStop(input, stops, low);
  const phase = (zoom - low) * 2;
  if (phase === 0) return display(input, { target: a }, 1);
  const b = zoomStop(input, stops, low + 0.5);
  return blend(input, a, b, phase);
};

export const stableCounterLayout = (input, state, now) => {
  const { zoom, rows, edges = [], large = false, reduced = false, held = false, classicCounters = true } = input;
  input = { ...input, face: warScale(zoom) };
  const day = input.reviewDay ?? null;
  const play = Number.isInteger(day) && input.reviewPlaying && !reduced
    && Number.isFinite(input.reviewDuration) && input.reviewDuration > 0;
  const sample = day !== (state.day ?? null);
  const resize = state.width !== input.width || state.height !== input.height
    || state.large !== large || state.classicCounters !== classicCounters;
  const step = play && state.play && day === state.day + 1 && !resize && !held
    && (input.projectPrevious || input.project);
  const reset = resize || sample || play !== state.play;
  Object.assign(state, { day, play, width: input.width, height: input.height, large, classicCounters });
  let shown;
  state.animating = false;
  if (!play) {
    if (reset) state.stops = null;
    shown = cameraFrame(input, state);
  } else {
    // Replay is the only time-based counter motion. A pointer press must
    // freeze the hit rectangle that was under the cursor at press time.
    if (reset || !state.target) {
      const previous = step ? previousPositions(input, state.visible) : null;
      const next = counterLayout({ ...input, previous });
      state.target = savePositions(next, zoom);
      state.from = previous ? playbackOrigins(next, previous, zoom, edges) : null;
      state.since = now;
      state.paused = null;
      state.duration = input.reviewDuration;
    } else {
      const entering = rows.filter(row => !state.target.has(key(row)) && onMap(row, input));
      if (entering.length) {
        const reserved = display(input, state, 1);
        const incoming = counterLayout({ ...input, rows: entering, reserved, padding: 200 });
        for (const [id, pose] of savePositions(incoming, zoom)) state.target.set(id, pose);
      }
    }
    if (held) state.paused ??= state.drawnAt ?? now;
    else if (state.paused != null) {
      state.since += now - state.paused;
      state.paused = null;
    }
    if (state.duration !== input.reviewDuration) {
      const elapsed = (state.paused ?? now) - state.since;
      state.since += elapsed * (1 - input.reviewDuration / state.duration);
      state.duration = input.reviewDuration;
    }
    const t = !state.from ? 1 : Math.min(1, Math.max(0, ((state.paused ?? now) - state.since) / state.duration));
    if (t === 1) state.from = null;
    shown = display(input, state, t * (0.74 + 0.26 * t * (3 - 2 * t)));
    state.animating = !held && t < 1;
  }
  state.drawnAt = now;
  // Non-Mercator projection and camera rotation can invalidate a saved
  // offset. Never draw a leader across an active contact.
  for (const box of shown) {
    if (box.face !== "nation" && box.members.some((r) => blocked(r, box, edges))) {
      box.x = box.cx;
      box.y = box.cy;
    }
  }
  state.visible = play ? savePositions(shown, zoom) : null;
  return shown;
};
