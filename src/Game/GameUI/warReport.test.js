/*! erafield - War Room report display regressions. AGPL-3.0-or-later (see LICENSE). */
import { contactSummary, dailyCasualties } from "./warReport.js";
import test from "node:test";
import assert from "node:assert/strict";
import { createReplayRecorder } from "../../runtime/fronts/replay.js";
import { contactTicks, dayContacts, dayStrength, lastEngagement, mainContact, nextEngagement, placeOf, replayTicks } from "./warReport.js";

test("a replay report follows the map's day and jumps to the first engagement on a later day", () => {
  const events = [
    { day: 1, id: "first" }, { day: 1, id: "second" },
    { day: 4, id: "third", attacker: { members: ["A"] } }, { day: 4, id: "fourth" },
  ];
  assert.deepEqual(dayContacts(events, null), events);
  assert.deepEqual(dayContacts(events, 0), []);
  assert.deepEqual(dayContacts(events, 1), events.slice(0, 2));
  assert.deepEqual(dayContacts(events, 2), []);
  assert.deepEqual(nextEngagement(events, 0), { day: 1, id: "first" });
  assert.deepEqual(nextEngagement(events, 1), { day: 4, id: "third" });
  assert.equal(nextEngagement(events, 4), null);
  assert.equal(nextEngagement(events, null), null);
  assert.equal(nextEngagement([], 1), null);
});

test("replay strength follows surviving tracks of the selected side instead of the turn's closing roster", () => {
  const recorder = createReplayRecorder({ sides: [["A"], ["B"]] });
  const unit = (strength) => ({ strength, x: 1, y: 1, state: 0 });
  recorder.record(0, [[unit(100), unit(80)], [unit(90)]]);
  recorder.record(1, [[unit(85), unit(0)], [unit(80)]]);
  recorder.record(2, [[unit(0), unit(0)], [unit(70)]]);
  const record = { replay: recorder.finish({ date: "2026-03-01", days: 2 }) };
  assert.deepEqual(dayStrength(record, 0, 0), { count: 2, strength: 90 });
  assert.deepEqual(dayStrength(record, 0, 1), { count: 1, strength: 85 });
  assert.deepEqual(dayStrength(record, 0, 2), { count: 0, strength: 0 });
  assert.deepEqual(dayStrength(record, 1, 2), { count: 1, strength: 70 });
});

test("the principal player contact wins each day, except during an explicit inspection of that day", () => {
  const reports = [
    { day: 1, id: "earlier" },
    { day: 2, id: "secondary" }, { day: 2, id: "principal" },
    { day: 4, id: "later" },
  ];
  assert.equal(mainContact(reports, 2), reports[2]);
  assert.equal(mainContact(reports, 2, "secondary"), reports[1]);
  assert.equal(mainContact(reports, 2, "earlier"), reports[2]);
  assert.equal(mainContact(reports, 2, "later"), reports[2]);
  assert.equal(mainContact(reports, 3, "principal"), undefined);
});

test("outcome ticks respect both roles, restored boundaries and rewinding before a contact", () => {
  const reports = [
    { day: 1, ours: "defender", advanced: true },
    { day: 2, ours: "attacker", advanced: false },
    { day: 2, ours: "attacker", advanced: true },
    { day: 3, ours: "defender", advanced: false },
    { day: 4, ours: "attacker", advanced: false },
    { day: 5, ours: "defender", advanced: true, place: "private", id: "private", attacker: { members: ["private"] } },
    { day: 6, ours: "attacker", advanced: true },
  ];
  const span = { start: 2, end: 5 };
  assert.deepEqual(contactTicks(reports, span, 5), [
    { day: 2, outcome: "gained" }, { day: 3, outcome: "gained" },
    { day: 4, outcome: "lost" }, { day: 5, outcome: "lost" },
  ]);
  assert.deepEqual(contactTicks(reports, span, 2), [
    { day: 2, outcome: "gained" }, { day: 3, outcome: "pending" },
    { day: 4, outcome: "pending" }, { day: 5, outcome: "pending" },
  ]);
});

test("the end-of-review shortcut exposes only a cleared destination on a quiet final day", () => {
  const contacts = [{ day: 4, id: "main", place: "private" }];
  const span = { start: 2, end: 6 };
  assert.deepEqual(lastEngagement(contacts, span, 6), { day: 4, id: "main" });
  assert.equal(lastEngagement(contacts, span, 3), null);
  assert.equal(lastEngagement(contacts, { ...span, start: 5 }, 6), null);
  assert.equal(lastEngagement(contacts, { ...span, end: 4 }, 4), null);
  assert.equal(lastEngagement([], span, 6), null);
});

test("the timeline respects a restored window and bounds ticks on long turns", () => {
  assert.deepEqual(replayTicks({ start: 5, end: 9 }), [5, 6, 7, 8, 9]);
  const ticks = replayTicks({ start: 12, end: 307 });
  assert.equal(ticks[0], 12);
  assert.equal(ticks.at(-1), 307);
  assert.ok(ticks.length <= 25);
  assert.ok(ticks.slice(1).every((day, i) => day > ticks[i]));
});

test("unnamed contact points use the recorded coordinates and never expose an internal region id", () => {
  const point = { lat: 56.783, lng: -23.704, regionId: "internal-map-key" };
  assert.equal(placeOf(point), "56.78°, -23.70°");
  assert.equal(placeOf({ ...point, place: "River bend" }), "River bend");
});

test("only today's own attacks and defences count towards the combat summary", () => {
  const entries = [
    { day: 2, ours: "attacker", advanced: true }, { day: 2, ours: "attacker", advanced: false },
    { day: 2, ours: "defender", advanced: false }, { day: 2, ours: "defender", advanced: false },
    { day: 2, ours: "defender", advanced: true }, { day: 3, ours: "attacker", advanced: true },
    { day: 2, ours: "", advanced: true },
  ];
  assert.deepEqual(contactSummary(entries.filter(e => e.day === 2)), { attacks: 2, gains: 1, defences: 3, held: 2 });
});

test("front reports count all recorded losses for only the visible review day", () => {
  const span = { date: "2026-03-01", start: 0, end: 1 };
  const record = {
    warId: "w", status: "active", asOf: "2026-03-03",
    personnel: { war: "w", base: span.date, rows: [
      [0, 1000, 2000, 70, 5], [1, 1000, 2000, 90, 8], [2, 1000, 2000, 120, 50],
    ] },
  };
  assert.deepEqual(dailyCasualties(record, span, 1), [20, 3]);
  assert.equal(dailyCasualties(record, span, 0), null);
  assert.equal(dailyCasualties(record, span, 2), null);
  assert.equal(dailyCasualties({}, span, 1), null);
  assert.deepEqual(dailyCasualties(record, { ...span, end: 2 }, 2), [30, 42]);
});
