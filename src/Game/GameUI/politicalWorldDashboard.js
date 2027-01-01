/*! erafield - public political dashboard projection. AGPL-3.0-or-later. */
import { compareGameDates, isCanonicalGameDate } from "../../runtime/gameDates.js";
import { visiblePoliticalObservation } from "../../runtime/politicalVisibility.js";
import { archiveForCountry } from "./politicalDossier.js";
import { electionScheduleLabel } from "../../runtime/electionSchedule.js";
import { electionVoteShare, politicalCampaignView } from "../../runtime/politicalCampaign.js";
import { politicalConstitution } from "../../runtime/politicalConstitution.js";
import { politicalConsequences } from "../../runtime/politicalConsequences.js";
import { politicalDynamics } from "../../runtime/politicalDynamics.js";
import { buildPublicPoliticalView } from "../../runtime/politicalKnowledge.js";
import { politicalHistoryForDisplay } from "../AI/politicalReportStatus.js";
import { datedPoliticalActor, politicalAuthorityView } from "../../runtime/politicalAuthority.js";
import { officeSlotLabels, ruleChoices } from "./politicalAuthorityUI.js";
import { uiString } from "../../runtime/translator.js";
import { electionExplanationLines } from "../../runtime/electionExplanation.js";

const rows = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.trim() : "";
const name = value => text(value?.name) || text(value);
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const percent = value => Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
const offices = ["headOfState", "headOfGovernment"];
const outcomes = new Set(["decision", "election", "government", "leadership", "succession", "constitution",
  "coalition", "party-policy", "party", "reaction", "support", "legacy", "campaign", "formation", "confidence"]);

// The public ledger carries native identifiers, troubleshooting reasons and
// nested result evidence. Never pass any of those wholesale to a render tree.
function historyItem(row, names) {
  const { kind, status, date } = row;
  const result = row.result ?? {};
  const item = { kind, status, date };
  if (status === "pending") return item;
  if (kind === "decision") item.subject = text(result.name);
  if (kind === "election") {
    item.contest = text(result.kind);
    item.outcome = text(result.outcome);
    item.scope = result.scope;
    item.accession = status === "partial" && Boolean(result.winnerId);
    if(result.system==="district-runoff"){
      item.districtBallot=true;
      if(status==="partial" && count(result.runoffCount) && isCanonicalGameDate(result.runoffDate))
        item.districtRunoff={count:result.runoffCount,date:result.runoffDate};
    }
    item.runoff = status === "partial" && !item.accession && rows(result.finalists).length > 0;
    if (result.simulated) {
      item.simulated = true;
      const explanation = electionExplanationLines(result,names,date);
      if (explanation.length) item.explanation = explanation;
    }
    if (item.simulated && result.voteScale) item.shares = true;
    item.returns = rows(result.results).map(entry => ({
      name: (item.simulated && entry.candidateId && text(entry.candidateName)) ||
        names.get(entry?.partyId || entry?.candidateId) || "",
      won: Boolean(result.winnerId && entry?.candidateId === result.winnerId),
      seats: count(entry?.seats),
      ...(item.shares ? {share:electionVoteShare(result,entry?.votes)} : {votes:count(entry?.votes)}),
    }));
    item.vacancies = count(result.legislatureVacancies);
    item.independent = count(result.legislatureIndependentSeats);
  }
  if (["government", "leadership", "succession", "constitution", "coalition"].includes(kind)) {
    item.offices = offices.filter(key => Object.hasOwn(result, key))
      .map(key => ({ key, name: name(result[key]), vacant: result[key] === null }));
    item.subject = text(result.form);
    item.members = [...new Set([...rows(result.rulingPartyIds), ...rows(result.coalitionPartyIds)]
      .map(id => names.get(id)).filter(Boolean))];
  }
  if (kind === "reaction") {
    item.subject = names.get(result.actorId);
    item.stance = result.stance;
    item.detail = text(result.objective);
  }
  if (["party", "party-policy", "support"].includes(kind)) {
    item.subject = names.get(result.partyId);
    if (kind === "support") item.percent = percent(result.percent);
    if (kind === "party-policy") item.detail = [...rows(result.publicPriorities), ...rows(result.publicForeignPolicy)]
      .map(text).filter(Boolean).join(" · ");
  }
  if (["formation", "campaign"].includes(kind)) item.detail = text(result.summary);
  if (kind === "confidence") item.passed = result.passed;
  return item;
}


// Keep technical evidence and stable IDs out of the public record list. The
// runtime supplies the as-of snapshot, including only published changes.
export function dossierAuthority(view,profile,date) {
  // A legacy ledger may contain an otherwise public tenure for a party
  // or bloc that the observer has yet to see. Hide its decisions too.
  const visible = row => visiblePoliticalObservation(row,date);
  const slots = officeSlotLabels({
    parties:rows(profile?.parties).filter(visible),
    powerBlocs:rows(profile?.powerBlocs).filter(visible),
  });
  const published = row => visible(row) && (!/^(party|bloc):/.test(row.slot) || slots.has(row.slot));
  const title = row => slots.get(row.slot) || text(row.title) || (row.slot==="leader" && uiString("Political leader")) ||
    (!/^(party|bloc):/.test(row.slot) && text(row.slot)) || uiString("Office");
  const historySlots = new Set(rows(view?.history).filter(published).map(row=>row.slot));
  const openSlots = new Set(rows(view?.obligations).filter(published).map(row=>row.slot));
  const offices = rows(view?.offices).filter(published).map(office=>({
    label:title(office),
    slot:["headOfState","headOfGovernment"].includes(office.slot) ? office.slot : "",
    recorded:historySlots.has(office.slot) || openSlots.has(office.slot),
    status:office.status,
    holders:rows(office.holders).filter(holder=>published(holder) && text(holder.name) &&
      (holder.from == null || isCanonicalGameDate(holder.from) && compareGameDates(holder.from,date)<=0) &&
      (holder.until == null || isCanonicalGameDate(holder.until) && compareGameDates(holder.until,date)>0))
      .map(holder=>({
        name:holder.name, capacity:holder.capacity, from:holder.from, until:holder.until,
        absence:["detention","incapacity"].includes(holder.absence) ? holder.absence : "",
        suspended:holder.suspended===true, territory:text(holder.territory), observer:text(holder.observer),
        powers:rows(holder.powers).filter(power=>Object.hasOwn(ruleChoices.powers,power)),
        scope:["claimant","recognition","control"].includes(holder.capacity) ?
          rows(holder.scope).filter(power=>Object.hasOwn(ruleChoices.powers,power)) : [],
      })),
  })).filter(office=>office.holders.length || office.recorded);
  const obligations = rows(view?.obligations).filter(published).map(item=>({
    label:item.slot ? title(item) : "",
    kind:item.kind, detail:text(item.reason), due:isCanonicalGameDate(item.due) ? item.due : "",
    overdue:isCanonicalGameDate(item.due) && compareGameDates(item.due,date)<0,
  }));
  const history = rows(view?.history).filter(row=>published(row) && isCanonicalGameDate(row.date) &&
    ["confirmed","pending","partial","disputed"].includes(row.status) && text(row.title)).map(row=>({
    kind:"authority", date:row.date, status:row.status, subject:text(row.title), detail:text(row.description),
    ...(row.status!=="confirmed" && !openSlots.has(row.slot) &&
      (row.status!=="disputed" || row.slot && rows(view?.offices).some(office=>published(office) &&
        office.slot===row.slot && office.status!=="disputed")) ? {closed:true} : {}),
  }));
  return { offices, obligations, history };
}

export function executiveOfficeNames(legacy,offices) {
  const result = {...legacy};
  for (const office of offices) {
    if (!["headOfState","headOfGovernment"].includes(office.slot)) continue;
    result[office.slot] = office.status === "vacant" ? "" :
      office.holders.filter(holder=>holder.capacity==="holder").map(holder=>holder.name).join(" · ");
    result.leader = "";
  }
  return result;
}

// Async reads may complete after a new turn or reveal. Distinguish a
// pending read from a completed read without a usable restore point.
export function revealedDashboard(projection,world,date,hidden) {
  if (!projection || projection.world !== world || projection.date !== date || projection.hidden !== hidden)
    return {loading:true};
  const seen = projection.seen;
  if (!seen?.world || seen.revealIncomplete || !isCanonicalGameDate(seen.game?.gameDate)) return {};
  const viewerPolity = text(seen.game.country);
  return {world:seen.world,date:seen.game.gameDate,...(viewerPolity && {viewerPolity})};
}

// Cached Stats profiles may be newer than a restored or intervened turn.
// During a party compilation Stats also has fresh public rows before the
// underlying world is refreshed. Keep those rows only for an empty roster.
export function dashboardProfile(world,key,date,profile) {
  const actor = world?.politicalActors?.byPolity?.[key];
  if (actor && !visiblePoliticalObservation(actor,date)) return null;
  if (!actor || !isCanonicalGameDate(date) || date === world.politicalSimulation?.lastProcessedDate)
    return profile ?? (key && world ? buildPublicPoliticalView(world,key,date) : null);
  const publicView = buildPublicPoliticalView(world,key,date);
  return publicView && !rows(actor.parties).length && rows(profile?.parties).length
    ? {...publicView,parties:profile.parties.filter(row=>visiblePoliticalObservation(row,date))}
    : publicView;
}

export function buildPoliticalDashboard({ world, profile, polityKey, date, viewerPolity } = {}) {
  const key = text(polityKey || profile?.polityKey);
  const own = Boolean(key && key === viewerPolity);
  // Respect the same public projection that supplies country Stats. The
  // separate intelligence slot may already contain an opened assessment.
  const visible = dashboardProfile(world,key,date,profile);
  const actors = [...rows(visible?.parties), ...rows(visible?.powerBlocs)];
  const names = new Map(actors.filter(a => a.id && a.name).map(a => [a.id, a.name]));
  for (const office of offices) {
    const holder = visible?.government?.[office];
    if (holder?.id && holder.name) names.set(holder.id, holder.name);
  }
  const dated = Boolean(world && key && isCanonicalGameDate(date));
  const historical = row => row?.polityKey === key && isCanonicalGameDate(row.date) &&
    compareGameDates(row.date, date) <= 0;
  const published = row => visiblePoliticalObservation(row,date);
  const records = dated ? rows(world.politicalRecords).filter(row => historical(row) && published(row) &&
    (!row.result || published(row.result)) &&
    outcomes.has(row.kind) && ["pending", "partial", "confirmed"].includes(row.status))
    .map(row=>{
      if (!row.result) return row;
      const result = {...row.result};
      if (Array.isArray(result.results)) result.results = result.results.filter(published);
      for (const slot of offices) if (result[slot] && !published(result[slot])) delete result[slot];
      return {...row,result};
    }) : [];
  const snapshot = { ...world, politicalRecords: records };
  // The chamber and the domestic detail panel must use the same dated
  // roster as the public names. Never count unreleased seats in aggregate.
  const source = world?.politicalActors?.byPolity;
  const actor = dated ? datedPoliticalActor(world,key,date,source?.[key]) : null;
  if (source?.[key]) snapshot.politicalActors = {...world.politicalActors,byPolity:{...source,[key]:actor}};
  const lastVote = records.filter(row => row.kind === "election" && row.status === "confirmed" &&
    row.result?.kind === "legislative" && row.result.scope === "national" && row.result.outcome === "held")
    .sort((a, b) => compareGameDates(b.date, a.date))[0];
  const lastSeats = new Map(rows(lastVote?.result.results).map(row => [row.partyId, count(row.seats)]));
  const authority = dossierAuthority(dated ? politicalAuthorityView(world,key,date) : null,visible,date);
  const history = [...politicalHistoryForDisplay(records)].reverse().map(row=>historyItem(row,names))
    .concat(authority.history).sort((a,b)=>compareGameDates(b.date,a.date));
  const pending = history.filter(row => row.status !== "confirmed" && !row.closed);
  const demands = dated ? politicalDynamics(snapshot, date, [key]).filter(row => row.polityKey === key)
    .map(row => ({ actor: names.get(row.actorId), date: row.since, stance: row.stance, objective: text(row.objective) })) : [];
  const factors = dated ? rows(politicalConsequences(snapshot, key, date)).filter(historical)
    .map(row => ({ date: row.date, summary: text(row.summary) })).filter(row => row.summary) : [];
  const campaign = dated && actor ? politicalCampaignView(snapshot, key, date) : null;
  const activities = rows(campaign?.activity).map(row => ({ date: row.date, summary: text(row.summary),
    actors: rows(row.partyIds).map(id => names.get(id)).filter(Boolean) }));
  const domestic = own ? actor : null;
  const government = domestic?.government;
  const concerns = dated && visiblePoliticalObservation(domestic,date) ?
    rows(domestic.domesticPressures).map(text).filter(Boolean).slice(0,8) : [];
  const archive = archiveForCountry(world,key,date);
  const currentState = authority.offices.find(office=>office.slot==="headOfState");
  const stateVacant = currentState ? currentState.status==="vacant" :
    history.filter(item=>item.status==="confirmed").flatMap(item=>item.offices||[])
    .find(office=>office.key==="headOfState")?.vacant===true;
  const rules = politicalConstitution(domestic || visible || {}) ?? {};
  const constitution = {
    institutions: rows(rules.institutions).map(text).filter(Boolean),
    sources: rows(rules.authoritySources).map(text).filter(Boolean),
    succession: (government || visible?.government)?.constitution ? rules.succession : "",
    heir: own && published(rules.heir) ? name(rules.heir) : "",
    appointingActor: names.get(rules.appointingActorId),
  };
  const parliamentary = rules.legislature !== "none" && rules.legislature !== "appointed" &&
    Boolean(campaign?.parliamentary || rules.legislature === "elected" || (visible?.politicalSystem?.representation === "electoral"
      && visible?.government?.legislatureSeats));
  const elections = Boolean(rows(campaign?.contests).length || activities.length ||
    campaign?.lastElection || electionScheduleLabel(visible?.government?.nextElection) || history.some(row => row.kind === "election"));
  const talks = parliamentary && campaign?.formation;
  const sections = ["government", ...(parliamentary ? ["parliament"] : []),
    "actors", "society", ...(elections ? ["elections"] : []), "history"];
  return {
    own, sections, history, pending, factors, demands, activities, constitution, stateVacant,
    offices:authority.offices, obligations:authority.obligations,
    approval: percent(government?.approval), stability: percent(government?.stability),
    lastVoteDate: lastVote?.result.heldDate || lastVote?.date, parliamentary,
    schedule: electionScheduleLabel(visible?.government?.nextElection), concerns, archive,
    blocs: rows(visible?.powerBlocs),
    parties: rows(visible?.parties).map(party => ({ name: party.name, seats: count(party.seats),
      support: percent(party.support?.percent), lastSeats: lastSeats.get(party.id) })),
    hasBlocs: rows(visible?.powerBlocs).length > 0,
    contests: rows(campaign?.contests), next: campaign?.nextStep || "",
    chamber: parliamentary ? campaign?.chamber : null,
    formation: talks ? { date: talks.date, summary: text(talks.summary), seats: count(talks.seats), status: talks.status,
      actors: rows(talks.partyIds).map(id => names.get(id)).filter(Boolean) } : null,
    confidence: parliamentary ? campaign?.confidence : null,
  };
}

// A seat margin describes numbers in the chamber, never the outcome of a future vote.
export function seatMargin(chamber) {
  const { governmentSeats, majority, seats, standing } = chamber ?? {};
  if (!["majority","minority"].includes(standing) || !Number.isSafeInteger(seats) || seats < 1 ||
      majority !== Math.floor(seats/2)+1 || count(governmentSeats) === null || governmentSeats > seats ||
      (governmentSeats >= majority) !== (standing === "majority")) return null;
  return governmentSeats - majority;
}

// Missing estimates always come last. Keep ties in the published order.
export function rankedParties(rows, by = "support", query = "") {
  const term = query.trim().toLowerCase();
  const field = by === "seats" ? "seats" : "support";
  return rows.filter(p => !term || [p.name,p.nameNative,p.shortName,p.shortNameNative]
    .some(value => text(value).toLowerCase().includes(term)))
    .sort((a,b) => (b[field] ?? -1) - (a[field] ?? -1));
}
