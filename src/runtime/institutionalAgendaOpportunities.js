/*! Open Historia - bounded, canon-grounded institutional agenda opportunities.
 *
 * This is pure selection, not a generation or a sovereign action. An event
 * supplies a stable issue; the charter supplies the jurisdiction; eligible
 * member governments decide whether to table business. Silence is valid.
 */

import { concernsDelegations, discussionInterest } from "./institutionConsultation.js";
import { eventNamedPolities, polityNameKey } from "./eventConcerns.js";
import { diffGameDays } from "./gameDates.js";
import { institutionCanTableProposal } from "./institutionalGovernance.js";
import { consideredInstitutionAgenda, institutionAgendaCanStart, isPendingInstitutionAgenda } from "./institutionAgendaLedger.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const lower = (value) => clean(value).toLocaleLowerCase();
const list = (value) => Array.isArray(value) ? value : [];
const words = (value) => lower(value).match(/[\p{L}\p{N}]{4,}/gu) || [];
const surfaceWords = (value) => lower(value).match(/[\p{L}\p{N}]+/gu) || [];
const surface = (value) => ` ${surfaceWords(value).join(" ")} `;
const STOP = new Set([
  "about", "across", "after", "again", "among", "around", "before", "between",
  "common", "countries", "country", "developments", "during", "every", "general",
  "global", "government", "governments", "international", "member", "members",
  "other", "political", "relations", "regional", "state", "states", "their",
  "there", "these", "those", "through", "within", "world",
]);

// Only authored jurisdiction supplies automatic issue topics. Descriptive
// notes (especially generated membership-baseline notes) and an institution's
// political character are not mandates. Returning tokens here is a human/debug
// projection; the admission check below uses phrase-level evidence.
export const institutionalAgendaTopics = (institution = {}) => {
  const charter = institution?.charter?.lifecycle || {};
  const explicit = list(charter.agendaTopics).flatMap(words);
  const source = explicit.length ? explicit : list(charter.purpose).flatMap(words);
  return [...new Set(source.filter((word) => !STOP.has(word)))].slice(0, 24);
};

// An author-supplied agenda topic is a deliberate scope assertion and may be
// one word (or a multiword phrase). Free-form purpose prose is weaker evidence:
// admit only an adjacent pair of meaningful words from the SAME clause. This
// prevents isolated terms such as "under", "neutral" or "catastrophic" from
// routing unrelated events into a specialized technical institution.
const institutionalAgendaPhrases = (institution = {}) => {
  const lifecycle = institution?.charter?.lifecycle || {};
  const explicit = list(lifecycle.agendaTopics).map((entry) => surfaceWords(entry))
    .filter((tokens) => tokens.length && tokens.every((token) => token.length >= 2))
    .map((tokens) => tokens.join(" "));
  if (explicit.length) return [...new Set(explicit)].slice(0, 24);
  const pairs = list(lifecycle.purpose).flatMap((entry) => String(entry ?? "").split(/[.;:!?,\n]+/u).flatMap((clause) => {
    const tokens = surfaceWords(clause);
    const result = [];
    for (let index = 0; index + 1 < tokens.length; index += 1) {
      const left = tokens[index];
      const right = tokens[index + 1];
      if (left.length >= 4 && right.length >= 4 && !STOP.has(left) && !STOP.has(right)) {
        result.push(`${left} ${right}`);
      }
    }
    return result;
  }));
  return [...new Set(pairs)].slice(0, 64);
};

// A direct reference to an institution's authored name/short name is evidence
// of a possible Council issue even when its mandate topics are unavailable.
// Match whole words, never "AU" inside "Australia" or "UN" inside Spanish
// lowercase prose. A two-letter acronym must be uppercase in the source event.
const institutionIsNamed = (institution, eventFields, eventSurfaces) => [
  { value: institution?.name, short: false },
  { value: institution?.shortName, short: true },
].some(({ value, short }) => {
  const name = clean(value);
  const tokens = surfaceWords(name);
  if (!tokens.length) return false;
  if (tokens.length === 1) {
    if (!short && tokens[0].length < 8) return false;
    if (tokens[0].length < 2) return false;
    if (tokens[0].length === 2) {
      return short && name === name.toUpperCase()
        && eventFields.some((field) => (field.match(/[\p{L}\p{N}]+/gu) || []).includes(name));
    }
  }
  const phrase = ` ${tokens.join(" ")} `;
  return eventSurfaces.some((field) => field.includes(phrase));
});

export const institutionalAgendaEvidenceForEvent = (event, institution) => {
  const eventFields = [
    event?.title, event?.description, ...list(event?.tags), ...list(event?.combatants),
  ].map(clean).filter(Boolean);
  // Match within one event field: adjacent tags or different named combatants
  // cannot accidentally form a qualifying mandate phrase.
  const eventSurfaces = eventFields.map(surface);
  const matches = institutionalAgendaPhrases(institution)
    .filter((phrase) => eventSurfaces.some((field) => field.includes(` ${phrase} `)));
  const overlaps = [...new Set(matches.flatMap(surfaceWords)
    .filter((token) => token.length >= 2 && !STOP.has(token)))];
  const institutionNamed = institutionIsNamed(institution, eventFields, eventSurfaces);
  return { overlaps, institutionNamed };
};

// Timeline importance is an editorial classification, not institutional competence.
// A directly named, public minor event may warrant Council speech or a
// declaration. It does not expand operational authority.
export const institutionalAgendaEventScope = (event, institution, world) => {
  if (!clean(event?.id) || clean(event.id).length > 160 || !clean(event?.title) || list(event?.audience).length
    || list(event?.visibleTo).length || event?.private === true || event?.secret === true
    || (clean(event?.visibility) && lower(event.visibility) !== "public")
    || lower(event?.source).startsWith("institution")) return null;
  const { overlaps, institutionNamed } = institutionalAgendaEvidenceForEvent(event, institution);
  const important = Boolean(event.notable) || ["major", "critical"].includes(lower(event.importance));
  if (!important && !institutionNamed) return null;
  if (!overlaps.length && !institutionNamed) {
    if (!concernsDelegations(event, institution, discussionInterest(world, institution))) return null;
    return { overlaps: [], institutionNamed: false, declaratoryOnly: true, consultation: true };
  }
  return { overlaps, institutionNamed, declaratoryOnly: !important || !overlaps.length };
};

export const institutionAgendaShared = (institution, humans) => list(institution?.members)
  .some((row) => lower(row?.status || "member") !== "suspended" && humans.has(lower(row?.polity)));

const memberEligible = (institution, humanCountries) => list(institution?.members)
  .filter((member) => member?.polity && lower(member.status || "member") !== "suspended"
    && !humanCountries.has(lower(member.polity))
    && (institutionCanTableProposal(institution, member.polity, { type: "declaration" })
      || institutionCanTableProposal(institution, member.polity, { type: "operational-mandate" })));

const rankActors = (institution, event, eligible) => {
  const title = lower([event.title, event.description, ...list(event.combatants)].join(" "));
  const affected = new Set(eventNamedPolities(event).map(polityNameKey));
  const leaders = new Set(list(institution.leaders).map(lower));
  return [...eligible].sort((a, b) => (
    Number(affected.has(polityNameKey(b.polity))) - Number(affected.has(polityNameKey(a.polity)))
    || Number(title.includes(lower(b.polity))) - Number(title.includes(lower(a.polity)))
    || Number(leaders.has(lower(b.polity))) - Number(leaders.has(lower(a.polity)))
    || Number(["leader", "leading-member"].includes(lower(b.role)))
      - Number(["leader", "leading-member"].includes(lower(a.role)))
    || clean(a.polity).localeCompare(clean(b.polity))
  )).slice(0, 6).map((entry) => clean(entry.polity));
};

// Public, canonically identified important events in the recent window only.
// Never turn a confidential spy report, an undated prehistory line or a future
// scenario event into a public institution agenda.
export const collectInstitutionAgendaOpportunities = ({
  world = {}, events = [], playerCountry = "", humanCountries = [], date = "",
  maxInstitutions = 3, maxEvents = 64, recentDays = 28,
  discovery = false, exactInstitutionId = "", exactSourceEventId = "",
} = {}) => {
  const institutions = Object.values(world?.institutions?.byId || {})
    .filter((institution) => !exactInstitutionId || institution?.id === exactInstitutionId);
  const humanSet = new Set([playerCountry, ...list(humanCountries)].map(lower).filter(Boolean));
  // Discovery is bounded, but revalidation addresses an exact canonical source.
  // A newly generated event or a long skip must not push that source out of
  // the recent-event scan or replace it with another issue from the same forum.
  const pendingIds = new Set(discovery ? institutions.flatMap(institution => list(institution.agendaConsiderations)
    .filter(isPendingInstitutionAgenda).map(entry => clean(entry.sourceEventId)).filter(Boolean)) : []);
  const recentIds = new Set(list(events).slice(-Math.max(1, maxEvents)).map(event => clean(event?.id)));
  const sourceRows = exactSourceEventId
    ? list(events).filter((event) => clean(event?.id) === exactSourceEventId)
    : discovery ? list(events).filter(event => recentIds.has(clean(event?.id)) || pendingIds.has(clean(event?.id)))
      : list(events).slice(-Math.max(1, maxEvents));
  const counts = new Map();
  if (discovery) for (const event of sourceRows) counts.set(clean(event?.id), (counts.get(clean(event?.id)) || 0) + 1);
  if (exactSourceEventId && sourceRows.length !== 1) return [];
  const recent = sourceRows.filter((event) => {
    const age = diffGameDays(event?.date, date);
    return age !== null && age >= 0 && age <= recentDays && (!discovery || counts.get(clean(event?.id)) === 1);
  });
  const candidates = [];
  for (const institution of institutions) {
    if (!institution?.id || lower(institution.status || "active") !== "active") continue;
    const eligible = memberEligible(institution, humanSet);
    if (eligible.length < 1 || list(institution.members).filter((member) => lower(member.status || "member") === "member").length < 2) continue;
    if (!discovery && !institutionAgendaCanStart(institution, date)) continue;
    // A precise name reference can justify consideration even when a legacy
    // institution has no authored issue topics. Generic notes never do.
    const seen = new Set([
      ...consideredInstitutionAgenda(institution).map((entry) => clean(entry.sourceEventId)),
      ...Object.values(institution.proposals || {}).flatMap((proposal) => list(proposal?.sourceEventIds).map(clean)),
    ]);
    for (const event of recent) {
      if (seen.has(clean(event.id))) continue;
      const evidence = institutionalAgendaEventScope(event, institution, world);
      if (!evidence) continue;
      const { overlaps, declaratoryOnly } = evidence;
      candidates.push({
        institutionId: clean(institution.id),
        institutionName: clean(institution.name),
        sourceEventId: clean(event.id),
        eventTitle: clean(event.title).slice(0, 240),
        eventSummary: clean(event.description).slice(0, 1300),
        eventDate: clean(event.date),
        eventImportance: lower(event.importance),
        declaratoryOnly,
        sharedWithHuman: institutionAgendaShared(institution, humanSet),
        topics: overlaps.slice(0, 5),
        ...(evidence.consultation ? { concernedPolities: eventNamedPolities(event).slice(0, 12).map(clean) } : {}),
        eligibleActors: rankActors(institution, event, eligible),
        // The core rechecks every field against current canon before accepting
        // a generated proposal; this snapshot itself grants no authority.
      });
    }
  }
  const ranked = candidates.sort((a, b) => (
    Number(a.declaratoryOnly) - Number(b.declaratoryOnly)
    || (b.topics.length - a.topics.length)
    || Number(b.eventImportance === "critical") - Number(a.eventImportance === "critical")
    || b.eventDate.localeCompare(a.eventDate)
    || a.institutionId.localeCompare(b.institutionId)
    || a.sourceEventId.localeCompare(b.sourceEventId)
  ));
  if (discovery) return ranked;
  // One opportunity per institution in the bounded queue. Otherwise several
  // events about one active organization can exhaust maxInstitutions and hide
  // equally valid business in other councils from the NPC decision pass.
  const selected = [];
  const selectedInstitutions = new Set();
  for (const candidate of ranked) {
    if (selectedInstitutions.has(candidate.institutionId)) continue;
    selected.push(candidate);
    selectedInstitutions.add(candidate.institutionId);
  }
  return selected.slice(0, Math.max(0, maxInstitutions));
};
