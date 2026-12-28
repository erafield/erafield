/*! erafield | War archive integration checks. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { addGameDays } from "./gameDates.js";
import { createReplayRecorder } from "./fronts/replay.js";
import { battlefieldsAtDay } from "./fronts/record.js";
import { normalizeWorldState } from "./gameState.js";
import { captureWarHistory, normalizeWarArchive, warTimeline } from "./warArchive.js";
import { makePeace } from "../Game/AI/warAndPeace.js";
import { projectWorld } from "../multiplayer/host/projection.js";

const start = "2026-03-01", day = n => addGameDays(start, n);
const sides = [["Aland"], ["Borduria"]];
const war = { id: "war-1", sideA: sides[0], sideB: sides[1], startedDate: start, status: "active" };
const sea = { id: "sea-one", date: day(1), warId: war.id, lng: 24, lat: 57, sides,
  fleets: sides.map(([owner]) => [{ owner, name: "Flotilla", before: 99, after: 67 }]) };
function field(groups = sides) {
  const recorder = createReplayRecorder({ sides: groups, cols: 4, rows: 2 });
  const homes = [0, 0, 1, 1, 0, 0, 1, 1];
  for (let d = 0; d <= 2; d++) {
    const holders = homes.slice();
    if (d === 1) holders[2] = 0;
    recorder.record(d, [[{ x: 1 + .5 * d, y: .5, strength: 100 }], [{ x: 3, y: .5, strength: 100 }]], { homes, holders });
  }
  return {
    warId: war.id, name: "Coast", sides, status: "active", openedDate: start, asOf: day(2),
    frame: { lng0: 20, lat0: 40, flat: true, km: 2, cols: 4, rows: 2, cell: .02, scale: 100 },
    replay: recorder.finish({ date: start, days: 2 }),
    personnel: { war: war.id, base: start, rows: [[0, 200, 190, 0, 0], [1, 198, 185, 7, 5], [2, 200, 180, 8, 12]] },
    brief: { carry: { talk: [[{ text: "Private dispatch" }], []] } },
  };
}
const state = () => ({ wars: [war], battlefields: [field()], seaBattles: [sea] });
const capture = world => captureWarHistory(world, { fromDate: start, date: day(2) });
const restore = world => normalizeWorldState(JSON.parse(JSON.stringify(world)));

test("daily frames show only dated control, personnel, territorial exchanges and sea encounters", () => {
  const world = capture(state());
  const frames = warTimeline(world, war, { viewer: "Aland" });
  assert.deepEqual(frames.map(f => f.date), [start, day(1), day(2)]);
  assert.deepEqual(frames.map(f => f.sides[0].current), [200, 198, 200]);
  assert.deepEqual(frames.map(f => f.sides[0].casualties), [0, 7, 8]);
  assert.deepEqual(frames.map(f => f.sides[1].casualties), [0, 5, 12]);
  assert.deepEqual(frames.map(f => f.sides[1].committed), [190, 190, 192]);
  assert.deepEqual(frames.map(f => f.sides[0].gainedKm2), [0, 4, 4]);
  assert.deepEqual(frames.map(f => f.sides[0].lostKm2), [0, 0, 4]);
  assert.deepEqual(frames.map(f => f.sides[1].lostKm2), [0, 4, 4]);
  assert.deepEqual(frames.map(f => f.fronts[0].ground[0].length), [0, 1, 0]);
  assert.deepEqual(frames.map(f => f.seaBattles.length), [0, 1, 0]);
  assert.notDeepEqual(frames[0].fronts[0].lines, frames[1].fronts[0].lines);
  assert.notDeepEqual(frames[0].fronts[0].points[0], frames[1].fronts[0].points[0]);
  assert.equal(warTimeline(world, war, { date: day(1) }).length, 2);
  assert.equal(warTimeline(world, war, { viewer: "Other" })[1].seaBattles.length, 0);
  assert.ok(!JSON.stringify(frames).includes("Private dispatch"));
  assert.deepEqual(capture(world).warArchive, world.warArchive);
});

test("peace between turns and a complete reload keep the final state after front and sea records expire", () => {
  const active = capture(state());
  const closed = makePeace(active, { warId: war.id, date: day(2), from: "Borduria", to: "Aland", players: ["Aland"], round: 2 });
  assert.equal(closed.warArchive[0].frames.at(-1).status, "ended");
  const restored = restore({ ...closed, battlefields: [], seaBattles: [] });
  const frames = warTimeline(restored, restored.wars[0]);
  assert.equal(frames.length, 3);
  assert.equal(frames.at(-1).status, "ended");
  assert.equal(frames[1].seaBattles[0].id, sea.id);
  assert.equal(frames.at(-1).sides[0].casualties, 8);
  assert.deepEqual(frames[1].fronts[0].ground, active.warArchive[0].frames[1].fronts[0].ground);
  assert.equal(warTimeline(restored, { ...war, id: "war-1-renewal" }).length, 0);
  assert.equal(projectWorld(restored, "Aland").warArchive, undefined);
});

test("war-wide totals align fronts to ledger sides and hold later members out of earlier dates", () => {
  const before = state();
  const joined = { ...war, sideA: ["Aland", "Cyprus"] };
  const reverse = { ...field([war.sideB, war.sideA]), name: "North", sides: [war.sideB, war.sideA] };
  const run = captureWarHistory({ ...before, wars: [joined], battlefields: [field(), reverse] }, {
    before, date: day(2), fromDate: start, joins: [{ warId: war.id, date: day(1), side: 0, name: "Cyprus" }],
  });
  const frames = warTimeline(run, joined);
  assert.deepEqual(frames[0].sides[0].members, ["Aland"]);
  assert.deepEqual(frames[1].sides[0].members, ["Aland", "Cyprus"]);
  assert.equal(frames.at(-1).sides[0].casualties, 20);
  assert.equal(frames.at(-1).sides[0].current, 380);
  assert.equal(frames.at(-1).sides[0].gainedKm2, 8);
});

test("old fronts remain readable without inventing lost counts or private records", () => {
  const old = state();
  delete old.battlefields[0].personnel;
  const frames = warTimeline(old, war);
  assert.equal(frames.at(-1).sides[0].casualties, null);
  const tampered = JSON.parse(JSON.stringify(frames));
  tampered[0].classified = "secret";
  tampered[1].warId = "someone-else";
  tampered[2].sides[0].current = -42;
  const cleaned = normalizeWarArchive([{ id: war.id, frames: tampered }])[0].frames;
  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[0].classified, undefined);
  assert.equal(cleaned[1].sides[0].current, null);
});


test("partial turn views and invalid dates cannot reveal later map or naval frames", () => {
  const full = capture(state());
  const partial = { ...full, battlefields: battlefieldsAtDay(full.battlefields, 0) };
  for (const date of ["", day(1), day(2)]) {
    const seen = warTimeline(partial, war, { date, viewer: "Aland" });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].sides[0].casualties, 0);
    assert.equal(seen[0].seaBattles.length, 0);
  }
  assert.equal(warTimeline(full, war, { date: "bad" }).length, 0);
});

test("quiet days at sea remain watchable, long histories retain opening and latest dates", () => {
  let world = capture({ wars: [war], seaBattles: [sea] });
  world = captureWarHistory({ ...world, seaBattles: [] }, { date: day(5) });
  const first = warTimeline(world, war);
  assert.deepEqual(first.map(frame => frame.date), [0, 1, 2, 3, 4, 5].map(day));
  assert.deepEqual(first.map(f => f.seaBattles.length), [0, 1, 0, 0, 0, 0]);
  assert.equal(first[5].sides[1].current, null);
  for (let d = 35; d <= 215; d += 30) world = captureWarHistory(world, { date: day(d) });
  const history = warTimeline(restore(world), war);
  assert.ok(history.length <= 128);
  assert.equal(history[0].date, start);
  assert.equal(history[1].seaBattles[0].id, sea.id);
  assert.equal(history.at(-1).date, day(215));
});
