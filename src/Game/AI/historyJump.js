/*! erafield - historical jump boundaries. AGPL-3.0-or-later (see LICENSE). */
// Opt-in historical decisions share the normal turn. A boundary ends the
// previous segment on the evening before the saved decision day.
import { addGameDays, compareGameDates, diffGameDays, isGameDate } from "../../runtime/gameDates.js";
import { jumpDayStep, jumpTargetDate } from "../../runtime/jumpDates.js";
import { firstSkipIncludesScriptedOrigin, scriptedBeatsInSpan } from "./worldDirection.js";
import { SEGMENTED_JUMP_MIN_DAYS, planJumpSegments, buildSegmentBriefing } from "./jumpSegments.js";
import { remapHistoryRefs } from "./scriptedHistoryEvidence.js";

const list = value => Array.isArray(value) ? value : [];
export const isHistoryEvent = event => event?.trigger?.mode === "history";
// One upfront bound on the number of additional generation requests. More
// dependent groups require a deliberate Retry if the reserved checks run out.
export const MAX_HISTORY_DAYS = 8;
export function planHistoryJump({ game, direction, mode = "jump", days, segmented = false, original, shared = false }) {
  const originDate = game?.gameDate;
  const step = jumpDayStep(days);
  const spans = original || (segmented && mode !== "auto" && step >= SEGMENTED_JUMP_MIN_DAYS
    ? planJumpSegments(step) : [step]);
  const unchanged = { spans, checks: 0, extra: 0, dates: [], active: false };
  if (!game || !direction || direction.enabled === false) return unchanged;
  const triggers = list(direction.scriptedEvents).filter(event => isHistoryEvent(event)
    && !Object.hasOwn(game?.scriptedEventState || {}, event.id));
  if (!triggers.length) return unchanged;
  const scheduled = scriptedBeatsInSpan(triggers, {
    originDate, targetDate: jumpTargetDate(originDate, days), schedule: game.scriptedEventDates,
    includeOrigin: firstSkipIncludesScriptedOrigin({ game, originDate, segmentIndex: 0 }),
  });
  if (!scheduled.length) return unchanged;
  const dates = [...new Set(scheduled.map(row => row.date))];
  const boundaries = new Set();
  let end = 0;
  for (const span of spans) boundaries.add(end += span);
  for (const date of dates) {
    const through = diffGameDays(originDate, date) - 1;
    if (through > 0) boundaries.add(through);
    // If both opening dates have a decision, the first period has real
    // start-day work. Never synthesize a day before campaign creation.
    if (through === 0 && dates.includes(originDate)) boundaries.add(0);
  }
  let prior = 0;
  const pieces = [...boundaries].sort((a,b) => a - b).map(until => {
    const span = until - prior;
    prior = until;
    return span;
  });
  const checks = Math.min(MAX_HISTORY_DAYS, scheduled.length);
  return { active: true, dates, spans: pieces, checks, extra: pieces.length - spans.length,
    shared, tooMany: dates.length > MAX_HISTORY_DAYS };
}

export function historyCostLabel(plan) {
  if (!plan?.active) return "";
  if (plan.shared) return "Campaign history checks require a single-player game.";
  if (plan.tooMany) return "Too many history checks. Choose a shorter jump.";
  return "Campaign history · up to " + (plan.extra + plan.checks) + " extra AI requests";
}

export function historyAutoInstruction({ origin, through, final, previous }) {
  const briefing = buildSegmentBriefing(previous);
  return [
    origin === through ? "Resolve only the opening day " + origin + " with stopDate " + through + "."
      : "Simulate an auto-jump after " + origin + " through " + through + " at the latest.",
    "Stop at the first event requiring the player's attention. Make that event last and notable.",
    final ? "" : "If there is no such event, return stopDate " + through + " with no notable final event. Do not invent a reason to stop.",
    "Do not move any event outside this window. This is a continuous round. No new player orders were possible during it.",
    briefing && "Earlier in this round (do not repeat):\n" + briefing,
  ].filter(Boolean).join("\n");
}

export function autoReachedStop(payload, target) {
  const stop = payload.stopDate;
  return compareGameDates(stop, target) < 0 ||
    list(payload.events).some(row => row.notable === true && compareGameDates(row.date, stop) === 0);
}

// A date outside a historical window must never be salvaged by moving it
// backwards into the evidence pool. The previous calendar day is sealed.
export function checkHistoryWindow({ origin, target, payload, mode, firstDay = false }) {
  const stop = payload?.stopDate;
  if (![origin, target, stop].every(day => isGameDate(day)) || (mode === "auto" && origin !== target
    ? compareGameDates(stop, origin) <= 0 || compareGameDates(stop, target) > 0
    : compareGameDates(stop, target) !== 0)) throw new Error("The time jump missed its history boundary.");
  const min = (firstDay || origin === target) ? origin : addGameDays(origin, 1);
  if (list(payload.events).some(event => !isGameDate(event?.date) || compareGameDates(event.date, min) < 0
    || compareGameDates(event.date, stop) > 0)) throw new Error("An event crossed a closed history boundary.");
}

// Settlement is after curation and native binding. Only remap this round's
// receipts. A previous round can cite an old event which has since been folded.
export function confirmHistoryReceipts({ state, base, before, after, idMap, campaignId, bindings }) {
  if (!bindings) return state;
  const next = { ...state };
  const events = new Map(after.map(row => [row.id, row]));
  for (const binding of bindings) {
    if (state[binding.id]?.outcome !== "fired" || !state[binding.id].history)
      throw new Error("Missing history decision for a scripted event.");
  }
  for (const [id, entry] of Object.entries(state)) {
    if (!entry.history || Object.hasOwn(base || {}, id)) continue;
    const context = { before, after, idMap, date: entry.date, campaignId };
    const convert = decision => ({
      ...decision,
      ...(decision?.refs?.length ? { refs: remapHistoryRefs(decision.refs, context) } : {}),
      ...(decision?.blockerRefs?.length ? { blockerRefs: remapHistoryRefs(decision.blockerRefs, context) } : {}),
    });
    const history = convert(entry.history);
    const outcomes = history.outcomes && Object.fromEntries(Object.entries(history.outcomes)
      .map(([key, decision]) => [key, convert(decision)]));
    if (entry.outcome === "fired") {
      const match = bindings.find(row => row.id === id);
      const event = events.get(idMap.size ? idMap.get(match?.eventId) : match?.eventId);
      if (!event || event.date !== entry.date || bindings.filter(row => row.id === id).length !== 1)
        throw new Error("A history-checked event was lost during timeline review.");
    }
    next[id] = { ...entry, history: outcomes ? { ...history, outcomes } : history };
  }
  return next;
}
