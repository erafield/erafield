/*! erafield - scripted history evidence. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { planHistoryEvents } from "./scriptedHistoryPlan.js";
import { commitScriptedEventPlan, normalizeScriptedEventState } from "./scriptedEventResolution.js";
import { historyEvidencePreview, judgeHistoryEvents, remapHistoryRefs } from "./scriptedHistoryEvidence.js";
import { normalizeEvents } from "../../runtime/gameState.js";
import { historyScope } from "./historyRecovery.js";
import { allocateCanonicalTurnEventIds } from "../../runtime/eventIdentity.js";

const date = "1936-09-15";
const incursion = { id: "incursion", date: "1936-09-05", title: "Incursion", description: "Guards crossed the river." };
const withdrawal = { id: "segment-2-event-1", date: "1936-09-12", title: "Coalition exits", description: "The coalition left over the crossing." };
const crisis = {
  id: "crisis", date, title: "Resignation", text: "The premier suffers a confidence crisis.",
  trigger: { mode: "history", criteria: "Did the incursion cause the coalition to leave?" },
  outcomes: [
    { id: "vacate", weight: 20, text: "Premier resigns", criteria: "Premier remains in office",
      impactRows: [{ type: "vacate_office", polity: "FRA", office: "headOfGovernment", expectedIncumbent: "p1" }] },
    { id: "survive", weight: 80, text: "Premier wins vote" },
    { id: "unused", weight: 0, text: "Do not send this" },
  ],
};
const world = {
  ownerCodes: ["FRA"],
  politicalActors: { byPolity: { FRA: { government: { headOfGovernment: { name: "Rene", id: "p1", secrets: "PRIVATE" } } } } },
};
const context = { world, date, events: [incursion, withdrawal], campaignId: "run" };
const ok = { verdict: "justified", refs: ["event:incursion", "event:segment-2-event-1"], reason: "Withdrawal cites the crossing." };
const reply = () => ({ decisions: [{ ...ok, eventId: "crisis", outcomes: [
  { outcomeId: "survive", verdict: "insufficient", refs: [], reason: "No evidence of support." },
  { outcomeId: "vacate", ...ok, refs: ["office:France:headOfGovernment"] },
] }] });
const judge = ask => judgeHistoryEvents([crisis], { ...context, ask });

test("one request covers full episode, causal criteria, effects and eligible branches only", async () => {
  let calls = 0;
  const result = await judge(async ({ prompt, tool }) => {
    calls++;
    assert.equal(tool.name, "submit_history_verdicts");
    assert.equal(tool.schema.additionalProperties, false);
    const { cases, records } = JSON.parse(prompt.split("\n").at(-1));
    assert.equal(cases[0].criteria, crisis.trigger.criteria);
    assert.equal(cases[0].outcomes[0].criteria, crisis.outcomes[0].criteria);
    assert.equal(cases[0].outcomes[0].impactRows[0].expectedIncumbent, "p1");
    assert.equal(records.find(record => record.id === "office:France:headOfGovernment").summary, "Rene (p1)");
    assert.doesNotMatch(prompt, /PRIVATE|Do not send this|weight/);
    return reply();
  });
  assert.equal(calls, 1);
  assert.equal(result.crisis.outcomes.survive.verdict, "insufficient");
  assert.deepEqual(result.crisis.refs, ok.refs);
});

test("preview and judge share campaign, audience and strict opening-day cutoff", async () => {
  const hidden = [{ audience: ["FRA"] }, { audience: "invalid" }, { classified: true }, { hidden: true },
    { visibility: "private" }, { secret: true }, { private: true }, { source: "espionage" }, { kind: "espionage" },
    { date }, { date: "1936-09-16" }, { date: "1936-02-31" }, { campaignId: "other" }];
  const events = [{ ...incursion, audience: [], impacts: { secret: "PRIVATE" } }, withdrawal,
    ...hidden.map((flags, id) => ({ ...incursion, id: "x" + id, title: "PRIVATE", ...flags }))];
  const preview = historyEvidencePreview(crisis, { ...context, events });
  assert.equal(preview.records.length, 3);
  await judgeHistoryEvents([crisis], { ...context, events, ask: async ({ prompt }) => {
    assert.doesNotMatch(prompt, /PRIVATE/);
    assert.deepEqual(JSON.parse(prompt.split("\n").at(-1)).records, preview.records);
    return reply();
  } });
});

test("calendar handles ancient history and retrieval favors a relevant older record", () => {
  const events = Array.from({ length: 40 }, (_, i) => ({ id: "noise" + i, title: "Sport", date: "-0002-10-10" }));
  events.push({ ...incursion, date: "-0003-09-05" }, { ...withdrawal, date: "0001-01-01" });
  const result = historyEvidencePreview(crisis, { events, date: "-0001-01-01" });
  assert.equal(result.records.length, 20);
  assert.equal(result.records[0].id, "event:incursion");
  assert.ok(result.warnings.length);
});

test("malformed, incomplete, duplicate, uncited or operational replies hold without retry", async () => {
  for (const change of [
    row => { row.verdict = "pending"; }, row => { row.reason = ""; }, row => { row.operation = "vacate"; },
    row => { row.eventId = "other"; }, row => { row.refs = ["event:invented"]; }, row => { row.refs = []; },
    row => { row.refs = ["event:incursion", "event:incursion"]; }, row => { row.outcomes.pop(); },
    row => { row.outcomes[0].outcomeId = "vacate"; }, row => { row.outcomes[0].outcomeId = "unused"; },
    row => { row.outcomes[0].verdict = "contradicted"; }, row => { row.outcomes[1].refs = ["other"]; },
  ]) {
    let calls = 0;
    await assert.rejects(judge(async () => {
      calls++;
      const data = reply();
      change(data.decisions[0]);
      return data;
    }), /pending/);
    assert.equal(calls, 1);
  }
  await assert.rejects(judge(async () => { throw new Error("timeout"); }), /timeout/);
});

test("a second case cannot cite a targeted office only supplied to the first", async () => {
  const other = { ...crisis, id: "other", outcomes: [] };
  await assert.rejects(judgeHistoryEvents([crisis, other], { ...context, ask: async () => {
    const data = reply();
    data.decisions.unshift({ ...ok, eventId: "other", refs: ["office:France:headOfGovernment"], outcomes: [] });
    return data;
  } }), /citation/);
});

test("missing inputs and excessive requests hold before transport, preview flags oversized authored story", async () => {
  let calls = 0;
  const ask = async () => { calls++; };
  for (const bad of [{ date: "" }, { events: null }, { game: { campaignId: "other" } }, { world: null }]) {
    await assert.rejects(judgeHistoryEvents([crisis], { ...context, ...bad, ask }), /pending/);
  }
  const big = { ...crisis, outcomes: Array.from({ length: 24 }, (_, i) => ({ id: "ending" + i, text: "x".repeat(4000) })) };
  assert.match(historyEvidencePreview(big, context).warnings.join(" "), /48,000/);
  await assert.rejects(judgeHistoryEvents([big], { ...context, ask }), /48,000/);
  await assert.rejects(judgeHistoryEvents([big, { ...big, id: "b" }], { ...context, ask }), /48 decisions/);
  assert.deepEqual(await judgeHistoryEvents([], { ask }), {});
  assert.equal(calls, 0);
});

test("settlement preserves opening facts, maps surviving IDs and holds on changed, scoped or lost evidence", () => {
  const { events, idMap } = allocateCanonicalTurnEventIds({ existingEvents: [incursion], newEvents: [withdrawal], round: 7 });
  const refs = [...ok.refs, "office:France:headOfGovernment"];
  const remap = (rows, before = context.events) => remapHistoryRefs(refs, { before, after: [incursion, ...rows], date, idMap });
  assert.deepEqual(remap(events), ["event:incursion", "event:" + events[0].id, refs[2]]);
  for (const change of [{ title: "Different" }, { description: "Budget dispute" }, { audience: ["FRA"] }, { date }]) {
    assert.throws(() => remap([{ ...events[0], ...change }]), /retained/);
  }
  assert.throws(() => remap([]), /retained/);
  assert.throws(() => remap(events, [...context.events, withdrawal]), /retained/);
});

test("folded records remain citable, summaries, hidden actors and authored drafts do not", async () => {
  const snapshot = {
    ...world, consolidatedHistory: [{ eventIds: [incursion.id], summary: "PRIVATE" }],
    historyDocument: "PRIVATE", prehistory: { events: [{ ...withdrawal, id: "scenario-only", title: "PRIVATE" }] },
    politicalActors: { byPolity: { FRA: { ...world.politicalActors.byPolity.FRA, audience: ["FRA"] } } },
  };
  const events = [incursion, withdrawal, { ...crisis, date: incursion.date, title: "PRIVATE" },
    { ...incursion, id: "draft", draft: true, title: "PRIVATE" }, { ...incursion, id: "rejected", accepted: false }];
  const input = { ...context, world: snapshot, events };
  const { records } = historyEvidencePreview(crisis, input);
  assert.deepEqual(records.map(row => row.id).sort(), [...ok.refs].sort());
  await assert.rejects(judgeHistoryEvents([crisis], { ...input, ask: async ({ prompt }) => {
    assert.doesNotMatch(prompt, /PRIVATE|Rene/);
    return reply(); // includes the real but restricted office
  } }), /citation/);
});

test("relevant evidence can contradict a premise, misleading same-campaign IDs outside the excerpt cannot be cited", async () => {
  const noise = { ...incursion, id: "unrelated", date: "1935-01-01", title: "School", description: "Classes began." };
  const dispute = { ...withdrawal, description: "The coalition left over the budget, explicitly denying any link to the incursion." };
  const events = [noise, incursion, dispute, ...Array.from({ length: 20 }, (_, i) => ({
    ...incursion, title: "Market", description: "Markets rose.", id: "m" + i,
  }))];
  const check = refs => judgeHistoryEvents([crisis], { ...context, events, ask: async ({ prompt }) => {
    assert.match(prompt, /explicitly denying/);
    assert.doesNotMatch(prompt, /Classes began/);
    const data = reply();
    Object.assign(data.decisions[0], { verdict: "contradicted", refs, reason: "The partner denied the causal link." });
    return data;
  } });
  await assert.rejects(check(["event:unrelated"]), /citation/);
  assert.equal((await check(["event:segment-2-event-1"])).crisis.verdict, "contradicted");
});

test("excerpt limits are explicit and a missing narrative supplies no evidence", () => {
  const events = [{ ...incursion, description: "x".repeat(900) + "OMITTED" },
    { ...withdrawal, description: "" }, { id: "empty", date: incursion.date }];
  const { records, warnings } = historyEvidencePreview(crisis, { events, date });
  assert.equal(records.length, 2);
  assert.equal(records.find(row => row.truncated).summary.length, 800);
  assert.match(warnings.join(" "), /shortened/);
  assert.match(warnings.join(" "), /only a title/);
});

test("oversized independent groups request subdivision before any transport", async () => {
  const row = { ...crisis, outcomes: Array.from({ length: 8 }, (_, i) => ({ id: "b" + i, text: "x".repeat(4000) })) };
  let calls = 0;
  await assert.rejects(judgeHistoryEvents([row, { ...row, id: "other" }], { ...context, ask: async () => { calls++; } }),
    { code: "SCRIPTED_HISTORY_BATCH_LIMIT" });
  assert.equal(calls, 0);
});

test("raw privacy and provenance cannot be normalized away on load, save or settlement", async () => {
  const hidden = [
    { audience: ["FRA"] }, { audience: [null, ""] }, { audience: "invalid" }, { visibility: "restricted" },
    { hidden: true }, { secret: true }, { classified: true }, { private: true }, { public: false },
    { kind: "espionage" }, { source: "espionage" }, { status: "Proposed" }, { status: "rejected" },
    { draft: true }, { accepted: false }, { trigger: { mode: "history" } }, { outcomes: [] },
    { campaignId: "foreign" }, { campaignId: { malformed: true } }, { campaignId: " run " },
    { campaignId: "" }, { campaignId: "x".repeat(241) },
  ].map((flags, index) => ({ ...incursion, title: "PRIVATE", id: "sensitive-" + index, ...flags }));
  const events = normalizeEvents(JSON.parse(JSON.stringify(normalizeEvents([
    ...hidden, { ...incursion, campaignId: "run" }, withdrawal,
  ]))));
  const { records } = historyEvidencePreview(crisis, { ...context, events });
  assert.deepEqual(records.filter(row => row.id.startsWith("event:")).map(row => row.id).sort(), [...ok.refs].sort());
  assert.equal(events.at(-2).campaignId, "run");
  await judgeHistoryEvents([crisis], { ...context, events, ask: async ({ prompt }) => {
    assert.doesNotMatch(prompt, /PRIVATE|foreign|sensitive-/);
    return reply();
  } });
  const marked = normalizeEvents([{ ...incursion, private: true }]);
  assert.equal(marked[0].historyEvidenceExcluded, true);
  assert.throws(() => remapHistoryRefs(["event:incursion"], { before: [incursion], after: marked, date }), /retained/);
  const scope = rows => historyScope({ ...context, events: rows, game: { round: 1 } });
  assert.notEqual(await scope(normalizeEvents([incursion])), await scope(marked));
});

test("ordinary public and unassigned generated events retain their legacy shape", () => {
  const [ordinary, generated] = normalizeEvents([incursion, { ...withdrawal, id: undefined, source: "ai" }]);
  for (const row of [ordinary, generated]) {
    assert.ok(row.id);
    assert.ok(!Object.hasOwn(row, "historyEvidenceExcluded"));
    assert.ok(!Object.hasOwn(row, "campaignId"));
  }
  assert.equal(historyEvidencePreview(crisis, { date, events: [ordinary, generated] }).records.length, 2);
  const invalid = { ...incursion, id: "bad" + String.fromCharCode(10) + "identity" };
  assert.deepEqual(historyEvidencePreview(crisis, { date, events: [invalid] }).records, []);
});

const reversal = { id: "accord", title: "Reconciliation", description: "Diplomatic relations were restored.", date: "1936-09-10" };
const stop = { ref: "event:accord", quote: reversal.description };
const conditional = {
  ...crisis, trigger: { ...crisis.trigger, blocker: reversal.description },
  outcomes: [{ id: "press", text: "Press ahead.", weight: 99, blocker: incursion.description },
    { id: "retreat", text: "Retreat.", weight: 1 }],
};
const assessment = (episode = [], branch = []) => ({ decisions: [{
  ...ok, eventId: crisis.id, blockerEvidence: episode, outcomes: [
    { ...ok, outcomeId: "retreat", blockerEvidence: [] },
    { ...ok, outcomeId: "press", blockerEvidence: branch },
  ],
}] });
const evaluate = (ask, events = [...context.events, reversal]) => judgeHistoryEvents([conditional], { ...context, events, ask });

test("only explicit evidence blocks an event and the receipt saves references without model prose or quotes", async () => {
  const plan = await planHistoryEvents([conditional], { world, random: assert.fail, judge: () => evaluate(({ prompt, tool }) => {
    const { cases } = JSON.parse(prompt.split("\n").at(-1));
    assert.equal(cases[0].blocker, reversal.description);
    assert.equal(cases[0].outcomes[0].blocker, incursion.description);
    assert.ok(tool.schema.properties.decisions.items.required.includes("blockerEvidence"));
    return assessment([stop]);
  }) });
  assert.equal(plan.eligible.length, 0);
  assert.equal(plan.pendingState.crisis.history.disposition, "blocked");
  const receipt = normalizeScriptedEventState(commitScriptedEventPlan({}, plan, { throughDate: date }).state).crisis;
  assert.deepEqual(receipt.history.blockerRefs, [stop.ref]);
  assert.equal(receipt.outcome, "skipped");
  assert.doesNotMatch(JSON.stringify(receipt), /Diplomatic relations|Withdrawal cites|blockerEvidence/);
  const retry = await planHistoryEvents([conditional], { world, pendingState: plan.pendingState, random: assert.fail, judge: assert.fail });
  assert.deepEqual(retry.pendingState, plan.pendingState);
});

test("lack of proof never vetoes the event, and a proven ending blocker removes only its own weight", async () => {
  for (const blocked of [false, true]) {
    const proof = blocked ? [{ ref: "event:incursion", quote: incursion.description }] : [];
    const plan = await planHistoryEvents([conditional], { world, random: () => 0,
      judge: () => evaluate(() => assessment([], proof), context.events) });
    assert.equal(plan.eligible[0].selectedOutcomeId, blocked ? "retreat" : "press");
    assert.deepEqual(plan.pendingState.crisis.effectiveWeights, blocked ? { retreat: 1 } : { press: 99, retreat: 1 });
    assert.deepEqual(plan.pendingState.crisis.history.outcomes.press.blockerRefs, blocked ? ["event:incursion"] : []);
  }
});

test("invalid or omitted blocker assessments hold the check instead of silently vetoing or approving", async () => {
  for (const evidence of [null, true, [stop, stop], [{ ...stop, ref: "event:not-supplied" }],
    [{ ...stop, quote: "Not what the campaign said." }], [{ ...stop, quote: "the" }], [{ ...stop, extra: "field" }]]) {
    await assert.rejects(evaluate(() => assessment(evidence)), /Scripted history check pending/);
  }
  const bad = assessment();
  bad.decisions[0].outcomes[0].blockerEvidence = [stop];
  await assert.rejects(evaluate(() => bad), /invalid blocker/);
  await assert.rejects(evaluate(() => assessment([stop]), [...context.events, { ...reversal, private: true }]), /invalid blocker/);
  await assert.rejects(evaluate(() => assessment([stop]), [...context.events, { ...reversal, date }]), /invalid blocker/);
  delete bad.decisions[0].blockerEvidence;
  await assert.rejects(evaluate(() => bad), /unexpected verdict fields/);
  await assert.rejects(planHistoryEvents([conditional], { world, random: assert.fail,
    judge: () => ({ crisis: { ...ok, outcomes: { press: ok, retreat: ok } } }) }), /Incomplete/);
});

test("rehearsal and live selection both retain a distinct blocker amid many positive matches", async () => {
  const events = [reversal, ...Array.from({ length: 28 }, (_, i) =>
    ({ ...withdrawal, id: "report" + i, description: crisis.text + " " + crisis.trigger.criteria }))];
  const preview = historyEvidencePreview(conditional, { ...context, events });
  assert.equal(preview.records.length, 20);
  assert.ok(preview.records.some(record => record.id === stop.ref));
  await evaluate(({ prompt }) => {
    const { records } = JSON.parse(prompt.split("\n").at(-1));
    assert.deepEqual(records, preview.records);
    const response = assessment([stop]);
    for (const node of [response.decisions[0], ...response.decisions[0].outcomes]) node.refs = [records[0].id];
    return response;
  }, events);
});
