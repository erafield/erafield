/*! erafield | Campaign camera tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { attachMapNavigation } from "./mapNavigation.js";

function fixture(enabled = false) {
  const timers = new Map(), handlers = new Map(), moves = [];
  let tick = 0, stops = 0;
  const on = (name, fn) => handlers.set(name, fn);
  const off = (name, fn) => { if (handlers.get(name) === fn) handlers.delete(name); };
  const emit = (event, props = {}) => {
    const e = { target: doc.activeElement, preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.stopped = true; }, ...props };
    handlers.get(event)?.(e);
    return e;
  };
  const view = {
    addEventListener: on, removeEventListener: off,
    setTimeout(fn) { timers.set(++tick, fn); return tick; },
    clearTimeout(id) { timers.delete(id); },
  };
  const canvas = { closest: selector => selector.includes(".maplibregl-canvas") };
  const doc = {
    ...view, defaultView: view, activeElement: null, hasFocus: () => !doc.inactive,
    elementFromPoint: () => doc.hover || canvas,
    querySelector: selector => selector === "[data-oh-war-room-frame]" ? doc.frame : doc.modal,
  };
  const container = {
    ownerDocument: doc, contains: target => target === canvas || target === doc.sheet,
    getBoundingClientRect: () => ({ top: 0, left: 0, right: 1200, bottom: 900 }),
  };
  const map = {
    on, off, getContainer: () => container, getCanvas: () => canvas,
    panBy(delta, opts, data) { moves.push({ delta, opts, data }); },
    stop() { stops++; emit("moveend", moves.at(-1)?.data); },
  };
  const detach = attachMapNavigation(map, () => enabled);
  return {
    doc, moves, emit, canvas, detach, handlers, timers, stops: () => stops,
    down: (code, props) => emit("keydown", { code, ...props }),
    up: code => emit("keyup", { code }),
    hover: (x, y, type = "mouse") => emit("pointermove", { clientX: x, clientY: y, pointerType: type }),
    enable(value) { enabled = value; emit("mapSettings:updated"); },
    next() { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } },
  };
}

test("hold, repeat, renew, reverse and release even when an army button has focus", () => {
  const t = fixture();
  t.doc.activeElement = { closest: () => null };
  assert.ok(t.down("KeyW").defaultPrevented);
  t.down("KeyW", { repeat: true });
  assert.equal(t.moves.length, 1);
  const { delta: [x, y], opts } = t.moves[0];
  assert.ok(x === 0 && y < 0);
  t.next();
  assert.equal(t.moves[1].opts.easeId, opts.easeId);
  t.down("ArrowDown");
  assert.equal(t.stops(), 1);
  t.up("KeyW");
  assert.deepEqual(t.moves.at(-1).delta, [0, -y]);
  t.up("ArrowDown");
  assert.equal(t.stops(), 2);
  assert.equal(t.timers.size, 0);
});

test("arrow input replaces the canvas step once, with equal speed on diagonals and aliases", () => {
  const t = fixture();
  t.doc.activeElement = t.canvas;
  const e = t.down("ArrowLeft");
  assert.ok(e.defaultPrevented && e.stopped);
  t.down("KeyA");
  t.down("KeyS");
  const [x, y] = t.moves.at(-1).delta;
  assert.ok(x < 0 && y === -x);
  assert.ok(Math.abs(Math.hypot(x, y) - Math.hypot(...t.moves[0].delta)) < 0.001);
  t.up("KeyS");
  t.up("KeyA");
  assert.deepEqual(t.moves.at(-1).delta, t.moves[0].delta);
  t.up("ArrowLeft");
});

test("fields, menus, modal dialogs, IME input, browser shortcuts and MapLibre rotation keep their keys", () => {
  const t = fixture(true);
  for (const field of ["input", "select", "textarea", "[contenteditable]", "[role=slider]", "[role=menu]"]) {
    t.doc.activeElement = { closest: selector => selector.includes(field) };
    assert.ok(!t.down("KeyS").defaultPrevented && !t.down("ArrowRight").stopped);
  }
  t.doc.activeElement = t.canvas;
  for (const flag of ["shiftKey", "altKey", "metaKey", "ctrlKey", "isComposing"]) {
    assert.ok(!t.down("ArrowRight", { [flag]: true }).stopped);
  }
  t.doc.modal = true;
  assert.ok(t.down("ArrowLeft").stopped);
  t.hover(2, 200);
  t.next();
  assert.equal(t.moves.length, 0);
});

test("focus, cancellation, visibility and teardown stop our motion without interrupting later fits", () => {
  for (const reason of ["blur", "visibilitychange", "wheel", "pointercancel", "keydown", "focusin"]) {
    const t = fixture();
    t.down("KeyD");
    if (reason === "focusin") t.doc.activeElement = { closest: () => true };
    t.emit(reason, { key: "Escape" });
    t.down("KeyD", { repeat: true });
    assert.equal(t.stops(), 1, reason);
    assert.equal(t.timers.size, 0);
    t.detach();
    assert.equal(t.handlers.size, 0);
  }
  const t = fixture();
  t.down("ArrowUp");
  t.emit("moveend", { campaignPan: true });
  t.up("ArrowUp");
  t.detach();
  assert.equal(t.stops(), 0);
});

test("edge scrolling needs opt-in, a dwelling mouse and a visible map surface", () => {
  const t = fixture();
  t.hover(0, 100);
  assert.equal(t.timers.size, 0);
  t.enable(true);
  t.doc.inactive = true;
  t.hover(0, 100);
  t.next();
  t.doc.inactive = false;
  t.hover(0, 100, "pen");
  t.hover(0, 100, "touch");
  t.hover(0, 100);
  t.hover(200, 200);
  t.next();
  assert.equal(t.moves.length, 0);
  t.hover(0, 899);
  assert.equal(t.moves.length, 0);
  t.next();
  const [x, y] = t.moves[0].delta;
  assert.ok(x < 0 && y > 0);
  t.doc.hover = {};
  t.next();
  assert.equal(t.stops(), 1);
  t.doc.hover = null;
  t.hover(2, 300);
  t.next();
  t.enable(false);
  assert.equal(t.stops(), 2);
  assert.equal(t.timers.size, 0);
});

test("army strokes can pan along the roster and header, but box selections and Space drags cannot", () => {
  const t = fixture(true);
  const doc = t.doc;
  doc.frame = {
    getBoundingClientRect: () => ({ top: 0, left: 0, right: 900, bottom: 900 }),
    querySelector: () => ({ getBoundingClientRect: () => ({ bottom: 52 }) }),
  };
  doc.sheet = doc.hover = { closest: selector => selector.includes("[data-oh-war-room-sheet") };
  const press = () => t.emit("pointerdown", { pointerType: "mouse", button: 0, target: doc.sheet });
  t.emit("pointerdown", { pointerType: "mouse", button: 0, target: t.canvas });
  t.down("KeyD");
  t.hover(895, 58);
  t.next();
  t.emit("pointerup");
  t.down("Space");
  press();
  t.hover(895, 58);
  t.next();
  t.emit("pointerup");
  t.up("Space");
  assert.equal(t.moves.length, 0);
  press();
  t.hover(895, 58);
  t.next();
  const [x, y] = t.moves[0].delta;
  assert.ok(x > 0 && y < 0);
  t.hover(950, 58);
  assert.equal(t.stops(), 1);
  t.hover(898, 590);
  t.next();
  t.emit("pointerup");
  assert.equal(t.stops(), 2);
  assert.equal(t.timers.size, 0);
});
