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
import { closedPoliticalOrder, pendingHistorySource, politicalHistoryForDisplay, visibleReportEntry } from "../AI/politicalReportStatus.js";
import { electionExplanationLines } from "../../runtime/electionExplanation.js";

const rows = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.trim() : "";
const name = value => text(value?.name) || text(value);
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const percent = value => Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
const publicSource = visibleReportEntry;
const offices = ["headOfState", "headOfGovernment"];
const outcomes = new Set(["decision", "election", "government", "leadership", "succession", "constitution",
  "coalition", "party-policy", "party", "reaction", "support", "legacy", "campaign", "formation", "confidence"]);

// Only fixed topics can cross the UI boundary. An operation is a proposal,
// never proof of a new government, appointment, coalition or election.
const pendingTopics = new Map([
  ["set-strategy","strategy"],["strategy","strategy"],
  ["replace-leader","leadership"],["leadership","leadership"],
  ["leadership-continuity","leadership"],["leadership-result","leadership"],
  ["election","election"],["election-result","election"],["election-schedule","calendar"],
  ["form-coalition","coalition"],["leave-coalition","coalition"],["coalition","coalition"],
  ["set-government","government"],["government","government"],["government-governing-force","government"],
  ["set-political-system","constitution"],["constitutional","constitution"],
  ["party-policy","party-policy"],["party-landscape","party"],["set-party-support","support"],
]);

// The public ledger carries native identifiers, troubleshooting reasons and
// nested result evidence. Never pass any of those wholesale to a render tree.
function historyItem(row, names, history, viewer, through) {
  const { kind, status, date } = row;
  const result = row.result ?? {};
  const item = { kind, status, date };
  if (status === "pending") {
    Object.assign(item,pendingHistorySource(row,history,viewer,through));
    const outcome = closedPoliticalOrder(row);
    if (outcome) return {...item,status:outcome};
    if (kind === "decision" && row.polityKey === viewer) {
      if (row.reason === "unverified-mandate") item.issue = "authority";
      if (row.reason === "unverified-order") item.issue = "order";
      if (row.reason === "invalid-decision") item.issue = "terms";
    }
    if (kind === "legacy") {
      const category = pendingTopics.get(result.op) || pendingTopics.get(row.reason);
      if (category) item.category = category;
    }
    return item;
  }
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
    item.returns = rows(result.results).filter(publicSource).map(entry => ({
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

// An unsupported claim is useful history. It is not a new task for the player.
export const isUnconfirmedReport = item => item.status === "pending" &&
  (item.kind === "decision" || item.kind === "legacy");

export function buildPoliticalDashboard({ world, profile, polityKey, date, viewerPolity } = {}) {
  const key = text(polityKey || profile?.polityKey);
  const own = Boolean(key && key === viewerPolity);
  // Respect the same public projection that supplies country Stats. The
  // separate intelligence slot may already contain an opened assessment.
  const visible = profile ?? (key && world ? buildPublicPoliticalView(world, key) : null);
  const actors = [...rows(visible?.parties), ...rows(visible?.powerBlocs)];
  const names = new Map(actors.filter(a => a.id && a.name).map(a => [a.id, a.name]));
  for (const office of offices) {
    const holder = visible?.government?.[office];
    if (holder?.id && holder.name) names.set(holder.id, holder.name);
  }
  const dated = Boolean(world && key && isCanonicalGameDate(date));
  const historical = row => row?.polityKey === key && isCanonicalGameDate(row.date) &&
    compareGameDates(row.date, date) <= 0;
  const records = dated ? rows(world.politicalRecords).filter(row => historical(row) && publicSource(row) &&
    (!row.result || publicSource(row.result)) &&
    outcomes.has(row.kind) && ["pending", "partial", "confirmed"].includes(row.status))
    : [];
  const snapshot = { ...world, politicalRecords: records };
  const lastVote = records.filter(row => row.kind === "election" && row.status === "confirmed" &&
    row.result?.kind === "legislative" && row.result.scope === "national" && row.result.outcome === "held")
    .sort((a, b) => compareGameDates(b.date, a.date))[0];
  const lastSeats = new Map(rows(lastVote?.result.results).filter(publicSource).map(row => [row.partyId, count(row.seats)]));
  const history = [...politicalHistoryForDisplay(records)].reverse().sort((a, b) => compareGameDates(b.date, a.date)).map(row => historyItem(row, names, world.simulationHistory, viewerPolity, date));
  const unconfirmed = history.filter(isUnconfirmedReport);
  const pending = history.filter(row => row.status === "partial" || row.status === "pending" && !isUnconfirmedReport(row));
  const demands = dated ? politicalDynamics(snapshot, date, [key]).filter(row => row.polityKey === key)
    .map(row => ({ actor: names.get(row.actorId), date: row.since, stance: row.stance, objective: text(row.objective) })) : [];
  const factors = dated ? rows(politicalConsequences(snapshot, key, date)).filter(historical)
    .map(row => ({ date: row.date, summary: text(row.summary) })).filter(row => row.summary) : [];
  const campaign = dated ? politicalCampaignView(snapshot, key, date) : null;
  const activities = rows(campaign?.activity).map(row => ({ date: row.date, summary: text(row.summary),
    actors: rows(row.partyIds).map(id => names.get(id)).filter(Boolean) }));
  const domestic = own ? world?.politicalActors?.byPolity?.[key] : null;
  const government = domestic?.government;
  const concerns = dated && visiblePoliticalObservation(domestic,date) ?
    rows(domestic.domesticPressures).map(text).filter(Boolean).slice(0,8) : [];
  const archive = archiveForCountry(world,key,date);
  const stateVacant=history.filter(item=>item.status==="confirmed").flatMap(item=>item.offices||[])
    .find(office=>office.key==="headOfState")?.vacant===true;
  const rules = politicalConstitution(domestic || visible || {}) ?? {};
  const constitution = {
    institutions: rows(rules.institutions).map(text).filter(Boolean),
    sources: rows(rules.authoritySources).map(text).filter(Boolean),
    succession: (government || visible?.government)?.constitution ? rules.succession : "",
    heir: own ? name(rules.heir) : "",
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
    own, sections, history, pending, unconfirmed, factors, demands, activities, constitution, stateVacant,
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
