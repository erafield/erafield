/*! Open Historia - strong content tag primitives are shared by desktop and web. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  assertRuntimeAssetIfMatch,
  isRuntimeAssetEtag,
  runtimeAssetEtag,
  supportsRuntimeAssetIfMatch,
} from "./runtimeAssetEtags.js";

test("asset fingerprint uses full SHA256 of UTF-8 canonical JSON, including non-ASCII content", () => {
  const value = { alpha: "Latvija 🇱🇻", units: [1, 2, 3] };
  const expected = createHash("sha256").update("json:" + JSON.stringify(value), "utf8").digest("hex");
  assert.equal(runtimeAssetEtag(value), `"oh-sha256-${expected}"`);
  assert.notEqual(runtimeAssetEtag(undefined), runtimeAssetEtag(null));
  assert.notEqual(runtimeAssetEtag({ a: 1 }), runtimeAssetEtag({ a: 2 }));
});

test("a malformed/wildcard/weak ETag cannot bypass compare-and-set", () => {
  const document = { notes: "current" };
  for (const bad of ["", "*", 'W/"weak"', '"wrong"', '"oh-sha256-' + "z".repeat(64) + '"']) {
    assert.equal(isRuntimeAssetEtag(bad), false);
    assert.throws(() => assertRuntimeAssetIfMatch("world", bad, document), /Invalid|If-Match/);
  }
  assert.throws(() => assertRuntimeAssetIfMatch("world", runtimeAssetEtag({ notes: "old" }), document), /changed since it was read/);
  assert.doesNotThrow(() => assertRuntimeAssetIfMatch("world", runtimeAssetEtag(document), document));
});

test("unsupported scenario data or restore-point archive never silently treats a tag as valid", () => {
  for (const key of ["regionsGeojson", "citiesGeojson", "snapshots", "snapshotsIndex", "stats"]) {
    assert.equal(supportsRuntimeAssetIfMatch(key), false);
    assert.throws(() => assertRuntimeAssetIfMatch(key, runtimeAssetEtag([]), []), /Invalid|If-Match/);
  }
  assert.equal(supportsRuntimeAssetIfMatch("world"), true);
  assert.equal(supportsRuntimeAssetIfMatch("chat"), true);
  assert.doesNotThrow(() => assertRuntimeAssetIfMatch("events", undefined, []), "legacy calls are an explicit compatibility exception");
});
