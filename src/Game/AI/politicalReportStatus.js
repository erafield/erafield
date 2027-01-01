/*! erafield - public political reporting for the saved timeline. AGPL-3.0-or-later. */
import { compareGameDates, isCanonicalGameDate } from "../../runtime/gameDates.js";
import { publicDatedEvent } from "../../runtime/politicalEventPressure.js";
import { readPoliticalArticle } from "../../runtime/politicalNarrative.js";
import { isPublicPoliticalEvidence } from "../../runtime/politicalVisibility.js";
import { uiString } from "../../runtime/translator.js";
import { canonicalTurnEventRound, duplicateEventIds } from "../../runtime/eventIdentity.js";
import { projectElectionTimeline } from "./electionReports.js";
import { recoverPoliticalReport } from "./politicalReportRecovery.js";

// An event can acquire both a recovered official summary and a separate
// article. Retain the actual ledger object for map actions and callbacks.
// Symbols cannot be supplied by a provider or a serialized save.
const presentation = Symbol("political reading");
export const politicalCardDetails = card => card?.[presentation]?.article;
export const politicalCardSource = card => card?.[presentation]?.event ?? card;

export const visibleReportEntry = row => isPublicPoliticalEvidence(row) && !row.stale &&
  !["draft","proposed","rejected"].includes(String(row.status ?? "").trim().toLowerCase()) &&
  (row.visibleTo == null || Array.isArray(row.visibleTo) && row.visibleTo.length === 0);

// An answered order is not proof of enactment. Only the native closure
// marker can move a measure out of open work, never the article's language.
export function closedPoliticalOrder(row) {
  if (row?.kind !== "decision" || row.status !== "pending" || row.result?.orderOutcome !== "unverified" ||
      !visibleReportEntry(row) || !visibleReportEntry(row.result) ||
      !row.polityKey || typeof row.actionId !== "string" || !row.actionId ||
      row.id !== "decision:" + JSON.stringify([row.polityKey,row.actionId]) ||
      !isCanonicalGameDate(row.date) || !canonicalTurnEventRound({id:row.eventId,date:row.date})) return "";
  return row.reason === "contact-unverified" ? "contact-unverified" : "not-enacted";
}

export function politicalOrderLabel(status) {
  if (status === "contact-unverified") return uiString("Contact unconfirmed");
  if (status === "not-enacted") return uiString("Not enacted");
  return "";
}

export function politicalOrderExplanation(status) {
  if (status === "contact-unverified") return uiString("The order was answered. The report did not confirm that contact was made.");
  if (status === "not-enacted") return uiString("The order was answered. The proposed measure did not take effect.");
  return "";
}

function reportedOrder(event, outcomes) {
  const decisions = outcomes.filter(row=>row.kind === "decision");
  if (decisions.length !== 1 || event.source !== "ai" || event.scriptedBeat || event.politicalScriptId ||
      event.scriptedEventId || event.trigger || event.publicStatement) return "";
  const [row] = decisions;
  const actions = event.impacts?.actionIds;
  return row.eventId === event.id && row.date === event.date && Array.isArray(actions) &&
    actions.length === 1 && actions[0] === row.actionId ? closedPoliticalOrder(row) : "";
}

// A citation says what the article answered, not whether a measure took
// effect. An otherwise bare player report can still name an agreement or
// policy. Label its source without interpreting text or changing the queue.
export function isOrderReportOnly(event) {
  if (event?.source !== "ai" || event.kind !== "player" || event.playerRelated !== true ||
      !publicDatedEvent(event) || !visibleReportEntry(event) || !visibleReportEntry(event.impacts) ||
      event.politicalOutcomeIncomplete || event.politicalOutcomes?.length || event.politicalDevelopments?.length ||
      event.scriptedBeat || event.politicalScriptId || event.scriptedEventId || event.publicStatement ||
      event.trigger || event.outcomes?.length || event.orderClaimEvidence ||
      event.agency?.authority !== "player-order") return false;
  const ids = event.impacts.actionIds;
  return Array.isArray(ids) && ids.includes(event.agency.authorityRef) &&
    Object.entries(event.impacts).every(([key,value]) => key === "actionIds" ||
      (Array.isArray(value) ? !value.length : value == null));
}

// Don't look ahead for a result during staged reveal. A report, its source
// article and any order topic all require one unambiguous public event.
function projectReader(events, options = {}, withArticles = false) {
  if (!Array.isArray(events) || !events.some(event => event?.politicalOutcomeIncomplete)) return events;
  const {complete,focusId} = options;
  const ambiguous = new Set(duplicateEventIds(events));
  // A later official result may supersede a bare warning, but must never
  // consume the dispatch that accompanied it.
  const protectedIds = new Set(focusId ? [focusId] : []);
  const articles = new Map();
  for (const event of events) {
    if (!event?.politicalNarrative || ambiguous.has(String(event.id ?? "").trim())) continue;
    const story = readPoliticalArticle(event);
    if (story) {
      protectedIds.add(event.id);
      articles.set(event.id,story);
    }
  }
  const cards = complete ? projectElectionTimeline(events,{protectedIds}) : events;
  let copy;
  for (const [index,event] of cards.entries()) {
    if (event?.politicalOutcomeIncomplete !== true || !visibleReportEntry(event) ||
        ambiguous.has(String(event.id ?? "").trim()) || !publicDatedEvent(event) ||
        event.impacts && !visibleReportEntry(event.impacts)) continue;
    const outcomes = event.politicalOutcomes ?? [];
    if (!Array.isArray(outcomes) || !outcomes.every(row => visibleReportEntry(row) && visibleReportEntry(row.result))) continue;
    const report = recoverPoliticalReport(event);
    const official = report ? {...event,...report} : event;
    const story = withArticles && articles.get(event.id);
    const outcome = withArticles && reportedOrder(event,outcomes);
    const topic = withArticles && !story && ownOrderTopic(official,options);
    if (!report && !story && !topic && !outcome) continue;
    const card = {...official};
    delete card.quote;
    let article;
    if (story || topic || outcome) {
      // Preserve separately verified effects even when the original story
      // cannot serve as evidence of a political outcome.
      const context = story && !placeholder(official) && official.title !== story.title
        ? {title:official.title,description:official.description} : null;
      const fallback = outcome && !story && placeholder(official);
      article = {event,context,order:Boolean(topic),outcome,explain:outcome && !fallback};
      if (story) Object.assign(card,story);
      else if (fallback) {
        card.title = topic || (outcome === "contact-unverified" ? uiString("Request for contact") : uiString("Proposed government measure"));
        card.description = politicalOrderExplanation(outcome);
      } else if (topic) {
        card.title = topic;
        card.description = uiString("The outcome of this order is still unconfirmed.");
      }
    }
    Object.defineProperty(card,presentation,{value:{event,article}});
    copy ??= [...cards];
    copy[index] = card;
  }
  return copy || cards;
}

export const politicalReaderEvents = (events,options) => projectReader(events,options);
export const politicalReaderCards = (events,options) => projectReader(events,options,true);

function placeholder(event) {
  const polity = event.politicalOutcomes?.[0]?.polityKey || event.concerns?.[0] || uiString("Political World");
  return event.title === uiString("Political report from {{polity}}",{polity}) ||
    event.title === "Political report from " + polity;
}

// An older save may retain only the player's order. Show its topic in that
// seat's turn viewer, never as an event headline asserting it was carried out.
// The archive has no corresponding order ledger, so it gets no such fallback.
function ownOrderTopic(event, {viewer,plannedActions,round}) {
  if (!viewer || typeof viewer !== "string" || !Number.isSafeInteger(round) ||
      canonicalTurnEventRound(event) !== round || event.source !== "ai" ||
      event.kind !== "player" || event.playerRelated !== true || !publicDatedEvent(event) ||
      !visibleReportEntry(event) || !placeholder(event) ||
      !Array.isArray(event.concerns) || event.concerns.length !== 1 || event.concerns[0] !== viewer ||
      event.trigger || event.outcomes?.length || event.politicalNarrative || event.publicStatement ||
      event.scriptedBeat || event.politicalScriptId ||
      event.scriptedEventId || event.orderClaimEvidence || event.politicalDevelopments?.length ||
      !visibleReportEntry(event.impacts) || event.impacts.spyOps?.length ||
      event.impacts.createdChats?.length || event.impacts.reports?.length ||
      event.impacts.politicalActorOps?.length || !Array.isArray(plannedActions)) return "";
  const ids = event.impacts.actionIds;
  if (!Array.isArray(ids) || ids.length !== 1 || typeof ids[0] !== "string" || !ids[0]) return "";
  const rows = event.politicalOutcomes ?? [];
  if (!Array.isArray(rows) || !rows.every(row => visibleReportEntry(row) &&
      visibleReportEntry(row.result) && row.kind === "legacy" && row.status === "pending" &&
      row.eventId === event.id && row.polityKey === viewer && row.date === event.date &&
      row.result.op === "set-strategy")) return "";
  return orderTopic(plannedActions,ids[0],viewer);
}

function orderTopic(plannedActions,id,viewer) {
  const matches = plannedActions.filter(action => action?.id === id);
  const order = matches[0];
  if (matches.length !== 1 || order.kind !== "action" || order.status !== "planned" ||
      (order.ownerCode != null && order.ownerCode !== "" && order.ownerCode !== viewer) || !visibleReportEntry(order) ||
      order.unitRevert || typeof order.title !== "string" || order.title.length > 240 ||
      /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(order.title)) return "";
  const topic = order.title.trim();
  // normalizeActionEntry can synthesize a title from the command itself.
  // Never turn a raw command or its automatic preview into a headline.
  if ([order.rawInput,order.text].some(input => typeof input === "string" &&
      (topic === input.trim() || topic === input.trim().slice(0,61) + "..."))) return "";
  return topic;
}

// Refer only to a public report retained in its own dated turn. The report
// can outlive an order. An order title, unlike the event, is seat-specific.
export function pendingHistorySource(row,history,viewer,through) {
  if (!viewer || row?.status !== "pending" || !visibleReportEntry(row) || !visibleReportEntry(row.result) ||
      !isCanonicalGameDate(row.date) || !isCanonicalGameDate(through) || !Array.isArray(history)) return {};
  const decision = row.kind === "decision";
  if (decision && (viewer !== row.polityKey || !row.actionId || typeof row.actionId !== "string" ||
      row.id !== "decision:" + JSON.stringify([viewer,row.actionId]))) return {};
  const round = canonicalTurnEventRound({id:row.eventId,date:row.date});
  if (!round) return {};
  const matches = history.filter(turn => Array.isArray(turn?.eventIds) && turn.eventIds.includes(row.eventId));
  const turn = matches[0];
  if (matches.length !== 1 || turn.eventIds.filter(id=>id===row.eventId).length !== 1 ||
      turn.round !== round || turn.source !== "ai" || !visibleReportEntry(turn) ||
      !isCanonicalGameDate(turn.fromDate) || !isCanonicalGameDate(turn.toDate) ||
      compareGameDates(turn.fromDate,row.date)>0 || compareGameDates(row.date,turn.toDate)>0 ||
      compareGameDates(turn.toDate,through)>0) return {};
  const source = {reportId:row.eventId};
  if (decision && Array.isArray(turn.plannedActions)) {
    const topic = orderTopic(turn.plannedActions,row.actionId,viewer);
    if (topic) source.subject = topic;
  }
  return source;
}

// An older save can have two independent record ids for a single ballot.
// Resolve only the plain missing-count warning against a unique confirmed
// election from that same polity, date and canonical turn. Keep other issues.
export function politicalHistoryForDisplay(records) {
  const turn = row => canonicalTurnEventRound({id:row.eventId,date:row.date});
  const candidates = records.filter(row => row.kind==="election" && row.result?.id);
  if (!candidates.length) return records;
  return records.filter(row => {
    if (row.kind!=="legacy" || row.status!=="pending" || row.result?.op!=="election" ||
        row.reason!=="The election report has no corresponding certified outcome." ||
        Object.keys(row.result).length!==1 || row.actionId) return true;
    const round = turn(row);
    if (round==null) return true;
    const matches = candidates.filter(other => other.polityKey===row.polityKey && other.date===row.date);
    if (matches.length!==1) return true;
    const [match] = matches;
    return match.status!=="confirmed" || !match.result.simulated || match.result.outcome!=="held" ||
      match.result.scope!=="national" || match.eventId===row.eventId || turn(match)!==round;
  });
}
