/*! erafield - public evidence for contest identification and pre-ballot context. AGPL-3.0-or-later. */
import { compareGameDates as compare, isCanonicalGameDate as date } from "../../runtime/gameDates.js";
import { ballotRoster, electionSettingsFor } from "../../runtime/electionSettings.js";
import { contestedChamber } from "../../runtime/electionReform.js";
import { electionAssessmentEvidence } from "../../runtime/electionAssessmentEvidence.js";
import { ELECTION_KINDS } from "../../runtime/electionSchedule.js";
import { isPublicPoliticalEvidence } from "../../runtime/politicalConsequences.js";
import { resolvePoliticalIdentity } from "../../runtime/politicalIdentity.js";

const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.trim() : "";
const exact = (value, limit = 180) => text(value) && text(value) === value && value.length <= limit;
const visible = (item, cutoff) => isPublicPoliticalEvidence(item) && !item.stale &&
  (item.date == null || date(item.date) && compare(item.date, cutoff) <= 0);

const percent = value => Number.isFinite(value) && value >= 0 && value <= 100;

function startingPosition(party, cutoff) {
  const reading = party.support;
  const share = typeof reading === "number" ? reading :
    visible(reading, cutoff) && reading.basis !== "campaign-derived" ? reading.percent : null;
  return {
    ...(percent(share) && {supportPercent:share}),
    ...(Number.isSafeInteger(party.seats) && party.seats >= 0 && {seatsHeld:party.seats}),
  };
}

function person(holder, cutoff) {
  if (!visible(holder, cutoff)) return;
  const name = typeof holder === "string" ? holder : holder.name;
  if (holder.id != null && !exact(holder.id)) return;
  if (!text(name) && !holder.id) return;
  return { ...(holder.id && {id:holder.id}), name:text(name).slice(0,120) };
}

function publicRules(rules, settings) {
  const system = rules?.system;
  if (!["mixed","pr","fptp","district-runoff","indirect","plurality","runoff"].includes(system)) return {};
  const result = {system};
  const positive = n => Number.isSafeInteger(n) && n > 0;
  if (system === "mixed" || system === "pr") {
    if (["largest-remainder","dhondt","sainte-lague"].includes(rules.method)) result.method = rules.method;
    if (percent(rules.thresholdPercent)) result.thresholdPercent = rules.thresholdPercent;
  }
  if (system === "mixed" && ["parallel","compensatory"].includes(rules.mixedMode)) result.mixedMode = rules.mixedMode;
  if(system==="district-runoff" && settings?.runoffDate)result.runoffDate=settings.runoffDate;
  if (["mixed","fptp","district-runoff"].includes(system) && positive(rules.districtCount)) result.districtCount = rules.districtCount;
  if (system === "indirect") {
    if (positive(rules.electorCount)) result.electorCount = rules.electorCount;
    if (["majority","plurality"].includes(rules.method)) result.method = rules.method;
  }
  if (system === "runoff") {
    if (settings?.runoffDate) result.runoffDate = settings.runoffDate;
    if (Array.isArray(rules.finalists) && rules.finalists.length === 2 && rules.finalists.every(id => exact(id))) {
      result.finalists = [...rules.finalists];
    }
  }
  return result;
}

// Only public evidence crosses this boundary. Do not copy entire actors,
// campaign records, rules or officeholders into the request. The caller supplies
// a snapshot at the ballot and can narrow the date for earlier previews.
export function electionContext(world, row, {asOf = row?.latestDate, assessmentKind} = {}) {
  if (row?.scope !== "national" || !exact(row.polityKey) || !exact(row.id, 512) ||
      !ELECTION_KINDS.includes(row.kind) || !date(asOf) || !date(row.earliestDate) ||
      !date(row.latestDate) || compare(row.earliestDate, row.latestDate) > 0) return null;
  const cutoff = compare(row.latestDate, asOf) < 0 ? row.latestDate : asOf;
  const actor = resolvePoliticalIdentity(world, row.polityKey)?.actor;
  const government = actor?.government;
  if (![row, actor, government].every(item => visible(item, cutoff))) return null;

  if (assessmentKind !== undefined && (!["legislative","head-of-state","head-of-government"].includes(assessmentKind) ||
      (row.kind !== "unspecified" && row.kind !== assessmentKind))) return null;
  const governs = new Set([...list(government.rulingPartyIds), ...list(government.coalitionPartyIds)]);
  const settings = electionSettingsFor(actor,row);
  if (!settings && list(government.electionSettings).some(entry=>entry?.electionId===row.id)) return null;
  if (row.rules != null && !visible(row.rules, cutoff)) return null;
  const rules = publicRules(row.rules,settings);
  const electionKind = assessmentKind || row.kind;
  const chamber = electionKind === "legislative" ? contestedChamber(actor,row,settings) : null;
  if (chamber?.reason) return null;
  const roster = ballotRoster(list(actor.parties),settings);
  if (roster.length > 96) return null;
  const ids = new Set();
  const parties = [];
  for (const party of roster) {
    // A clipped identity or incomplete roster could point to a different candidate.
    if (!visible(party, cutoff) || !exact(party.id) || ids.has(party.id)) return null;
    ids.add(party.id);
    const leader = person(party.leader, cutoff);
    if (assessmentKind) {
      if (party.residual || party.role === "banned") continue;
      if (electionKind !== "legislative" && (!leader ||
          (party.leader?.scope && party.leader.scope !== "national") ||
          (rules.finalists && !rules.finalists.includes(leader.id || leader.name)))) continue;
    }
    parties.push({id:party.id, name:text(party.name || party.shortName).slice(0,120), leader,
      ...(assessmentKind && {governs:governs.has(party.id), ...startingPosition(party, cutoff)}), ...(party.residual && {residual:true})});
  }
  // Identification may require a public campaign record. An assessment uses
  // just the structured roster, incumbents and contest, without narrative hints.
  if (assessmentKind && parties.length < 2) return null;
  if (rules.finalists?.some(id => !parties.some(p => (p.leader?.id || p.leader?.name) === id))) return null;
  // Only expose dated facts relevant to this public roster. The native
  // simulation rechecks the ledger independently on receipt.
  const verifiedFactors = assessmentKind ? electionAssessmentEvidence(world,row,actor,assessmentKind,cutoff)
    .filter(item => parties.some(p => p.id === item.partyId) && date(item.date) && compare(item.date,cutoff) <= 0)
    .map(({partyId,condition,date}) => ({partyId,condition,date})) : undefined;
  const publicCampaign = assessmentKind ? undefined : list(world.politicalRecords).filter(item =>
    item?.kind === "campaign" && item.status === "confirmed" && item.polityKey === row.polityKey &&
    item.result?.electionId === row.id && date(item.date) && visible(item, cutoff) &&
    visible(item.result, cutoff) && (item.result.date == null || item.result.date === item.date) &&
    (item.result.polityKey == null || item.result.polityKey === row.polityKey) && text(item.result.summary))
    .sort((a,b) => compare(b.date, a.date)).slice(0,3)
    .map(({date,result}) => ({date, summary:text(result.summary).slice(0,240)}));
  const system = actor.politicalSystem;
  const seats = government.legislatureSeats;
  const context = {
    polityKey:row.polityKey, electionId:row.id, electionKind,
    earliestDate:row.earliestDate, latestDate:row.latestDate,
    system:visible(system, cutoff) ? text(system.type).slice(0,64) : "",
    legislature:text(government.legislature).slice(0,120),
    outgoingLegislatureSeats:Number.isSafeInteger(seats) && seats >= 0 ? seats : null,
    ...(chamber && {incomingLegislatureSeats:chamber.fields.legislatureSeats}),
    ...(chamber && chamber.seats !== chamber.fields.legislatureSeats && {contestedPartySeats:chamber.seats}),
    rules, ...(verifiedFactors && {verifiedFactors}),
    ...(assessmentKind && percent(government.approval) && {governmentApproval:government.approval}),
    incumbents:{headOfState:person(government.headOfState, cutoff),
      headOfGovernment:person(government.headOfGovernment, cutoff)},
    parties, ...(publicCampaign && {publicCampaign}),
  };
  return JSON.stringify(context).length <= 18000 ? context : null;
}
