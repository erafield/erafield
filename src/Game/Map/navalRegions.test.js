/*! erafield | Naval chart regressions. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { navalFeatures, sectorName } from "./navalRegions.js";
import { seaSector } from "../../runtime/naval/seaControl.js";
import { AIR_TINT } from "../GameUI/warAirMission.js";

const region = { ...seaSector(18, 56), point: [18, 56], state: "friendly" };
const sea = { sea: () => true, holds: () => null, joins: () => true };

test("open water merges runs, labels use campaign names only, all states share the air key", () => {
  for (const [state, tint] of Object.entries(AIR_TINT)) {
    const [fill, edge] = navalFeatures(sea, [{ ...region, state }]).features;
    assert.equal(fill.properties.colour, tint);
    assert.equal(edge.properties.colour, tint);
    assert.deepEqual(fill.geometry.coordinates, [[[[15, 60], [25, 60], [25, 54], [15, 54], [15, 60]]]]);
    assert.equal(edge.geometry.type, "MultiLineString");
  }
  assert.equal(sectorName(region, []), "57°N 20°E");
  assert.match(sectorName(region, [{ point: [18, 55], name: "Emerald Sea" }]), /^Emerald Sea/);
});

test("a Baltic chart sector keeps its name when the first fleet moves near a neighbouring gulf", () => {
  const seas = [{ point: [19, 56], name: "Baltic Sea" }, { point: [25, 59.8], name: "Gulf of Finland" }];
  for (const point of [[19, 56], [23.8, 57.8], [24.9, 59.8]])
    assert.match(sectorName({ ...region, point }, seas), /^Baltic Sea/);
});

test("land and inland water are not painted, shoreline checks use water on both layers", () => {
  const chart = { sea: x => x >= 16, holds: (_, x) => x >= 20 && x < 22 ? false : null,
    joins: (_, [lng]) => lng < 20 };
  const features = navalFeatures(chart, [region]).features;
  assert.equal(features.length, 2);
  assert.deepEqual(features[0].geometry.coordinates, [[[[16, 60], [20, 60], [20, 54], [16, 54], [16, 60]]]]);
  assert.ok(features[1].geometry.coordinates.every(line => line.every(([x]) => x >= 16 && x <= 20)));
  assert.deepEqual(navalFeatures({ ...sea, joins: () => false }, [region]).features, []);
  assert.deepEqual(navalFeatures(null, [region]).features, []);
});
