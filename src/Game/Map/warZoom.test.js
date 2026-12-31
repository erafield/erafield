/*! erafield - War Room map scale regressions. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { movementOrders } from "./warCounters.js";
import { counterHit, counterSelection } from "./warRoomInput.js";
import { paintWarRoom } from "./warRoomInk.js";
import { warScale } from "./warZoom.js";

const rows = Array.from({ length: 48 }, (_, index) => ({
  index, at: [index / 10 - 2.4, 0.1], owner: "A", own: true, friendly: true, side: 0,
  command: Math.floor(index / 16), kind: "infantry", state: "holding", strength: 90,
}));
const drafts = rows.slice(0, 39).map(({ index, at }) =>
  ({ troops: [index], way: [at, [at[0], -0.5]], direct: true }));
const plans = rows.map(({ index, at }) =>
  ({ id: "p" + index, kind: "route", picked: [index], ways: [[at, [at[0], -0.5]]] }));
const render = (zoom, orders = [], extra = {}, motion = {}, now = 0) => {
  const labels = [], arrows = [];
  const ctx = new Proxy({
    fillText(label) { labels.push(label); },
    rotate(angle) { arrows.push(angle); },
  }, { get: (obj, key) => obj[key] ?? (() => {}) });
  const map = {
    getCenter: () => ({ lng: 0, lat: 0 }), getZoom: () => zoom,
    project: ([x, y]) => ({ x: 1200 + x * 2 ** zoom, y: 600 - y * 2 ** zoom }),
  };
  const model = { rows, selected: new Set(), orders, lines: [], events: [], showMarkers: false, ...extra };
  const result = paintWarRoom(ctx, map, model, 3440, 1440, new Map(), motion, now);
  return { ...result, labels, arrows, numbers: labels.filter(label => /^\d+$/.test(label)) };
};

test("the 39-route draft pile collapses to an area count and returns with original numbering and destinations", () => {
  const orders = movementOrders([], drafts);
  const before = structuredClone(orders);
  const motion = {};
  const near = render(8, orders, {}, motion);
  assert.equal(near.arrows.length, 39);
  assert.deepEqual(near.numbers, drafts.map((_, i) => String(i + 1)));
  const far = render(4, orders, {}, motion, 100);
  assert.deepEqual(far.summaries.map(g => g.count), [39]);
  assert.equal(far.arrows.length, 0);
  assert.deepEqual(far.numbers, []);
  assert.ok(far.labels.includes("×39"));
  const back = render(8, orders, {}, motion, 300);
  assert.deepEqual(back.numbers, near.numbers);
  assert.deepEqual(back.arrows, near.arrows);
  assert.deepEqual(orders, before);
});

test("trace a single inspected order at world scale while preserving draft and issued counts", () => {
  const inspect = render(4, movementOrders([], drafts, drafts[18]));
  assert.deepEqual(inspect.numbers, ["19"]);
  assert.equal(inspect.arrows.length, 1);
  assert.deepEqual(inspect.summaries.map(g => g.count), [38]);
  const issued = movementOrders(plans, [], "p3");
  const view = render(4, issued);
  assert.equal(view.arrows.length, 1);
  assert.deepEqual(view.summaries.map(g => [g.draft, g.count]), [[false, 47]]);
  const hidden = render(4, issued, { showOrders: false });
  assert.deepEqual(hidden.summaries, []);
  assert.deepEqual(hidden.arrows, []);
  const focus = render(4, issued, { focus: true });
  assert.deepEqual(focus.summaries, []);
  assert.equal(focus.arrows.length, 1);
});

test("dense regional movements simplify without dropping whole groups or multiplying an assault", () => {
  const issued = render(6, movementOrders(plans, []));
  assert.ok(issued.arrows.length < 4);
  assert.equal(issued.summaries.reduce((n, g) => n + g.count, issued.arrows.length), 48);
  const assault = drafts.map(d => ({ ...d, assault: "east" }));
  const view = render(6, movementOrders([], assault));
  assert.deepEqual(view.summaries.map(g => g.count), [39]);
  assert.deepEqual(view.arrows, []);
});

test("scale transitions preserve member identity, ownership, active selection and hit rectangles", () => {
  assert.deepEqual([4.74, 4.75, 5.8, 6.85].map(warScale), ["nation", "army", "stack", "detail"]);
  const own = new Set(rows.map(r => r.index));
  const ally = { ...rows[0], index: 48, owner: "B", own: false };
  const enemy = { ...rows[0], side: 1, owner: "C", own: false, friendly: false };
  const model = { rows: [...rows, ally, enemy], selected: new Set([20]), highlight: 1 };
  const motion = {};
  const seen = [];
  for (const [i, zoom] of [8, 6.75, 5, 4].entries()) {
    const { counters } = render(zoom, [], model, motion, i * 250);
    const owned = counters.filter(c => c.own);
    seen.push(owned.length);
    assert.deepEqual(new Set(owned.flatMap(g => g.indices)), own);
    assert.equal(counters.at(-1).picked, 1);
    assert.equal(counters.at(-1).lit, true);
    for (const box of counters) {
      assert.equal(counterHit(counters, [box.x, box.y]), box);
      assert.ok(box.members.every(m => m.owner === box.owner && m.side === box.side));
      const { picked } = counterSelection(box, 0, own);
      assert.deepEqual(picked, box.own ? box.indices : []);
      if (zoom === 4) assert.equal(box.command, -1);
      else assert.ok(box.members.every(m => m.command === box.command));
    }
  }
  assert.ok(seen[0] > seen[1] && seen[1] > seen[2]);
  assert.deepEqual(seen.slice(2), [3, 1]);
});
