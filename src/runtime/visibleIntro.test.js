import test from "node:test";
import assert from "node:assert/strict";
import { scheduleVisibleIntro, INTRO_VISIBLE_MS } from "./visibleIntro.js";

function fixture(initial = "hidden") {
  let clock = 0, id = 0, finished = 0, visible = false;
  const frames = new Map(), timers = new Map(), listeners = new Set();
  const doc = { visibilityState: initial, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
  const dispose = scheduleVisibleIntro({
    document: doc,
    requestFrame: fn => { frames.set(++id, fn); return id; },
    cancelFrame: i => frames.delete(i),
    setTimer: (fn, ms) => { timers.set(++id, { fn, at: clock + ms }); return id; },
    clearTimer: i => timers.delete(i),
    onVisible: v => { visible = v; },
    onComplete: () => { finished++; },
  });
  return { dispose, frames, timers, listeners,
    visibility: v => { doc.visibilityState = v; for (const fn of [...listeners]) fn(); },
    paint: () => { const batch = [...frames.values()]; frames.clear(); batch.forEach(fn => fn()); },
    advance: ms => { clock += ms; for (const [i,t] of timers) if (t.at <= clock) { timers.delete(i); t.fn(); } },
    get finished() { return finished; }, get visible() { return visible; },
  };
}

test("a hidden renderer cannot consume the 1.4 second intro", () => {
  const f = fixture();
  f.advance(10000); assert.equal(f.finished, 0); assert.equal(f.visible, false);
  f.visibility("visible"); f.paint(); assert.equal(f.visible, false);
  f.paint(); assert.equal(f.visible, true);
  f.advance(INTRO_VISIBLE_MS - 1); assert.equal(f.finished, 0);
  f.advance(1); assert.equal(f.finished, 1); assert.equal(f.listeners.size, 0);
  f.visibility("hidden"); f.visibility("visible"); f.advance(10000); assert.equal(f.finished, 1);
  f.dispose();
});

test("minimization interrupts the entrance and restarts it when visible", () => {
  const f = fixture("visible"); f.paint(); f.paint(); f.advance(1000);
  f.visibility("hidden"); f.advance(10000); assert.equal(f.finished, 0); assert.equal(f.visible, false);
  f.visibility("visible"); f.paint(); f.paint(); f.advance(1399); assert.equal(f.finished, 0);
  f.advance(1); assert.equal(f.finished, 1);
});

test("unmount cancels pending frame or timer and removes listener", () => {
  for (const painted of [false,true]) {
    const f = fixture("visible"); if (painted) { f.paint(); f.paint(); }
    f.dispose(); f.advance(10000);
    assert.equal(f.finished,0); assert.equal(f.frames.size,0); assert.equal(f.timers.size,0); assert.equal(f.listeners.size,0);
  }
});
