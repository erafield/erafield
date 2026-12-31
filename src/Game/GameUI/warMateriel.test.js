/*! erafield | Daily and cumulative equipment, field and archive integration checks. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addGameDays } from "../../runtime/gameDates.js";
import { beginMateriel, clearAirTally, airTally, recordMateriel, saveMateriel } from "../../runtime/fronts/materiel.js";
import { battlefieldsAtDay } from "../../runtime/fronts/record.js";
import { createReplayRecorder } from "../../runtime/fronts/replay.js";
import { captureWarHistory, normalizeWarArchive, warTimeline } from "../../runtime/warArchive.js";
import { dailyMateriel, materielGroups } from "./warReport.js";

const start = "2026-03-01", date = day => addGameDays(start, day);
const sides = [["Aland"], ["Borduria"]];
const war = { id: "war-1", sideA: sides[0], sideB: sides[1], startedDate: start, status: "active" };
const span = { date: start, start: 0, end: 2 };
const state = battlefields => ({ wars: [war], battlefields });
const capture = (world, n = 2, from = 0) => captureWarHistory(world, { fromDate: date(from), date: date(n) });
const timeline = world => warTimeline(JSON.parse(JSON.stringify(world)), war);
const pair = (frame, read) => frame.sides.map(s => read(s.materiel));
function field({ name = "Coast", reverse = false, end = 2, from = 0, earlier, air = true } = {}) {
  const members = reverse ? [...sides].reverse() : sides;
  const recorder = createReplayRecorder({ sides: members, cols: 4, rows: 2 });
  const homes = [0, 0, 1, 1, 0, 0, 1, 1];
  const battle = { warId: war.id, name, sides: members, status: "active", openedDay: 0 };
  const rows = [];
  beginMateriel(battle, { input: { fromDate: date(from) } }, earlier, members.map(([owner]) =>
    ({ owner, stock: { armour: 200, transport: 300 } })), () => air ? { aircraft: 120, drones: 24, missiles: 12 } : {});
  for (let d = 0; d <= end - from; d++) {
    recorder.record(d, [[{ x: 1, y: .5, strength: 90 }], [{ x: 3, y: .5, strength: 90 }]], { homes, holders: homes });
    rows.push([d, 200, 190, (d + from) * 10, (d + from) * 12]);
    clearAirTally(battle);
    airTally(battle, 0, "destroyed", "aircraft", 2);
    airTally(battle, 1, "destroyed", "drones", 3);
    airTally(battle, 1, "missilesExpended", undefined, 4);
    recordMateriel(battle, d, [
      { destroyed: { armour: 2 }, repaired: { transport: 1 } },
      { destroyed: { armour: 5 }, delivered: { transport: 3 } },
    ], [{ delivered: d + from === 2 ? 6 : 4 }, { delivered: 9 }]);
  }
  const record = {
    ...battle, openedDate: start, asOf: date(end),
    frame: { lng0: 20, lat0: 40, flat: true, km: 2, cols: 4, rows: 2, cell: .02, scale: 100 },
    replay: recorder.finish({ date: date(from), days: end - from }),
    personnel: { war: war.id, base: date(from), rows },
  };
  saveMateriel(battle, record);
  return record;
}

test("daily reports use consecutive native days, preserve zeroes, omit unmeasured counts and clip future material", () => {
  const front = field();
  assert.equal(dailyMateriel(front, span, 0), null);
  assert.equal(dailyMateriel(front, span, 3), null);
  assert.equal(dailyMateriel(front, { ...span, start: 2 }, 1), null);
  const day = dailyMateriel(front, span, 2);
  assert.deepEqual(day.map(m => m.replacements), [6, 9]);
  assert.deepEqual(day.map(m => m.destroyed.aircraft), [2, 0]);
  assert.deepEqual(day.map(m => m.missilesExpended), [0, 4]);
  const unknown = dailyMateriel(field({ air: false }), span, 1);
  assert.equal(unknown[1].missilesExpended, undefined);
  const displayed = materielGroups(unknown).flatMap(g => g.rows.map(r => r.type));
  assert.deepEqual(displayed, ["replacements", "armour", "transport", "armour", "transport", "armour", "transport"]);
  const partial = battlefieldsAtDay([front], 1)[0];
  assert.equal(dailyMateriel(partial, span, 2), null);
  assert.equal(partial.materiel.rows.at(-1)[0], 1);
});

test("archive aligns sides and counts each front movement once, including a front that closed", () => {
  const coast = field(), north = { ...field({ name: "North", reverse: true, end: 1 }), status: "closed", closedDate: date(1) };
  const saved = capture(state([coast, north]));
  const frames = timeline(saved);
  assert.deepEqual(frames.map(f => pair(f, m => m.replacements)), [[0, 0], [13, 13], [19, 22]]);
  const last = frames.at(-1);
  assert.deepEqual(pair(last, m => m.destroyed.armour), [9, 12]);
  assert.deepEqual(pair(last, m => m.destroyed.aircraft), [4, 2]);
  assert.deepEqual(pair(last, m => m.destroyed.drones), [3, 6]);
  assert.deepEqual(pair(last, m => m.missilesExpended), [4, 8]);
  assert.deepEqual(pair(last, m => m.delivered.transport), [3, 6]);
  assert.deepEqual(pair(last, m => m.repaired.transport), [2, 1]);
  assert.deepEqual(timeline(capture(saved)), frames);
  const replay = { ...saved, battlefields: battlefieldsAtDay(saved.battlefields, 1) };
  assert.deepEqual(timeline(replay).map(f => f.date), [start, date(1)]);
});

test("split turns, casing differences, reload and same-day peace preserve cumulative values", () => {
  const first = field({ end: 1 });
  const opened = capture(state([first]), 1);
  const later = field({ name: "COAST", from: 1, earlier: first });
  const saved = capture({ ...opened, battlefields: [later] }, 2, 1);
  const expected = timeline(capture(state([field()]))).map(frame => frame.sides.map(s => s.materiel));
  assert.deepEqual(timeline(saved).map(frame => frame.sides.map(s => s.materiel)), expected);
  const ended = { ...war, status: "ended", endedDate: date(2) };
  const peace = capture({ ...saved, wars: [ended], battlefields: [] });
  assert.deepEqual(warTimeline(peace, ended).at(-1).sides.map(s => s.materiel), expected.at(-1));
});

test("unknown categories stay unknown across fronts, and private or invalid values never survive archive normalization", () => {
  const world = capture(state([field(), field({ name: "South", air: false })]));
  const latest = timeline(world).at(-1);
  assert.equal(latest.sides[0].materiel.destroyed.aircraft, undefined);
  assert.equal(latest.sides[0].materiel.replacements, 20);
  assert.equal(latest.fronts[0].personnel[0].materiel.destroyed.aircraft, 4);
  const copy = structuredClone(world.warArchive);
  const altered = copy[0].frames.at(-1);
  altered.sides[0].materiel = { replacements: -1, destroyed: { ships: 34, armour: 7 }, reserve: 35 };
  altered.fronts[0].personnel[0].materiel = { delivered: { transport: 4.2 } };
  const clean = normalizeWarArchive(copy)[0].frames.at(-1);
  assert.deepEqual(clean.sides[0].materiel, { destroyed: { armour: 7 } });
  assert.equal(clean.fronts[0].personnel[0].materiel, undefined);
});
