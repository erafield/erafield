/*! erafield - history authoring and rehearsal tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { planHistoryEvents } from "../AI/scriptedHistoryPlan.js";
import { SCRIPTED_EVENT_TRIGGER_MODES, initializeScriptedDates, normalizeFeatureSettings, normalizeScriptedEvents, resolveFeatures } from "../../../server/gameFeatures.js";
import { convertScriptedEventsToHistory, historyTriggerFor, historyReviewPanel, previewOutcomeShares, rehearseHistory, scriptedIncumbent, scriptedSaveIssue, matchesScriptedEvent, patchScenarioFeatureDraft } from "./scriptedEventAuthoring.js";

const vacancy = { type: "vacate_office", polity: "LVA", office: "headOfGovernment", expectedIncumbent: "pm-1" };
const event = {
  id: "resignation", title: "Resignation", date: "2027-09-15", endDate: "2027-09-17", text: "The prime minister resigns.", textMode: "exact",
  trigger: { mode: "history", operator: "all", percent: 40, criteria: "  Coalition lost confidence.  ",
    conditions: [{ type: "polity_exists", polityId: "LVA" }] },
  impactRows: [vacancy],
  outcomes: [
    { id: "handover", text: "A peaceful handover.", weight: 60, criteria: "Votes secured." },
    { id: "military", text: "Military rule.", weight: 25 },
    { id: "civil", text: "Civil war.", weight: 15 },
    { id: "never", text: "Never.", weight: 0 },
  ],
};
const world = {
  ownerCodes: ["LVA"],
  politicalActors: { byPolity: { LVA: { government: { headOfGovernment: { id: "pm-1", name: "Ada" }, headOfState: "Bea" } } } },
  prehistory: { events: [
    { id: "prior", title: "Coalition lost confidence", date: "2027-09-12", description: "Votes secured.", visibility: "public" },
    { id: "private", title: "Coalition lost confidence", date: "2027-09-11", private: true },
    { id: "same", title: "Coalition lost confidence", date: "2027-09-15" },
    { id: "later", title: "Coalition lost confidence", date: "2027-09-16" },
  ] },
};

test("history opt-in, structured effects and saved schedule survive feature and clone boundaries", () => {
  assert.ok(SCRIPTED_EVENT_TRIGGER_MODES.includes("history"));
  const draft = patchScenarioFeatureDraft({}, "worldDirection", { enabled: true, scriptedEvents: [event] });
  const saved = normalizeFeatureSettings(draft);
  const clone = JSON.parse(JSON.stringify(saved));
  const [copy] = resolveFeatures(clone, {}).worldDirection.scriptedEvents;
  assert.equal(copy.trigger.mode, "history");
  assert.equal(copy.trigger.criteria, "Coalition lost confidence.");
  assert.equal(copy.trigger.percent, 40);
  assert.equal(copy.trigger.conditions[0].polityId, "LVA");
  assert.equal(copy.textMode, "exact");
  assert.equal(copy.impactRows[0].expectedIncumbent, "pm-1");
  assert.equal(copy.outcomes[0].criteria, "Votes secured.");
  assert.deepEqual(normalizeScriptedEvents([copy]), [copy]);
  assert.ok(matchesScriptedEvent(copy, "votes secured", new Map()));
  const game = initializeScriptedDates({}, saved, {}, () => 0.5);
  assert.equal(game.scriptedEventDates[0].scheduledDate, "2027-09-16");
  assert.deepEqual(initializeScriptedDates({}, clone, {}, assert.fail, game.scriptedEventDates), game);
});

test("notes are optional, bounded and cannot activate an ordinary event", () => {
  const [ordinary] = normalizeScriptedEvents([{ ...event, trigger: { ...event.trigger, mode: "rules" } }]);
  assert.equal(ordinary.trigger.mode, "rules");
  assert.equal(Object.hasOwn(ordinary.trigger, "criteria"), false);
  assert.equal(Object.hasOwn(ordinary.outcomes[0], "criteria"), false);
  const [copy] = normalizeScriptedEvents([{ ...event, trigger: { mode: "history", criteria: "a".repeat(1100) } }]);
  assert.equal(copy.trigger.criteria.length, 1000);
  assert.equal(Object.hasOwn(copy.outcomes[1], "criteria"), false);
});

test("vacancies in either scope require the intended incumbent only on opt-in", () => {
  assert.equal(scriptedIncumbent(world, vacancy), "pm-1");
  assert.equal(scriptedIncumbent(world, { ...vacancy, office: "headOfState" }), "Bea");
  const incomplete = [{ ...vacancy, expectedIncumbent: " " }];
  assert.equal(scriptedSaveIssue([event], world), "");
  assert.match(scriptedSaveIssue([{ ...event, impactRows: incomplete }], world), /expected incumbent/);
  assert.match(scriptedSaveIssue([{ ...event, outcomes: [{ ...event.outcomes[0], impactRows: incomplete }] }], world), /Outcome 1.*expected incumbent/);
  assert.equal(scriptedSaveIssue([{ ...event, trigger: { mode: "rules" }, impactRows: incomplete }], world), "");
});

test("incumbent shortcuts and rehearsal respect restricted records at each level", () => {
  for (const part of ["actor", "government", "holder"]) {
    const snapshot = structuredClone(world);
    const actor = snapshot.politicalActors.byPolity.LVA;
    const target = { actor, government: actor.government, holder: actor.government.headOfGovernment }[part];
    target.visibility = "private";
    assert.equal(scriptedIncumbent(snapshot, vacancy), "");
    assert.equal(rehearseHistory(event, snapshot).records.some(r => r.summary.includes("pm-1")), false);
  }
});

test("rehearsal screens evidence, compares only selected weights and leaves drafts untouched", () => {
  const before = structuredClone({ event, world });
  const preview = rehearseHistory(event, world, [0, 1, 3]);
  assert.deepEqual(preview.records.filter(r => r.id.startsWith("event:")).map(r => r.id), ["event:prior"]);
  assert.ok(preview.records.some(r => r.summary.includes("pm-1")));
  assert.equal(preview.conditions.matched, true);
  assert.deepEqual(preview.outcomes.map(o => o.share), [70.6, 29.4, 0, 0]);
  assert.deepEqual(rehearseHistory(event, world).outcomes.map(o => o.share), [0, 0, 0, 0]);
  assert.equal(rehearseHistory({ ...event, date: "" }, world), null);
  assert.deepEqual({ event, world }, before);
});

test("preview redistributes odds only among selected endings without editing the draft", () => {
  const entries = [60, 25, 15, 0].map(weight => Object.freeze({ weight }));
  const odds = selected => previewOutcomeShares(Object.freeze(entries), selected).map(row => row.share);
  assert.deepEqual(odds([]), [0, 0, 0, 0]);
  assert.deepEqual(odds([3]), [0, 0, 0, 0]);
  assert.deepEqual(odds([0, 1]), [70.6, 29.4, 0, 0]);
  assert.deepEqual(odds([2]), [0, 0, 100, 0]);
  assert.deepEqual(odds([0, 1, 2, 3]), [60, 25, 15, 0]);
});

test("conversion changes only the selected triggers in the original order and survives save and reload", () => {
  const ordinary = normalizeScriptedEvents(Array.from({ length: 60 }, (_, i) => ({
    ...event, id: "ordinary-" + i, trigger: { ...event.trigger, mode: "rules", percent: i },
  })));
  const draft = Object.freeze([...ordinary, event, { id: "unfinished", date: "", text: "" }]);
  const before = structuredClone(draft);
  const picked = ordinary.map((event, index) => ({ index, event })).filter(row => row.index % 2).reverse();
  const next = convertScriptedEventsToHistory(draft, picked);
  assert.deepEqual(draft, before);
  for (const [index, original] of draft.entries()) {
    if (index >= ordinary.length || !(index % 2)) assert.equal(next[index], original);
    else {
      assert.deepEqual(next[index], { ...original, trigger: { ...original.trigger, mode: "history" } });
      assert.equal(next[index].outcomes, original.outcomes);
    }
  }
  const changed = next.slice(0, ordinary.length);
  const features = patchScenarioFeatureDraft({}, "worldDirection", { enabled: true, scriptedEvents: changed });
  const restored = resolveFeatures(JSON.parse(JSON.stringify(normalizeFeatureSettings(features))), {}).worldDirection;
  assert.deepEqual(restored.scriptedEvents, changed);
  assert.equal(scriptedSaveIssue(changed, world), "");
});

test("old triggers keep their native defaults and thresholds, and conversion fails closed as a unit", () => {
  for (const trigger of [undefined, { mode: "always" }, { mode: "chance" }, { mode: "chance", percent: 0 },
    { mode: "conditional", operator: "at_least", minimum: 2, conditions: [
      { type: "polity_exists", polityId: "LVA" }, { type: "polity_exists", polityId: "EST" },
    ] }]) {
    const source = { ...event, trigger };
    const [saved] = normalizeScriptedEvents([source]);
    assert.deepEqual(historyTriggerFor(source), { ...saved.trigger, mode: "history" });
  }
  const standard = { ...event, trigger: { mode: "rules", percent: 33 } };
  const first = { event: standard, index: 0 };
  for (const blocked of [event, { trigger: { mode: "unknown" } }, { trigger: { mode: "conditional", conditions: [] } }]) {
    const draft = [standard, blocked];
    assert.equal(historyTriggerFor(blocked), null);
    assert.equal(convertScriptedEventsToHistory(draft, [first, { index: 1, event: blocked }]), draft);
  }
  const draft = [standard, { ...standard, id: "new" }];
  assert.equal(convertScriptedEventsToHistory(draft, [first, { index: 1, event: standard }]), draft);
  assert.equal(convertScriptedEventsToHistory(draft, [first, first]), draft);
  assert.equal(convertScriptedEventsToHistory(draft, []), draft);
});

test("conversion flags incomplete event and outcome vacancies without assuming the current officeholder", () => {
  const impactRows = [{ ...vacancy, expectedIncumbent: undefined }];
  const regular = { ...event, trigger: { mode: "rules" } };
  assert.equal(historyReviewPanel(event), "");
  for (const [panel, source] of [
    ["impacts", { ...regular, impactRows }],
    ["outcomes", { ...regular, outcomes: [{ ...regular.outcomes[0], impactRows }] }],
  ]) {
    const [converted] = convertScriptedEventsToHistory([source], [{ index: 0, event: source }]);
    assert.equal(historyReviewPanel(converted), panel);
    assert.match(scriptedSaveIssue([converted], world), /expected incumbent/);
    assert.equal(impactRows[0].expectedIncumbent, undefined);
  }
});

test("conversion requires history even when an any-condition group passes at 100%, and can exclude one ending", async () => {
  const [standard] = normalizeScriptedEvents([{
    id: "vote", date: event.date, text: "Parliament holds a vote.", trigger: {
      mode: "rules", operator: "any", percent: 100,
      conditions: [{ type: "polity_exists", polityId: "LVA" }, { type: "polity_exists", polityId: "EST" }],
    },
    outcomes: [{ id: "loss", weight: 99, text: "The cabinet falls." }, { id: "win", weight: 1, text: "The cabinet survives." }],
  }]);
  const converted = normalizeScriptedEvents(convertScriptedEventsToHistory([standard], [{ index: 0, event: standard }]));
  const decision = verdict => ({ verdict, refs: ["event:prior"] });
  const judge = result => async () => ({ vote: { ...decision(result),
    outcomes: { loss: decision("contradicted"), win: decision("justified") } } });
  const ordinary = await planHistoryEvents([standard], { world, judge: assert.fail, random: () => 0 });
  assert.equal(ordinary.eligible[0].selectedOutcomeId, "loss");
  const denied = await planHistoryEvents(converted, { world, judge: judge("contradicted"), random: assert.fail });
  assert.equal(denied.pendingState.vote.history.disposition, "contradicted");
  assert.equal(denied.eligible.length, 0);
  const supported = await planHistoryEvents(converted, { world, judge: judge("justified"), random: () => 0 });
  assert.equal(supported.eligible[0].selectedOutcomeId, "win");
  assert.deepEqual(supported.pendingState.vote.effectiveWeights, { win: 1 });
});

test("history blockers are searchable, scoped to their event or outcome and preserved through scenario saves", () => {
  const draft = { ...event, trigger: { ...event.trigger, blocker: "  Cabinet reconciles.  " },
    outcomes: event.outcomes.map((row, i) => ({ ...row, blocker: ["Justice appointed.", "  ", 42, "a".repeat(1200)][i] })) };
  const saved = normalizeFeatureSettings({ worldDirection: { enabled: true, scriptedEvents: [draft] } });
  const [copy] = resolveFeatures(JSON.parse(JSON.stringify(saved)), {}).worldDirection.scriptedEvents;
  assert.equal(copy.trigger.blocker, "Cabinet reconciles.");
  assert.equal(copy.outcomes[0].blocker, "Justice appointed.");
  assert.equal(copy.outcomes[1].blocker, undefined);
  assert.equal(copy.outcomes[2].blocker, undefined);
  assert.equal(copy.outcomes[3].blocker.length, 1000);
  assert.ok(matchesScriptedEvent(copy, "cabinet reconciles", new Map()));
  assert.ok(matchesScriptedEvent(copy, "justice appointed", new Map()));
  assert.deepEqual(normalizeScriptedEvents([copy]), [copy]);
  const [ordinary] = normalizeScriptedEvents([{ ...copy, trigger: { ...copy.trigger, mode: "rules" } }]);
  assert.equal(ordinary.trigger.blocker, undefined);
  assert.equal(ordinary.outcomes[0].blocker, undefined);
});
