/*! erafield - Tactical campaign counter regressions. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { latToY, yToLat } from "../../runtime/fronts/frame.js";
import { frontAt, stageOf } from "./frontGeometry.js";
import { campaignCounters, campaignSample } from "./frontCampaign.js";
import { ensureFormationIcons, formationIcon } from "./frontCampaignIcons.js";

const country = "Republic of Latvia", other = "Republic of Lithuania";
const scale = 512 * 2 ** 7 / 360;
const point = (x, y) => [x / scale, yToLat(y / scale)];
const unit = (owner, x, y = 0, overrides = {}) =>
  ({ x, y, owner, command: 0, kind: "infantry", strength: 90, state: "holding", ...overrides });
const sample = (a, b = [], name = "Baltic") => ({
  name, sides: [[country], [other]], toLngLat: point, troops: [a, b], stage: { view: { replay: { tracks: [] } } },
});
const draw = (fronts, detail = true, cache = {}) => campaignCounters(fronts, { zoom: 7, detail, country }, cache).features;
const faces = (features) => features.filter((feature) => feature.properties.what === "formation");
const values = (features) => faces(features).map((feature) => feature.properties);
const pixels = (feature) => {
  const [lng, lat] = feature.geometry.coordinates;
  return [lng * scale, latToY(lat) * scale];
};

test("campaign labels distinguish both Baltic republics, represent strength and keep roles and owners separate", () => {
  const view = sample([
    unit(country, 40), unit(country, 50, 0, { strength: 60, kind: "armor" }),
    unit(country, 45, 0, { command: 1 }), unit("Belgium", 47),
  ], [unit(other, 50, 8, { kind: "artillery" })]);
  const features = draw([view]);
  const rows = values(features);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((row) => row.caption), ["LAT ×2\n75%", "LAT ×1\n90%", "BEL ×1\n90%", "LIT ×1\n90%"]);
  assert.equal(rows[0].kind, "mixed");
  assert.equal(rows[3].kind, "artillery");
  assert.notEqual(rows[1].icon, rows[3].icon);
  assert.ok(features.some((f) => f.geometry.type === "LineString"));
  assert.ok(!features.some((f) => ["side", "troop"].includes(f.properties.what)));
  assert.ok(!JSON.stringify(features).includes("tracks"));
});

test("overview and Dispatch keep exactly one copy of each formation and resolve named units only when separate", () => {
  const view = sample([unit(country, 50, 0, { named: true, label: "Guards" }), unit(country, 250)]);
  const cache = {};
  const far = values(draw([view], false, cache));
  assert.equal(far.length, 1);
  assert.equal(far[0].count, 2);
  assert.equal(far[0].label, "");
  const close = values(draw([view], true, cache));
  assert.deepEqual(close.map((row) => [row.count, row.label]), [[1, "Guards"], [1, ""]]);
  assert.equal(values(draw([view, sample([unit(country, 50)], [], "Another front")])).length, 3);
});

test("a partial Dispatch cannot borrow an undated closing position, a dead unit or a future arrival", () => {
  const base = { x: 2, y: 1, owner: 0, kind: 1, strength: 90, state: 0 };
  const tracks = [[[{ ...base, day: 0 }, { ...base, x: 3, day: 2, strength: 62 }], [],
    [{ ...base, day: 2 }], [{ ...base, strength: 0, day: 0 }]], []];
  const stage = stageOf({
    name: "test", sides: [[country], [other]], frame: { lng0: 0, lat0: 0, cell: 0.1, cols: 20, rows: 20 },
    status: "active", troops: [[base, { ...base, x: 15 }, base, base], []],
    replay: { days: 2, start: 0, end: 2, tracks }, window: { from: 0, until: 1 },
  });
  const day = frontAt(stage, 1);
  const shown = campaignSample(day, 1);
  assert.equal(day.troops[0][1].x, 15, "filtering leaves the source alone");
  assert.deepEqual(shown.troops[0].map((row) => row?.x ?? null), [2.5, null, null, null]);
  const [row] = values(draw([shown]));
  assert.equal(row.count, 1);
  assert.equal(row.strength, 76);
  const context = campaignCounters([shown], { zoom: 8, country: "Belgium", context: true }, {});
  assert.deepEqual(values(context.features).map(f => f.count), [1]);
  assert.equal(campaignSample(null, 1), null);
});

test("France and Belgium retain quiet, complete standards on the Baltic War Room map at each scale", () => {
  const bank = (owner, sign) => Array.from({ length: 48 }, (_, i) =>
    unit(owner, 20 * i, sign * 18, { command: Math.floor(i / 16), named: true, label: "Private guard" }));
  const front = { ...sample(bank("France", 1), bank("Belgium", -1), "Western"), sides: [["France"], ["Belgium"]] };
  const cache = {};
  const view = zoom => campaignCounters([front], { zoom, country, context: true }, cache).features;
  const far = view(4.749);
  assert.equal(faces(far).length, 0);
  const summaries = far.filter(f => f.properties.what === "summary");
  assert.equal(summaries.length, 1);
  assert.deepEqual(summaries[0].properties.codes, ["FRA", "BEL"]);
  assert.equal(summaries[0].properties.friendly, false);
  for (const [zoom, expected] of [[4.75, 2], [5.799, 2], [5.8, 6], [6.849, 6], [6.85], [9]]) {
    const features = view(zoom);
    assert.ok(features.every(f => ["leader", "formation"].includes(f.properties.what)));
    const badges = values(features);
    if (expected) assert.equal(badges.length, expected);
    else assert.ok(badges.length > 6);
    for (const owner of ["France", "Belgium"]) {
      const owned = badges.filter(b => b.owner === owner);
      assert.equal(owned.reduce((sum, b) => sum + b.count, 0), 48);
      assert.ok(owned.every(b => b.context && b.national && b.icon.startsWith("ef-context-")));
    }
    assert.ok(!/Private guard|strength|command|state|kind|friendly|index|%/.test(JSON.stringify(features)));
  }
  assert.deepEqual(view(4.749), far, "returning to the overview discards tactical placements");
  assert.equal(values(draw([front]))[0].strength, 90, "the campaign keeps its original counters");
});

test("a two-army campaign line stays readable through subpixel movement, preserving the full visible roster", () => {
  const line = (n, owner, sign) => Array.from({ length: n }, (_, i) =>
    unit(owner, i * 780 / n, sign * (9 + i * 13 % 15), { command: Math.floor(i * 3 / n) }));
  const view = sample(line(48, country, 1), line(40, other, -1));
  const cache = {};
  const frame = () => faces(draw([view], true, cache));
  const first = frame();
  assert.ok(first.length < 35);
  assert.equal(first.reduce((n, f) => n + f.properties.count, 0), 88);
  for (const [i, one] of first.map(pixels).entries()) {
    for (const two of first.slice(i + 1).map(pixels)) {
      assert.ok(Math.abs(one[0] - two[0]) >= 72 || Math.abs(one[1] - two[1]) >= 36);
    }
  }
  view.troops.flat().forEach((row) => { row.x += 0.25; });
  const next = frame();
  assert.equal(next.length, first.length);
  next.forEach((face, i) => assert.ok(Math.abs(pixels(face)[0] - pixels(first[i])[0] - 0.25) < 1e-5));
});

test("local campaign sprites are bounded and the map falls back if its image API is unavailable", () => {
  const ids = new Set([true, false].flatMap((side) =>
    ["armor", "infantry", "artillery", "mixed"].flatMap((kind) =>
      ["holding", "advancing", "dug in", "spent", "encircled"].map((state) => formationIcon(side, kind, state)))));
  assert.equal(ids.size, 40);
  assert.equal(ensureFormationIcons({}, []), false);
});

test("seeking to an earlier Dispatch discards the later day's stack membership", () => {
  const view = sample([unit(country, 0), unit(country, 72)]);
  const cache = {};
  const on = (day) => faces(campaignCounters([view], { zoom: 7, detail: true, country, days: [day] }, cache).features);
  assert.equal(on(4).length, 1);
  view.troops[0][1].x = 78;
  assert.equal(on(4.5).length, 1);
  assert.equal(on(2).length, 2);
});

test("a full front at campaign scale groups crowded commands without losing formations", () => {
  const line = (owner, sign) => Array.from({ length: 400 }, (_, i) =>
    unit(owner, 18 * (i % 20), sign * (10 + 16 * Math.floor(i / 20)), { command: i % 7 }));
  const badges = values(draw([sample(line(country, 1), line(other, -1))]));
  assert.ok(badges.length < 150);
  for (const owner of [country, other]) {
    assert.equal(badges.filter((b) => b.owner === owner).reduce((sum, b) => sum + b.count, 0), 400);
  }
});
