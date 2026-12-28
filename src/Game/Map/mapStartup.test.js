/*! erafield (map startup regression tests) - AGPL-3.0-or-later (see LICENSE). */
import assert from "node:assert/strict";
import test from "node:test";

import { guardMapStartup, mapStartupErrorHandler } from "./mapStartup.js";

test("constructs a connected map with the original arguments and prototype", () => {
  const calls = [];
  class Map {
    static version = "fixture";

    constructor(...args) {
      calls.push({ args, target: new.target });
    }
  }
  class Marker {}
  const mapLib = guardMapStartup({ Map, Marker });
  const options = { container: { isConnected: true }, zoom: 4 };
  const map = new mapLib.Map(options, "extra");
  class ExtendedMap extends mapLib.Map {}
  const extended = new ExtendedMap(options);

  assert.ok(map instanceof Map);
  assert.ok(map instanceof mapLib.Map);
  assert.ok(extended instanceof ExtendedMap);
  assert.deepEqual(calls, [
    { args: [options, "extra"], target: mapLib.Map },
    { args: [options], target: ExtendedMap },
  ]);
  assert.equal(mapLib.Map.version, Map.version);
  assert.equal(mapLib.Marker, Marker);
});

test("cancels a missing or detached container without hiding other errors", (t) => {
  const nativeError = new Error("native constructor failure");
  let nativeCalls = 0;
  class Map {
    constructor() {
      nativeCalls += 1;
      throw nativeError;
    }
  }
  const mapLib = guardMapStartup({ Map });
  const events = [];
  const handleError = mapStartupErrorHandler((event) => events.push(event));
  for (const container of [undefined, null, { isConnected: false }]) {
    assert.throws(() => new mapLib.Map({ container }), (error) => {
      handleError({ error });
      return true;
    });
  }
  assert.equal(nativeCalls, 0);
  assert.deepEqual(events, []);

  // A connected container and a malformed value still reach native validation.
  for (const container of [{ isConnected: true }, { unexpected: true }]) {
    assert.throws(() => new mapLib.Map({ container }), (error) => {
      const event = { type: "error", error };
      handleError(event);
      assert.equal(events.at(-1), event);
      return error === nativeError;
    });
  }
  assert.equal(nativeCalls, 2);
  assert.equal(events.length, 2);

  const log = t.mock.method(console, "error", () => {});
  assert.throws(() => new mapLib.Map({ container: null }), (error) => {
    mapStartupErrorHandler()({ error });
    return true;
  });
  assert.equal(log.mock.callCount(), 0);
  mapStartupErrorHandler()({ error: nativeError });
  assert.deepEqual(log.mock.calls[0].arguments, [nativeError]);
});
