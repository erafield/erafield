/*! erafield - War Room battle pin layout regressions. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { layoutBattlePins } from "./warBattlePins.js";

const reports = (points) => points.map(([lng, lat], id) => Object.freeze({ id, lng, lat }));
const project = ([x, y]) => ({ x, y });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const checkPins = (pins, events, width, height) => {
  assert.equal(pins.length, events.length);
  for (const [i, pin] of pins.entries()) {
    assert.equal(pin.event, events[i]);
    const pad = pin.radius + 3;
    assert.ok(pin.x >= pad && pin.x <= width - pad && pin.y >= pad && pin.y <= height - pad);
    for (const other of pins.slice(i + 1)) assert.ok(distance(pin, other) >= 2 * pad - 0.001);
  }
};

test("isolated pins stay on their projections and only visible origins earn a hit target", () => {
  const events = reports([[55, 20], [-70, 50], [230, 160], [600, 20], [20, Infinity]]);
  const origins = [];
  const pins = layoutBattlePins(events, ([lng, lat]) => {
    const origin = Object.freeze({ x: lng + 10, y: lat + 5 });
    origins.push(origin);
    return origin;
  }, 400, 300, false);
  checkPins(pins, [events[0], events[2]], 400, 300);
  for (const pin of pins) {
    assert.equal(pin.origin, origins[pin.event.id]);
    assert.equal(distance(pin, pin.origin), 0);
  }
});

test("crossing the collision threshold by a fraction of a pixel never switches slots", () => {
  for (const large of [false, true]) {
    const gap = large ? 42 : 36;
    const events = reports([[0, 0], [1, 0]]);
    const draw = (scale) => layoutBattlePins(events, ([lng]) => ({ x: 200 + lng * scale, y: 120 }), 500, 300, large);
    const before = draw(gap - 0.01);
    const after = draw(gap + 0.01);
    for (const [i, pin] of before.entries()) {
      assert.equal(pin.radius, large ? 18 : 15);
      assert.ok(distance(pin, after[i]) < 0.021);
      assert.equal(distance(after[i], after[i].origin), 0);
    }
    assert.ok(Math.abs(distance(...before) - gap) < 0.001);
  }
});

test("two through six reports zoom continuously, including equal and nearly equal origins", () => {
  const events = reports([[0, 0], [1, 0], [1.0001, 0], [1.5, 0.2], [1, 0], [1, 1]]);
  for (let count = 2; count <= events.length; count += 1) {
    const day = events.slice(0, count);
    let previous;
    for (let scale = 0.25; scale <= 90; scale += 0.25) {
      const zoom = ([lng, lat]) => ({ x: 500 + lng * scale, y: 300 + lat * scale });
      const pins = layoutBattlePins(day, zoom, 1000, 600, false);
      checkPins(pins, day, 1000, 600);
      for (const [i, pin] of pins.entries()) {
        assert.deepEqual(pin.origin, zoom([pin.event.lng, pin.event.lat]));
        if (previous) assert.ok(distance(pin, previous[i]) < 0.5);
      }
      previous = pins;
    }
  }
});

test("a full day of pins fits even at a corner or along one edge", () => {
  for (const [x, y] of [[0, 0], [320, 0], [0, 400], [320, 400]]) {
    for (const step of [0, 0.0001]) {
      const events = reports(Array.from({ length: 6 }, (_, i) => [x + i * (x ? -step : step), y]));
      for (const large of [false, true]) {
        const pins = layoutBattlePins(events, project, 320, 400, large);
        checkPins(pins, events, 320, 400);
        assert.deepEqual(layoutBattlePins(events, project, 320, 400, large), pins);
      }
    }
  }
});

test("a departing report relinquishes its space gradually while its hit target vanishes immediately", () => {
  const events = reports([[0, 100], [28, 100]]);
  const pan = (offset) => layoutBattlePins(events, ([x, y]) => ({ x: x + offset, y }), 400, 300, false);
  const onEdge = pan(0);
  const outside = pan(-0.01);
  assert.equal(onEdge.length, 2);
  assert.equal(outside.length, 1);
  assert.equal(outside[0].event, events[1]);
  assert.ok(distance(onEdge[1], outside[0]) < 0.02);
});
