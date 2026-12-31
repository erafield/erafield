/*! erafield - opt-in history decisions for scripted events. AGPL-3.0-or-later. */
import { compareGameDates, isGameDate } from "../../runtime/gameDates.js";
import { scriptedIncumbentMatches } from "../../runtime/scriptedPoliticalOutcomes.js";
import { compileImpactRows, isScriptedOfficeImpact, normalizeImpactRows } from "../../../server/scriptedImpacts.js";
import {
  evaluateScriptedEventConditions, eventWithSelectedOutcome, historyRecord, normalizeScriptedEventState,
  planScriptedEvents, referencedScriptedEventIds, requiresPlayerConsent, resolveScriptedPolityIdentity,
} from "./scriptedEventResolution.js";

const history = event => event.trigger?.mode === "history";
const list = value => Array.isArray(value) ? value : [];
const positive = event => list(event.outcomes).filter(branch => Number(branch.weight) > 0);
const polarity = receipt => [receipt?.outcome, receipt?.selectedOutcomeId];
const identity = (world, polity) => resolveScriptedPolityIdentity(world, polity);

// Never include a world snapshot, evidence text or criteria in a saved key.
const fingerprint = async value => {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
};

// A dependency sees only completed earlier waves. Resolve all cycles before
// spending a request or taking a draw, independent of author or network order.
const dependencyWaves = events => {
  const waves = [];
  const remaining = new Set(events.map(event => event.id));
  if (remaining.size !== events.length || events.some(event => !event.id || event.id in Object.prototype || !isGameDate(event.date))) {
    throw new Error("Scripted events need unique IDs and valid dates.");
  }
  for (const date of [...new Set(events.map(event => event.date))].sort(compareGameDates)) {
    const day = events.filter(event => event.date === date);
    while (day.some(event => remaining.has(event.id))) {
      const wave = day.filter(event => remaining.has(event.id)
        && !referencedScriptedEventIds(event).some(id => remaining.has(id)));
      if (!wave.length) throw new Error("Scripted events have a dependency cycle or reference a future event.");
      waves.push(wave);
      for (const event of wave) remaining.delete(event.id);
    }
  }
  return waves;
};

const incumbentsMatch = (entry, world) => normalizeImpactRows(entry.impactRows).every(row => {
  if (row.type !== "vacate_office") return true;
  if (!row.expectedIncumbent) throw new Error("A scripted vacancy needs an expected officeholder.");
  const polity = identity(world, row.polity);
  return polity && scriptedIncumbentMatches(world, polity, row.office, row.expectedIncumbent);
});

const candidateFor = (event, world, playerPolities, state) => {
  const trigger = event.trigger;
  if (list(trigger.conditions).length
    && !evaluateScriptedEventConditions(trigger, world, { playerPolities, scriptedEventState: state }).matched) {
    return { skip: "conditions" };
  }
  if (requiresPlayerConsent(event, world, event.date, playerPolities)) return { skip: "player-consent" };
  if (!incumbentsMatch(event, world)) return { skip: "incumbent" };
  if (!list(event.outcomes).length) return { candidate: event };
  const outcomes = positive(event).filter(branch => incumbentsMatch(branch, world)
    && !requiresPlayerConsent(branch, world, event.date, playerPolities));
  return outcomes.length ? { candidate: { ...event, outcomes } } : { skip: "no-outcomes" };
};

// Transport and evidence validation belong to the judge. Require a complete
// result here as well, so no missing branch ever becomes an implicit 'no'.
const checked = (candidate, answer) => {
  const valid = (value, blocker) => {
    if (!["justified", "contradicted", "insufficient"].includes(value?.verdict)) return false;
    const refs = value.blockerRefs;
    if (!blocker?.trim()) return refs === undefined;
    return Array.isArray(refs) && refs.length <= 3 && new Set(refs).size === refs.length
      && refs.every(ref => typeof ref === "string" && ref.trim() && ref.length <= 240);
  };
  if (!valid(answer, candidate.trigger.blocker)
    || positive(candidate).some(branch => !valid(answer.outcomes?.[branch.id], branch.blocker))) {
    throw new Error("Incomplete scripted history decision.");
  }
  return historyRecord(answer);
};

const negative = (event, key, disposition, verdict = {}) => ({
  mode: "history", outcome: "skipped", date: event.date, percent: event.trigger.percent ?? 100,
  history: { ...verdict, key, disposition },
});

const decide = (candidate, verdict, key, options) => {
  if (verdict.blockerRefs?.length) return negative(candidate, key, "blocked", verdict);
  if (verdict.verdict !== "justified") return negative(candidate, key, verdict.verdict, verdict);
  const outcomes = positive(candidate).filter(branch => {
    const decision = verdict.outcomes[branch.id];
    return decision.verdict === "justified" && !decision.blockerRefs?.length;
  });
  if (list(candidate.outcomes).length && !outcomes.length) return negative(candidate, key, "no-outcomes", verdict);
  // All eligibility predicates have already run. Use the existing native
  // percentage and weighted picker without changing any authored definitions.
  const beat = { ...candidate, trigger: { mode: "rules", percent: candidate.trigger.percent }, outcomes };
  const receipt = planScriptedEvents([beat], { world: options.world, playerPolities: options.playerPolities, random: options.random }).pendingState[beat.id];
  return { ...receipt, mode: "history", history: { ...verdict, key, disposition: receipt.outcome === "fired" ? "fired" : "chance" },
    ...(outcomes.length ? { effectiveWeights: Object.fromEntries(outcomes.map(row => [row.id, row.weight])) } : {}) };
};

const nativeSkip = receipt => {
  const { selectedOutcomeId, ...rest } = receipt;
  return { ...rest, outcome: "skipped", nativeSkipped: true,
    ...(receipt.history ? { history: { ...receipt.history, disposition: "native-skip" } } : {}) };
};

const ensureCompatible = (eligible, world) => {
  const writes = new Map();
  for (const event of eligible) {
    const claim = key => {
      const id = JSON.stringify([event.date, ...key]);
      const prior = writes.get(id);
      if (prior && (history(event) || history(prior))) {
        throw new Error("Conflicting scripted outcomes target the same office or territory on " + event.date + ".");
      }
      writes.set(id, event);
    };
    const branch = list(event.outcomes).find(row => row.id === event.selectedOutcomeId);
    for (const part of [event, branch].filter(Boolean)) {
      const rows = normalizeImpactRows(part.impactRows);
      for (const row of rows) {
        if (isScriptedOfficeImpact(row.type) || row.type === "leader") {
          const polity = identity(world, row.polity) || row.polity;
          for (const office of row.office ? [row.office] : ["headOfState", "headOfGovernment"]) claim(["office", polity, office]);
        }
      }
      const impacts = rows.length ? compileImpactRows(rows) : part.impacts;
      for (const row of [...list(impacts?.regionTransfers), ...list(impacts?.regionControlOps)]) {
        claim(["region", row.regionId]);
      }
    }
  }
};

// A checksum detects damaged held-turn records. Validation of live effects
// still runs on replay. A cached receipt is never an authority to mutate.
export const historyPendingValid = async entry => {
  if (!entry || !["fired", "skipped"].includes(entry.outcome) || !entry.historyPlanKey) return false;
  const { historyChecksum, ...data } = entry;
  return historyChecksum === await fingerprint(data);
};

const batchesOf = pending => {
  const batches = [];
  let size = 0;
  for (const item of pending) {
    const count = 1 + positive(item.candidate).length;
    if (!size || size + count > 48) {
      batches.push([]);
      size = 0;
    }
    batches.at(-1).push(item);
    size += count;
  }
  return batches;
};

export const planHistoryEvents = async (input, options = {}) => {
  const { world = {}, playerPolities = null, pendingState = {}, resolvedState = {},
    judge, validate, onPending, scope = "", random = Math.random } = options;
  if (!input.some(history)) return planScriptedEvents(input, options);
  const resolved = normalizeScriptedEventState(resolvedState);
  const events = input.filter(event => !Object.hasOwn(resolved, event.id));
  const waves = dependencyWaves(events);
  const planKey = await fingerprint(["history-v1", scope, playerPolities, events]);
  const pending = {};
  const ordered = [];
  const save = async (event, key, receipt) => {
    const data = { ...receipt, historyPlanKey: key };
    delete data.historyChecksum;
    pending[event.id] = { ...data, historyChecksum: await fingerprint(data) };
  };
  const eligible = () => ordered.filter(event => pending[event.id]?.outcome === "fired")
    .map(event => eventWithSelectedOutcome(event, pending[event.id]));

  for (const wave of waves) {
    const state = { ...resolved, ...pending };
    const missing = [];
    ordered.push(...wave);
    for (const event of wave) {
      const refs = referencedScriptedEventIds(event).map(id => polarity(state[id]));
      const gate = history(event) ? candidateFor(event, world, playerPolities, state) : {};
      // The evidence request never exposes same-day drafts. A changed
      // prerequisite that leaves the gate open cannot buy a second draw.
      const key = await fingerprint([planKey, event.id, history(event) ? gate.skip : refs,
        positive(gate.candidate || {}).map(row => row.id)]);
      const cached = pendingState[event.id];
      if (cached?.historyPlanKey === key && await historyPendingValid(cached)) {
        pending[event.id] = cached;
      } else if (!history(event)) {
        const plan = planScriptedEvents([event], { world, playerPolities, resolvedState: resolved, pendingState: pending, random });
        await save(event, key, plan.pendingState[event.id]);
      } else if (gate.skip) {
        await save(event, key, negative(event, key, gate.skip));
      } else {
        missing.push({ candidate: gate.candidate, key });
      }
    }
    if (missing.length && Object.keys(pending).length) await onPending?.({ ...pending });
    const queue = batchesOf(missing);
    while (queue.length) {
      const batch = queue.shift();
      let answers;
      try {
        answers = await judge(batch.map(item => item.candidate));
      } catch (error) {
        // Only a local, pre-transport size refusal may subdivide a batch.
        // Never reinterpret a provider failure as permission to try again.
        if (error?.code !== "SCRIPTED_HISTORY_BATCH_LIMIT" || batch.length < 2) throw error;
        const split = Math.ceil(batch.length / 2);
        queue.unshift(batch.slice(0, split), batch.slice(split));
        continue;
      }
      const verdicts = batch.map(({ candidate }) => checked(candidate, answers?.[candidate.id]));
      for (const [index, { candidate, key }] of batch.entries()) {
        await save(candidate, key, decide(candidate, verdicts[index], key, { world, playerPolities, random }));
      }
      await onPending?.({ ...pending });
    }
    const selected = eligible();
    ensureCompatible(selected, world);
    // Never let an unvalidated branch unlock another dependency wave.
    if (validate && selected.length) {
      const { skippedBeats } = await validate(selected);
      for (const { beat } of skippedBeats) {
        const entry = pending[beat.id];
        if (!wave.some(event => event.id === beat.id)) throw new Error("An earlier scripted prerequisite changed during validation.");
        await save(beat, entry.historyPlanKey, nativeSkip(entry));
      }
    }
    await onPending?.({ ...pending });
  }
  return {
    eligible: eligible(),
    resolutions: ordered.map(event => ({ ...pending[event.id], event })),
    pendingState: pending,
  };
};

export const replanHistoryEvents = async (events, plan, skipped, options = {}) => {
  if (!skipped.length) return plan;
  const pendingState = { ...plan.pendingState };
  for (const { beat } of skipped) {
    if (!pendingState[beat.id]) throw new Error("Unknown skipped scripted event.");
    const receipt = nativeSkip(pendingState[beat.id]);
    delete receipt.historyChecksum;
    pendingState[beat.id] = { ...receipt, historyChecksum: await fingerprint(receipt) };
  }
  return planHistoryEvents(events, { ...options, pendingState });
};
