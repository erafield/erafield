/*! OpenHistoria - one native matter ledger, pending or actually considered. */
import { diffGameDays } from "./gameDates.js";

const list = value => Array.isArray(value) ? value : [];
const clean = value => String(value ?? "").trim();

export const MAX_PENDING_INSTITUTION_MATTERS = 4;
const ACTIVE_PROPOSAL_STATUSES = new Set(["draft", "debate", "amendment", "formalized", "voting"]);
export const isActiveInstitutionProposal = proposal => ACTIVE_PROPOSAL_STATUSES.has(clean(proposal?.status).toLowerCase());
export const isPendingInstitutionAgenda = entry => entry?.status === "queued" && !entry.decision;
export const institutionAgendaSourceKey = entry => {
  const event = clean(entry?.sourceEventId), issue = clean(entry?.sourceIssueRef);
  if (Boolean(event) === Boolean(issue)) return "";
  return event ? "event:" + event : issue;
};
export const consideredInstitutionAgenda = institution =>
  list(institution?.agendaConsiderations).filter(entry => !isPendingInstitutionAgenda(entry));

export const institutionAgendaCanStart = (institution, date) => {
  const last = consideredInstitutionAgenda(institution).at(-1);
  const since = last ? diffGameDays(last.date, date) : null;
  if (last && (since === null || since < 14)) return false;
  return Object.values(institution?.proposals || {}).filter(isActiveInstitutionProposal).length < 3;
};

// A queued matter is a native question, never consent or a political refusal.
// Retain the historical decision row format so existing proposal provenance
// and older saves continue to work. Move the actual result to the receipt tail.
export const recordInstitutionAgendaDecision = (institution, decision) => {
  const key = institutionAgendaSourceKey(decision);
  const rows = list(institution?.agendaConsiderations);
  const pending = rows.find(entry => isPendingInstitutionAgenda(entry) && institutionAgendaSourceKey(entry) === key);
  return [...rows.filter(entry => !isPendingInstitutionAgenda(entry) || institutionAgendaSourceKey(entry) !== key),
    { ...(pending?.createdDate ? { createdDate: pending.createdDate } : {}),
      ...(pending?.lastOfferedDate ? { lastOfferedDate: pending.lastOfferedDate } : {}),
      ...decision }].slice(-64);
};
