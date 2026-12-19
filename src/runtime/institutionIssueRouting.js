/*! Open Historia — canonical issue identity and bounded, many-to-many institution routing.
 *
 * A route is an AI suggestion of relevance, never a resolution, an invitation,
 * a vote or a source of legal competence. Callers must re-run admission against
 * the latest canonical state before persisting or acting on a suggestion.
 */

import { diffGameDays, parseGameDate } from "./gameDates.js";
import { buildPolityIdentityIndex, resolvePolityIdentity } from "./polityIdentity.js";
import { validInstitutionAgreementRemitIds } from "./institutions.js";
import { institutionalAgendaEvidenceForEvent } from "./institutionalAgendaOpportunities.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const lower = (value) => clean(value).toLocaleLowerCase();
const list = (value) => Array.isArray(value) ? value : [];
const KINDS = Object.freeze(["war", "agreement", "storyline", "event"]);
const MAX_SCAN_PER_KIND = 8;

// World ledgers are normally public; an explicitly restricted source never
// becomes a Council topic by being present in a host's canonical snapshot.
const publicIssueSource = (item) => item && !list(item.audience).length
  && !list(item.visibleTo).length && item.private !== true && item.secret !== true
  && (!clean(item.visibility) || lower(item.visibility) === "public");

const validStartingDate = (item, date) => {
  const start = clean(item?.startedDate);
  return !start || (parseGameDate(start) && diffGameDays(start, date) >= 0);
};
const stillActive = (item, date) => {
  if (!publicIssueSource(item) || lower(item?.status) !== "active" || !validStartingDate(item, date)) return false;
  const end = clean(item?.endedDate);
  return !end || (parseGameDate(end) && diffGameDays(end, date) < 0);
};
const participantsOf = (kind, record) => {
  if (kind === "war") return [...list(record?.sideA), ...list(record?.sideB)];
  return kind === "agreement" ? list(record?.parties) : list(record?.participants);
};
const issueRow = (kind, record, eventIds) => {
  const id = clean(record?.id);
  const title = clean(record?.title);
  if (!id || !title || id.length > 160) return null;
  return {
    issueRef: `${kind}:${id}`,
    kind, sourceId: id, title: title.slice(0, 240),
    summary: clean(
      kind === "war" ? (record?.cause || record?.note)
        : kind === "agreement" ? (record?.terms || record?.note)
          : kind === "storyline" ? (record?.state || record?.description)
            : record?.description,
    ).slice(0, 1200),
    participants: [...new Set(participantsOf(kind, record).map(clean).filter(Boolean))].slice(0, 32),
    sourceEventIds: [...new Set((kind === "event" ? [id] : list(record?.sourceEventIds))
      .map(clean).filter((eventId) => eventIds.has(eventId)))].slice(0, 24),
  };
};

// Resolve the exact canonical issue even when it has fallen outside the small
// AI prompt sample. Live queue revalidation must not discard a real ongoing
// war merely because newer wars entered the bounded candidate window.
export const resolveCanonicalInstitutionIssue = ({
  world = {}, events = [], date = "", issueRef = "", recentDays = 28,
} = {}) => {
  if (!parseGameDate(date)) return null;
  const ref = clean(issueRef);
  const split = ref.indexOf(":");
  if (split <= 0) return null;
  const kind = ref.slice(0, split);
  const sourceId = ref.slice(split + 1);
  if (!KINDS.includes(kind) || !sourceId) return null;
  const rows = kind === "war" ? list(world.wars)
    : kind === "agreement" ? list(world.agreements)
      : kind === "storyline" ? list(world.storylines) : list(events);
  const matches = rows.filter((row) => clean(row?.id) === sourceId);
  if (matches.length !== 1) return null;
  const record = matches[0];
  if (kind !== "event") {
    if (!stillActive(record, date)) return null;
  } else {
    if (!clean(record?.title) || !publicIssueSource(record)
      || lower(record?.source).startsWith("institution")
      || (!record?.notable && !["major", "critical"].includes(lower(record?.importance)))) return null;
    const age = diffGameDays(record.date, date);
    if (age === null || age < 0 || age > recentDays) return null;
  }
  return issueRow(kind, record, new Set(list(events).filter(publicIssueSource).map((event) => clean(event?.id)).filter(Boolean)));
};

// Reads only established canon. Old prehistory events are not automatically
// ongoing issues: only a *current* active war/agreement/storyline can carry an
// older historical situation into day one. Recent public events may be issues.
export const collectCanonicalInstitutionIssues = ({
  world = {}, events = [], date = "", maxIssues = 24, recentDays = 28,
} = {}) => {
  if (!parseGameDate(date) || !Number.isInteger(maxIssues) || maxIssues <= 0) return [];
  const eventIds = new Set(list(events).filter(publicIssueSource).map((event) => clean(event?.id)).filter(Boolean));
  const buckets = KINDS.map((kind) => {
    const rows = kind === "war" ? list(world.wars)
      : kind === "agreement" ? list(world.agreements)
        : kind === "storyline" ? list(world.storylines) : list(events);
    const eligible = rows.filter((row) => {
      if (kind !== "event") return stillActive(row, date);
      if (!clean(row?.id) || !clean(row?.title) || !publicIssueSource(row)) return false;
      if (lower(row?.source).startsWith("institution")) return false;
      if (!row?.notable && !["major", "critical"].includes(lower(row?.importance))) return false;
      const age = diffGameDays(row.date, date);
      return age !== null && age >= 0 && age <= recentDays;
    });
    // Bound by kind so numerous old treaties cannot starve urgent events.
    return eligible.slice(-MAX_SCAN_PER_KIND).reverse()
      .map((row) => issueRow(kind, row, eventIds)).filter(Boolean);
  });
  const result = [];
  const seen = new Set();
  for (let index = 0; result.length < maxIssues && buckets.some((bucket) => bucket.length); index += 1) {
    const bucket = buckets[index % buckets.length];
    const item = bucket.shift();
    if (!item || seen.has(item.issueRef)) continue;
    seen.add(item.issueRef);
    result.push(item);
  }
  return result;
};

const activeMember = (member) => ["member", "observer", "associate", "leading-member", "leader"]
  .includes(lower(member?.status || "member"));
export const institutionCanDiscussIssue = (institution, humans = new Set()) => {
  if (lower(institution?.status || "active") !== "active") return false;
  const members = list(institution?.members).filter((entry) => clean(entry?.polity) && activeMember(entry));
  const full = members.filter((entry) => lower(entry?.status || "member") === "member");
  return full.length >= 2 && members.some((entry) => !humans.has(lower(entry.polity)));
};

// Canonical agreements are legal instruments owned by their named sovereign
// parties, not by any other multilateral forum with similar economic/security
// interests. For an agreement-specific issue, require that *all* signatories
// are full, current forum members. This is a necessary structural relevance
// floor for this source kind, NOT proof of institutional legal competence.
// Third-party reactions can still be routed from independent canonical wars,
// storylines or public events; they must not be disguised as administration of
// another treaty. Use the complete source parties, never the bounded AI summary.
export const institutionHasAgreementPartyCoverage = (world = {}, institution = {}, issue = null) => {
  if (!issue || !clean(issue.sourceId)) return false;
  if (issue.kind !== "agreement") return true;
  const agreement = list(world.agreements).find((entry) => clean(entry?.id) === issue.sourceId);
  const raw = list(agreement?.parties);
  if (raw.length < 2 || raw.length > 32 || raw.some((party) => !clean(party))) return false;
  // Author-declared aliases can identify one sovereign under distinct labels
  // in a treaty and a member roster. Never infer an equivalence from a shared
  // word or from an unresolved/ambiguous name. Reuse the save's existing
  // polity-identity authority instead of inventing a second alias table.
  const index = buildPolityIdentityIndex(world);
  const identity = (token) => {
    const resolved = resolvePolityIdentity(token, world, {
      allowUnknown: false, allowStockBase: false, requireActive: false,
      identityIndex: index,
    });
    if (String(resolved.status).startsWith("ambiguous")) return null;
    return lower(resolved.resolved || token);
  };
  const mapped = raw.map(identity);
  if (mapped.some((key) => !key)) return false;
  const parties = new Set(mapped);
  if (parties.size < 2) return false;
  const memberNames = list(institution?.members)
    .filter((member) => lower(member?.status || "member") === "member");
  const seated = new Set(memberNames.map((member) => identity(member.polity)).filter(Boolean));
  return [...parties].every((party) => seated.has(party));
};

// A source-specific treaty issue needs an explicit charter reference to the
// exact canonical agreement ID. Presence of all signatories is not enough:
// a broadly composed forum cannot silently administer another treaty.
// This is still only authority to CONSIDER a question, not enforce the treaty,
// file sovereign implementation, or grant collective consent.
export const institutionHasAgreementIssueRemit = (institution = {}, issue = null) => {
  if (!issue || !clean(issue.sourceId)) return false;
  if (issue.kind !== "agreement") return true;
  const ids = institution?.charter?.lifecycle?.agreementRemitIds;
  return validInstitutionAgreementRemitIds(ids) && ids.includes(issue.sourceId);
};

// A standing issue can warrant POLITICAL discussion without conferring powers.
// Reuse explicit topic/name evidence. A sparse political/security forum
// can discuss a war in which a full member is a belligerent. A storyline
// participant may instead be a mediator or observer: membership alone is
// insufficient there, or in generic/consultative bodies. No kind/name here
// grants a binding operational or treaty mandate.
const politicalForumKinds = new Set([
  "security_alliance", "defense_pact", "regional_bloc", "political_union",
]);
export const institutionIssueDiscussionScope = (world, institution, issue, humans = new Set()) => {
  if (!issue || !institutionCanDiscussIssue(institution, humans)
    // Most agreements have no exact authored institutional remit. Reject
    // those before building the costly canonical polity identity index.
    || !institutionHasAgreementIssueRemit(institution, issue)
    || !institutionHasAgreementPartyCoverage(world, institution, issue)) return null;
  const full = list(institution?.members).filter((row) => lower(row?.status || "member") === "member");
  const participants = new Set(list(issue.participants).map(lower));
  const matchedMemberCount = full.filter((row) => participants.has(lower(row.polity))).length;
  if (issue.kind === "agreement") return { matchedMemberCount, charterGrounded: true };
  if (!["war", "storyline"].includes(issue.kind)) return null;
  const { overlaps, institutionNamed } = institutionalAgendaEvidenceForEvent({
    title: issue.title, description: issue.summary, combatants: issue.participants,
  }, institution);
  const charterGrounded = overlaps.length > 0 || institutionNamed;
  const lifecycle = institution?.charter?.lifecycle || {};
  const hasAuthoredScope = list(lifecycle.purpose).some(clean) || list(lifecycle.agendaTopics).some(clean);
  const kind = lower(institution.kind).replace(/[- ]/g, "_");
  if (!charterGrounded && (hasAuthoredScope || !matchedMemberCount
    || issue.kind !== "war" || !politicalForumKinds.has(kind))) return null;
  return { matchedMemberCount, charterGrounded };
};

// Admission validates *references and eligibility*, not the truth of AI's
// subjective policy rationale. Consequences still require native governance.
export const validateInstitutionIssueRoutes = ({
  world = {}, events = [], date = "", playerCountry = "", humanCountries = [],
  routes = [], maxRoutes = 12, maxPerInstitution = 3, maxPerIssue = 8,
} = {}) => {
  const institutions = world?.institutions?.byId || {};
  const humans = new Set([playerCountry, ...list(humanCountries)].map(lower).filter(Boolean));
  const admitted = [];
  const rejected = [];
  const perInstitution = new Map();
  const perIssue = new Map();
  const seen = new Set();
  const limit = Number.isInteger(maxRoutes) ? Math.max(0, Math.min(maxRoutes, 32)) : 12;
  const institutionLimit = Number.isInteger(maxPerInstitution) ? Math.max(0, Math.min(maxPerInstitution, 8)) : 3;
  const issueLimit = Number.isInteger(maxPerIssue) ? Math.max(0, Math.min(maxPerIssue, 16)) : 8;
  for (const route of list(routes).slice(0, 64)) {
    const institutionId = clean(route?.institutionId);
    const issueRef = clean(route?.issueRef);
    const focus = clean(route?.focus);
    const rationale = clean(route?.rationale);
    const institution = institutions[institutionId];
    const issue = resolveCanonicalInstitutionIssue({ world, events, date, issueRef });
    const key = `${institutionId}\u0000${issueRef}\u0000${lower(focus)}`;
    let reason = "";
    if (!issue) reason = "Issue does not identify an eligible current canonical source.";
    else if (!institution || clean(institution.id) !== institutionId) reason = "Unknown canonical institution ID.";
    else if (!institutionCanDiscussIssue(institution, humans)) reason = "No active institution forum with an eligible AI member.";
    else if (!institutionHasAgreementPartyCoverage(world, institution, issue)) {
      reason = "This canonical agreement is not wholly represented by current full member parties in the proposed forum.";
    }
    else if (!institutionHasAgreementIssueRemit(institution, issue)) {
      reason = "The institution charter has no exact authored remit for this canonical agreement.";
    }
    else if (!focus || focus.length > 160 || !rationale || rationale.length > 500) reason = "Route requires bounded, substantive focus and rationale.";
    else if (seen.has(key)) reason = "Duplicate question for this institution and issue.";
    else if (admitted.length >= limit) reason = "Total issue-routing capacity exceeded.";
    else if ((perInstitution.get(institutionId) || 0) >= institutionLimit) reason = "Institution issue-routing capacity exceeded.";
    else if ((perIssue.get(issueRef) || 0) >= issueLimit) reason = "Issue routing capacity exceeded.";
    if (reason) {
      rejected.push({ institutionId, issueRef, focus: focus.slice(0, 160), reason });
      continue;
    }
    seen.add(key);
    perInstitution.set(institutionId, (perInstitution.get(institutionId) || 0) + 1);
    perIssue.set(issueRef, (perIssue.get(issueRef) || 0) + 1);
    admitted.push({
      institutionId, institutionName: clean(institution.name),
      issueRef, sourceKind: issue.kind, sourceId: issue.sourceId,
      title: issue.title, focus, rationale,
      // Copy these from the canonical source, never from the model.
      sourceEventIds: issue.sourceEventIds,
      participants: issue.participants,
    });
  }
  if (list(routes).length > 64) rejected.push({ reason: "Routing input exceeds the bounded 64-candidate limit." });
  return { admitted, rejected };
};
