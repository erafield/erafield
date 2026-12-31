/*! erafield - replay sounds follow user settings and the recorded cursor. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { openWarRoom, setWarRoom, closeWarRoom } from "../Map/warRoomStore.js";
import { listenForOrders } from "./warReviewAudio.js";

test("one contact cue per played day, no late sounds when paused, scrubbing, muted or hidden", () => {
  const starts = [], stops = [];
  let enabled = false, closed = false;
  const param = { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} };
  const chain = { connect(node) { return node; } };
  class Context {
    sampleRate = 4000;
    currentTime = 10;
    createBuffer(_, length) { return { getChannelData: () => new Float32Array(length) }; }
    createBufferSource() { return { ...chain, start: t => starts.push(t), stop: t => stops.push(t) }; }
    createGain() { return { ...chain, gain: param }; }
    createBiquadFilter() { return { ...chain, frequency: { ...param } }; }
    async close() { closed = true; }
  }
  const keys = ["window", "document", "localStorage"];
  const previous = keys.map(k => Object.getOwnPropertyDescriptor(globalThis, k));
  const values = [{ AudioContext: Context }, { hidden: false }, { getItem: () => enabled ? "1" : "0" }];
  keys.forEach((k,i) => Object.defineProperty(globalThis, k, { value: values[i], configurable: true }));
  openWarRoom("North", 0);
  const stop = listenForOrders();
  const day = (n, id, play = true) => setWarRoom({ reviewDay: n, reviewDuration: 1600, focusedBattle: id, reviewPlaying: play });
  try {
    day(0, "");
    day(1, "muted");
    enabled = true;
    day(2, "seek", false);
    day(2, "resume");
    document.hidden = true;
    day(3, "hidden");
    document.hidden = false;
    day(4, "");
    assert.deepEqual(starts, []);
    day(5, "attack");
    day(5, "another");
    assert.equal(starts.length, 2);
    day(5, "another", false);
    assert.deepEqual(stops.slice(-2), [undefined, undefined]);
    day(6, "defence");
    assert.equal(starts.length, 4);
    closeWarRoom();
    assert.equal(stops.length, 8);
  } finally {
    stop();
    closeWarRoom();
    keys.forEach((k,i) => previous[i] ? Object.defineProperty(globalThis, k, previous[i]) : Reflect.deleteProperty(globalThis, k));
  }
  assert.equal(closed, true);
});
