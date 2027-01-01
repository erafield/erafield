/*! erafield - public political reporting for the saved timeline. AGPL-3.0-or-later. */
import { canonicalTurnEventRound } from "../../runtime/eventIdentity.js";
import { projectElectionTimeline, visibleBallotRecord } from "./electionReports.js";
import { recoverPoliticalReport } from "./politicalReportRecovery.js";

// Describe only the evidence attached to this public item. The absence of
// an order doesn't mean a foreign attack or domestic protest is untrue.
// Never manufacture a decision, update a save or consult a future office.
export function reportEvidence(event) {
  if (event?.source !== "ai" || event.politicalOutcomeIncomplete || event.publicStatement ||
      event.scriptedBeat || event.politicalScriptId || event.scriptedEventId || event.orderClaimEvidence || event.politicalOutcomes?.length ||
      event.politicalDevelopments?.length || event.impacts?.politicalActorOps?.length) return "";
  const title = String(event.title || "");
  // For a plain-language assertion about accession only. An election,
  // nomination or invitation to form a cabinet isn't an appointment.
  if ((event.kind === "politics" || event.tags?.includes("Politics")) &&
      /\b(?:sworn in as|takes office as|appointed as|appoints [^?!]{1,85} as|assumes (?:the )?office of) (?:acting |interim |new |caretaker )?(?:president|prime minister|chancellor|premier|head of (?:government|state))\b/iu.test(title) &&
      !/[?]/u.test(title)) return "office";
  if (event.playerRelated !== true || event.agency || event.impacts?.actionIds?.length ||
      event.warId || event.combatants?.length || event.impacts?.regionTransfers?.length ||
      event.impacts?.unitOps?.length || event.impacts?.polityChanges?.length) return "";
  return ["player","diplomacy","military","politics"].includes(event.kind) ? "unlinked" : "";
}

// A display projection only. Never change ids, reveal offsets or proof in
// the underlying ledger. Don't look ahead for a result during staged reveal.
export function politicalReaderEvents(events, {complete=false, focusId=""}={}) {
  if (!Array.isArray(events) || !events.some(event => event?.politicalOutcomeIncomplete)) return events;
  const cards = complete ? projectElectionTimeline(events, {
    protectedIds:focusId ? new Set([focusId]) : undefined,
  }) : events;
  let copy;
  for (const [index,event] of cards.entries()) {
    if (!event?.politicalOutcomeIncomplete) continue;
    const report = recoverPoliticalReport(event);
    if (!report) continue;
    copy ??= [...cards];
    copy[index] = {...event,...report};
    delete copy[index].quote;
  }
  return copy || cards;
}

// An older save can have two independent record ids for a single ballot.
// Resolve only the plain missing-count warning against a unique confirmed
// election from that same polity, date and canonical turn. Keep other issues.
export function politicalHistoryForDisplay(records) {
  const turn = row => canonicalTurnEventRound({id:row.eventId,date:row.date});
  const candidates = records.filter(row => row.kind==="election" && visibleBallotRecord(row) &&
    (row.result?.id || row.result?.subject?.electionId));
  if (!candidates.length) return records;
  return records.filter(row => {
    if (row.kind!=="legacy" || row.status!=="pending" || row.result?.op!=="election" || !visibleBallotRecord(row) ||
        row.reason!=="The election report has no corresponding certified outcome." ||
        Object.keys(row.result).length!==1 || row.actionId) return true;
    const round = turn(row);
    if (round==null) return true;
    const matches = candidates.filter(other => other.polityKey===row.polityKey && other.date===row.date);
    if (matches.length!==1) return true;
    const [match] = matches;
    return match.status!=="confirmed" || !match.result.id || match.result.simulated!==true || match.result.outcome!=="held" ||
      match.result.scope!=="national" || match.eventId===row.eventId || turn(match)!==round;
  });
}
