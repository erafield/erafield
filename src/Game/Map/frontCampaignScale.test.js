/*! erafield - Campaign scale, ownership, contact and air regressions. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { runFronts } from "../../runtime/fronts/engine.js";
import { frontInput, syntheticMap } from "../../runtime/fronts/syntheticMap.js";
import { battlefieldOn } from "../../runtime/fronts/testKit.js";
import { frontViewOf } from "../../runtime/fronts/record.js";
import { PAINT_OWN_A, PAINT_OWN_B, PAINT_WALL, PAINT_TICKS_PER_DAY } from "../../runtime/fronts/codec.js";
import { createPaintPlayer, createFrontField, writeFrontField } from "./frontPaint.js";
import { frontAt, stageOf } from "./frontGeometry.js";
import { campaignCounters } from "./frontCampaign.js";
import { campaignLines } from "./frontCampaignContact.js";
import { publishCampaignAir, readCampaignAir, watchCampaignAir } from "./frontCampaignReport.js";
import { campaignFlights, flightFrame } from "./airFeatures.js";

const country = "Republic of Latvia", other = "Republic of Lithuania";
const rows = (owner, sign) => Array.from({ length: 170 }, (_, i) => ({
  owner, x: (i % 85) / 20 + 177.9, y: 55 + sign * (i < 85 ? 0.1 : 0.25),
  strength: 85, kind: "infantry", state: "holding", command: Math.floor(i / 34),
}));
const identity = (x, y) => [x, y];
const front = { name: "Baltic", status: "active", sides: [[other], [country]],
  troops: [rows(other, -1), rows(country, 1)], toLngLat: identity, stage: { view: { replay: { tracks: [] } } } };
const what = (data, name) => data.features.filter(f => f.properties.what === name);

test("a continental war fits one standard, regional armies stay bounded, and zoom preserves every soldier", () => {
  const cache = {};
  const view = zoom => campaignCounters([front], { zoom, country }, cache);
  const far = view(5.79);
  assert.equal(what(far, "formation").length, 0);
  assert.equal(what(far, "summary").length, 1);
  const [badge] = what(far, "summary");
  assert.deepEqual(badge.properties.owners, [country, other]);
  assert.deepEqual(badge.properties.codes, ["LAT", "LIT"]);
  assert.ok(Math.abs(badge.geometry.coordinates[0] - 180) < 0.1);
  for (const [zoom, count] of [[5.8, 2], [6.8, 2], [6.85, 6], [8, 6], [8.25, null]]) {
    const data = view(zoom), counters = what(data, "formation");
    assert.equal(what(data, "summary").length, 0);
    if (count) assert.equal(counters.length, count);
    else assert.ok(counters.length > 6 && counters.length < 110);
    for (const owner of [country, other]) {
      const owned = counters.filter(f => f.properties.owner === owner);
      assert.equal(owned.reduce((total, f) => total + f.properties.count, 0), 170);
      assert.ok(owned.every(f => f.properties.friendly === (owner === country)));
      assert.ok(owned.every(f => f.properties.national === !!count));
    }
  }
  assert.deepEqual(view(5.79), far);
});

test("a curved front keeps each regional aggregate on its own bank through movement and rewind", () => {
  const cols = 42, rows = 30;
  const border = x => Math.max(5, 21 - Math.abs(x - 21));
  const began = Uint8Array.from({ length: cols * rows }, (_, i) =>
    Math.floor(i / cols) >= border(i % cols) ? PAINT_OWN_A : PAINT_OWN_B);
  const player = createPaintPlayer({ frame: { cols, rows }, sides: [[country], [other]],
    replay: { paint: { began, cells: [], states: [], ticks: [] } } });
  player.seek(0);
  const field = writeFrontField(player, createFrontField(cols, rows), true);
  const toLngLat = (x, y) => [10 + x / 10, y / 10];
  const line = campaignLines(field, toLngLat)[0];
  const northOf = ([lng, lat]) => {
    const n = line.findIndex(([x], i) => i && (x - lng) * (line[i - 1][0] - lng) <= 0);
    assert.ok(n > 0);
    const [x0, y0] = line[n - 1], [x1, y1] = line[n];
    return lat > y0 + (lng - x0) * (y1 - y0) / (x1 - x0);
  };
  const make = (owner, sign) => [3, 5, 8, 12, 16, 20, 21, 22, 26, 30, 34, 37, 39].map(x =>
    ({ owner, x: x + 0.5, y: border(x) + sign * 1.5, command: 0, strength: 90, state: "holding", kind: "infantry" }));
  const troops = [make(country, 1), make(other, -1)];
  const army = { ...front, sides: [[country], [other]], toLngLat, troops };
  const average = key => troops[0].reduce((sum, p) => sum + p[key], 0) / troops[0].length;
  assert.equal(northOf(toLngLat(average("x"), average("y"))), false, "the old centroid falls across the line");
  const cache = {};
  const view = (day, zoom = 6.15) => {
    const data = campaignCounters([army], { zoom, country, days: [day], fields: [field] }, cache);
    const badges = what(data, "formation");
    assert.equal(badges.length, 2);
    for (const badge of badges) assert.equal(northOf(badge.geometry.coordinates), badge.properties.side === 0);
    for (const leader of what(data, "leader")) {
      const [a, b] = leader.geometry.coordinates;
      assert.equal(northOf(a), northOf(b));
    }
    return badges.map(b => b.geometry.coordinates);
  };
  const first = view(1);
  troops.flat().forEach(p => { p.x += 0.02; });
  const shifted = view(1.25);
  shifted.forEach(([lng], i) => assert.ok(Math.abs(lng - first[i][0] - 0.002) < 1e-6));
  view(1.5, 7.3);
  troops.flat().forEach(p => { p.x -= 0.02; });
  assert.deepEqual(view(0.5), first);
});

test("continuous oriented contact follows painted control across 180°, never joins across sea, and rewinds", () => {
  const cols = 8, rows = 9;
  const began = Uint8Array.from({ length: cols * rows }, (_, i) => Math.floor(i / cols) === 4 ? PAINT_WALL
    : i % cols < 4 ? PAINT_OWN_A : PAINT_OWN_B);
  const player = createPaintPlayer({ frame: { cols, rows }, sides: [["A"], ["B"]],
    replay: { paint: { began, cells: [cols + 4, 2 * cols + 4], states: [1, 1], ticks: [PAINT_TICKS_PER_DAY, PAINT_TICKS_PER_DAY] } } });
  const field = createFrontField(cols, rows);
  const at = (x, y) => [176 + x, y];
  const lines = day => {
    player.seek(day);
    writeFrontField(player, field, true);
    return campaignLines(field, at);
  };
  const initial = lines(0);
  assert.equal(initial.length, 2);
  assert.ok(initial.every(path => path.every(([x]) => x === 180) && path[0][1] < path.at(-1)[1]));
  assert.equal(lines(0.9), initial, "a future conquest cannot mark a present line");
  assert.ok(lines(1.7).flat().some(([x]) => x > 180.25));
  assert.deepEqual(lines(0.5), initial);
  writeFrontField(player, field, false);
  assert.deepEqual(campaignLines(field, at), []);
});

const world = syntheticMap({ layout: ["AABB", "AABB"], legend: { A: country, B: other }, west: 10, north: 50 });
const field = battlefieldOn(world, {
  sides: [[country], [other]],
  troops: [[{ lng: 11.92, lat: 49 }], [{ lng: 12.08, lat: 49 }]],
  orders: ["advance", "dig in"].map((order, s) => ({ s, sector: "all", order, since: "2024-02-25" })),
});
const record = runFronts(frontInput(world, { battlefields: [field], days: 2, steering: { even: true, wander: 0 },
  wars: [{ id: "war-1", title: "Test", status: "active", sideA: [country], sideB: [other] }] })).battlefields[0];

test("confirmed contacts alone light a dated pin, even before either country takes any ground", () => {
  const view = frontViewOf(record), player = createPaintPlayer(view), stage = stageOf(view);
  const field = createFrontField(player.cols, player.rows);
  const paint = (day, viewer = country, animate = true, date = "2024-03-03") => {
    player.seek(day);
    writeFrontField(player, field, true);
    return campaignCounters([frontAt(stage, day)], { zoom: 6.4, country: viewer, date,
      animate, days: [day], fields: [field], records: [record] }, {});
  };
  assert.ok(what(paint(0), "contact").length);
  assert.equal(what(paint(0.99), "battle").length, 0);
  assert.equal(what(paint(1.1), "battle")[0].properties.date, "2024-03-02");
  assert.ok(what(paint(1.3), "battle")[0].properties.phase > 0);
  assert.equal(what(paint(1.3, country, false), "battle")[0].properties.phase, -1);
  assert.equal(what(paint(2, other), "contact")[0].properties.leftFriendly, false);
  assert.equal(what(paint(2, other), "battle")[0].properties.date, "2024-03-03");
  assert.equal(what(paint(2, country, false, "2024-03-02"), "battle")[0].properties.date, "2024-03-02");
  assert.equal(what(paint(2, "Third party"), "battle").length, 0);
  assert.equal(what(paint(0.9), "battle").length, 0);
  assert.ok(!JSON.stringify(paint(1)).includes("attacker"));
});

test("a secondary War Room front has a day-zero line and never adds its own replay report", () => {
  const view = frontViewOf(record), player = createPaintPlayer(view), stage = stageOf(view);
  const surface = createFrontField(player.cols, player.rows);
  const cache = {};
  const secondary = day => {
    player.seek(day);
    writeFrontField(player, surface, true);
    return campaignCounters([frontAt(stage, day)], {
      context: true, zoom: 7, country, date: "2024-03-03", animate: true,
      days: [day], fields: [surface], records: [record],
    }, cache);
  };
  const initial = what(secondary(0), "contact");
  assert.ok(initial.length > 0);
  assert.ok(initial.every(f => !("leftFriendly" in f.properties)));
  assert.equal(what(secondary(1.3), "battle").length, 0);
  assert.deepEqual(what(secondary(0), "contact"), initial);
});

test("only a fully shown matching air day can animate a verified national sortie", () => {
  const active = { ...record, brief: { air: { sorties: [2, 0] } } };
  const date = "2024-03-03";
  const wing = { owner: country, battlefield: active.name, strength: 87, mission: "support", sorties: 1,
    lng: 179, lat: 10, targetLng: -179, targetLat: 10 };
  const display = (day, owner = country, asOf = date, record = active) =>
    publishCampaignAir([{ target: { record }, day, start: 0 }], owner, asOf);
  const fly = (wing, asOf = date) => campaignFlights(readCampaignAir(), { asOf, wings: [wing] });
  let calls = 0;
  const stop = watchCampaignAir(() => calls++);
  try {
    display(1.9);
    display(2, other);
    display(2, country, "2024-03-02");
    display(2, country, date, { ...active, replay: { ...active.replay, until: 1 } });
    assert.equal(calls, 0);
    display(2);
    display(2);
    assert.equal(calls, 1);
    assert.equal(fly(wing, "2024-03-02").length, 0);
    for (const change of [{ owner: other }, { mission: "reserve" }, { sorties: 0 }, { strength: 0 },
      { reason: "weather" }, { targetLng: NaN }, { battlefield: "Elsewhere" }]) assert.equal(fly({ ...wing, ...change }).length, 0);
    const paths = fly(wing);
    assert.equal(paths.length, 1);
    assert.equal(Math.abs(flightFrame(paths, 0.5).features[0].geometry.coordinates[0]), 180);
    assert.equal(flightFrame(paths, 1).features[0].geometry.coordinates[0], -179);
    publishCampaignAir([]);
    assert.equal(fly(wing).length, 0);
    assert.equal(calls, 2);
  } finally { stop(); publishCampaignAir([]); }
});
