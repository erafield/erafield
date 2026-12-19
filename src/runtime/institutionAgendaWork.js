/*! OpenHistoria — bounded native agenda discovery and servicing.
 * One canonical matter ledger; no model request, generated politics or store.
 */
import { diffGameDays } from "./gameDates.js";
import { collectInstitutionAgendaOpportunities } from "./institutionalAgendaOpportunities.js";
import { collectInstitutionOpeningIssueOpportunities } from "./institutionOpeningAgenda.js";
import {
  institutionAgendaSourceKey, isPendingInstitutionAgenda,
  institutionAgendaCanStart, MAX_PENDING_INSTITUTION_MATTERS,
} from "./institutionAgendaLedger.js";

const list = value => Array.isArray(value) ? value : [];
const keyOf = candidate => candidate.institutionId + "\u0000" + institutionAgendaSourceKey(candidate);
const MAX_NEW_MATTERS = 32;

const priority = candidate => candidate.eventImportance === "critical" ? 4
  : candidate.topics?.length || candidate.forumChoices?.[0]?.charterGrounded ? 3
    : candidate.sourceEventId ? 2 : 1;

// Existing exact-source checks own relevance, membership and remit. Discovery
// uses the same checks even if the Council temporarily has no capacity to
// start another conversation. Pending matters survive that ordinary delay.
const discover = args => [
  ...collectInstitutionAgendaOpportunities({ ...args, discovery: true }),
  ...collectInstitutionOpeningIssueOpportunities({ ...args, discovery: true }).flatMap(candidate =>
    candidate.forumChoices.map(forum => ({
      ...candidate, institutionId: forum.institutionId,
      sharedWithHuman: forum.sharedWithHuman, forumChoices: [forum],
      eligibleActors: forum.eligibleActors,
    }))),
].sort((a,b) => priority(b) - priority(a)
  || Number(b.sharedWithHuman) - Number(a.sharedWithHuman)
  || a.institutionId.localeCompare(b.institutionId)
  || institutionAgendaSourceKey(a).localeCompare(institutionAgendaSourceKey(b)));

export const prepareInstitutionAgenda = ({
  world = {}, events = [], date = "", playerCountry = "", humanCountries = [], offered = null,
} = {}) => {
  if (!world?.institutions?.byId || diffGameDays(date,date) !== 0) return { world, candidates: [] };
  const candidates = discover({ world, events, date, playerCountry, humanCountries });
  const byKey = new Map(candidates.map(candidate => [keyOf(candidate),candidate]));
  const source = world.institutions.byId;
  const records = new Map();
  // No second ledger: the maps below are temporary indexes of the one native
  // array. Expired/private/removed pending sources disappear, not "decline".
  for (const [id,institution] of Object.entries(source)) {
    const old = list(institution.agendaConsiderations);
    const kept = old.flatMap(entry => {
      if (!isPendingInstitutionAgenda(entry)) return [entry];
      const candidate = byKey.get(id + "\u0000" + institutionAgendaSourceKey(entry));
      if (!candidate) return [];
      const focus = candidate.eventTitle || candidate.issueTitle;
      return [entry.focus === focus ? entry : {...entry,focus}];
    });
    records.set(id,kept);
  }
  let added = 0;
  const offerCandidate = offered?.candidate;
  const offerKey = offerCandidate && keyOf(offerCandidate);
  const validOffer = offerCandidate && diffGameDays(offered.sourceCheckedDate,date) !== null
    && diffGameDays(offered.sourceCheckedDate,date) >= 0;
  for (const candidate of candidates) {
    if (added >= MAX_NEW_MATTERS) break;
    const entries = records.get(candidate.institutionId);
    if (!entries || entries.filter(isPendingInstitutionAgenda).length >= MAX_PENDING_INSTITUTION_MATTERS
      || entries.some(entry => institutionAgendaSourceKey(entry) === institutionAgendaSourceKey(candidate))) continue;
    entries.push({
      status: "queued",
      sourceEventId: candidate.sourceEventId || "",
      ...(candidate.sourceIssueRef ? {sourceIssueRef:candidate.sourceIssueRef} : {}),
      createdDate: validOffer && keyOf(candidate) === offerKey ? offered.sourceCheckedDate : date,
      focus: candidate.eventTitle || candidate.issueTitle,
    });
    added++;
  }

  // Service metadata is an observation of the accepted segment's native
  // offer, not a model answer. Even omission cannot monopolize this slot.
  // Formal proposal procedure retains its own existing offer/ballot rules.
  if (validOffer && !["member-amendment","sponsor-review","sponsor-submit"].includes(offerCandidate.kind)) {
    const entries = records.get(offerCandidate.institutionId);
    const index = entries?.findIndex(entry => institutionAgendaSourceKey(entry) === institutionAgendaSourceKey(offerCandidate));
    if (index >= 0 && (isPendingInstitutionAgenda(entries[index]) || entries[index].dialogueStatus === "open")) {
      entries[index] = {...entries[index],lastOfferedDate:date};
    }
  }

  let byId = source;
  const ready = [];
  for (const [id,entries] of records) {
    const institution = source[id];
    const bounded = entries.slice(-64);
    const old = list(institution.agendaConsiderations);
    if (JSON.stringify(bounded) !== JSON.stringify(old)) {
      if (byId === source) byId = {...source};
      byId[id] = {...institution,agendaConsiderations:bounded};
    }
    if (!institutionAgendaCanStart(institution,date)) continue;
    for (const entry of bounded.filter(isPendingInstitutionAgenda)) {
      const candidate = byKey.get(id + "\u0000" + institutionAgendaSourceKey(entry));
      if (!candidate || diffGameDays(entry.createdDate,date) < 0) continue;
      const serviceDate = entry.lastOfferedDate || entry.createdDate;
      ready.push({...candidate, serviceDate, previouslyOffered:Boolean(entry.lastOfferedDate), agendaPriority:priority(candidate)});
    }
  }
  return {world:byId === source ? world : {...world,institutions:{...world.institutions,byId}},candidates:ready};
};
