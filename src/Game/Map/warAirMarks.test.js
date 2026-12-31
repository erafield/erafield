/*! erafield - War Room air coverage on the map. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { kmBetween } from "../../runtime/fronts/worldGrid.js";
import { AIR_TINT } from "../GameUI/warAirMission.js";
import { AIR_COLOURS, airFeatures } from "./warRoomMarks.js";

const selected = { owner: "A", front: "North", lng: 179, lat: 50, targetLng: -179, targetLat: 51, reach: 500 };

test("coverage uses the selected wing's range and short axis across the date line", () => {
  const { features } = airFeatures(selected, "a", "north");
  assert.deepEqual(features.map((f) => f.properties.what), ["range", "base", "assignment", "station"]);
  const [ring] = features[0].geometry.coordinates;
  assert.deepEqual(ring[0], ring.at(-1));
  assert.ok(ring.length > 32);
  for (const [lng, lat] of ring) assert.ok(Math.abs(kmBetween(179, 50, lng, lat) - 500) < 1);
  assert.deepEqual(features[1].geometry.coordinates, [179, 50]);
  assert.deepEqual(features[2].geometry.coordinates, [[179, 50], [181, 51]]);
  assert.equal(features[3].properties.colour, AIR_COLOURS.mission);
  for (const feature of features) assert.deepEqual(Object.keys(feature.properties), ["what", "colour"]);
});

test("no stale, unconfirmed or foreign assignment appears on a new front", () => {
  assert.deepEqual(airFeatures().features, []);
  assert.deepEqual(airFeatures(selected, "B", "North").features, []);
  assert.deepEqual(airFeatures(selected, "A", "South").features, []);
  for (const patch of [{ reach: 0 }, { reach: Infinity }, { lng: null }, { lat: 100 }]) {
    assert.deepEqual(airFeatures({ ...selected, ...patch }, "A", "North").features, []);
  }
  for (const patch of [{ targetLng: null }, { targetLat: NaN }, { targetLng: 179, targetLat: 50 }]) {
    assert.deepEqual(airFeatures({ ...selected, ...patch }, "A", "North").features.map((f) => f.properties.what), ["range", "base"]);
  }
  const source = readFileSync(new URL("./WarRoomMarks.jsx", import.meta.url), "utf8");
  assert.match(source, /open && aircraft && !draft && reviewDay == null \? airspace : null, country, front/);
  assert.doesNotMatch(source, /airCampaign|airStrikeOrders|strikeRadius|airUnitsOf/);
});

test("published air advantage stays on the selected front even without a friendly wing", () => {
  for (const [margin, tone] of [[0, "contested"], [0.08, "contested"], [-0.5, "enemy"], [0.8, "friendly"]]) {
    const { features } = airFeatures({ owner: "A", front: "North", centre: [10, 52], margin }, "A", "North");
    assert.equal(features.length, 1);
    assert.deepEqual(features[0].geometry.coordinates, [10, 52]);
    assert.deepEqual(features[0].properties, { what: "control", colour: AIR_TINT[tone] });
  }
});

test("the operational envelope dissolves co-located and overlapping ranges without publishing base or wing records", () => {
  const small = { lng:179, lat:50, reach:140, name:"secret" };
  const ranges = [small, { ...small, reach:300 }, { ...small, lng:-179 }];
  const view = { ...selected, ranges, bases:[{ ...small, lng:178 }], patrol:{...small,radius:50} };
  const data = airFeatures(view, "A", "North");
  const area = data.features.find(f => f.properties.what === "coverage");
  assert.equal(area.geometry.coordinates.length, 1);
  assert.ok(area.geometry.coordinates[0][0].every(([x]) => x > 170 && x < 190));
  assert.equal(data.features.filter(f => f.properties.what === "range").length, 1);
  assert.ok(data.features.some(f => f.properties.what === "patrol"));
  assert.ok(!JSON.stringify(data).includes("secret"));
  assert.deepEqual(airFeatures(view, "B", "North").features, []);
});
