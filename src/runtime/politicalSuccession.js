/*! erafield - political succession and temporary authority. AGPL-3.0-or-later (see LICENSE). */
import { addGameDays, addGameMonths, compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { activeOn, unavailable, validKey as id } from "./politicalAuthority.js";

const triggers = ["death", "resignation", "abdication", "deposition", "incapacity", "detention",
  "recovery", "release", "expiry", "appointment", "control", "claim", "recognition", "delegation"];
const modes = ["automatic", "acting", "regent", "election", "council", "vacant", "retain"];
const temporary = capacity => capacity === "acting" || capacity === "regent";
const record = value => value && typeof value === "object" && !Array.isArray(value);
const ids = value => Array.isArray(value) && value.length <= 256 && value.every(id) && new Set(value).size === value.length;
const positive = value => Number.isSafeInteger(value) && value > 0;
const dated = value => id(value) && isCanonicalGameDate(value);
const before = (a, b) => compareGameDates(a, b) < 0;
const ruleFields = new Set([
  "id", "trigger", "mode", "priority", "officeId", "polityKey", "slot", "from", "until", "source", "uncertainty", "accepted",
  "chain", "powers", "durationDays", "electionDays", "reviewDays", "onExhausted", "requiresConsent",
  "minAge", "maxTerms", "excludedIds", "incompatibleSlots", "authorityId", "memberIds", "quorum", "threshold",
]);
const selectors = ["personId", "officeId", "slot"];
const chainFields = new Set([...selectors, "rank", "requiresConsent", "excluded"]);

// Scenario data describes a finite set of choices. Reject unrecognised
// conditions instead of silently ignoring a restriction on an appointment.
export function validateSuccessionRule(rule) {
  if (!record(rule) || !id(rule.id) || !triggers.includes(rule.trigger) || !modes.includes(rule.mode)) return "Choose a rule id, trigger and succession mode.";
  if (["control", "claim", "recognition", "recovery", "release"].includes(rule.trigger)) return "This fact does not select a successor.";
  if (Object.keys(rule).some(key => !ruleFields.has(key))) return "Unsupported succession rule field.";
  for (const key of ["officeId", "polityKey", "slot", "authorityId", "source"]) {
    if (key in rule && !id(rule[key])) return "Invalid succession reference.";
  }
  if (("accepted" in rule && typeof rule.accepted !== "boolean")
    || ("uncertainty" in rule && typeof rule.uncertainty !== "string")) return "Invalid succession provenance.";
  if (("from" in rule && !dated(rule.from)) || ("until" in rule && !dated(rule.until))
    || (rule.from && rule.until && !before(rule.from, rule.until))) return "Invalid succession rule interval.";
  if ("priority" in rule && !Number.isSafeInteger(rule.priority)) return "Use a whole-number priority.";
  for (const key of ["durationDays", "electionDays", "reviewDays", "quorum", "threshold", "maxTerms"]) {
    if (key in rule && !positive(rule[key])) return "Enter positive whole numbers for intervals, votes and terms.";
  }
  if ("minAge" in rule && (!Number.isSafeInteger(rule.minAge) || rule.minAge < 0)) return "Invalid minimum age.";
  if ("requiresConsent" in rule && typeof rule.requiresConsent !== "boolean") return "Specify whether consent is required.";
  for (const key of ["powers", "memberIds", "excludedIds", "incompatibleSlots"]) {
    if (key in rule && !ids(rule[key])) return "Use distinct references in each list.";
  }
  if (temporary(rule.mode) && !rule.powers?.length) return "Name the powers that can be exercised temporarily.";
  if (rule.trigger === "delegation" && !temporary(rule.mode)) return "A delegation must be temporary.";
  if (rule.trigger === "appointment" && (rule.mode === "automatic" || temporary(rule.mode)) && !rule.authorityId) {
    return "Identify the appointing authority.";
  }
  if (rule.trigger === "death" && rule.mode === "retain") return "A deceased incumbent cannot retain the office.";
  if ("onExhausted" in rule && !["council", "election", "vacant"].includes(rule.onExhausted)) return "Invalid fallback procedure.";
  if ((rule.quorum || rule.threshold) && !rule.memberIds?.length) return "Name the eligible voters.";
  if (rule.memberIds && (!rule.memberIds.length || rule.quorum > rule.memberIds.length || rule.threshold > rule.memberIds.length)) return "Invalid council size or voting threshold.";
  if ("chain" in rule && (!Array.isArray(rule.chain) || rule.chain.length > 256)) return "Invalid succession chain.";
  if ((temporary(rule.mode) || rule.mode === "automatic") && !["appointment", "delegation"].includes(rule.trigger)
    && !rule.chain?.length && !rule.onExhausted) return "Name a successor or a fallback procedure.";
  const seen = new Set();
  let previous = -1;
  for (const [index, node] of (rule.chain || []).entries()) {
    if (!record(node) || Object.keys(node).some(key => !chainFields.has(key))) return "Unsupported successor condition.";
    const keys = selectors.filter(key => key in node);
    if (keys.length !== 1 || !id(node[keys[0]])) return "Name one person, office or post per successor.";
    if (["requiresConsent", "excluded"].some(key => key in node && typeof node[key] !== "boolean")) return "Invalid eligibility condition.";
    const rank = "rank" in node ? node.rank : index;
    if (!Number.isSafeInteger(rank) || rank < 0 || rank < previous) return "Order successors by increasing rank.";
    previous = rank;
    const token = keys[0] + ":" + node[keys[0]];
    if (seen.has(token) || (node.officeId && node.officeId === rule.officeId)) return "Circular succession chain.";
    seen.add(token);
  }
  return "";
}

const personAt = (people, key) => id(key) && Object.hasOwn(people, key) && people[key]?.id === key ? people[key] : null;
function lifeError(person, date) {
  if (!person || (person.knownFrom && before(date, person.knownFrom))) return "Unknown person.";
  if (person.birthDate && (!dated(person.birthDate) || before(date, person.birthDate))) return "Not yet born.";
  if (person.deathDate && (!dated(person.deathDate) || !before(date, person.deathDate))) return "Deceased.";
  return "";
}

function eligibility({ date, people, tenures, office, event }, rule, personId, barred) {
  const person = personAt(people, personId);
  const reason = lifeError(person, date);
  if (reason) return { reason, unresolved: !person || Boolean(person.knownFrom && before(date, person.knownFrom)) };
  if (temporary(rule.mode) && unavailable({ people }, personId, date)) return { reason: "Unable to exercise temporary powers." };
  if (Array.isArray(event?.unavailable) && event.unavailable.includes(personId)) return { reason: "Unavailable on this date." };
  if (barred === personId || rule.excludedIds?.includes(personId)) return { reason: "Excluded from this succession." };
  if (rule.minAge) {
    const birthday = person.birthDate && addGameMonths(person.birthDate, rule.minAge * 12);
    if (!birthday) return { reason: "Age unverified.", unresolved: true };
    if (before(date, birthday)) return { reason: "Below the minimum age." };
  }
  if (rule.maxTerms) {
    const terms = person.termCounts?.[office.id];
    if (!Number.isSafeInteger(terms) || terms < 0) return { reason: "Prior terms unverified.", unresolved: true };
    if (terms >= rule.maxTerms) return { reason: "Term limit reached." };
  }
  const conflict = tenures.some(row => row.polityKey === office.polityKey && row.personId === personId
    && row.capacity === "holder" && (row.officeId === office.id || rule.incompatibleSlots?.includes(row.slot)));
  return conflict ? { reason: "Already holds this office or an incompatible office." } : null;
}

// A slot names the current holder in this jurisdiction. Equal ranks
// and joint holders form one set of candidates, never a lexical tiebreak.
function chooseSuccessor(context, rule, barred, skipped) {
  const { office, tenures } = context;
  const ranks = new Map();
  for (const [index, node] of (rule.chain || []).entries()) {
    if (node.officeId === office.id || (node.slot && node.slot === office.slot)) return { dispute: "Circular succession chain." };
    const rank = node.rank ?? index;
    if (!ranks.has(rank)) ranks.set(rank, []);
    ranks.get(rank).push(node);
  }
  for (const group of ranks.values()) {
    const eligible = new Map();
    for (const node of group) {
      const candidates = node.personId ? [node.personId] : tenures.filter(row => row.capacity === "holder"
        && row.polityKey === office.polityKey && (node.officeId ? row.officeId === node.officeId : row.slot === node.slot))
        .map(row => row.personId);
      if (!candidates.length) skipped.push({ ...node, reason: "No holder of the specified post." });
      for (const personId of candidates) {
        const problem = node.excluded ? { reason: "Excluded by the rule." } : eligibility(context, rule, personId, barred);
        if (problem?.unresolved) return { pending: problem.reason, personId };
        if (problem) skipped.push({ personId, reason: problem.reason });
        else eligible.set(personId, Boolean(eligible.get(personId) || node.requiresConsent));
      }
    }
    if (eligible.size > 1) return { dispute: "Several successors have equal standing.", candidates: [...eligible.keys()].sort() };
    if (eligible.size === 1) {
      const [[personId, requiresConsent]] = eligible;
      return { personId, requiresConsent };
    }
  }
  return {};
}

function voteError({ date, people, event }, rule) {
  if (!rule.memberIds) return event.certified === true ? "" : "A certified result is required.";
  if (!rule.quorum || !rule.threshold || !Array.isArray(event.votes)) return "The voting rules and return must be established.";
  const seen = new Set();
  let approvals = 0;
  for (const vote of event.votes) {
    if (!rule.memberIds.includes(vote?.personId) || seen.has(vote.personId) || typeof vote.approve !== "boolean"
      || lifeError(personAt(people, vote.personId), date) || unavailable({ people }, vote.personId, date)) return "The return contains an ineligible or duplicate vote.";
    seen.add(vote.personId);
    if (vote.approve) approvals++;
  }
  if (seen.size < rule.quorum) return "The council lacks a quorum.";
  return approvals >= rule.threshold ? "" : "The council did not approve the appointment.";
}

function claimOrControl({ event, date, office, people, trigger }, local, out) {
  const capacity = trigger === "claim" ? "claimant" : trigger;
  const personId = event.successorId || event.personId;
  const powers = event.powers ?? office.powers;
  const reject = reason => ({ ...out, status: "rejected", reason });
  const problem = lifeError(personAt(people, personId), date);
  if (problem) return reject(problem);
  if (!ids(powers) || !powers.every(power => office.powers.includes(power))) return reject("Unknown office function.");
  if (event.until && (!dated(event.until) || !before(date, event.until))) return reject("Invalid end of authority.");
  if (event.territory !== undefined && !id(event.territory)) return reject("Identify the territory.");
  if (capacity === "recognition") {
    if (!id(event.observer)) return reject("Identify the recognising observer.");
    const positions = local.filter(row => row.personId === personId && row.capacity !== "recognition"
      && (!row.territory || row.territory === event.territory));
    if (!positions.length || !powers.every(power => positions.some(row => row.powers?.includes(power)))) {
      return reject("Recognition requires an existing position within the same scope.");
    }
  }
  const grant = { personId, capacity, powers: [...powers], basis: event.id };
  if (event.territory) grant.territory = event.territory;
  if (event.until) grant.until = event.until;
  if (capacity === "recognition") {
    grant.observer = event.observer;
    // A changed recognition affects this observer and these functions alone.
    for (const row of local) {
      if (row.capacity !== capacity || row.observer !== event.observer || row.territory !== event.territory) continue;
      const remaining = row.powers.filter(power => !powers.includes(power));
      if (remaining.length === row.powers.length && remaining.length) continue;
      out.endIds.push(row.id);
      if (remaining.length) out.grants.push({ ...grant, personId: row.personId, powers: remaining, basis: row.basis, until: row.until });
    }
  }
  out.grants.push(grant);
  return { ...out, status: "confirmed", reason: "Recorded independently of legal title." };
}

function effectiveRules(rules, office, date, trigger) {
  return rules.filter(rule => rule?.trigger === trigger && (rule.source !== "generated" || rule.accepted === true)
    && (!rule.slot || rule.slot === office.slot) && (!rule.officeId || rule.officeId === office.id)
    && (!rule.polityKey || rule.polityKey === office.polityKey)
    && (!rule.from || !before(date, rule.from)) && (!rule.until || before(date, rule.until)));
}

// An occupied seat is identified by its principal. A vacancy retains its
// former holder until that seat is filled, even in a collective office.
const seatOf = row => row.principalId || row.formerHolderId;
const sameMandate = (a, b) => a.personId === b.personId && a.capacity === b.capacity
  && a.ruleId === b.ruleId && seatOf(a) === seatOf(b) && a.territory === b.territory && a.until === b.until;

const namedSeat = (office, event) => office.collective && event.successorId
  && event.personId !== event.successorId && event.personId;

// Route a returned ballot or consent to its own procedure before comparing
// rule priorities. A failed vote must never become an ordinary appointment.
function appointmentRequests(office, event, open) {
  const personId = event.successorId || event.personId;
  const named = namedSeat(office, event);
  const matching = open.filter(item => ["council", "election", "consent", "appointment"].includes(item.kind)
    && (!item.personId || item.personId === personId) && (!named || seatOf(item) === named));
  const voting = event.certified === true || Array.isArray(event.votes);
  const replies = matching.filter(item => voting ? ["council", "election"].includes(item.kind)
    : item.kind === "consent" && event.consent === true && item.authorityId === event.authorityId);
  return { requests: replies.length ? replies : matching, replying: replies.length > 0 };
}

// A nomination supplies a candidate, never the missing legal basis.
function requestedTransfer(context, rule, local, requests, holder, skipped) {
  const { event, trigger, office, date, people } = context;
  const personId = event.successorId || event.personId;
  const delegation = trigger === "delegation";
  const named = namedSeat(office, event);
  const matches = requests.filter(item => item.ruleId === rule.id);
  if (office.collective && matches.length > 1) return { dispute: "Identify the seat to be filled." };
  const request = matches[0];
  const ballot = ["council", "election"].includes(request?.kind);
  let principalId = delegation ? event.authorityId : request?.principalId;
  if (rule.authorityId && rule.authorityId !== event.authorityId) return { error: "The appointing authority does not match." };
  if (rule.authorityId && personAt(people, rule.authorityId) && unavailable({ people }, rule.authorityId, date)) {
    return { error: "The authority is unavailable." };
  }
  if (delegation) {
    const principal = local.find(row => row.personId === principalId && row.capacity === "holder");
    if (!principal || unavailable({ people }, principalId, date)) return { error: "Only the authorised titleholder may delegate." };
  } else {
    if (rule.trigger !== "appointment" && !request) return { error: "No outstanding request for this appointment." };
    if (!ballot && temporary(rule.mode) && rule.trigger === "appointment") {
      const incumbents = local.filter(row => row.capacity === "holder");
      if (incumbents.length) {
        const principal = event.successorId ? holder : incumbents.length === 1 && incumbents[0];
        if (!principal) return { error: "Identify the holder whose duties are being covered." };
        principalId = principal.personId;
      }
    }
    if (principalId && !local.some(row => row.capacity === "holder" && row.personId === principalId)) {
      return { error: "The temporary assignment has lost its principal." };
    }
    if (ballot || ["council", "election"].includes(rule.mode) || (rule.trigger === "appointment" && rule.memberIds)) {
      const error = voteError(context, rule);
      if (error) return { error };
    }
  }
  const problem = eligibility(context, rule, personId, principalId);
  if (problem) return { error: problem.reason };
  let consent = rule.requiresConsent || request?.kind === "consent" || (rule.trigger === "appointment" && rule.mode === "automatic");
  if (rule.chain?.length && (delegation || rule.trigger === "appointment" || request?.kind === "consent")) {
    // A nominee can lose a qualifying office before agreeing to serve.
    const choice = chooseSuccessor(context, rule, principalId || request?.formerHolderId, skipped);
    if (choice.dispute) return choice;
    if (choice.personId !== personId || choice.pending) return { error: "The candidate is outside the authorised line." };
    consent ||= choice.requiresConsent;
  }
  if (consent && event.consent !== true) return { error: "The candidate has not consented." };
  const mode = ballot ? "automatic" : rule.mode;
  if (named && !holder && !request) return { error: "No matching seat for this appointment." };
  const replacing = temporary(mode) ? [] : local.filter(row => row.capacity === "holder" && (!office.collective || row.personId === named));
  if (replacing.length && (!event.successorId || replacing.length !== 1 || !holder)) return { error: "The office is already occupied." };
  return { personId, principalId, mode, replacing, request, electedAfterInterim: ballot && temporary(rule.mode) };
}

// The ledger supplies a detached, dated snapshot. A confirmed death or
// expiry survives a dispute about its successor. A rejected request has no
// effects at all. The caller assigns durable ids and commits the result once.
export function resolveSuccession(context) {
  const { date, trigger, office, rules = [], people = {}, tenures = [], obligations = [], event = {}, polityKey } = context;
  const out = { endIds: [], grants: [], obligations: [], cancelIds: [], skipped: [] };
  const finish = (status, reason) => ({ ...out, status, reason });
  const confirm = reason => finish("confirmed", reason);
  const reject = reason => ({ endIds: [], grants: [], obligations: [], cancelIds: [], skipped: out.skipped, status: "rejected", reason });
  if (!dated(date) || (event.date && event.date !== date) || !triggers.includes(trigger)
    || !id(office?.id) || !id(office.polityKey) || (polityKey && polityKey !== office.polityKey)
    || !ids(office.powers) || (event.officeId && event.officeId !== office.id)) return reject("Invalid office, trigger or effective date.");
  const due = row => !row.end && row.until === date && ((trigger === "expiry" && row.id === event.tenureId)
    || (trigger === "death" && row.personId === event.personId));
  const active = tenures.filter(row => activeOn(row.from ? row : { ...row, from: date }, date) || due(row));
  context = { ...context, event, people, tenures: active };
  const local = active.filter(row => row.officeId === office.id && row.polityKey === office.polityKey);
  const open = obligations.filter(item => item.officeId === office.id && (!item.polityKey || item.polityKey === office.polityKey));
  const close = rows => {
    for (const row of rows) if (!out.endIds.includes(row.id)) out.endIds.push(row.id);
  };
  const cancel = test => {
    for (const item of open) if (test(item) && !out.cancelIds.includes(item.id)) out.cancelIds.push(item.id);
  };
  const ask = (kind, reason, rule, personId, days, coverage) => {
    const job = { kind, reason };
    if (personId) job.personId = personId;
    if ((kind === "consent" && certain) || (office.collective && holder && out.endIds.includes(holder.id))) job.formerHolderId = subject;
    if (coverage?.formerHolderId) job.formerHolderId = coverage.formerHolderId;
    if (kind === "dispute" && office.collective && context.contestedSeat) job.formerHolderId = context.contestedSeat;
    if (kind === "review" && coverage?.territory) job.territory = coverage.territory;
    if (["consent", "succession", "dispute"].includes(kind) && temporary(rule?.mode) && !certain && holder) {
      job.principalId = subject;
      job.trigger = trigger;
    }
    if ([...open, ...out.obligations].some(item => item.kind === kind && item.ruleId === rule?.id
      && item.personId === personId && item.territory === job.territory && (!office.collective || seatOf(item) === seatOf(job))
      && (kind !== "review" || !item.sourceId || item.sourceId === event.id)
      && !out.cancelIds.includes(item.id))) return;
    if (rule) job.ruleId = rule.id;
    if (rule?.authorityId) job.authorityId = rule.authorityId;
    if (days) job.due = addGameDays(date, days);
    out.obligations.push(job);
  };
  const dispute = (reason, candidates, rule) => {
    ask("dispute", reason, rule);
    if (candidates) out.candidates = candidates;
    return finish("disputed", reason);
  };
  const pending = (reason, rule, personId, kind = "succession") => {
    ask(kind, reason, rule, personId);
    return finish("pending", reason);
  };
  if (["control", "claim", "recognition"].includes(trigger)) return claimOrControl(context, local, out);

  const subject = event.personId;
  const holder = local.find(row => row.capacity === "holder" && row.personId === subject);
  const restorationOf = trigger === "release" ? "detention" : trigger === "recovery" ? "incapacity" : null;
  const principalCoverage = local.filter(row => temporary(row.capacity) && row.principalId === subject
    && (!restorationOf || !row.trigger || row.trigger === restorationOf));
  const endCoverage = () => {
    close(principalCoverage);
    cancel(item => ["consent", "succession", "dispute"].includes(item.kind)
      && item.principalId === subject && (!restorationOf || item.trigger === restorationOf));
    cancel(item => item.kind === "review" && item.personId === subject
      && (!restorationOf || principalCoverage.some(row => row.ruleId === item.ruleId)));
  };
  if (trigger === "recovery" || trigger === "release") {
    if (!holder || lifeError(personAt(people, subject), date)) return reject("Restoration requires a living titleholder.");
    endCoverage();
    return confirm("Temporary cover ended for this titleholder.");
  }

  const appointment = trigger === "appointment";
  const delegation = trigger === "delegation";
  if ((delegation || appointment) && event.polityKey !== undefined && event.polityKey !== office.polityKey) {
    return reject("The requested transfer belongs to another jurisdiction.");
  }
  const expires = trigger === "expiry";
  const certain = ["death", "resignation", "abdication", "expiry"].includes(trigger);
  const endReview = row => cancel(item => item.kind === "review" && item.personId === (row.principalId || row.personId)
    && item.ruleId === row.ruleId && item.formerHolderId === row.formerHolderId && item.territory === row.territory
    && (!row.sourceId || !item.sourceId || item.sourceId === row.sourceId));
  if (expires) {
    const row = local.find(item => item.id === event.tenureId && item.personId === subject);
    if (!row?.until || row.until !== date) return reject("This tenure is not due to expire.");
    close([row]);
    if (row.capacity !== "holder") {
      if (temporary(row.capacity)) endReview(row);
      return confirm("The mandate expired without conferring a title.");
    }
  }
  if (trigger === "death") {
    const ended = local.filter(row => row.personId === subject);
    close(ended);
    for (const row of ended) if (temporary(row.capacity)) endReview(row);
    cancel(item => item.personId === subject && ["consent", "review", "appointment"].includes(item.kind));
    if (!holder) return confirm("The deceased held no legal title here.");
  }
  if (!appointment && !delegation && !holder) return reject("No matching legal title.");
  if (certain) {
    close([holder]);
    endCoverage();
  }
  if ((appointment || delegation) && event.disputed) return dispute("Competing assignments require a decision.");

  let applicable = effectiveRules(rules, office, date, trigger);
  const { requests, replying } = appointment ? appointmentRequests(office, event, open) : { requests: [] };
  if (appointment && (replying || !applicable.length)) {
    applicable = rules.filter(rule => requests.some(item => item.ruleId === rule.id)
      && effectiveRules([rule], office, date, rule.trigger).length);
  }
  const priority = applicable.reduce((highest, rule) => Math.max(highest, rule.priority ?? 0), -Infinity);
  const leading = applicable.filter(rule => (rule.priority ?? 0) === priority);
  if (leading.length > 1) return dispute("Contradictory rules have the same priority.");
  const rule = leading[0];
  if (!rule) {
    if (certain) return pending("The office is vacant. No succession procedure is established.");
    if (appointment || delegation) return reject("No provision authorises this act.");
    return confirm("No provision changes the legal title.");
  }
  const invalid = validateSuccessionRule(rule);
  if (invalid) return dispute(invalid);
  if (rule.powers?.some(power => !office.powers.includes(power))) return dispute("The rule names a power outside this office.");
  if ([rule.durationDays, rule.electionDays, rule.reviewDays].some(days => days && !addGameDays(date, days))) {
    return dispute("The rule exceeds the calendar range.");
  }
  if (rule.mode === "retain" || rule.mode === "vacant") {
    if (appointment || delegation) return reject("This rule does not permit the requested transfer.");
    if (rule.mode === "vacant") {
      close([holder]);
      endCoverage();
    }
    return confirm(out.endIds.includes(holder.id) ? "The title remains vacant." : "The title is retained.");
  }

  if (!appointment && !delegation && !temporary(rule.mode) && !certain) {
    close([holder]);
    endCoverage();
  }
  let mode = rule.mode;
  let electedAfterInterim = false;
  let request;
  let principalId;
  let personId;
  if (appointment || delegation) {
    const choice = requestedTransfer(context, rule, local, requests, holder, out.skipped);
    if (choice.error) return reject(choice.error);
    if (choice.dispute) return dispute(choice.dispute, choice.candidates);
    ({ personId, principalId, mode, electedAfterInterim, request } = choice);
    close(choice.replacing);
  } else {
    if (temporary(mode) && !certain) principalId = subject;
    // The election is required even if no acting official is eligible.
    if (temporary(mode) && rule.electionDays) ask("election", "Hold the required election.", rule, undefined, rule.electionDays);
    if (mode === "automatic" || temporary(mode)) {
      const choice = chooseSuccessor(context, rule, subject, out.skipped);
      if (choice.dispute) return dispute(choice.dispute, choice.candidates, rule);
      if (choice.pending) return pending(choice.pending, rule, choice.personId);
      personId = choice.personId;
      if (!personId) {
        if (!rule.onExhausted) return pending("No eligible successor is established.", rule);
        mode = rule.onExhausted;
      } else if ((rule.requiresConsent || choice.requiresConsent) && !(event.consent === true && event.successorId === personId)) {
        return pending("The eligible successor must consent.", rule, personId, "consent");
      }
    }
    if (mode === "vacant") return confirm("No eligible successor. The office remains vacant.");
    if (mode === "election" || mode === "council") {
      ask(mode, mode === "election" ? "Hold the required election." : "Convene the eligible members.", rule, undefined, rule.electionDays);
      return confirm("Selection awaits the required decision.");
    }
  }

  const capacity = temporary(mode) ? mode : "holder";
  const allowed = electedAfterInterim ? office.powers : rule.powers ?? office.powers;
  // A writ may narrow even a full title. Automatic succession derives its
  // terms from the law alone, never from incidental event fields.
  const assignment = delegation || appointment;
  const principal = principalId && local.find(row => row.personId === principalId && row.capacity === "holder");
  const inherited = principal && !assignment ? allowed.filter(power => principal.powers.includes(power)) : allowed;
  const powers = assignment && event.powers !== undefined ? event.powers : inherited;
  if (!ids(powers) || !powers.every(power => allowed.includes(power) && office.powers.includes(power))
    || (!powers.length && (temporary(capacity) || (assignment && event.powers !== undefined)))) {
    return reject("The requested powers exceed the provision.");
  }
  const grant = { personId, capacity, powers: [...powers], basis: rule.id, ruleId: rule.id, trigger: rule.trigger };
  if (principalId) grant.principalId = principalId;
  if (rule.durationDays && !electedAfterInterim) grant.until = addGameDays(date, rule.durationDays);
  if (assignment && event.until !== undefined) {
    if (!dated(event.until) || !before(date, event.until) || (grant.until && before(grant.until, event.until))) return reject("Invalid assignment interval.");
    grant.until = event.until;
  }
  if (principalId) {
    if (principal && !powers.every(power => principal.powers.includes(power))) {
      return reject("The principal lacks the requested powers.");
    }
    if (principal?.until && (!grant.until || before(principal.until, grant.until))) grant.until = principal.until;
    if (principal?.territory !== undefined) {
      if (!id(principal.territory)) return reject("Invalid territorial mandate.");
      grant.territory = principal.territory;
    }
  }
  if (assignment && event.territory !== undefined) {
    if (!id(event.territory) || (grant.territory && grant.territory !== event.territory)) {
      return reject("The assignment requires a territory within the principal's remit.");
    }
    grant.territory = event.territory;
  }
  const former = request?.formerHolderId || (holder && out.endIds.includes(holder.id) ? subject : undefined);
  if (capacity === "holder") {
    const sameSeat = row => !office.collective || row === request || (former && (seatOf(row) === former
      || (row.kind === "review" && row.personId === former)));
    close(local.filter(row => temporary(row.capacity) && sameSeat(row)));
    cancel(item => sameSeat(item) && ["election", "council", "consent", "succession", "appointment", "dispute", "review"].includes(item.kind));
  } else {
    if (office.collective && former) grant.formerHolderId = former;
    const previous = local.filter(row => temporary(row.capacity) && !out.endIds.includes(row.id)
      && (!office.collective || seatOf(row) === seatOf(grant))
      && (!row.territory || !grant.territory || row.territory === grant.territory));
    const repeated = previous.filter(row => row.from === date && sameMandate(row, grant));
    grant.powers = powers.filter(power => !repeated.some(row => row.powers.includes(power)));
    if (!grant.powers.length) return confirm("These temporary powers have already been assigned.");
    if (previous.some(row => row.powers.some(power => grant.powers.includes(power)))) {
      return dispute("Temporary assignments overlap.", undefined, rule);
    }
    if (appointment && rule.electionDays) ask("election", "Hold the required election.", rule, undefined, rule.electionDays, grant);
    if (rule.reviewDays) ask("review", "Review temporary authority.", rule, principalId || personId, rule.reviewDays, grant);
    if (request?.kind === "consent") cancel(item => item === request);
  }
  out.grants.push(grant);
  return confirm(capacity === "holder" ? "The title transferred under the applicable rule." : "Only temporary powers transferred.");
}

// Use the rule behind the actual grant. A lower-priority or future law
// cannot make two otherwise compatible offices exclusive.
function excludesPost(rules, office, date, grant, slot) {
  return effectiveRules(rules, office, date, grant.trigger)
    .some(rule => rule.id === grant.ruleId && rule.incompatibleSlots?.includes(slot));
}

// Compare independently lawful grants. Sorting source identifiers must
// not decide a contested seat or select one of two incompatible offices.
export function resolveSimultaneousTransfers(context, alternatives = []) {
  const answer = resolveSuccession(context);
  const grant = answer.grants[0];
  const { event, office, date, tenures = [], obligations = [] } = context;
  if (!grant || answer.status !== "confirmed" || !["appointment", "delegation"].includes(context.trigger)) return answer;
  const seat = (proposal, result) => namedSeat(office, proposal)
    || obligations.find(o => o.formerHolderId && result.cancelIds.includes(o.id))?.formerHolderId;
  const disputed = new Set();
  for (const other of alternatives) {
    if (!other || other.id === event.id || other.date !== date || other.polityKey !== office.polityKey
      || !["appointment", "delegation"].includes(other.kind)) continue;
    if (other.slot !== office.slot) {
      if (context.trigger !== "appointment" || other.kind !== "appointment" || grant.capacity !== "holder"
        || (other.successorId || other.personId) !== grant.personId) continue;
      const post = Object.values(context.otherOffices || {}).find(row =>
        row.polityKey === office.polityKey && row.slot === other.slot);
      if (!post) continue;
      const rules = (context.otherRules || []).filter(rule => rule.slot === post.slot);
      const rival = resolveSuccession({ ...context, office: post, rules, event: other,
        obligations: context.otherObligations || [] });
      const theirs = rival.grants[0];
      if (rival.status === "confirmed" && theirs?.capacity === "holder" && theirs.personId === grant.personId
        && (excludesPost(context.rules, office, date, grant, post.slot)
          || excludesPost(rules, post, date, theirs, office.slot))) {
        return resolveSuccession({ ...context, contestedSeat: seat(event, answer), event: { ...event, disputed: true } });
      }
      continue;
    }
    // A previous row may already have granted its *uncontested* functions.
    // Exclude that row's own grant while checking its original request.
    const rival = resolveSuccession({ ...context, trigger: other.kind, event: other,
      tenures: tenures.filter(t => t.sourceId !== other.id || t.from !== date) });
    const theirs = rival.grants[0];
    if (rival.status !== "confirmed" || !theirs) continue;
    if (grant.capacity === "holder" && theirs.capacity === "holder") {
      const current = seat(event, answer);
      const competing = seat(other, rival);
      const sameSeat = !office.collective || (current && current === competing);
      const samePerson = grant.personId === theirs.personId;
      const differentTerms = grant.until !== theirs.until || grant.territory !== theirs.territory
        || grant.powers.length !== theirs.powers.length || !grant.powers.every(power => theirs.powers.includes(power));
      if ((sameSeat && (!samePerson || differentTerms)) || (samePerson && current && competing && current !== competing)) {
        return resolveSuccession({ ...context, contestedSeat: current, event: { ...event, disputed: true } });
      }
    } else if (temporary(grant.capacity) && temporary(theirs.capacity) && !sameMandate(grant, theirs)
      && (!office.collective || seatOf(grant) === seatOf(theirs))
      && (!grant.territory || !theirs.territory || grant.territory === theirs.territory)) {
      for (const power of grant.powers) if (theirs.powers.includes(power)) disputed.add(power);
    }
  }
  if (!disputed.size) return answer;
  const powers = grant.powers.filter(power => !disputed.has(power));
  const conflict = resolveSuccession({ ...context, event: { ...event, disputed: true } });
  if (!powers.length) return conflict;
  const partial = resolveSuccession({ ...context, event: { ...event, powers } });
  if (partial.status !== "confirmed") return conflict;
  return { ...partial, status: "disputed", reason: "Only uncontested temporary powers transferred.",
    obligations: [...partial.obligations, ...conflict.obligations] };
}
