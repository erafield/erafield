/*! erafield - scripted history recovery tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { historyScope, historyRecovery, forgetHistoryRecovery } from "./historyRecovery.js";
import { planHistoryEvents } from "./scriptedHistoryPlan.js";

const date = "1936-09-15";
const branch = {
  campaignId: "A", game: { round: 7, gameDate: "1936-09-01" }, world: {}, date,
  direction: { scriptedEvents: [{ id: "one", trigger: { mode: "history" }, text: "A vote" }] },
  events: [{ id: "r", date: "1936-09-12", title: "Coalition exits" }],
};
const memory = () => {
  const values = new Map();
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key) };
};
const receipt = async id => (await planHistoryEvents([{ id, date, text: id, trigger: { mode: "history" } }], {
  judge: async () => ({ [id]: { verdict: "insufficient", refs: [], reason: "Private", outcomes: {} } }),
})).pendingState;

test("scope tracks scripted definitions, chronology, eligibility, visibility and opening facts, excluding unrelated chat", async () => {
  const base = await historyScope(branch);
  assert.equal(base, await historyScope({ ...branch, chats: ["different"] }));
  for (const patch of [
    { campaignId: "B" }, { game: { ...branch.game, round: 8 } }, { date: "1936-09-16" },
    { direction: { scriptedEvents: [{ ...branch.direction.scriptedEvents[0], text: "Other vote" }] } },
    { resolvedState: { previous: { outcome: "skipped" } } }, { world: { customRegions: true } },
    { world: { politicalActors: { byPolity: { A: { government: { headOfState: "New" } } } } } },
    ...[{ title: "Changed" }, { audience: ["B"] }, { visibility: "private" }, { source: "espionage" },
      { draft: true }, { accepted: false }, { status: "rejected" }, { trigger: {} }, { outcomes: [] },
      { campaignId: "B" }, { date }].map(change => ({ events: [{ ...branch.events[0], ...change }] })),
  ]) assert.notEqual(await historyScope({ ...branch, ...patch }), base);
});

test("recovery merges checked waves, separates campaigns, scopes and rounds, forgets only the requested branch", async () => {
  const storage = memory();
  const a = historyRecovery("A", 7, storage);
  const b = historyRecovery("B", 7, storage);
  const one = await receipt("one");
  const two = await receipt("two");
  a.keep("key", one);
  a.keep("key", two);
  b.keep("key", two);
  assert.deepEqual(await historyRecovery("A", 7, storage).restore("key"), { ...one, ...two });
  assert.deepEqual(await a.restore("different"), {});
  assert.deepEqual(await historyRecovery("A", 8, storage).restore("key"), {});
  forgetHistoryRecovery("A", storage);
  assert.deepEqual(await a.restore("key"), {});
  assert.deepEqual(await b.restore("key"), two);
  assert.doesNotMatch([...storage.values.values()].join(" "), /Private/);
});

test("corrupt receipts and invalid envelopes stop recovery without silently rerolling", async () => {
  const storage = memory();
  const journal = historyRecovery("A", 7, storage);
  const pending = await receipt("one");
  journal.keep("key", pending);
  const [key] = storage.values.keys();
  pending.one.outcome = "fired";
  for (const value of ["", "not-json", "null", "[]", "{}", ...[null, [], {}, pending, { constructor: pending.one }]
    .map(entry => JSON.stringify({ round: 7, entries: { key: entry } }))]) {
    storage.setItem(key, value);
    await assert.rejects(journal.restore("key"), /could not be verified/);
  }
});

test("UTF-8 journal bound and denied storage hold without overwriting prior decisions", async () => {
  const storage = memory();
  const journal = historyRecovery("A", 7, storage);
  const pending = await receipt("one");
  journal.keep("key", pending);
  const previous = [...storage.values.values()];
  assert.throws(() => journal.keep("key", { oversized: "界".repeat(180000) }), /shorter jump/);
  storage.setItem = () => { throw new Error("quota"); };
  assert.throws(() => journal.keep("key", pending), /Free local storage/);
  assert.deepEqual([...storage.values.values()], previous);
  assert.throws(() => historyRecovery("A", 7, null), /unavailable/);
});
