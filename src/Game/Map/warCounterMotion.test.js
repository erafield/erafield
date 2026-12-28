/*! erafield - War Room camera and counter regressions. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { intersects, publishWarLayout, warCounterHits, watchWarLayout } from "./warCounters.js";
import { stableCounterLayout } from "./warCounterMotion.js";
import { counterHit } from "./warRoomInput.js";

const troop = (index, x, y = 300, side = 0) => ({
  index, x, y, side, command: 0, owner: side ? "B" : "A", own: !side, friendly: !side,
  strength: 90, state: "holding", kind: "infantry",
});
const field = (rows, zoom = 7, extra) => ({ rows, zoom, selected: new Set(), width: 1400, height: 900, ...extra });
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.00001, a + " != " + b);
const visible = (boxes, id) => boxes.find((box) => box.side === 0 && box.indices.includes(id));
const camera = (rows, scale, dx, dy) => rows.map((r) =>
  ({ ...r, x: (r.x - 700) * scale + 700 + dx, y: (r.y - 450) * scale + 450 + dy }));

const review = (day, rows, extra = {}) => {
  const project = extra.project ?? (([x, y]) => ({ x, y }));
  return field(rows.map((r) => ({ ...r, at: [r.x, r.y], ...project([r.x, r.y]) })), 7,
    { reviewDay: day, reviewDuration: 400, reviewPlaying: true, project, ...extra });
};

test("a marching stack travels as one from the last drawn day, with live rectangles and recorded strength", () => {
  const state = {};
  const rows = (x) => [troop(0, x), troop(1, x + 20), troop(0, 900, 600, 1)];
  stableCounterLayout(review(2, rows(200)), state, 0);
  const next = review(3, rows(500).map((row) => ({ ...row, strength: 72 })));
  let last = 210;
  for (let ms = 0; ms <= 400; ms += 16) {
    const boxes = stableCounterLayout(next, state, 400 + ms);
    assert.equal(boxes.length, 2);
    const stack = visible(boxes, 0);
    assert.deepEqual(stack.indices, [0, 1]);
    assert.equal(stack.strength, 72);
    near(stack.members[0].x, stack.x - 10);
    near(stack.members[1].x, stack.x + 10);
    assert.deepEqual(stack.members[0].at, [500, 300]);
    assert.ok(stack.x >= last && stack.x - last < 15);
    assert.equal(counterHit(boxes, [stack.x, stack.y]), stack);
    assert.equal(state.animating, ms < 400);
    last = stack.x;
  }
  near(last, 510);
  assert.equal(next.rows[0].x, 500);
});

test("pausing, reduced motion, seeking, leaving, and skipping a day resolve silently to the chosen sample", () => {
  for (const [day, extra] of [[2, { reviewPlaying: false }], [2, { reduced: true }], [2, { reviewDuration: 0 }],
    [6, {}], [1, {}], [null, {}]]) {
    const state = {};
    stableCounterLayout(review(1, [troop(0, 200)]), state, 0);
    const next = review(2, [troop(0, 600)]);
    stableCounterLayout(next, state, 400);
    near(stableCounterLayout(next, state, 600)[0].x, 400);
    const target = day === 2 ? 600 : 785;
    const [box] = stableCounterLayout(review(day, [troop(0, target)], extra), state, 630);
    near(box.x, target);
    assert.equal(state.animating, false);
  }
});

test("replay movement follows zoom and pan, preserves progress through holds and speed changes, and never jumps to a missed frame", () => {
  const state = {};
  stableCounterLayout(review(0, [troop(0, 550)]), state, 0);
  stableCounterLayout(review(1, [troop(0, 750)]), state, 400);
  const project = ([x, y]) => ({ x: (x - 700) * 2 + 730, y });
  const next = review(1, [troop(0, 750)], { project, zoom: 8, moving: true });
  near(stableCounterLayout(next, state, 600)[0].x, 630);
  near(stableCounterLayout({ ...next, held: true }, state, 740)[0].x, 630);
  near(stableCounterLayout({ ...next, reviewDuration: 200 }, state, 870)[0].x, 630);
  const latest = review(2, [troop(0, 840)], { project, zoom: 8 });
  near(stableCounterLayout(latest, state, 900)[0].x, 630);
  near(stableCounterLayout(latest, state, 1300)[0].x, 1010);
});

test("a changed owner or new reinforcement has no invented approach, and absent units leave immediately", () => {
  const state = {};
  stableCounterLayout(review(0, [troop(1, 200), troop(2, 600)]), state, 0);
  const boxes = stableCounterLayout(review(1, [{ ...troop(1, 500), owner: "C" }, troop(3, 900)]), state, 400);
  assert.equal(visible(boxes, 2), undefined);
  near(visible(boxes, 1).x, 500);
  near(visible(boxes, 3).x, 900);
  assert.equal(state.animating, false);
});

test("a held column stays still on successive days and doesn't break up at the stacking threshold", () => {
  const state = {};
  const pair = (gap) => [troop(0, 200.25), troop(1, 200.25 + gap)];
  stableCounterLayout(review(1, pair(54)), state, 0);
  stableCounterLayout(review(2, pair(54)), state, 400);
  assert.equal(state.animating, false);
  const next = review(3, pair(56));
  stableCounterLayout(next, state, 800);
  assert.deepEqual(stableCounterLayout(next, state, 1200)[0].indices, [0, 1]);
});

test("the moving counter uses its destination's world copy across the date line", () => {
  const state = {};
  const project = ([lng, y]) => ({ x: 700 + ((lng < 0 ? lng + 360 : lng) - 180) * 100, y });
  stableCounterLayout(review(0, [troop(0, 179)], { project }), state, 0);
  const input = review(1, [troop(0, -179)], {
    project, projectPrevious: (old, target) => {
      assert.equal(old[0], 179);
      assert.equal(target[0], -179);
      return project(old);
    },
  });
  near(stableCounterLayout(input, state, 400)[0].x, 600);
  near(stableCounterLayout(input, state, 600)[0].x, 700);
  near(stableCounterLayout(input, state, 800)[0].x, 800);
});

test("subpixel camera motion never reshuffles an otherwise stationary front", () => {
  const state = {};
  const rows = Array.from({ length: 44 }, (_, i) => troop(i, 310 + (i * 43) % 700, 260 + (i * 29) % 190));
  const baseline = stableCounterLayout(field(rows), state, 0);
  for (let frame = 1; frame <= 90; frame++) {
    const dx = Math.sin(frame / 10) * 31, dy = Math.cos(frame / 14) * 9;
    const boxes = stableCounterLayout(field(camera(rows, 1, dx, dy)), state, frame * 16);
    for (const i of rows.map((r) => r.index)) {
      const current = visible(boxes, i), initial = visible(baseline, i);
      near(current.x - initial.x, dx);
      near(current.y - initial.y, dy);
      assert.deepEqual(current.indices, initial.indices);
    }
  }
});

test("a fast wheel stroke resolves to the current camera frame without an idle reshuffle", () => {
  const rows = [troop(0, 675), troop(1, 715)];
  const state = {};
  const [before] = stableCounterLayout(field(rows), state, 0);
  assert.deepEqual(before.indices, [0, 1]);
  const zoom = field(camera(rows, 2, 0, 0), 8);
  const mid = stableCounterLayout({ ...zoom, moving: true }, state, 16);
  assert.equal(mid.length, 2);
  assert.equal(state.animating, false);
  for (const box of mid) {
    near(box.x, zoom.rows[box.indices[0]].x);
    assert.equal(counterHit(mid, [box.x, box.y]), box);
  }
  for (const at of [32, 130, 800, 1200]) {
    assert.deepEqual(stableCounterLayout(zoom, state, at), mid);
    assert.equal(state.animating, false);
  }
  assert.deepEqual(stableCounterLayout(field(rows), state, 1232), [before]);
});

test("press and release preserve the hit boxes at a fractional zoom, even across a long hold", () => {
  const rows = [troop(0, 640), troop(1, 678)];
  const state = {};
  stableCounterLayout(field(rows), state, 0);
  const zoom = field(camera(rows, 2 ** 0.81, 0, 0), 7.81);
  const shown = stableCounterLayout({ ...zoom, moving: true }, state, 20);
  assert.equal(shown.length, 2);
  for (const at of [240, 1100, 1300, 2000]) {
    const current = stableCounterLayout({ ...zoom, held: at < 1300 }, state, at);
    assert.deepEqual(current, shown);
    assert.equal(state.animating, false);
    for (const box of shown) assert.deepEqual(counterHit(current, [box.x, box.y]), box);
  }
});

test("slow, fast, and reversed wheel strokes retrace the same camera positions at every map scale", () => {
  const rows = Array.from({ length: 48 }, (_, index) => ({
    ...troop(index, 380 + index * 14, 450 + 12 * Math.sin(index / 5)), command: Math.floor(index / 16),
  }));
  const snapshot = (state, zoom, now) => {
    const projected = camera(rows, 2 ** (zoom - 7), 0, 0);
    const input = field(projected, zoom, { moving: true, classicCounters: false });
    const boxes = stableCounterLayout(input, state, now);
    assert.deepEqual(boxes.flatMap(box => box.indices).sort((a, b) => a - b), rows.map(r => r.index));
    assert.deepEqual(stableCounterLayout({ ...input, moving: false }, state, now + 700), boxes);
    assert.equal(state.animating, false);
    return boxes.map(box => [box.indices, Math.round(box.x * 100), Math.round(box.y * 100), box.width, box.height]);
  };
  const wheel = {}, reverse = {};
  const stops = Array.from({ length: 65 }, (_, i) => 4 + i / 16);
  const trace = stops.map((zoom, i) => snapshot(wheel, zoom, 800 * i));
  for (const i of stops.keys()) {
    const n = stops.length - 1 - i;
    assert.deepEqual(snapshot(reverse, stops[n], 800 * i), trace[n]);
  }
  const fast = {};
  for (const [frame, i] of [0, 31, 57, 26, 27, 26, 58, 64].entries()) {
    assert.deepEqual(snapshot(fast, stops[i], frame * 8), trace[i]);
  }
});

test("symmetric split candidates do not trade slots between subpixel camera frames", () => {
  const rows = Array.from({ length: 96 }, (_, i) => ({
    ...troop(i % 48, (i % 48 - 24) * 30, Math.sin(i % 48 / 12) * 90 + (i < 48 ? -32 : 32), Math.floor(i / 48)),
    command: Math.floor(i % 48 / 16),
  }));
  const points = Array.from({ length: 50 }, (_, i) => ({ x: (i - 24) * 30, y: Math.sin(i / 12) * 90 }));
  const state = {};
  let previous = new Map();
  for (let frame = 0; frame <= 100; frame++) {
    const zoom = 7 + frame / 100;
    const project = p => ({ ...p, x: p.x * 2 ** (zoom - 7) + 1720, y: p.y * 2 ** (zoom - 7) + 720 });
    const edges = points.slice(1).map((b, i) => ({ a: project(points[i]), b: project(b) }));
    const input = field(rows.map(project), zoom, { width: 3440, height: 1440, edges, large: true, classicCounters: false });
    const boxes = stableCounterLayout(input, state, frame * 8);
    const current = new Map();
    assert.equal(boxes.flatMap(box => box.indices).length, rows.length);
    for (const box of boxes) {
      const id = box.side + "/" + box.indices.join(",");
      const prior = previous.get(id);
      if (prior) {
        const dx = box.x - box.cx - (prior.x - prior.cx) * 2 ** 0.01;
        const dy = box.y - box.cy - (prior.y - prior.cy) * 2 ** 0.01;
        assert.ok(Math.hypot(dx, dy) < 3, "unexpected shift of " + id + " at " + zoom);
      }
      assert.equal(counterHit(boxes, [box.x, box.y]), box);
      current.set(id, box);
    }
    previous = current;
  }
});

test("reduced motion resolves a zoom once, and picking recolours without moving", () => {
  const rows = [troop(0, 680), troop(1, 720)];
  const state = {};
  stableCounterLayout(field(rows), state, 0);
  const zoom = field(camera(rows, 2, 0, 0), 8, { reduced: true });
  stableCounterLayout({ ...zoom, moving: true }, state, 50);
  const end = stableCounterLayout(zoom, state, 220);
  assert.equal(state.animating, false);
  assert.equal(end.length, 2);
  const picked = stableCounterLayout({ ...zoom, selected: new Set([0]) }, state, 230);
  assert.equal(picked.at(-1).picked, 1);
  assert.equal(picked.at(-1).x, visible(end, 0).x);
  assert.equal(picked.at(-1).y, visible(end, 0).y);
});

test("panning new troops into view leaves existing stacks in place", () => {
  const state = {};
  const rows = [troop(0, 84), troop(1, -115)];
  const [first] = stableCounterLayout(field(rows), state, 0);
  const next = stableCounterLayout(field(camera(rows, 1, 175, 0)), state, 16);
  assert.equal(next.length, 2);
  near(visible(next, 0).x - first.x, 175);
  assert.equal(visible(next, 1).owner, "A");
});

test("counter movement keeps both forces on their own side of a bent contact line", () => {
  const points = [[0, 445], [630, 445], [670, 350], [700, 490], [750, 440], [1400, 440]];
  const rows = [troop(0, 650, 380), troop(1, 698, 411), troop(0, 680, 444, 1), troop(1, 705, 500, 1)];
  const state = {};
  for (let i = 0; i < 80; i++) {
    const z = i < 20 ? i / 20 : i < 45 ? 1 : 0;
    const projected = camera(rows, 2 ** z, 0, 0);
    const line = camera(points.map(([x, y]) => ({ x, y })), 2 ** z, 0, 0);
    const edges = line.slice(1).map((b, n) => ({ a: line[n], b }));
    const boxes = stableCounterLayout(field(projected, 7 + z, { edges }), state, i * 20);
    assert.equal(boxes.flatMap((b) => b.indices).length, rows.length);
    for (const b of boxes) for (const m of b.members) {
      assert.equal(b.side, m.side);
      assert.ok(!edges.some((e) => intersects(m, b.x, b.y, e.a, e.b)));
    }
  }
});

test("the pointer gets the painted positions, ignores another front, and detaches", () => {
  const map = {};
  const seen = [];
  const stop = watchWarLayout(map, () => seen.push(warCounterHits(map, "south")[0]?.x));
  publishWarLayout(map, "south", [{ x: 91 }], []);
  publishWarLayout(map, "south", [{ x: 102 }], []);
  publishWarLayout(map, "west", [{ x: 85 }], []);
  stop();
  publishWarLayout(map, "south", [{ x: 130 }], []);
  assert.deepEqual(seen, [91, 102, undefined]);
});

test("placing or undoing a destination never reshuffles an unrelated stack after a small zoom", () => {
  const state = {};
  const initial = [troop(0, 420), troop(1, 473), troop(2, 885)];
  const base = stableCounterLayout(field(initial), state, 0);
  assert.deepEqual(visible(base, 0).indices, [0, 1]);
  // This stack would cross the grouping threshold if the entire layout
  // were recalculated from scratch instead of moving with the camera.
  const input = field(camera(initial, 1.08, 0, 0), 7 + Math.log2(1.08));
  const settled = stableCounterLayout(input, state, 200);
  const remote = visible(settled, 2);
  const put = { ...input, orders: [{ way: [[2, 4]] }], tips: [{ x: remote.x, y: remote.y, size: 38 }] };
  for (const [now, model] of [[350, put], [1100, put], [1600, input]]) {
    const shown = stableCounterLayout(model, state, now);
    assert.deepEqual(visible(shown, 0).indices, [0, 1]);
    near(visible(shown, 0).x, visible(settled, 0).x);
    if (now === 1100) {
      const moved = visible(shown, 2);
      assert.ok(Math.abs(moved.x - remote.x) >= 56 || Math.abs(moved.y - remote.y) >= 38);
    }
  }
});
