/*! erafield - September decision, offline acceptance fixture. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { addGameDays, compareGameDates } from "../../runtime/gameDates.js";
import { normalizeWorldState, applyEventImpactsToWorld, normalizeEvents } from "../../runtime/gameState.js";
import { advancePoliticalActorPreview } from "../../runtime/politicalEventPreview.js";
import { normalizeScriptedEvents } from "../../../server/gameFeatures.js";
import { planHistoryJump, checkHistoryWindow, autoReachedStop, confirmHistoryReceipts } from "./historyJump.js";
import { prepareHistoryPlan } from "./historyAdjudication.js";
import { projectHistoryWorld } from "./historyProjection.js";
import { scriptedBeatsInSpan } from "./worldDirection.js";
import { planScriptedEvents, commitScriptedEventPlan } from "./scriptedEventResolution.js";
import { ensureScriptedEventsWithImpacts } from "./scriptedEventImpacts.js";
import { giveSegmentEventIds } from "./ledgerPins.js";
import {
  partitionPreparedNativeScriptedOutcomes, bindNativeScriptedOutcomes,
  verifyNativeScriptedCoverage, verifyNativeScriptedRecords, verifyNativeScriptedOutcomes,
} from "./scriptedNativeOutcomes.js";

const start = "2027-09-01", eve = "2027-09-14", date = "2027-09-15", end = "2027-10-01";
const country = "Test Republic", campaignId = "september";
const regionCatalog = [{ id: "pass", country }];
const initial = () => normalizeWorldState({
  customRegions: true, ownerCodes: [country, "Neighbor"],
  polityOverrides: Object.fromEntries([country, "Neighbor"].map(code => [code, { code, name: code, status: "active" }])),
  regionOwnershipOverrides: { pass: country },
  politicalActors: { byPolity: { [country]: { polityKey: country,
    government: { form: "Republic", headOfGovernment: "Minister", headOfState: "President" },
    leader: { name: "President", office: "headOfState" } } } },
});
const episode = percent => ({ id: "pm", date, text: "The prime minister resigns.",
  trigger: { mode: "history", percent, criteria: "The incursion caused the coalition partner to withdraw.",
    conditions: [{ type: "polity_not_player_controlled", polityId: country }] },
  impactRows: [{ type: "vacate_office", polity: country, office: "headOfGovernment", expectedIncumbent: "Minister" }],
});
const record = (id, day, description, impacts = {}) => ({ id, date: "2027-09-" + day, title: id, description, impacts });
const script = variant => [
  // A fixed non-notable telling, with the same public identity at either pace.
  // An inserted fallback card is notable and would itself end an auto jump.
  { ...record("library", "08", "The library opens."), scriptedBeat: "ordinary", notable: false },
  ...(variant === "prevented" ? [] : [
    record("incursion", "05", "A border incursion by Neighbor seized the pass.", {
      regionControlOps: [{ op: "control", regionId: "pass", fromCode: country, toCode: "Neighbor" }],
    }),
    record("withdrawal", variant === "late" ? "16" : "12", variant === "budget"
      ? "The coalition partner withdrew over a budget dispute."
      : "The coalition partner withdrew because of the incursion."),
  ]),
  ...(variant === "successor" ? [record("appointment", "14", "A successor took office.", {
    politicalActorOps: [{ op: "replace-leader", polityKey: country,
      argsJson: JSON.stringify({ office: "headOfGovernment", leader: { name: "Successor" } }) }],
  })] : []),
  ...(variant === "auto" ? [{ ...record("attention", "14", "A player decision is needed."), notable: true }] : []),
];

// The only invented inputs are the timeline above and this fixed adjudicator.
// Decide from the evidence that actually reached the request, never the case name.
function respond(prompt, trace) {
  const { date: at, records, cases } = JSON.parse(prompt.split("\n").at(-1));
  assert.equal(at, date);
  assert.deepEqual(cases.map(row => row.id), ["pm"]);
  const earlier = records.filter(row => row.id.startsWith("event:"));
  assert.ok(earlier.every(row => compareGameDates(row.date, date) < 0));
  trace.refs = earlier.map(row => row.id).sort();
  const incursion = earlier.find(row => row.id === "event:incursion");
  const withdrawal = earlier.find(row => row.id === "event:withdrawal");
  const verdict = !incursion || !withdrawal ? "insufficient"
    : withdrawal.summary.includes("because of the incursion") ? "justified" : "contradicted";
  return { decisions: [{ eventId: "pm", verdict, outcomes: [], reason: "Frozen September evidence.",
    refs: verdict === "insufficient" ? [] : [incursion.id, withdrawal.id] }] };
}

async function simulate(days, variant, { retry = false, optOut = false } = {}) {
  const mode = variant === "auto" ? "auto" : "jump";
  const pm = episode(mode === "auto" || retry ? 45 : 100);
  if (optOut) pm.trigger = { mode: "rules", percent: 100 };
  const scriptedEvents = normalizeScriptedEvents([pm, {
    id: "ordinary", date: "2027-09-08", text: "The library opens.", trigger: { mode: "always" },
  }]);
  const game = { startDate: start, gameDate: start, round: 1, campaignId, country: "Neighbor", scriptedEventState: {} };
  const trace = { calls: 0, checks: 0, rolls: 0, refs: [], vacancies: 0 };
  const timeline = script(variant);
  const events = [];
  let world = initial();
  const local = new Map();
  const storage = { getItem: key => local.get(key), setItem: (key, value) => local.set(key, value) };
  while (game.gameDate < end) {
    const jump = planHistoryJump({ game, direction: { scriptedEvents }, days, mode });
    for (const span of jump.spans) {
      const origin = game.gameDate;
      const target = addGameDays(origin, span);
      const due = scriptedBeatsInSpan(scriptedEvents, { originDate: origin, targetDate: target });
      const base = game.scriptedEventState;
      const validate = beats => partitionPreparedNativeScriptedOutcomes(beats, world);
      const options = { campaignId, game, world, playerPolities: [game.country], resolvedState: base,
        state: {}, storage, events, validate,
        random: () => { trace.rolls++; return 0.1; },
        ask: async ({ prompt }) => {
          trace.checks++;
          if (variant === "timeout") throw new Error("offline timeout");
          return respond(prompt, trace);
        },
      };
      let plan;
      if (due.some(row => row.trigger.mode === "history")) {
        assert.equal(origin, eve);
        assert.equal(world.regionOwnershipOverrides.pass, variant === "prevented" ? country : "Neighbor");
        const planner = await prepareHistoryPlan(due, options);
        if (variant === "timeout") {
          await assert.rejects(planner.plan(), /offline timeout/);
          return { game, world, events, trace };
        }
        plan = await planner.plan();
        if (retry) {
          const restored = await prepareHistoryPlan(due, { ...options, state: {} });
          assert.deepEqual(await restored.plan(), plan);
        }
      } else plan = planScriptedEvents(due, options);

      trace.calls++;
      const rows = timeline.filter(row => origin < row.date && row.date <= target);
      const payload = { stopDate: target, events: ensureScriptedEventsWithImpacts(rows, plan.eligible).events };
      payload.events.sort((a, b) => compareGameDates(a.date, b.date));
      giveSegmentEventIds(payload.events, trace.calls);
      checkHistoryWindow({ origin, target, payload, mode });
      const { requirements } = validate(plan.eligible);
      const bound = bindNativeScriptedOutcomes(payload, plan.eligible, requirements, world);
      verifyNativeScriptedCoverage(plan.eligible, bound);
      verifyNativeScriptedRecords(bound, payload, world);
      const advanced = advancePoliticalActorPreview(world, payload.events, { scriptedNativeOutcomes: bound });
      const projected = projectHistoryWorld({ world, ledgerWorld: advanced, payload, regionCatalog });
      const applied = applyEventImpactsToWorld({ world, events: payload.events, regionCatalog,
        requirePoliticalActorOps: true, scriptedPoliticalOutcomes: bound });
      verifyNativeScriptedOutcomes(bound, applied.world, normalizeEvents(payload.events),
        { appliedPoliticalOutcomes: applied.appliedScriptedPoliticalOutcomes });
      assert.deepEqual(projected.regionOwnershipOverrides, applied.world.regionOwnershipOverrides);
      assert.deepEqual(projected.politicalActors, applied.world.politicalActors);
      const commit = commitScriptedEventPlan(base, plan, { throughDate: target });
      const after = [...events, ...payload.events];
      const settlement = { state: commit.state, base, before: after, after, idMap: new Map(), campaignId,
        bindings: bound.filter(row => commit.state[row.beatId]?.mode === "history")
          .map(row => ({ id: row.beatId, eventId: row.eventId })) };
      if (bound.length && !optOut) {
        assert.throws(() => confirmHistoryReceipts({ ...settlement, after: after.filter(row => row.id !== "withdrawal") }), /retained/);
        assert.throws(() => confirmHistoryReceipts({ ...settlement, bindings: [] }), /lost/);
      }
      game.scriptedEventState = confirmHistoryReceipts(settlement);
      events.push(...payload.events);
      trace.vacancies += applied.appliedScriptedPoliticalOutcomes.length;
      world = projected;
      game.gameDate = target;
      if (mode === "auto" && autoReachedStop(payload, target)) return { game, world, events, trace };
    }
    game.round++;
  }
  return { game, world, events, trace };
}

for (const [variant, disposition] of [
  ["incursion", "fired"], ["prevented", "insufficient"], ["budget", "contradicted"],
  ["successor", "incumbent"], ["late", "insufficient"], ["timeout"], ["auto"],
]) {
  test("September, daily and monthly agree: " + variant, async () => {
    const daily = await simulate(1, variant);
    const monthly = await simulate(30, variant);
    const stopped = !disposition;
    for (const result of [daily, monthly]) {
      const { world, game, trace, events } = result;
      assert.equal(game.gameDate, stopped ? eve : end);
      const pm = game.scriptedEventState.pm;
      assert.equal(pm?.history.disposition, disposition);
      if (stopped) assert.equal(pm, undefined);
      assert.equal(game.scriptedEventState.ordinary.outcome, "fired");
      assert.equal(events.filter(row => row.date === "2027-09-08").length, 1);
      assert.equal(trace.rolls, 0);
      assert.equal(trace.checks, ["successor", "auto"].includes(variant) ? 0 : 1);
      const fired = disposition === "fired";
      assert.equal(trace.vacancies, fired ? 1 : 0);
      assert.equal(events.filter(row => row.date === date).length, fired ? 1 : 0);
      const government = world.politicalActors.byPolity[country].government;
      assert.equal(government.headOfState, "President");
      const holder = government.headOfGovernment;
      assert.equal(holder?.name ?? holder, fired ? undefined : variant === "successor" ? "Successor" : "Minister");
    }
    assert.deepEqual(monthly.trace.refs, daily.trace.refs);
    assert.deepEqual(monthly.game.scriptedEventState.pm?.history.refs, daily.game.scriptedEventState.pm?.history.refs);
    assert.equal(monthly.trace.calls, stopped ? 1 : 2);
    assert.equal(daily.trace.calls, stopped ? 13 : 30);
  });
}

test("a failed generation and fresh local restore reuse one check and one 45 percent draw", async () => {
  const { trace, game } = await simulate(30, "incursion", { retry: true });
  assert.equal(trace.checks, 1);
  assert.equal(trace.rolls, 1);
  assert.equal(trace.vacancies, 1);
  assert.equal(game.scriptedEventState.pm.roll, 0.1);
});

test("opt-out retains the author's unconditional resignation without a boundary or check", async () => {
  const { trace, game } = await simulate(30, "prevented", { optOut: true });
  assert.equal(trace.checks, 0);
  assert.equal(trace.calls, 1);
  assert.equal(game.scriptedEventState.pm.outcome, "fired");
  assert.equal(game.scriptedEventState.pm.history, undefined);
});
