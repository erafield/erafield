// erafield E009 W0. No campaign, disk or provider access.
import test from "node:test";
import assert from "node:assert/strict";
import { war, worldOf } from "../src/runtime/forces/testKit.js";
import { normalizeForces } from "../src/runtime/forces/state.js";
import { addGameDays } from "../src/runtime/gameDates.js";
import { openLandForecast } from "../tools/e009/landForecast.js";

const json = x => JSON.parse(JSON.stringify(x));
function setup() {
  const w = worldOf({ layout: ["AABB", "AABB"], step: 1, legend: { A: "Aland", B: "Borduria" },
    wars: [war("Aland", "Borduria")], seed: "E009-fixed" });
  const units = [0, 1].map(row => w.stand("Borduria", row, 2).id);
  w.order({ owner: "Borduria", kind: "hold", units });
  const attackers = [0, 1].flatMap(row => [-0.2, 0, 0.2].map(north => w.stand("Aland", row, 1, { north }).id));
  w.army({ owner: "Aland", name: "Northern", units: attackers });
  w.order({ owner: "Aland", kind: "take", units: attackers, regions: [w.id(0, 2), w.id(1, 2)] });
  const start = "1924-02-14";
  const state = { game: { gameDate: start, canonicalCommitRevision: 3 }, world: { forces: json(w.forces), wars: w.wars },
    colors: {}, actions: [], chat: [], events: [] };
  const owners = Object.fromEntries(w.map.owners);
  const source = { campaignId: "test", state, seed: "E009-fixed", era: 2, regions: w.map.regions,
    control: owners, sovereignty: { ...owners } };
  return { w, start, source };
}

test("uninterrupted, weekly, daily and JSON-resumed skips match a native 30-day land forecast", () => {
  const { w, start, source } = setup();
  const original = json(source);
  const expected = json(w.run(30, { dateOf: d => addGameDays(start, d) }).run.result());
  for (const steps of [[30], [15, 15], [7, 7, 7, 7, 2], Array(30).fill(1), [1, 28, 1]]) {
    let forecast = openLandForecast(source), view;
    for (const n of steps) {
      if (view && steps.length !== 30) forecast = openLandForecast(json(source), json(view.cursor));
      view = forecast.advance(n);
    }
    assert.equal(view.through, "1924-03-15");
    assert.deepEqual(view.result, expected, steps.join("+"));
    assert.deepEqual(normalizeForces(view.result.forces).armies.map(x => x.name), ["Northern"]);
  }
  assert.deepEqual(source, original);
});

test("changes to any of six source documents, campaign, map, orders or clock invalidate a replay", () => {
  const { source } = setup();
  const { cursor } = openLandForecast(source).advance(2);
  for (const key of Object.keys(source.state)) {
    const changed = json(source);
    changed.state[key] = Array.isArray(changed.state[key]) ? [1] : { ...changed.state[key], changed: true };
    assert.throws(() => openLandForecast(changed, cursor), /changed|conflict/i);
  }
  assert.throws(() => openLandForecast({ ...source, campaignId: "other" }, cursor), /game/);
  assert.throws(() => openLandForecast({ ...source, seed: "new" }, cursor), /input/);
  const changed = json(source);
  changed.regions[0].name = "Different";
  assert.throws(() => openLandForecast(changed, cursor), /input/);
  for (const delta of [{ days: 3 }, { days: -2 }, { days: 1000000 }, { version: 0 }, { ifMatch: undefined },
    { resultTag: "fake" }, { baseRevision: 7 }, { script: [] }]) {
    assert.throws(() => openLandForecast(source, { ...cursor, ...delta }));
  }
});

test("time slices own no writable copies of the live run, and invalid requests leave it unchanged", () => {
  const { source } = setup();
  const plan = openLandForecast(source);
  const preview = plan.advance(4);
  preview.result.forces.formations.length = 0;
  preview.cursor.ifMatch.world = "bad";
  for (const n of [0, -1, 2.5, "1", 1000000]) assert.throws(() => plan.advance(n));
  assert.deepEqual(plan.advance(3), openLandForecast(source).advance(7));
  source.state.world.forces.orders[0].owner = "Other";
  assert.throws(() => plan.advance(1), /changed/);
});

test("invalid identity, missing domains, mixed engines and narrative scripts are rejected before stepping", () => {
  for (const mutate of [
    x => delete x.state.events, x => delete x.state.world.forces, x => x.state.world.battlefields = [{}],
    x => x.state.world.forces.formations.push(x.state.world.forces.formations[0]),
    x => x.state.world.forces.armies[0].owner = "Borduria",
    x => x.state.world.forces.orders[0].units.push("missing"),
    x => x.state.world.forces.orders[1].regions.push("unknown"),
    x => x.state.world.forces.clock = -1, x => x.state.game.gameDate = "1923-02-29",
    x => x.script = [{ day: 1 }], x => x.control = {}, x => x.campaignId = "",
  ]) {
    const { source } = setup();
    mutate(source);
    assert.throws(() => openLandForecast(source));
  }
});

test("a dated ceasefire acts before that day's fighting and survives a stop on the boundary", () => {
  const { source, start } = setup();
  source.ceasefires = [{ warId: source.state.world.wars[0].id, date: addGameDays(start, 9) }];
  const first = openLandForecast(source).advance(9);
  const after = openLandForecast(json(source), json(first.cursor)).advance(6);
  assert.deepEqual(after, openLandForecast(source).advance(15));
  assert.ok(first.result.losses.length > 0);
  assert.deepEqual(after.result.losses, first.result.losses);
  assert.ok(after.result.forces.orders.some(x => x.kind === "take" && x.state === "stopped"));
  assert.deepEqual(after.result.incursions, []);
});

test("reopening a land grab preserves dated control, losses and the independent lawful owner", () => {
  const { source } = setup();
  const w = worldOf({ layout: ["ABB"], legend: { A: "Aland", B: "Borduria" }, wars: source.state.world.wars });
  const unit = w.stand("Aland", 0, 0);
  w.order({ owner: "Aland", kind: "take", units: [unit.id], regions: [w.id(0, 1)] });
  source.regions = w.map.regions;
  source.control = Object.fromEntries(w.map.owners);
  source.sovereignty = { ...source.control };
  source.state.world.forces = json(w.forces);
  source.state.game.gameDate = "-0001-12-15";
  const expected = openLandForecast(source).advance(30);
  const first = openLandForecast(source).advance(17);
  assert.equal(first.through, "0001-01-01");
  const actual = openLandForecast(json(source), json(first.cursor)).advance(13);
  assert.deepEqual(actual, expected);
  assert.equal(actual.result.flips.length, 1);
  assert.equal(actual.result.flips[0].kind, "control");
  assert.equal(actual.result.flips[0].to, "Aland");
  assert.equal(source.sovereignty[w.id(0, 1)], "Borduria");
});

test("reopening and branching cannot mutate a saved cursor or share a live checkpoint", () => {
  const { source } = setup();
  const { cursor } = openLandForecast(source).advance(6);
  const copy = json(cursor);
  const left = openLandForecast(source, cursor);
  const right = openLandForecast(source, cursor);
  left.advance(1);
  assert.deepEqual(left.advance(3), right.advance(4));
  assert.deepEqual(cursor, copy);
  assert.throws(() => openLandForecast(source, { ...cursor, resultTag: cursor.inputTag }), /replay mismatch/);
});
