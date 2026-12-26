import test from "node:test";
import assert from "node:assert/strict";
import Polygon from "ol/geom/Polygon.js";
import Feature from "ol/Feature.js";
import VectorSource from "ol/source/Vector.js";
import GeoJSON from "ol/format/GeoJSON.js";
import { EDITOR_REGION_GEOJSON_OPTIONS as projection } from "./editorZoomPrecision.js";
import { simplifyShared } from "./simplifyRegions.js";
import { planOutlines } from "./outlinePlan.js";
import { previewOutlines } from "./outlinePreview.js";
import { packMap, unpackMap, parseCompactMap } from "./compactMap.js";

const east = [[0,0],[200,0],[200,100],[0,100],[15,50],[0,0]];
const west = [[-200,0],[0,0],[15,50],[0,100],[-200,100],[-200,0]];
const plan = (rings, options = {}) => planOutlines({
  shapes: rings.map(r => [[r]]), types: rings.map(() => "Polygon"),
  owners: rings.map(() => "A"), movable: rings.map((_, i) => !i),
  mode: "custom", tolerance: 20, lockBorders: true, ...options,
});

for (const x of [-4, 6]) {
  test("E015 protects an enclave " + (x < 0 ? "cut by" : "fully swept behind") + " a replacement edge", () => {
    const hole = [[x,46],[x+5,46],[x+5,54],[x,54],[x,46]];
    const map = [new Polygon([east]), new Polygon([west, hole.slice().reverse()]), new Polygon([hole])];
    const result = simplifyShared(map, { tolerance: 20, movable: [true,false,false] });
    const codec = new GeoJSON();
    const saved = result.map(g => codec.readGeometry(codec.writeGeometry(g, projection), projection));
    assert.deepEqual(result.map(g => g.getCoordinates()), map.map(g => g.getCoordinates()));
    for (const shapes of [result,saved]) {
      assert.deepEqual(shapes.map(g => g.intersectsCoordinate([x + 4.5,50])), [false,false,true]);
      assert.deepEqual(shapes.map(g => g.intersectsCoordinate([13,50])), [false,true,false]);
    }
  });
}

test("shared edits are symmetric, respect polity locks and count both regions", () => {
  const { stats, changes } = plan([east,west]);
  assert.deepEqual([stats.before, stats.after, stats.neighbours], [10,8,1]);
  assert.ok(stats.afterBytes < stats.beforeBytes);
  assert.deepEqual(changes[0].shape[0][0].slice(-2), changes[1].shape[0][0].slice(1,3).reverse());
  for (const owners of [["A","B"],["A",""]]) {
    assert.equal(plan([east,west], { owners }).changes.length, 0);
    assert.deepEqual(plan([east,west], { owners, lockBorders: false }).changes, changes);
  }
  assert.equal(plan([east,west], { tolerance: 14 }).changes.length, 0);
});

test("junctions and an unmatched subdivision cannot be pulled apart", () => {
  const top = [[-200,50],[15,50],[0,100],[-200,100],[-200,50]];
  const bottom = [[-200,0],[0,0],[15,50],[-200,50],[-200,0]];
  assert.deepEqual(plan([east,top,bottom]).changes, []);
  const split = west.slice();
  split.splice(2, 0, [7.5,25]);
  assert.deepEqual(plan([east,split]).changes, []);
  const other = [[-20,20],[0,50],[-20,80],[-20,20]];
  assert.deepEqual(plan([east,other]).changes, []);
});

test("a near miss that would touch after seven-decimal save is protected", () => {
  const triangle = [[-20,20],[-0.001,50],[-20,80],[-20,20]];
  assert.deepEqual(plan([east,triangle]).changes, []);
});

test("lossless drops exact repeats and straight points while retaining actual bends", () => {
  const ring = east.slice();
  ring.splice(1, 0, [100,0],[100,0]);
  const result = plan([ring], { mode: "lossless" });
  assert.deepEqual(result.changes[0].shape, [[east]]);
  assert.equal(result.stats.maxShift, 0);
  assert.equal(ring.length, 8);
  assert.throws(() => plan([east.slice(1)]));
  for (const tolerance of [NaN, Infinity, -1, 0.1, 2001]) assert.throws(() => plan([east], { tolerance }));
});

test("adaptive and manual reduction bound the displacement of original samples", () => {
  const line = Array.from({ length: 501 }, (_, i) => [i * 10, Math.sin(i / 10) * 3]);
  const ring = [...line,[5000,1000],[0,1000],line[0]];
  for (const mode of ["adaptive","custom"]) {
    const { changes, stats } = plan([ring], { mode, tolerance: 1 });
    assert.ok(stats.after < stats.before / 2);
    assert.ok(stats.maxShift <= stats.meters);
    const polygon = new Polygon(changes[0].shape[0]);
    for (const point of line) {
      const [x,y] = polygon.getClosestPoint(point);
      assert.ok(Math.hypot(x-point[0],y-point[1]) <= stats.meters + 1e-6);
    }
  }
});

test("preview is detached, cancelled work is stale, Apply commits once", () => {
  const features = [east,west].map((r, i) => {
    const f = new Feature({ geometry: new Polygon([r]), owner: "A" });
    f.setId(i + 1);
    return f;
  });
  const source = new VectorSource({ features });
  let overlay, result, worker;
  const commits = [];
  const start = () => previewOutlines(source, [1], { mode: "custom", tolerance: 20, lockBorders: true },
    geometries => { overlay = geometries; }, changes => commits.push(changes), next => { result = next; },
    () => (worker = { postMessage(input) { this.finish = () => this.onmessage({ data: planOutlines(input) }); }, terminate() {} }));
  const cancel = start();
  cancel();
  worker.finish();
  assert.equal(result, undefined);
  start();
  worker.finish();
  assert.equal(overlay.length, 2);
  assert.deepEqual(features[0].getGeometry().getCoordinates(), [east]);
  const stale = result.apply;
  features[1].set("owner", "B");
  assert.ok(result.error);
  assert.equal(stale(), false);
  assert.deepEqual(overlay, []);
  features[1].set("owner", "A");
  start();
  worker.finish();
  assert.equal(result.apply(), true);
  assert.equal(result.apply(), false);
  assert.deepEqual(overlay, []);
  assert.equal(commits.length, 1);
  assert.deepEqual(commits[0].map(change => change.feature), features);
});

const doc = { version: 1, metadata: { name: "Example" }, regions: { type: "FeatureCollection", features: [
  { type: "Feature", id: 1, geometry: { type: "Polygon", coordinates: [east] }, properties: { owner: "A" } },
  { type: "Feature", id: 2, geometry: { type: "MultiPolygon", coordinates: [[west]] }, properties: { owner: "B" } },
] } };
test("compact copy preserves all data and never aliases shared vertices", () => {
  const packed = JSON.stringify(packMap(doc));
  assert.ok(packed.length < JSON.stringify({format:"erafield/compact-map/1", map:doc}).length);
  const reopened = parseCompactMap(packed);
  assert.deepEqual(reopened, doc);
  reopened.regions.features[0].geometry.coordinates[0][4][0] = 999;
  assert.equal(reopened.regions.features[1].geometry.coordinates[0][0][2][0], 15);
});

test("reject malformed and unsafe compact copies before opening", () => {
  assert.throws(() => parseCompactMap(JSON.stringify(packMap(doc)).replace('"metadata":{', '"metadata":{"__proto__":{},')));
  for (const change of [
    p => { p.format = "unknown"; },
    p => { p.map.regions.features[0].geometry.coordinates[0][0] = 0; },
    p => { p.map.regions.features[0].geometry.coordinates[0][5] = 1; },
    p => { p.map.regions.features[1].id = "1"; },
    p => { p.map.metadata.customBackground = { kind: "image", dataUrl: "https://invalid.example/" }; },
    p => { p.map.types = "invalid"; },
  ]) {
    const packed = structuredClone(packMap(doc));
    change(packed);
    assert.throws(() => unpackMap(packed));
  }
});
