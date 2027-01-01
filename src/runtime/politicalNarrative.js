/*! erafield - reader-only accounts of unresolved political news. AGPL-3.0-or-later. */
import { normalizeEventQuote } from "./eventQuote.js";
import { MISSING_OFFICE_ACT } from "./politicalTransitions.js";
import { publicDatedEvent } from "./politicalEventPressure.js";
import { isPublicPoliticalEvidence } from "./politicalVisibility.js";

const publicRow = row => isPublicPoliticalEvidence(row) && !row.stale &&
  !["draft","proposed","rejected"].includes(String(row.status || "").trim().toLowerCase()) &&
  (row.visibleTo == null || Array.isArray(row.visibleTo) && row.visibleTo.length === 0);
const prose = (value, limit) => typeof value === "string" && value.length <= limit &&
  value.trim().length > 0 && !/[^\t\n\r\P{Cc}]/u.test(value);

const reactionOps = new Set(["set-strategy","set-party-support","set-traits"]);

// A pending order and several rejected reactions can share a public article.
// Check each refusal against the event that actually supplied it, even when
// the provider lists them in a different order. No reaction proves a mandate.
function companionRefusals(rows,decision,event) {
  const seen = new Set();
  for (const other of rows) {
    if (other === decision && !seen.has("decision")) {
      seen.add("decision");
      continue;
    }
    if (other.kind !== "legacy" || other.polityKey !== decision.polityKey || other.actionId) return false;
    const op = other.result.op ?? "";
    if ((op ? !reactionOps.has(op) : other.reason !== "strategy") || seen.has(op) ||
        other.id !== "legacy:" + JSON.stringify([decision.polityKey,event.date,"",op,event.id])) return false;
    seen.add(op);
  }
  return true;
}

// Keep presentation independent from adjudication. Authority rebinding can
// discard a closed action reference. It must not also discard an otherwise
// public news article. A stale event itself, by contrast, is never published.
function publicArticle(event) {
  if (event?.politicalOutcomeIncomplete !== true || !event.id ||
      !publicDatedEvent(event) || !publicRow(event) || event.publicStatement ||
      event.trigger || event.outcomes?.length || event.scriptedBeat || event.politicalScriptId || event.scriptedEventId ||
      event.source && event.source !== "ai" || event.kind === "interactive") return false;
  const impacts = event.impacts;
  const claim = event.orderClaimEvidence;
  if (claim && (!publicRow(claim) || !claim.polityKey || !Array.isArray(claim.actionIds) ||
      !claim.actionIds.length || !Array.isArray(impacts?.actionIds) ||
      !claim.actionIds.every(id => typeof id === "string" && id && impacts.actionIds.includes(id)))) return false;
  if (impacts && (!publicRow(impacts) || impacts.reports?.length || impacts.spyOps?.length ||
      impacts.createdChats?.length)) return false;
  for (const effects of [impacts?.polityChanges,impacts?.politicalActorOps,impacts?.politicalPressureSignals,
      event.politicalDevelopments]) {
    if (effects != null && (!Array.isArray(effects) ||
        effects.some(row => !publicRow(row) || row.stats && !publicRow(row.stats)))) return false;
  }
  const rows = event.politicalOutcomes ?? [];
  return Array.isArray(rows) && rows.every(row => publicRow(row) && publicRow(row.result) &&
    row.eventId === event.id && row.date === event.date && ["pending","partial","confirmed"].includes(row.status));
}

// Political adjudication may inspect only the original narrow class of
// single-mandate reports. Reading an article never repairs the citation.
function eligible(event) {
  if (!publicArticle(event) || event.politicalDevelopments?.length || event.orderClaimEvidence) return false;
  const impacts = event.impacts;
  const rows = event.politicalOutcomes ?? [];
  if (rows.some(row => row.status !== "pending")) return false;
  if (rows.length === 1 && rows[0].kind === "legacy" && rows[0].result.op === "replace-leader") {
    // The attempted appointment was refused. Retain the public article
    // alongside the refusal only when both belong to this exact office act.
    const [row] = rows;
    return Boolean(row.reason === MISSING_OFFICE_ACT && row.polityKey && !impacts?.politicalActorOps?.length &&
      Array.isArray(event.concerns) && event.concerns.length === 1 && event.concerns[0] === row.polityKey &&
      row.id === "legacy:" + JSON.stringify([row.polityKey,event.date,"","replace-leader",event.id]));
  }
  const row = rows.find(item => item.kind === "decision");
  if (row) {
    if (!companionRefusals(rows,row,event)) return false;
    return Boolean(row.polityKey && row.actionId && row.id === "decision:" + JSON.stringify([row.polityKey,row.actionId]) &&
      Array.isArray(event.concerns) && event.concerns.includes(row.polityKey) && Array.isArray(impacts?.actionIds) &&
      impacts.actionIds.length === 1 && impacts.actionIds[0] === row.actionId &&
      !impacts.politicalActorOps?.some(op => op.polityKey !== row.polityKey ||
        !reactionOps.has(op.op)));
  }
  return !impacts?.politicalActorOps?.length && rows.every(row => row.kind === "legacy" &&
    (row.result.op === "set-strategy" || row.reason === "strategy"));
}

function publicQuote(value) {
  if (!value || !publicRow(value) || !prose(value.text,4000) ||
      value.speaker && !prose(value.speaker,300) || value.role && !prose(value.role,300)) return {};
  const quote = normalizeEventQuote({text:value.text,speaker:value.speaker,role:value.role});
  return quote ? {quote} : {};
}

export function readPoliticalNarrative(event) {
  return event?.politicalNarrative && eligible(event) ? readPoliticalArticle(event) : null;
}

export function readPoliticalArticle(event) {
  const account = event?.politicalNarrative;
  if (!account || !publicArticle(event) || !publicRow(account) || account.date !== event.date ||
      !prose(account.title, 500) || !prose(account.description, 16000)) return null;
  return {title:account.title.trim(), description:account.description.trim(), ...publicQuote(account.quote)};
}

// Only called during initial admission. Binding and reload must never
// mistake a replacement headline or a later correction for the original.
export function retainPoliticalNarrative(event) {
  if (event.politicalNarrative || !publicArticle(event)) return;
  const {title, description, date} = event;
  if (prose(title, 500) && prose(description, 16000))
    event.politicalNarrative = {title:title.trim(), description:description.trim(), date, ...publicQuote(event.quote)};
}

export function normalizedPoliticalNarrative(event) {
  const story = readPoliticalArticle(event);
  return story ? {politicalNarrative:{...story, date:event.date}} : {};
}
