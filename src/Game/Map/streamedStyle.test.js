import { satelliteStyle, createDetailCoverage } from "./atlasLayers.js";
import test from "node:test";
import assert from "node:assert/strict";
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { streamedStyle, streamChoice, streamPalette, STREAM_STYLES, STREAM_SOURCE } from "./streamedStyle.js";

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
  assert.deepEqual(STREAM_STYLES.map(style => streamChoice(style.id)), ["liberty", "bright", "dark", "positron", "fiord", "parchment", "blueprint", "streets", "streets-dark", "satellite", "satellite-dark"]);
});

test("all flat and raised presentations are valid, confined and keep scenario authority", () => {
  for (const { id, administrative } of STREAM_STYLES.filter(style => !style.satellite)) for (const enabled of [false, true]) {
    const s = streamedStyle(data, id, enabled, "efatlas42");
    assert.deepEqual(validateStyleMin(s), []);
    assert.deepEqual(Object.keys(s.sources), [STREAM_SOURCE]);
    const src = s.sources[STREAM_SOURCE];
    assert.match(src.attribution, /OpenStreetMap/);
    assert.deepEqual(src.tiles, ["efatlas42://tile/20261214_190122_pt/{z}/{x}/{y}.pbf"]);
    assert.equal(src.maxzoom, 14);
    assert.ok(!s.glyphs && !s.sprite);
    assert.doesNotMatch(JSON.stringify(s), /example\.invalid|absent-sprite|ignored-|landuse|"place"/);
    const boundaries = s.layers.filter(l => l["source-layer"] === "boundary");
    assert.deepEqual(boundaries.map(l => l.filter[2][2]), administrative ? [6, 5, 4, 3, 2, 1] : []);
    const extrusions = s.layers.filter(l => l.type === "fill-extrusion");
    assert.equal(extrusions.length, enabled ? 1 : 0);
    if (enabled) {
      assert.equal(extrusions[0].minzoom, 14);
      assert.match(JSON.stringify(extrusions[0]), /render_height/);
      assert.match(JSON.stringify(extrusions[0]), /hide_3d/);
    }
  }
});

test("local palettes share Liberty geometry without mutating upstream paint or changing the tile source", () => {
  const snapshot = structuredClone(data);
  const original = streamedStyle(data, "liberty", false, "efatlas1");
  for (const id of ["parchment", "blueprint"]) {
    const palette = streamPalette(id);
    assert.equal(palette.base, "liberty");
    const result = streamedStyle(data, id, true, "efatlas1");
    assert.deepEqual(result.sources, original.sources);
    const paint = key => result.layers.find(l => l["source-layer"] === key).paint;
    assert.equal(result.layers[0].paint["background-color"], palette.land);
    assert.equal(paint("water")["fill-color"], palette.water);
    assert.equal(paint("building")["fill-color"], palette.block);
    assert.equal(paint("transportation_name")["text-color"], palette.ink);
    assert.equal(result.layers.find(l => l.type === "fill-extrusion").paint["fill-extrusion-color"], palette.raised);
    assert.ok(paint("transportation")["line-color"].includes(palette.road));
  }
  assert.deepEqual(data, snapshot);
  assert.deepEqual(STREAM_STYLES.filter(s => s.dark).map(s => s.id), ["dark", "fiord", "blueprint", "streets-dark", "satellite-dark"]);
  assert.deepEqual(streamedStyle(data, "liberty", false, "efatlas1"), original);
});

test("malformed remote styles cannot replace the offline atlas", () => {
  for (const bad of [null, {}, { ...data, version: "../" }, { ...data, layers: [] },
    { ...data, layers: [...data.layers, { ...layer("water"), paint: { "fill-color": 42 } }] }])
    assert.throws(() => streamedStyle(bad, "liberty", true, "efatlas1"));
  assert.throws(() => streamedStyle(data, "dark", true, "https"));
});

test("satellite palettes use a bounded, attributed local raster protocol with overview fallback", () => {
  for (const id of ["satellite", "satellite-dark"]) {
    const palette = streamPalette(id);
    assert.throws(() => streamedStyle(data, id, true, "efatlas42"));
    assert.throws(() => satelliteStyle(palette, "https"));
    const style = satelliteStyle(palette, "efatlas42");
    assert.deepEqual(validateStyleMin(style), []);
    assert.deepEqual(style.layers.map(l => l.type), ["raster", "raster"]);
    assert.equal(style.layers[0].paint["raster-brightness-max"], palette.dark ? 0.56 : undefined);
    for (const src of Object.values(style.sources)) {
      assert.match(src.tiles[0], /^efatlas42:\/\/satellite\//);
      assert.match(src.attribution, /NASA|Copernicus/);
    }
    assert.deepEqual(Object.keys(satelliteStyle(palette, "efatlas42", false).sources), ["ef-earth"]);
  }
});

test("satellite gaps clear on recovery or leaving the affected view", () => {
  const reports = [];
  const coverage = createDetailCoverage(value => reports.push(value));
  const path = x => "satellite/detail/10/" + x + "/314.png";
  const view = x => ({ coveringTiles(options) {
    assert.deepEqual(options, { tileSize: 256, minzoom: 8, maxzoom: 14, roundZoom: true });
    return [{ canonical: { z: 10, x, y: 314 } }];
  } });
  coverage.missing(path(580));
  coverage.missing(path(581));
  coverage.loaded(path(580));
  coverage.check(view(581));
  assert.deepEqual(reports, [true]);
  coverage.check(view(600));
  coverage.missing(path(600));
  coverage.loaded(path(600));
  assert.deepEqual(reports, [true, false, true, false]);
});
