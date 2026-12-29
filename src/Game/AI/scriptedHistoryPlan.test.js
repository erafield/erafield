/*! erafield - deterministic history planning and settlement fixtures. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { planHistoryEvents, replanHistoryEvents, historyPendingValid } from "./scriptedHistoryPlan.js";
import { planScriptedEvents, commitScriptedEventPlan, normalizeScriptedEventState } from "./scriptedEventResolution.js";
import { partitionPreparedNativeScriptedOutcomes, bindNativeScriptedOutcomes, verifyNativeScriptedCoverage, verifyNativeScriptedOutcomes } from "./scriptedNativeOutcomes.js";
import { normalizeWorldState, applyEventImpactsToWorld, normalizeEvents } from "../../runtime/gameState.js";
import { ensureScriptedEventsWithImpacts } from "./scriptedEventImpacts.js";
import { giveSegmentEventIds } from "./ledgerPins.js";
import { truncateTurn } from "./intervene.js";

const date = "1914-09-15";
const country = "Test Republic";
const worldFor = holder => normalizeWorldState({
  customRegions: true, ownerCodes: [country],
  polityOverrides: { [country]: { code: country, name: country, status: "active" } },
  politicalActors: { byPolity: { [country]: {
    polityKey: country, government: { form: "Republic", headOfState: "President", headOfGovernment: holder },
    leader: { name: "President", office: "headOfState" },
  } } },
  countryStats: { [country]: { leader: "President", population: { total: 100000 } } },
});
const vacancy = { type: "vacate_office", polity: country, office: "headOfGovernment", expectedIncumbent: "pm" };
const event = (id, patch = {}) => ({ id, date, text: id, trigger: { mode: "history" }, ...patch });
const after = (id, eventId, type = "scripted_event_fired") => event(id, { trigger: { mode: "history", conditions: [{ type, eventId }] } });
const branch = (id, weight, impactRows = []) => ({ id, text: id, weight, impactRows });
const verdict = (status = "justified") => ({ verdict: status, refs: ["event:incident"], reason: "private" });
const judge = async events => Object.fromEntries(events.map(beat => [beat.id, {
  ...verdict(),
  outcomes: Object.fromEntries((beat.outcomes || []).map(row => [row.id, verdict(row.id === "lost" ? "contradicted" : "justified")])),
}]));
const never = () => assert.fail("Unexpected check or draw");
const commit = plan => commitScriptedEventPlan({}, plan, { throughDate: date }).state;

test("40% chance, then a single 60:25 draw. Preserve verdicts, refs and weights across retry and commit", async () => {
  const events = [event("coup", { trigger: { mode: "history", percent: 40 },
    outcomes: [branch("lost", 15), branch("army", 60), branch("cabinet", 25), branch("zero", 0)] })];
  const draws = [0.39, 0.71];
  const plan = await planHistoryEvents(events, { judge, random: () => draws.shift() });
  assert.equal(draws.length, 0);
  assert.equal(plan.eligible[0].selectedOutcomeId, "cabinet");
  const pendingState = JSON.parse(JSON.stringify(plan.pendingState));
  assert.ok(await historyPendingValid(pendingState.coup));
  const retry = await planHistoryEvents(events, { pendingState, judge: never, random: never });
  const result = commit(retry);
  assert.deepEqual(normalizeScriptedEventState(result), result);
  assert.deepEqual(result.coup.effectiveWeights, { army: 60, cabinet: 25 });
  assert.equal(result.coup.history.outcomes.lost.verdict, "contradicted");
  assert.doesNotMatch(JSON.stringify(result), /private|historyChecksum|historyPlanKey/);
  const miss = await planHistoryEvents(events, { judge, random: () => 0.4 });
  assert.equal(commit(miss).coup.history.disposition, "chance");
  assert.equal(commit(miss).coup.outcomeRoll, undefined);
});

test("inapplicable branches and completed negative checks consume no draws and cannot replay", async () => {
  const events = [event("parent", { outcomes: [branch("lost", 1)] }), event("empty", { outcomes: [branch("zero", 0)] })];
  const result = commit(await planHistoryEvents(events, { judge, random: never }));
  assert.equal(result.parent.history.disposition, "no-outcomes");
  assert.equal(result.empty.history.disposition, "no-outcomes");
  for (const status of ["contradicted", "insufficient"]) {
    const state = commit(await planHistoryEvents([event("test")], { judge: async () => ({ test: verdict(status) }), random: never }));
    assert.equal(state.test.history.disposition, status);
    assert.deepEqual((await planHistoryEvents([event("test")], { resolvedState: state, judge: never })).resolutions, []);
  }
});

test("held second wave, retry from disk, scope change, event edit and corrupt cache", async () => {
  const events = [after("second", "first"), event("first", { outcomes: [branch("one", 1)] })];
  let pendingState;
  const calls = [];
  await assert.rejects(planHistoryEvents(events, {
    onPending: data => { pendingState = structuredClone(data); },
    judge: async batch => {
      calls.push(batch[0].id);
      if (batch[0].id === "second") throw new Error("timeout");
      return judge(batch);
    },
  }), /timeout/);
  assert.deepEqual(calls, ["first", "second"]);
  assert.deepEqual(Object.keys(pendingState), ["first"]);
  const plan = await planHistoryEvents(events, { pendingState, random: never, judge: async batch => {
    assert.deepEqual(batch.map(row => row.id), ["second"]);
    return judge(batch);
  } });
  assert.equal(plan.eligible.length, 2);
  for (const [source, scope] of [[events, "other-branch"], [[events[0], { ...events[1], text: "new" }], ""]]) {
    await assert.rejects(planHistoryEvents(source, { pendingState, scope, judge: never }), /Unexpected/);
  }
  pendingState.first.outcomeRoll = 1;
  assert.equal(await historyPendingValid(pendingState.first), false);
  await assert.rejects(planHistoryEvents(events, { judge: async () => ({}), random: never }), /Incomplete/);
});

test("native refusal precedes dependent checks, including reverse order. No branch substitution", async () => {
  const events = [after("success", "first"), after("alternate", "first", "scripted_event_skipped"),
    event("first", { outcomes: [branch("one", 1), branch("two", 1)] })];
  const calls = [];
  let draws = 0;
  const plan = await planHistoryEvents(events, {
    random: () => { draws++; return 0; },
    judge: batch => { calls.push(...batch.map(row => row.id)); return judge(batch); },
    validate: async selected => ({ skippedBeats: selected.filter(row => row.id === "first").map(beat => ({ beat })) }),
  });
  assert.deepEqual(calls, ["first", "alternate"]);
  assert.equal(draws, 1);
  assert.equal(commit(plan).first.history.disposition, "native-skip");
  assert.equal(commit(plan).first.selectedOutcomeId, undefined);
  assert.deepEqual(plan.eligible.map(row => row.id), ["alternate"]);
  await assert.rejects(planHistoryEvents([after("a", "b"), after("b", "a")], { judge: never }), /cycle/);
});

test("late native replan checks newly enabled events and preserves independent rolls", async () => {
  const ordinary = event("ordinary", { trigger: { mode: "chance", percent: 50 } });
  assert.deepEqual(await planHistoryEvents([ordinary], { random: () => 0.1 }), planScriptedEvents([ordinary], { random: () => 0.1 }));
  const events = [ordinary, event("first"), after("ifSkipped", "first", "scripted_event_skipped")];
  const plan = await planHistoryEvents(events, { judge, random: () => 0.2 });
  const next = await replanHistoryEvents(events, plan, [{ beat: events[1] }], { random: never, judge: batch => {
    assert.deepEqual(batch.map(row => row.id), ["ifSkipped"]);
    return judge(batch);
  } });
  assert.equal(commit(next).ordinary.roll, 0.2);
  assert.equal(commit(next).ifSkipped.outcome, "fired");
});

test("incumbent ID gates judging, native receipt, final application and stale-world refusal", async () => {
  const world = worldFor({ id: "pm", name: "Prime Minister" });
  const changed = worldFor({ id: "new", name: "Prime Minister" });
  const events = [event("resign", { impactRows: [vacancy] })];
  const stale = await planHistoryEvents(events, { world: changed, judge: never });
  assert.equal(commit(stale).resign.history.disposition, "incumbent");
  const plan = await planHistoryEvents(events, { world, judge });
  assert.equal(plan.eligible.length, 1);
  const { requirements } = partitionPreparedNativeScriptedOutcomes(plan.eligible, world);
  assert.equal(requirements[0].expectedIncumbent, "pm");
  const candidate = { events: ensureScriptedEventsWithImpacts([], plan.eligible).events };
  giveSegmentEventIds(candidate.events);
  const bound = bindNativeScriptedOutcomes(candidate, plan.eligible, requirements, world);
  verifyNativeScriptedCoverage(plan.eligible, bound);
  const apply = w => applyEventImpactsToWorld({ world: w, events: candidate.events, requirePoliticalActorOps: true, scriptedPoliticalOutcomes: bound });
  assert.throws(() => apply(changed), /office/);
  const result = apply(world);
  verifyNativeScriptedOutcomes(bound, result.world, normalizeEvents(candidate.events), { appliedPoliticalOutcomes: result.appliedScriptedPoliticalOutcomes });
  const government = result.world.politicalActors.byPolity[country].government;
  assert.equal(government.headOfGovernment, undefined);
  assert.equal(government.headOfState, "President");
  const legacy = { ...events[0], trigger: { mode: "always" } };
  assert.equal(partitionPreparedNativeScriptedOutcomes([legacy], changed).requirements[0].expectedIncumbent, undefined);
});

test("inapplicable branches stay out of the evidence request and conflicts cannot settle", async () => {
  const world = worldFor("old");
  const beats = [event("parent", { outcomes: [branch("unavailable", 9, [vacancy]), branch("available", 1)] })];
  const plan = await planHistoryEvents(beats, { world, judge: batch => {
    assert.deepEqual(batch[0].outcomes.map(row => row.id), ["available"]);
    return judge(batch);
  } });
  assert.equal(plan.eligible[0].selectedOutcomeId, "available");
  for (const row of [{ ...vacancy, expectedIncumbent: "old" }, { type: "transfer", to: country, regions: ["A"] }]) {
    const pair = ["a", "b"].map(id => event(id, { impactRows: [row] }));
    await assert.rejects(planHistoryEvents(pair, { world, judge }), /Conflicting/);
  }
});

test("receipt cutoff, BC dates, Intervene and bounded retention", async () => {
  const events = [event("early", { date: "-0100-01-02" }), event("late", { date: "-0100-12-01" })];
  const plan = await planHistoryEvents(events, { judge });
  assert.deepEqual(Object.keys(commitScriptedEventPlan({}, plan, { throughDate: "-0100-02-01" }).state), ["early"]);
  const journal = { events: [{ id: "a", date: "1914-09-14" }, { id: "b", date }, { id: "c", date }],
    scriptedEventState: commit(await planHistoryEvents([event("test")], { judge })) };
  assert.deepEqual(truncateTurn(journal, 1).result.scriptedEventState, {});
  assert.throws(() => truncateTurn(journal, 2), /cannot split/);
  assert.equal(truncateTurn(journal, 3).result.scriptedEventState.test.history.verdict, "justified");
  const full = Object.fromEntries(Array.from({ length: 4096 }, (_, index) => ["old" + index, { date, outcome: "skipped" }]));
  const state = commitScriptedEventPlan(full, plan, { throughDate: date }).state;
  assert.equal(Object.keys(state).length, 4096);
  assert.equal(state.late.outcome, "fired");
});

test("pre-transport size refusal splits once, retaining stable order", async () => {
  const calls = [];
  const plan = await planHistoryEvents([event("first"), event("second")], {
    judge: batch => {
      calls.push(batch.map(row => row.id));
      if (batch.length > 1) throw Object.assign(new Error("size"), { code: "SCRIPTED_HISTORY_BATCH_LIMIT" });
      return judge(batch);
    },
  });
  assert.deepEqual(calls, [["first", "second"], ["first"], ["second"]]);
  assert.equal(plan.eligible.length, 2);
});

test("replan cannot repurchase a draw when an alternative condition remains true", async () => {
  const events = [event("a"), event("b"), event("either", {
    trigger: { mode: "history", operator: "any", conditions: ["a", "b"].map(eventId => ({ type: "scripted_event_fired", eventId })) },
    outcomes: [branch("one", 1), branch("two", 1)],
  })];
  const plan = await planHistoryEvents(events, { judge, random: () => 0.1 });
  const next = await replanHistoryEvents(events, plan, [{ beat: events[0] }], { random: never, judge: never });
  assert.equal(commit(next).either.selectedOutcomeId, "one");
});

test("bounded independent batches retain completed answers after a later request fails", async () => {
  const events = Array.from({ length: 49 }, (_, index) => event("case" + index));
  let pendingState;
  await assert.rejects(planHistoryEvents(events, {
    onPending: data => { pendingState = data; },
    judge: batch => {
      if (batch.length === 1) throw new Error("budget");
      assert.equal(batch.length, 48);
      return judge(batch);
    },
  }), /budget/);
  assert.equal(Object.keys(pendingState).length, 48);
});
