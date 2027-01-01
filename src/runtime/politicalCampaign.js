/*! erafield (public campaigns, parliamentary negotiations and confidence) - AGPL-3.0-or-later. */
import {visiblePoliticalObservation as publicAt} from "./politicalVisibility.js";
import { addGameDays, compareGameDates as compare, diffGameDays, isCanonicalGameDate as valid } from "./gameDates.js";
import { planPoliticalElections } from "./politicalElectionCalendar.js";
import { activeDemands } from "./politicalDynamics.js";
import { electionAuthorityError } from "./politicalConstitution.js";
import { isPublicPoliticalEvidence, politicalConsequenceIndex } from "./politicalConsequences.js";
import { isParliamentarySystem } from "./politicalActors.js";
import { politicalMember, resolvePoliticalIdentity } from "./politicalIdentity.js";
import { isDissolvedPolity } from "./ownerNames.js";

const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.trim() : "";
const count = value => Number.isSafeInteger(value) && value >= 0;
const fields = ["yes","no","abstain","absent"];
const parliamentary = actor => isParliamentarySystem(actor?.politicalSystem)
  && !["none","appointed"].includes(actor?.government?.constitution?.legislature);
const active = (world,key) => Boolean(key && !isDissolvedPolity(world,key));
const byDate = (a,b) => compare(a.date,b.date);
const pending = reason => ({status:"pending",reason,operations:[],result:null});
const confirmed = result => ({status:"confirmed",reason:"",operations:[],result});
const maxDate = "999999-12-31";
// A partial public projection of a mixed or malformed count would
// misstate totals. Legacy summaries may have no individual entries.
const publicReturn = ({result,date}) => (result.heldDate == null ||
  (valid(result.heldDate) && compare(result.heldDate,date) <= 0))
  && (result.results === undefined || Array.isArray(result.results) && result.results.every(entry =>
    entry && typeof entry === "object" && !Array.isArray(entry) && publicAt(entry,date)));
const eligible = (row,date) => row?.status === "confirmed" && valid(row.date)
  && publicAt(row,date) && publicAt(row.result,row.date)
  && (row.result.polityKey == null || row.result.polityKey === row.polityKey)
  && !["draft","proposed","rejected","partial","pending"].includes(row.result.status)
  && (row.kind !== "election" || publicReturn(row));
const nationalVote = row => row.kind === "election" && row.result.kind === "legislative"
  && row.result.scope === "national" && row.result.outcome === "held" && !row.result.unopposed;
const cabinet = row => row.kind === "government" || row.kind === "leadership" && row.result.headOfGovernment;
const sumSeats = rows => rows.reduce((n,row) => n + row.seats,0);

// These are party statuses. A government abroad can still have an elected
// chamber. A named independent caucus is distinct from a roster catch-all.
export const parliamentaryParty = party => party && !party.residual &&
  !["banned","exile","underground","extraParliamentary"].includes(party.role);

// Reconcile the chamber before counting blocs. A gap is not a warrant to
// invent an independent caucus, extra seats for a partner or vacant seats.
function chamberFor(actor, caretaker = false) {
  const gov = actor?.government || {};
  caretaker ||= gov.status === "caretaker";
  const parties = list(actor?.parties);
  const seats = gov.legislatureSeats;
  if (!count(seats) || !seats) return null;
  const majority = Math.floor(seats/2)+1;
  const chamber = {seats,majority,governmentSeats:null,oppositionSeats:null,
    independents:null,vacancies:null,standing:caretaker ? "caretaker" : "unknown"};
  const ids = new Set(parties.map(p => p.id));
  if (ids.size !== parties.length || parties.some(row => !text(row.id) || (row.seats !== undefined && !count(row.seats)))) return chamber;
  const independents = gov.legislatureIndependentSeats ?? 0;
  const vacancies = gov.legislatureVacancies ?? 0;
  if (!count(independents) || !count(vacancies)) return chamber;
  const assigned = sumSeats(parties.filter(p=>count(p.seats))) + independents + vacancies;
  if (assigned > seats) return chamber;
  // A partial ledger never authorizes a division. A fully enumerated
  // government can still have a provable majority without a complete
  // opposition breakdown. Do not assign the remainder to any faction.
  const complete = assigned === seats && parties.every(p=>count(p.seats));
  if (complete) Object.assign(chamber,{independents,vacancies});
  const members = [...list(gov.rulingPartyIds),...list(gov.coalitionPartyIds)];
  if (caretaker || !members.length || new Set(members).size !== members.length || members.some(id => !ids.has(id))
      || list(gov.rulingParties).length > list(gov.rulingPartyIds).length
      || list(gov.coalition).length > list(gov.coalitionPartyIds).length) return chamber;
  const cabinet = parties.filter(p=>members.includes(p.id));
  if (cabinet.some(p=>!count(p.seats) || !parliamentaryParty(p))) return chamber;
  const governmentSeats = sumSeats(cabinet);
  const outside = sumSeats(parties.filter(p=>!members.includes(p.id) && count(p.seats) && parliamentaryParty(p)));
  if (!complete) {
    if (governmentSeats >= majority) return {...chamber,governmentSeats,standing:"majority"};
    if (outside >= majority) return {...chamber,governmentSeats,standing:"minority"};
    return chamber;
  }
  return {...chamber,governmentSeats,oppositionSeats:outside,
    standing:governmentSeats >= majority ? "majority" : "minority"};
}

export { chamberFor as politicalChamber };

const nationalReturn = row => row?.kind === "election" && row.result?.scope === "national" && row.result.outcome === "held";
const fingerprint = ({result:r,date}) => JSON.stringify([r.id,r.heldDate ?? date,r.winnerId,
  r.legislatureSeats,r.legislatureIndependentSeats,r.legislatureVacancies,r.totalVotes,r.voteScale,r.unopposed,
  list(r.results).map(p=>JSON.stringify([p?.partyId,p?.candidateId,p?.candidateName,p?.seats,p?.votes])).sort()]);

// One public return must support both the campaign narrative and the act
// of taking office. Equivalent copies keep the original position, even
// if another receipt appears after the cabinet was sworn in.
export function certifiedMandate(records,polityKey,date,id) {
  if (!text(id) || !valid(date)) return;
  const ballots = list(records).filter(row => nationalReturn(row) && row.polityKey === polityKey && eligible(row,date));
  const target = ballots.find(row => row.result.id === id);
  if (!text(target?.result.kind)) return;
  for (const other of ballots) {
    if (other === target) continue;
    if (other.result.id === id && (other.date !== target.date || other.result.kind !== target.result.kind)) return;
    if (other.result.kind !== target.result.kind) continue;
    const cmp = compare(other.date,target.date);
    if (cmp > 0 || cmp === 0 && (other.result.id !== id || fingerprint(other) !== fingerprint(target))) return;
  }
  return target;
}

// Campaign records are a dated, single-polity slice of the ledger.
function currentReturn(records,kind) {
  const last = records.findLast(row=>nationalReturn(row) && (!kind || row.result.kind === kind) && eligible(row,row.date));
  return last && certifiedMandate(records,last.polityKey,records.at(-1).date,last.result.id);
}

function formationFor(records) {
  const mandate = currentReturn(records,"legislative");
  if (!mandate || mandate.result.unopposed) return null;
  const electionId = mandate.result.id;
  const next = records.slice(records.lastIndexOf(mandate)+1);
  const installed = next.findLast(row => cabinet(row) && (!row.result.electionId || row.result.electionId === electionId));
  if (installed && installed.result.act !== "caretaker") return {status:"formed",date:installed.date,electionId};
  const negotiations = next.findLast(({kind,result}) => {
    if (kind !== "formation" || result.electionId !== electionId) return false;
    const parties = list(result.partyIds).map(text);
    return parties.length >= (result.act === "agreement" ? 2 : 1)
      && parties.every(Boolean) && new Set(parties).size === parties.length;
  });
  if (negotiations) {
    const {act,partyIds,summary,seats,standing} = negotiations.result;
    return {status:act,date:negotiations.date,electionId,partyIds,summary,seats,standing};
  }
  return {status:installed ? "caretaker" : "open",electionId,date:installed?.date ?? mandate.date};
}

function membersOf(actor,ids) {
  const members = list(ids).map(id => politicalMember(actor,id));
  if (!members.length || members.some(row => !row || row.residual)
    || new Set(members.map(row => row.id)).size !== members.length) return null;
  return members;
}

// A roll-call is an independent public fact. It can defeat a motion or
// withdraw confidence, but it never issues an appointment or a resignation.
function confidence(actor,proposal,chamber) {
  const {act,votes,independents} = proposal;
  const law = actor.government?.confidenceRules;
  if (!["confidence","no-confidence","investiture"].includes(act) || !chamber || chamber.vacancies === null) {
    return pending("A reconciled chamber and a specific motion are required.");
  }
  if (!["absolute","simple"].includes(law?.method) || (law.quorum != null
    && (!count(law.quorum) || !law.quorum || law.quorum > chamber.seats))) return pending("The confidence procedure is unknown.");
  const totals = {yes:0,no:0,abstain:0,absent:0};
  const roll = [];
  const counted = new Set();
  const add = (row,seats) => {
    if (!fields.every(key => count(row?.[key])) || fields.reduce((n,key) => n+row[key],0) !== seats) return false;
    for (const key of fields) totals[key] += row[key];
    return true;
  };
  if (!Array.isArray(votes)) return pending("A recorded division is required.");
  for (const vote of votes) {
    const party = politicalMember(actor,vote?.partyId);
    if (!party || counted.has(party.id) || !add(vote,party.seats)) return pending("The party roll-call does not reconcile.");
    // Account for every seat, including an explicit full absence. Neither
    // side nor the quorum can count a party with no right to participate.
    if (!parliamentaryParty(party) && vote.absent !== party.seats)
      return pending("Reconcile the party's eligibility and recorded seats before counting its members.");
    counted.add(party.id);
    roll.push({partyId:party.id,...Object.fromEntries(fields.map(key => [key,vote[key]]))});
  }
  if (list(actor.parties).some(p => p.seats && !counted.has(p.id)) ||
    ((chamber.independents || independents !== undefined) && !add(independents,chamber.independents))) {
    return pending("Every occupied seat must be accounted for.");
  }
  const {yes,no,abstain} = totals;
  const threshold = law.method === "absolute" ? chamber.majority : Math.floor((yes+no)/2)+1;
  const quorum = law.quorum ?? 0;
  const quorate = yes+no+abstain >= quorum && yes+no+abstain > 0;
  return confirmed({act,...totals,threshold,quorum,quorate,method:law.method,passed:quorate ? yes >= threshold : null,
    votes:roll,...(independents ? {independents:Object.fromEntries(fields.map(key => [key,independents[key]]))} : {})});
}

export function resolveCampaignProposal(world,proposal,{date,event} = {}) {
  const {polityKey,actor} = resolvePoliticalIdentity(world,proposal?.polityKey) ?? {};
  if (!actor || !active(world,polityKey) || !valid(date) || event?.date !== date || !text(event.id)
    || !publicAt(event,date) || event.private || event.secret || event.hidden || event.classified || event.historyEvidenceExcluded
    || event.draft || event.accepted === false || event.public === false || ["draft","proposed","rejected"].includes(event.status)
    || (event.audience != null && (!Array.isArray(event.audience) || event.audience.length))
    || (event.visibility != null && event.visibility !== "public")) return pending("A public dated source is required.");
  const {kind,electionId,act} = proposal;
  const allowed = kind === "confidence" ? ["votes","independents"] : ["electionId","partyIds","summary"];
  if (Object.keys(proposal).some(field => !["kind","polityKey","date","act","scope",...allowed].includes(field))
    || (proposal.date !== undefined && proposal.date !== date)) return pending("Separate the political acts.");
  if (kind !== "campaign" && (!parliamentary(actor) || (proposal.scope && proposal.scope !== "national"))) {
    return pending("A national parliamentary procedure is required.");
  }
  if (kind === "confidence") return confidence(actor,proposal,chamberFor(actor,false));
  const members = membersOf(actor,proposal.partyIds);
  const summary = text(proposal.summary);
  if (!members || !summary || summary.length > 240 || !text(electionId)) return pending("Identify the contest, parties and public development.");
  const partyIds = members.map(row => row.id);
  if (kind === "campaign") {
    const window = planPoliticalElections(world,{originDate:date,targetDate:maxDate})
      .find(row => row.polityKey === polityKey && row.id === electionId);
    if (!window || electionAuthorityError(actor,window.kind,window.scope) || window.partial || compare(window.latestDate,date)<0 || (proposal.scope && window.scope !== proposal.scope)
      || !["debate","endorsement","promise","attack","development"].includes(act)
      || (["debate","endorsement","attack"].includes(act) && members.length < 2)) {
      return pending("Campaign activity needs an unresolved upcoming contest and its participants.");
    }
    return confirmed({act,electionId,partyIds,summary});
  }
  const records = list(world.politicalRecords).filter(row => row.polityKey === polityKey && eligible(row,date)).sort(byDate);
  if (act === "agreement" && partyIds.length < 2) return pending("A coalition agreement requires at least two distinct parties.");
  const formation = formationFor(records);
  if (kind !== "formation" || !["talks","failed","agreement"].includes(act)
    || formation?.electionId !== electionId || formation.status === "formed" || members.some(row => !parliamentaryParty(row) || row.seats === 0)) {
    return pending("The current parliamentary result and represented parties are required.");
  }
  if (act === "failed" && (formation.status !== "talks" || partyIds.length !== formation.partyIds?.length
    || !partyIds.every(id => formation.partyIds.includes(id)))) return pending("Identify the negotiations that failed.");
  const chamber = chamberFor(actor,false);
  const seats = chamber && chamber.vacancies !== null ? sumSeats(members) : null;
  const standing = seats === null ? "unknown" : seats >= chamber.majority ? "majority" : "minority";
  return confirmed({act,electionId,partyIds,summary,seats,standing});
}

function publicContest(row,date) {
  const {id,kind,scope,earliestDate,latestDate,partial} = row;
  const rules = {};
  for (const key of ["system","method","thresholdPercent","districtCount","mixedMode"]) {
    const value = row.rules?.[key];
    if (Number.isFinite(value) || text(value) && value.length <= 48) rules[key] = value;
  }
  const visible = isPublicPoliticalEvidence(partial) && valid(partial.date) && compare(partial.date,date) <= 0;
  const status = visible ? partial.winnerId ? "certified" : "partial" :
    compare(latestDate,date) < 0 ? "overdue" : latestDate === date ? "deadline" :
    compare(earliestDate,date) <= 0 ? "open-window" : diffGameDays(date,earliestDate) <= 90 ? "approaching" : "scheduled";
  return {id,kind,scope,earliestDate,latestDate,status,rules,
    ...(visible ? {partial:{date:partial.date,winnerId:partial.winnerId,finalists:partial.finalists,
      ...(valid(partial.runoffDate) && compare(partial.runoffDate,partial.date)>0 && {runoffDate:partial.runoffDate})}} : {})};
}

// Certification closes the ballot, so a later inauguration has to refer to
// the public record even after the calendar no longer contains that contest.
function awaitingInauguration(records) {
  for (const [kind,office] of [["head-of-state","headOfState"],["head-of-government","headOfGovernment"]]) {
    const mandate = currentReturn(records,kind);
    if (!mandate) continue;
    const index = records.indexOf(mandate);
    const vote = mandate.result;
    if (!text(vote.winnerId) || !text(vote.id) || vote.office) continue;
    if (records.slice(index+1).some(row =>
      row.kind === "leadership" && row.result.act === "inauguration" && row.result.electionId === vote.id ||
      ["leadership","government","succession","constitution"].includes(row.kind) && Object.hasOwn(row.result,office))) continue;
    return {electionId:vote.id,office,winnerId:vote.winnerId,certifiedOn:records[index].date};
  }
  return null;
}

// A simulated distribution is expressed in basis points. Expose shares to
// readers of public data, never a fictitious voter count or turnout.
export function electionVoteShare(result, votes) {
  if (!result?.simulated || !Number.isSafeInteger(result.voteScale) ||
    result.voteScale <= 0 || result.voteScale !== result.totalVotes ||
    !Number.isSafeInteger(votes) || votes < 0 || votes > result.voteScale) return null;
  return Number((100 * votes / result.voteScale).toFixed(2));
}

function project(actor,records,contests) {
  const parliament = parliamentary(actor);
  const last = currentReturn(records);
  let lastElection = null;
  if (last) {
    const {id,kind,results,winnerId,heldDate,system,totalVotes} = last.result;
    const shares = Boolean(last.result.simulated && last.result.voteScale);
    lastElection = {id,kind,date:heldDate ?? last.date,system,winnerId,
      ...(last.result.simulated && {simulated:true}), ...(!shares && {totalVotes}),
      results:list(results).map(({partyId,candidateId,seats,votes}) => ({partyId,candidateId,seats,
        ...(shares ? {voteShare:electionVoteShare(last.result,votes)} : {votes})}))};
  }
  const latest = records.findLast(cabinet);
  const chamber = parliament ? chamberFor(actor,latest?.result.act === "caretaker") : null;
  const formation = parliament ? formationFor(records) : null;
  const division = parliament && records.findLast(row => row.kind === "confidence");
  let confidence = null;
  if (division) {
    const {act,yes,no,abstain,absent,passed,threshold,quorate} = division.result;
    confidence = {date:division.date,act,yes,no,abstain,absent,passed,threshold,quorate};
  }
  const unsettled = division && !records.slice(records.lastIndexOf(division)+1).some(row => cabinet(row) || nationalVote(row))
    && (confidence.passed === null || (confidence.act === "no-confidence" ? confidence.passed : !confidence.passed));
  const activity = records.filter(row => row.kind === "campaign").slice(-8).reverse().map(({date,result}) => ({
    date,act:result.act,partyIds:result.partyIds,summary:result.summary,electionId:result.electionId,
  }));
  const has = status => contests.some(row => row.status === status);
  const inauguration = awaitingInauguration(records);
  const nextStep = inauguration || has("certified") ? "accession" : has("partial") ? "count" :
    has("overdue") || has("deadline") ? "overdue" : unsettled ? "confidence" :
    formation && formation.status !== "formed" ? "formation" :
      has("approaching") || has("open-window") ? "campaign" : "";
  return {parliamentary:parliament,contests,lastElection,activity,formation,confidence,chamber,nextStep,
    ...(inauguration ? {inauguration} : {})};
}

export { project as politicalCampaignState };

export function politicalCampaignView(world,polityKey,date) {
  const match = resolvePoliticalIdentity(world,polityKey);
  if (!match || !active(world,match.polityKey) || !valid(date)) return project(null,[],[]);
  const records = list(world.politicalRecords).filter(row => row?.polityKey === match.polityKey && eligible(row,date)).sort(byDate);
  const contests = planPoliticalElections(world,{originDate:date,targetDate:maxDate})
    .filter(row => row.polityKey === match.polityKey).map(row => publicContest(row,date));
  return project(match.actor,records,contests);
}

// The player view is complete. For generation, partition the calendar and
// dated records once, then rotate a small number of public follow-ups.
// Independent of segment count, no metric or office changes on a time skip.
export function campaignBrief(world,{originDate,targetDate,focus = []} = {}) {
  if (!valid(originDate) || !valid(targetDate) || compare(originDate,targetDate) > 0) return "";
  const groups = new Map();
  const group = key => {
    if (!groups.has(key)) groups.set(key,{records:[],contests:[]});
    return groups.get(key);
  };
  const end = addGameDays(targetDate,90);
  for (const row of planPoliticalElections(world,{originDate,targetDate:valid(end) ? end : maxDate})) {
    group(row.polityKey).contests.push(publicContest(row,originDate));
  }
  for (const row of list(world?.politicalRecords)) {
    if (eligible(row,originDate) && ["government","campaign","formation","leadership","confidence","election","decision","reaction","succession","constitution"].includes(row.kind)) group(row.polityKey).records.push(row);
  }
  const choices = [];
  for (const [polityKey,{records,contests}] of groups) {
    const actor = world.politicalActors?.byPolity?.[polityKey];
    if (!publicAt(actor,originDate) || !publicAt(actor.government,originDate) || !active(world,polityKey)) continue;
    const view = project(actor,records.sort(byDate),contests);
    if (!view.nextStep && !contests.length) continue;
    choices.push({polityKey,actor,records,view});
  }
  if (!choices.length) return "";
  const priority = new Set(list(focus));
  const offset = Math.abs(diffGameDays("0001-01-01",originDate)) % choices.length;
  const ordered = [...choices.slice(offset),...choices.slice(0,offset)]
    .sort((a,b) => Number(priority.has(b.polityKey))-Number(priority.has(a.polityKey)));
  const rows = [];
  const evidence = politicalConsequenceIndex(world,originDate);
  for (const {polityKey,actor,records,view} of ordered) {
    const {contests,activity,formation,confidence,nextStep,chamber} = view;
    // A simultaneous local result and presidential accession have different
    // ids. Attach the follow-up to the exact contest that generated it.
    const expected = {accession:["certified"],count:["partial"],overdue:["overdue","deadline"]}[nextStep];
    const contest = view.inauguration ? null : expected ? contests.find(row => expected.includes(row.status)) : contests[0];
    const current = activity.find(item => item.electionId === contest?.id);
    const parties = list(actor.parties).filter(p => publicAt(p,originDate) && !p.residual && text(p.id) && text(p.id).length <= 100)
      .sort((a,b) => (b.seats ?? -1)-(a.seats ?? -1)).slice(0,4)
      .map(p => ({id:p.id,seats:p.seats,support:publicAt(p.support,originDate) ? p.support.percent : undefined}));
    const decision = records.findLast(item => item.kind === "decision" && diffGameDays(item.date,originDate) <= 90);
    const pressure = activeDemands({politicalRecords:records},originDate)
      .sort(byDate).findLast(item => diffGameDays(item.date,originDate) <= 30);
    // Give the selected contest its own context even when that country
    // falls outside the world director's shortlist of active governments.
    const conditions = (evidence.get(polityKey) || [])
      .filter(item => ["economy","war","project","institution","exposure"].includes(item.kind))
      .slice(0,2).map(item => [item.date,item.summary]);
    const row = {polityKey,nextStep:nextStep || "campaign",
      ...(conditions.length ? {conditions} : {}),
      ...(view.inauguration ? {...view.inauguration,status:"certified"} : {}),
      ...(contest ? {electionId:contest.id,scope:contest.scope,opens:contest.earliestDate,closes:contest.latestDate,
        status:contest.status,recent:current?.summary,recentDecision:decision?.result.name,recentIssue:pressure?.result.issue} : {}),
      ...(formation && formation.status !== "formed" ? {formation} : {}),
      ...(nextStep === "confidence" ? {confidence} : {}),
      ...(chamber && list(actor.parties).every(p=>publicAt(p,originDate)) ? {majority:chamber.majority,governmentSeats:chamber.governmentSeats,standing:chamber.standing} : {}),
      parties};
    if (JSON.stringify([...rows,row]).length <= 3200) rows.push(row);
    if (rows.length === 4) break;
  }
  return rows.length ? "[Public campaigns and parliamentary follow-up] Polling is separate from seats. Negotiations and motions do not install a government.\n"+JSON.stringify(rows) : "";
}
