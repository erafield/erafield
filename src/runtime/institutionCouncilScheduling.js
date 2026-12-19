/*! OpenHistoria — one native Council slot, fair service from canonical history. */
import { compareGameDates, diffGameDays } from "./gameDates.js";
import { institutionAgendaSourceKey, isPendingInstitutionAgenda } from "./institutionAgendaLedger.js";

const list = value => Array.isArray(value) ? value : [];
const ageAt = (when,date) => diffGameDays(when,date);
const valid = (when,date) => {
  const age = ageAt(when,date);
  return age !== null && age >= 0;
};

// Preserve the original new-business/ongoing-dialogue fairness without
// inventing a lane cursor. An unanswered offer is still service, never a vote.
const lastServicedLane = (world,date) => {
  let latest = "", lane = "";
  const add = (when,kind) => {
    if (valid(when,date) && (!latest || compareGameDates(when,latest)>0
      || (when===latest && kind==="followup"))) { latest=when; lane=kind; }
  };
  for (const institution of Object.values(world?.institutions?.byId || {})) {
    for (const entry of list(institution.agendaConsiderations)) {
      if (isPendingInstitutionAgenda(entry)) { add(entry.lastOfferedDate,"starter"); continue; }
      if (!entry.decision) continue;
      add(entry.date,"starter");
      if (Number(entry.dialogueTurns)>0) add(entry.dialogueLastDate,"followup");
      if (valid(entry.lastOfferedDate,date)) {
        const continuation = entry.decision==="discussed" && valid(entry.date,date)
          && compareGameDates(entry.lastOfferedDate,entry.date)>0;
        add(entry.lastOfferedDate,continuation?"followup":"starter");
      }
    }
  }
  return lane;
};

export const selectInstitutionCouncilWork = ({ freshCandidates = [], followUps = [], world = {}, date = "" } = {}) => {
  const replies = followUps.filter(candidate => valid(candidate.serviceDate,date));
  // Preserve a Council's current conversational floor. Its unrelated pending
  // matters wait while an exact transcript continuation remains eligible.
  const continuing = new Set(replies.map(candidate => candidate.institutionId));
  const fresh = freshCandidates.filter(candidate => !continuing.has(candidate.institutionId)
    && valid(candidate.serviceDate,date));
  // Several issues can arrive on the same day. Break remaining ties by
  // service to the whole Council before falling back to alphabetical IDs.
  // An omitted answer counts as an offer, never as a political decision.
  const serviceAge = new Map();
  const waited = ({institutionId}) => {
    if (!serviceAge.has(institutionId)) {
      let days = Number.MAX_SAFE_INTEGER;
      for (const entry of list(world?.institutions?.byId?.[institutionId]?.agendaConsiderations)) {
        for (const when of [entry?.lastOfferedDate, entry?.date, entry?.dialogueLastDate]) {
          const age = ageAt(when, date);
          if (age !== null && age >= 0) days = Math.min(days, age);
        }
      }
      serviceAge.set(institutionId, days);
    }
    return serviceAge.get(institutionId);
  };
  const rank = (a,b) => compareGameDates(a.serviceDate,b.serviceDate)
    || Number(Boolean(a.previouslyOffered)) - Number(Boolean(b.previouslyOffered))
    || (b.agendaPriority || 0) - (a.agendaPriority || 0)
    || Number(Boolean(b.sharedWithHuman)) - Number(Boolean(a.sharedWithHuman))
    || (b.forumChoices?.[0]?.matchedMemberCount || 0) - (a.forumChoices?.[0]?.matchedMemberCount || 0)
    || waited(b) - waited(a)
    || a.institutionId.localeCompare(b.institutionId)
    || institutionAgendaSourceKey(a).localeCompare(institutionAgendaSourceKey(b));
  if (!fresh.length) return replies.sort(rank)[0] || null;
  if (!replies.length) return fresh.sort(rank)[0] || null;
  const lane = lastServicedLane(world,date);
  if (lane==="starter") return replies.sort(rank)[0];
  if (lane==="followup") return fresh.sort(rank)[0];
  return [...fresh,...replies].sort(rank)[0];
};
