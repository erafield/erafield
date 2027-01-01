/*! erafield - public election reports from settled returns. AGPL-3.0-or-later. */
import { readPoliticalArticle } from "../../runtime/politicalNarrative.js";
import { getPoliticalProfile, politicalSystemTypeOf } from "../../runtime/politicalActors.js";
import { isPublicPoliticalEvidence } from "../../runtime/politicalConsequences.js";
import { canonicalTurnEventRound } from "../../runtime/eventIdentity.js";
import { normalizeEventPlace, normalizeEventPlaces } from "../../runtime/eventPlaces.js";
import { uiString } from "../../runtime/translator.js";

const list = value => Array.isArray(value) ? value : [];
const partyName = party => party?.shortName || party?.name;
const held = row => row?.kind === "election" && row.status === "confirmed" && row.result?.outcome === "held";

function legislativeReport(polity, result, parties) {
  const capacity = result.legislatureSeats;
  if (result.unopposed) return {
    title:uiString("{{polity}} returns an unopposed legislature",{polity}),
    description:uiString("There was one nominee for each of the {{seats}} seats. No party breakdown was reported. The government remains in office.",{seats:capacity}),
  };
  const majority = Math.floor(capacity / 2) + 1;
  const roster = new Map(parties.map(party => [party.id, party]));
  const rows = [...result.results].sort((a,b) => b.seats - a.seats);
  const first = rows[0];
  const party = partyName(roster.get(first.partyId)) || first.partyId;
  const aggregate = !first.seats || roster.get(first.partyId)?.residual;
  const tied = first.seats === rows[1]?.seats;
  const outright = first.seats >= majority;
  const resized = result.explanation?.previousSize>0 && result.explanation.previousSize!==capacity;
  const twoThirds = capacity>0 && first.seats*3 >= 2*capacity;
  const title = aggregate ? uiString("{{polity}} confirms its parliamentary election results", {polity})
    : twoThirds ? uiString("{{party}} secures a two-thirds parliamentary majority in {{polity}}", {party, polity})
    : outright ? uiString("{{party}} wins a parliamentary majority in {{polity}}", {party, polity})
    : tied ? uiString("No party takes the lead in {{polity}}’s parliamentary election", {polity})
    : uiString("{{party}} leads a divided parliament in {{polity}}", {party, polity});
  const total = {party, seats:first.seats, capacity, majority};
  const digest = aggregate ? uiString("The new chamber has {{capacity}} seats. An outright majority requires {{majority}}.", total)
    : twoThirds ? uiString("{{party}} won {{seats}} of {{capacity}} seats, enough for a two-thirds majority. An outright majority required {{majority}}.", total)
    : outright
    ? uiString("{{party}} won {{seats}} of {{capacity}} seats, giving it an outright majority. The threshold was {{majority}}.", total)
    : tied ? uiString("No party won the {{majority}} seats needed for a majority in the {{capacity}}-seat chamber.", total)
    : uiString("{{party}} won {{seats}} of {{capacity}} seats. It needs allies to reach a majority of {{majority}}.", total);

  // A missing pre-election figure is unknown, even when the new figure is zero.
  const tally = rows.map(({partyId, seats}) => {
    const before = roster.get(partyId);
    const name = partyName(before) || partyId;
    if (resized || !Number.isInteger(before?.seats)) return uiString("{{name}} {{seats}}", {name, seats});
    const change = seats - before.seats;
    return uiString("{{name}} {{seats}} ({{change}})", {name, seats, change:change > 0 ? "+" + change : change});
  });
  if (result.legislatureIndependentSeats) tally.push(uiString("Independents {{seats}}", {seats:result.legislatureIndependentSeats}));
  if (result.legislatureVacancies) tally.push(uiString("Vacant {{seats}}", {seats:result.legislatureVacancies}));
  const details = resized ? uiString("The chamber changed from {{old}} to {{next}} seats.\n{{tally}}",
    {old:result.explanation.previousSize,next:capacity,tally:tally.join(", ")})
    : uiString("Seat totals (changes in parentheses)\n{{tally}}", {tally:tally.join(", ")});
  const estimate = result.system==="district-runoff"
    ? [result.estimatedDistricts ? uiString("Districts were estimated from national support and the outgoing chamber.") : "",
      result.runoffCount ? uiString("Of {{count}} district runoffs, {{reversals}} went to a candidate who trailed in the first round. Vote shares refer to the first round.",{count:result.runoffCount,reversals:result.reversals})
      : uiString("Every district had a first-round majority.")].filter(Boolean).join(" ")
    : result.explanation?.method==="proportional seat estimate"
    ? uiString("Seats are estimated proportionally because the scenario has no electoral law.")
    : result.explanation?.method==="opening chamber estimate"
    ? uiString("Seat estimates reflect the starting chamber and campaign changes. The scenario has no electoral law.") : "";
  return {title, description:[digest,estimate,details].filter(Boolean).join("\n\n"), digest};
}

function candidate(parties, id) {
  const matches = parties.filter(({leader}) => isPublicPoliticalEvidence(leader) && (leader?.id || leader?.name || leader) === id);
  if (matches.length !== 1) return null;
  const {leader} = matches[0];
  const name = typeof leader === "string" ? leader : leader.name;
  if (!name) return null;
  const party = partyName(matches[0]);
  return {name, label:party ? uiString("{{name}} ({{party}})", {name, party}) : name};
}

// Preserve the public election-day name if the party later changes leaders.
export function snapshotCandidates(world, record) {
  const parties = list(getPoliticalProfile(world,record.polityKey)?.parties);
  for (const entry of list(record.result.results)) {
    if (!entry.candidateId || entry.nomineePartyId || entry.candidateName) continue;
    const name = candidate(parties,entry.candidateId)?.name;
    if (name) entry.candidateName = name;
  }
}

function executiveReport(polity, result, parties, system) {
  const winner = result.results.find(row => row.candidateId === result.winnerId);
  const second = result.results.filter(row => row !== winner).sort((a,b) => b.votes - a.votes);
  const identify = entry => {
    if (!entry.nomineePartyId) {
      if (entry.candidateName && result.explanation?.method==="candidate estimates")
        return {name:entry.candidateName,label:entry.candidateName};
      return candidate(parties,entry.candidateId);
    }
    const sponsor = parties.find(p=>p.id===entry.nomineePartyId);
    if (!entry.candidateName || !sponsor) return null;
    const name = entry.candidateName;
    return {name,label:uiString("{{name}} ({{party}})",{name,party:partyName(sponsor)})};
  };
  const elected = identify(winner);
  const runner = second[0] && second[0].votes !== second[1]?.votes && identify(second[0]);
  // Direct simulations use relative weights. Never publish those as a turnout.
  const share = row => Number((100 * row.votes / result.totalVotes).toFixed(2));
  const name = elected?.name || uiString("The winning candidate");
  const title = !elected ? uiString("{{polity}} confirms its executive election result", {polity})
    : result.kind === "head-of-government"
    ? uiString("{{name}} wins the head of government election in {{polity}}", {name, polity})
    : politicalSystemTypeOf(system) === "presidential_republic"
      ? uiString("{{name}} wins the presidential election in {{polity}}", {name, polity})
      : uiString("{{name}} wins the head of state election in {{polity}}", {name, polity});
  const lead = {winner:elected?.label || name, share:share(winner)};
  const digest = result.system === "indirect"
    ? uiString("{{winner}} secured {{share}}% of the electors’ votes.", lead)
    : uiString("{{winner}} won {{share}}% of the vote.", lead);
  const lines = [digest];
  if (runner) lines.push(uiString("{{runner}} finished second with {{share}}%.", {runner:runner.label, share:share(second[0])}));
  lines.push(uiString("Taking office requires a separate inauguration."));
  return {title, description:lines.join(" "), digest};
}

// Read the roster before applying the seat operations. The simulation basis
// belongs to the evidence record, never to the public count or headline.
export function electionReport(world, record) {
  if (!held(record)) return null;
  const {polityKey, result} = record;
  const actor = getPoliticalProfile(world, polityKey);
  const parties = list(actor?.parties);
  if (result.kind === "legislative") return legislativeReport(polityKey, result, parties);
  return executiveReport(polityKey, result, parties, actor?.politicalSystem);
}

// Only native evidence can identify a failed report. The generated article
// may be inaccurate and may already have been replaced during proof binding.
const expectedKind = new Map([
  ["party seat result", "legislative"],
  ["headOfState", "head-of-state"],
  ["headOfGovernment", "head-of-government"],
]);
const legacyBallot = row => row?.kind === "legacy" && row.result?.op === "election";

function unsettledContest(event) {
  const rows = list(event?.politicalOutcomes);
  const elections = rows.filter(row => row?.kind === "election");
  const legacy = rows.filter(legacyBallot);
  if (elections.length > 1 || legacy.length > 1) return null;
  const ballot = elections[0] || legacy[0];
  if (!ballot?.polityKey || event.scriptedBeat || !isPublicPoliticalEvidence(event)) return null;
  const {polityKey, result} = ballot;
  const id = result?.subject?.electionId || result?.id;
  let kind = result?.kind || result?.subject?.electionKind;
  for (const row of rows) {
    if (row?.polityKey !== polityKey || row.actionId || !["pending", "partial"].includes(row.status)) return null;
    if (row === ballot || legacyBallot(row)) continue;
    const subject = row.result?.subject;
    // A refused attempt to install this very winner may accompany the
    // unproved count. Never absorb another appointment or formation.
    if (id && subject?.electionId === id && row.kind === "leadership" && subject.act === "inauguration") continue;
    if (row.kind !== "legacy") return null;
    if (row.reason === "An election requires a certified return and a separate act for any transfer of office.") continue;
    const expected = list(row.result?.expected);
    if (!["election-result", "leadership", "leadership-result"].includes(row.reason) || expected.length !== 1) return null;
    const hint = expectedKind.get(expected[0]);
    if (!hint || (kind && kind !== hint)) return null;
    kind = hint;
  }
  return {polityKey, id, kind, ballot};
}

export function pendingElectionReport(event) {
  const contest = unsettledContest(event);
  if (!contest) return null;
  const {polityKey:polity, kind, ballot} = contest;
  const title = kind === "legislative" ? uiString("Parliamentary count in {{polity}} awaits confirmation", {polity})
    : kind === "head-of-state" ? uiString("Head of state vote in {{polity}} awaits confirmation", {polity})
    : kind === "head-of-government" ? uiString("Head of government vote in {{polity}} awaits confirmation", {polity})
    : uiString("Election result in {{polity}} awaits confirmation", {polity});
  let description;
  switch (ballot.reason) {
    case "Identify the office on the national ballot.":
    case "Multiple national contests need distinct office assignments.":
    case "The election kind is missing or conflicts with the scenario.":
      description = uiString("The election calendar does not clearly identify which office or chamber is up for election.");
      break;
    case "Party leaders do not identify distinct candidates.":
    case "Two identifiable public candidates are needed.":
    case "The public candidate roster needs clarification.":
    case "The named finalists need matching public candidate identities.":
      description = uiString("The candidates on the ballot have yet to be verified.");
      break;
    case "The number of contested chamber seats is unknown.":
    case "Unknown chamber size.":
    case "Check independent and vacant seats.":
      description = uiString("The number of seats up for election remains unclear, so the final seat totals cannot be confirmed.");
      break;
    case "The election settings no longer match the contest.":
      description = uiString("The election schedule or rules no longer match this ballot. Check the office, date and chamber size.");
      break;
    case "A district count is invalid or tied at a qualifying place.":
      description = uiString("The district count needs review. A tied qualifying place or a tied runoff cannot be decided by party order.");
      break;
    case "Supply one ballot per district, up to 2000 districts.":
    case "Use distinct parties and at most 100000 district and party combinations.":
    case "Each district needs a distinct identifier.":
    case "District votes must be complete, identify existing parties and reconcile to each district total.":
    case "The district ballots cannot be reconciled.":
    case "District returns are needed under this election system.":
      description = uiString("The national tally alone cannot determine the seat distribution. Individual district results are still needed.");
      break;
    case "Public support or prior representation is needed.":
    case "A distinct public electoral party roster is required.":
      description = uiString("There is too little information about the competing parties to establish a result.");
      break;
    case "No supported rule for this executive ballot.":
    case "Invalid electoral rules.":
    case "Check the legislative election rules.":
      description = uiString("The rules for deciding this election remain unclear.");
      break;
    case "Runoff required.":
      description = uiString("The first round produced no winner. The two leading candidates will need a runoff.");
      break;
    case "Vote totals do not reconcile.":
      description = uiString("The reported vote totals do not add up. The result cannot be certified from this count.");
      break;
    case "Missing electoral rules or a certified direct presidential final.":
    case "Missing rule, district count, allocation or tie-break.":
    case "Winner not established by the electoral rules.":
      description = uiString("The available count does not establish a result under the election rules.");
      break;
    case "Unknown party in electoral return.":
      description = uiString("The count includes a party that could not be identified. The seat allocation remains unverified.");
      break;
    default:
      description = kind === "legislative"
        ? uiString("The reported figures do not establish how all the seats were allocated.")
        : uiString("The available returns do not establish a winner. No change of office follows from this report.");
  }
  return {title, description, digest:description};
}

const present = value => Array.isArray(value) ? value.length > 0 : Boolean(value);
function standalone(event, polityKey, {protectedIds, generatedTimeline}) {
  // A retained public newspaper article is distinct from the final count.
  if (readPoliticalArticle(event)) return false;
  // Only a freshly generated segment can omit the fields added by normalization.
  const generated = generatedTimeline === true;
  if (!event.politicalOutcomeIncomplete || protectedIds?.has(event.id)
      || ["draft","proposed","rejected"].includes(event.status)
      || (event.source !== "ai" && !(generated && event.source == null))
      || (!["world", "politics"].includes(event.kind) && !(generated && event.kind == null))
      || event.agency || event.warId || event.campaignId || event.sourceEventRef || event.quote
      || event.sourceEventId || event.orderClaimEvidence || event.interactiveTranscript || event.publicStatement || event.npcReaction
      || list(event.concerns).some(key => key !== polityKey)
      || list(event.politicalOutcomes).some(row => row.status !== "pending")) return false;
  return ![event.storylineIds, event.combatants, event.actionIds, event.sourceEventIds, event.sourceEventRefs,
    ...Object.values(event.impacts || {})].some(present);
}

// Places are map links, not political operations. Preserve both originals
// when normalization would discard a point, collide by name or hit the cap.
function transferPlaces(source, target) {
  if (!present(source.places)) return target;
  if (!Array.isArray(source.places) || (target.places != null && !Array.isArray(target.places))) return null;
  const combined = [...list(target.places), ...source.places].map(normalizeEventPlace);
  const places = normalizeEventPlaces(combined);
  const saved = new Set(places.map(place => JSON.stringify(place)));
  if (combined.some(place => !place || !saved.has(JSON.stringify(place)))) return null;
  return {...target, places};
}

function sameBallot(event, contest, row) {
  if (row.polityKey !== contest.polityKey || (contest.kind && row.result.kind !== contest.kind)) return false;
  return contest.id ? row.result.id === contest.id
    : event.date && (row.date === event.date || row.result.heldDate === event.date);
}

function referencedByAnother(events, source) {
  if (!source.id) return false;
  const id = JSON.stringify(source.id);
  return events.some(event => event !== source && JSON.stringify(event)?.includes(id));
}

// Pass only accepted native reports as generated. Preserve partial counts
// and unresolved contests as evidence against a guess based on date alone.
export function reconcileElectionTimeline(events, generated, options = {}) {
  const sources = list(events);
  const receipts = list(generated);
  const confirmed = receipts.filter(event => isPublicPoliticalEvidence(event)
    && !["draft","proposed","rejected"].includes(event.status)
    && !event.scriptedBeat && !event.politicalOutcomeIncomplete && event.politicalOutcomes?.length === 1
    && held(event.politicalOutcomes[0]));
  const alternatives = [...list(options.contests)];
  for (const event of [...sources,...receipts]) {
    for (const row of list(event?.politicalOutcomes)) {
      if (row?.kind !== "election" || !row.result?.id) continue;
      alternatives.push({...row.result, polityKey:row.polityKey, latestDate:row.date});
    }
  }
  const replacements = new Map();
  const retained = sources.flatMap(event => {
    if (!event?.politicalOutcomeIncomplete || (options.retainPlaces && present(event.places))) return [event];
    const contest = unsettledContest(event);
    if (!contest || !standalone(event, contest.polityKey, options)) return [event];
    const matching = confirmed.filter(item => sameBallot(event, contest, item.politicalOutcomes[0]));
    if (matching.length !== 1 && !options.displayOnly && !present(event.places)) {
      return [{...event, ...pendingElectionReport(event)}];
    }
    if (matching.length !== 1) return [event];
    const [target] = matching;
    const proof = target.politicalOutcomes[0];
    if (!contest.id && alternatives.some(row => row.polityKey === contest.polityKey
        && row.latestDate === event.date && row.id !== proof.result.id
        && (!contest.kind || row.kind === "unspecified" || contest.kind === row.kind))) return [event];
    if (options.displayOnly) {
      const round = canonicalTurnEventRound(event);
      if (round == null || canonicalTurnEventRound(target) !== round || target.date !== event.date
          || event.id === target.id || proof.eventId !== target.id || proof.date !== target.date
          || event.politicalOutcomes.some(row => row.date !== event.date || row.eventId !== event.id)) return [event];
    }
    if (options.displayOnly || present(event.places)) {
      if (target.source !== "ai" || target.kind !== "politics" || proof.result.simulated !== true
          || proof.result.scope !== "national" || !proof.result.id || event.concerns?.length !== 1
          || target.concerns?.length !== 1 || target.concerns[0] !== contest.polityKey) return [event];
    }
    const updated = transferPlaces(event, replacements.get(target) || target);
    if (!updated || referencedByAnother(sources,event)) return [event];
    if (updated !== target) replacements.set(target,updated);
    return [];
  });
  const replace = event => replacements.get(event) || event;
  return {retained:retained.map(replace), generated:receipts.map(replace)};
}

// Array-only callers cannot retain transferred links.
export function reconcileElectionReports(events, confirmedEvents, options = {}) {
  return reconcileElectionTimeline(events, confirmedEvents, {...options,retainPlaces:true}).retained;
}

// Display only. Never feed projected cards into replay, settlement or saves.
export function projectElectionTimeline(events, {protectedIds} = {}) {
  if (!list(events).some(event => event?.politicalOutcomeIncomplete && unsettledContest(event))) return events;
  const receipts = events.filter(event => list(event?.politicalOutcomes).some(held));
  if (!receipts.length) return events;
  const {retained} = reconcileElectionTimeline(events, receipts, {displayOnly:true, protectedIds});
  return retained.length === events.length ? events : retained;
}
