import test from "node:test";
import assert from "node:assert/strict";
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { streamedStyle, streamChoice, STREAM_STYLES, STREAM_SOURCE } from "./streamedStyle.js";

const layer = (sourceLayer, type = "fill") => ({
  type, source: "openmaptiles", "source-layer": sourceLayer, id: "ignored-" + sourceLayer,
});
const data = {
  version: "20261214_190122_pt", sprite: "https://example.invalid/sprites",
  layers: [
    { type: "background", paint: { "background-color": "#123456" } },
    layer("water"), layer("transportation", "line"), layer("building"),
    layer("boundary", "line"), layer("place", "symbol"), layer("building", "fill-extrusion"),
    { ...layer("landcover"), paint: { "fill-pattern": "absent-sprite" } },
    { ...layer("landuse"), source: "other" },
  ],
};

test("opt-in is explicit and stored values are never used as URLs", () => {
  for (const bad of [true, null, "", "Liberty", "../dark", "https://example.invalid", "toString"]) assert.equal(streamChoice(bad), "");
  assert.deepEqual(STREAM_STYLES.map(style => streamChoice(style.id)), ["liberty", "bright", "dark"]);
});

test("all six presentations are valid, confined and keep scenario authority", () => {
  for (const { id } of STREAM_STYLES) for (const enabled of [false, true]) {
    const s = streamedStyle(data, id, enabled, "efatlas42");
    assert.deepEqual(validateStyleMin(s), []);
    assert.deepEqual(Object.keys(s.sources), [STREAM_SOURCE]);
    const src = s.sources[STREAM_SOURCE];
    assert.match(src.attribution, /OpenStreetMap/);
    assert.deepEqual(src.tiles, ["efatlas42://tile/20261214_190122_pt/{z}/{x}/{y}.pbf"]);
    assert.equal(src.maxzoom, 14);
    assert.ok(!s.glyphs && !s.sprite);
    assert.doesNotMatch(JSON.stringify(s), /example\.invalid|absent-sprite|boundary|ignored-|landuse|"place"/);
    const extrusions = s.layers.filter(l => l.type === "fill-extrusion");
    assert.equal(extrusions.length, enabled ? 1 : 0);
    if (enabled) {
      assert.equal(extrusions[0].minzoom, 14);
      assert.match(JSON.stringify(extrusions[0]), /render_height/);
      assert.match(JSON.stringify(extrusions[0]), /hide_3d/);
    }
  }
});

test("malformed remote styles cannot replace the offline atlas", () => {
  for (const bad of [null, {}, { ...data, version: "../" }, { ...data, layers: [] },
    { ...data, layers: [...data.layers, { ...layer("water"), paint: { "fill-color": 42 } }] }])
    assert.throws(() => streamedStyle(bad, "liberty", true, "efatlas1"));
  assert.throws(() => streamedStyle(data, "dark", true, "https"));
});
