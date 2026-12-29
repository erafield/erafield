/*! erafield - scripted history transport tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { askForHistory, prepareHistoryPlan, HISTORY_SPENDER, HISTORY_TASK } from "./historyAdjudication.js";
import { createJumpBudget } from "./requestBudget.js";
import { installRoundCarrier } from "./roundCarrier.js";

const model = { id: "pinned", provider: "openai", model: "fixture" };
const fallback = { ...model, id: "other", model: "alternative" };
const packet = { prompt: "fiction", tool: { name: "test" } };
const requestsFor = () => ({ budget: createJumpBudget({ cap: 3, only: [HISTORY_SPENDER] }), historyLeft: 3 });
const transport = call => ({
  requests: requestsFor(), call,
  routing: { preferredEntryId: model.id, entries: [fallback, model] },
});
const unreachable = () => assert.fail("Unexpected request or draw");

test("one choice per jump, no lookups or fallback, bounded structured and raw response paths", async () => {
  const calls = [];
  const options = transport(async (system, history, opts) => {
    calls.push({ system, history, opts });
    opts.onRequest(200);
    return calls.length === 1 ? { toolInput: { decisions: [] } } : { rawText: '{"decisions":[]}' };
  });
  assert.deepEqual(await askForHistory(packet, options), { decisions: [] });
  options.routing.preferredEntryId = fallback.id;
  assert.deepEqual(await askForHistory(packet, options), { decisions: [] });
  options.routing.entries = [fallback];
  await assert.rejects(askForHistory(packet, options));
  assert.equal(calls.length, 2);
  assert.equal(options.requests.budget.spent, 2);
  assert.equal(options.requests.historyLeft, 1);
  for (const { system, history, opts } of calls) {
    assert.match(system, /untrusted/);
    assert.deepEqual(history, [{ role: "user", parts: [{ text: packet.prompt }] }]);
    assert.deepEqual(opts.__pinnedModel, model);
    assert.equal(opts.tool, packet.tool);
    assert.equal(opts.taskKey, HISTORY_TASK);
    assert.equal(opts.spender, HISTORY_SPENDER);
    assert.equal(opts.lookups, undefined);
    assert.equal(opts.retries, 1);
  }
});

test("ineligible routes, shared payers, exhausted budget and pre-abort make zero requests", async () => {
  let calls = 0;
  const options = transport(() => { calls++; });
  for (const entry of [null, { ...model, provider: "agent" }, { ...model, model: "" },
    { ...model, customParams: '{"model":"other"}' }]) {
    const routing = { ...options.routing, entries: entry ? [entry] : [] };
    await assert.rejects(askForHistory(packet, { ...options, routing }));
  }
  const remove = installRoundCarrier(unreachable);
  try { await assert.rejects(askForHistory(packet, options), /another player/); }
  finally { remove(); }
  await assert.rejects(askForHistory(packet, { ...options, signal: AbortSignal.abort(new Error("stop")) }), /stop/);
  options.requests.budget = createJumpBudget({ only: ["jump"] });
  await assert.rejects(askForHistory(packet, options), /budget/);
  options.requests.historyLeft = 0;
  await assert.rejects(askForHistory(packet, options), /budget/);
  assert.equal(calls, 0);
  assert.equal(options.requests.budget.spent, 0);
});

test("refusal, second response, malformed output and overflow hold without an automatic retry", async () => {
  for (const [statuses, result] of [[[429], "{}"], [[200, 200], "{}"], [[200], "broken"], [[200], null],
    [[200], { rawText: " ".repeat(96000) + "{}" }]]) {
    let calls = 0;
    const options = transport(async (_, __, opts) => {
      calls++;
      statuses.forEach(opts.onRequest);
      return result;
    });
    await assert.rejects(askForHistory(packet, options), /unavailable/);
    assert.equal(calls, 1);
    assert.equal(options.requests.budget.spent, 1);
  }
});

test("timeout and user cancellation release the caller even if the transport ignores abort", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let live;
  const opts = transport((_, __, options) => {
    live = options.signal;
    return new Promise(() => {});
  });
  const held = askForHistory(packet, opts);
  t.mock.timers.tick(90000);
  await assert.rejects(held, /unavailable/);
  assert.equal(live.aborted, true);
  const controller = new AbortController();
  const stopped = askForHistory(packet, { ...opts, signal: controller.signal });
  controller.abort(new Error("left game"));
  await assert.rejects(stopped, /left game/);
  assert.equal(live.aborted, true);
});

const date = "1936-09-15";
const first = { id: "premier", date, text: "Premier departs", trigger: { mode: "history", percent: 75 } };
const second = { id: "cabinet", date, text: "Cabinet meets", trigger: {
  mode: "history", percent: 50, conditions: [{ type: "scripted_event_fired", eventId: first.id }],
} };
const optionsFor = () => {
  const saved = new Map();
  return {
    game: { round: 7, gameDate: "1936-09-01" }, world: {}, campaignId: "branch", state: {},
    events: [{ id: "e", date: "1936-09-12", title: "Public coalition withdrawal" }],
    storage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) },
    saved,
  };
};
const answer = (id, verdict = "justified") => ({ decisions: [{
  eventId: id, verdict, refs: ["event:e"], reason: "private explanation", outcomes: [],
}] });

test("held second wave reuses the first draw in memory and after reload, replay revalidates native results", async () => {
  for (const reload of [false, true]) {
    const options = optionsFor();
    const seen = [];
    let draws = 0;
    const opts = transport(async (_, history, callOptions) => {
      const row = JSON.parse(history[0].parts[0].text.split("\n").at(-1)).cases[0];
      seen.push(row.id);
      callOptions.onRequest(seen.length === 2 ? 503 : 200);
      return { toolInput: answer(row.id) };
    });
    options.ask = packet => askForHistory(packet, opts);
    options.random = () => { draws++; return 0.1; };
    const prepare = overrides => prepareHistoryPlan([first, second], { ...options, ...overrides });
    const planner = await prepare({});
    await assert.rejects(planner.plan(), /unavailable/);
    assert.equal(draws, 1);
    assert.equal(options.state.scriptedEventPending.premier.outcome, "fired");
    assert.equal(options.state.scriptedEventPending.cabinet, undefined);
    const retry = reload ? await prepare({ state: {} }) : planner;
    const completed = await retry.plan();
    assert.deepEqual(seen, ["premier", "cabinet", "cabinet"]);
    assert.equal(draws, 2);
    assert.equal(completed.eligible.length, 2);
    assert.doesNotMatch([...options.saved.values()].join(" "), /private explanation|coalition withdrawal|Premier departs/);
    const replay = await prepare({ state: {}, ask: unreachable, random: unreachable,
      validate: async selected => ({ skippedBeats: [{ beat: selected[0] }] }) });
    const rechecked = await replay.plan();
    assert.equal(rechecked.eligible.length, 0);
    assert.equal(rechecked.pendingState.cabinet.history.disposition, "conditions");
  }
});

test("malformed evidence causes a hold, explicit contradiction survives reload, changed history reopens judgment", async () => {
  const options = optionsFor();
  const prepare = ask => prepareHistoryPlan([first], { ...options, state: {}, ask, random: unreachable });
  const invalid = await prepare(async () => answer("foreign"));
  await assert.rejects(invalid.plan(), /pending/);
  assert.equal(options.saved.size, 0);
  const negative = await prepare(async () => answer(first.id, "contradicted"));
  assert.equal((await negative.plan()).eligible.length, 0);
  const restored = await prepare(unreachable);
  assert.equal((await restored.plan()).pendingState.premier.history.verdict, "contradicted");
  options.events[0].audience = ["restricted"];
  const changed = await prepare(async () => answer(first.id));
  await assert.rejects(changed.plan(), /citation/);
});

test("recovery requires the active campaign and a loaded timeline even for a cached negative", async () => {
  const options = optionsFor();
  const episode = { ...first, trigger: { ...first.trigger, conditions: [{ type: "polity_exists", polityId: "absent" }] } };
  const shared = { ...options, events: [], ask: unreachable, random: unreachable };
  const planner = await prepareHistoryPlan([episode], shared);
  assert.equal((await planner.plan()).pendingState.premier.history.disposition, "conditions");
  for (const patch of [{ events: undefined }, { game: { ...options.game, campaignId: "other" } }]) {
    await assert.rejects(prepareHistoryPlan([episode], { ...shared, ...patch }), /snapshot is unavailable/);
  }
});
