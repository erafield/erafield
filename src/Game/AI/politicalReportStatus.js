/*! erafield - public political reporting for the saved timeline. AGPL-3.0-or-later. */
import { canonicalTurnEventRound } from "../../runtime/eventIdentity.js";
import { projectElectionTimeline } from "./electionReports.js";
import { recoverPoliticalReport } from "./politicalReportRecovery.js";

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
