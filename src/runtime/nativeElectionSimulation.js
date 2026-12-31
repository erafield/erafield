/*! erafield (deterministic election simulation) - AGPL-3.0-or-later (see LICENSE). */
import { compareGameDates as compare, isCanonicalGameDate as valid } from "./gameDates.js";
import { isDissolvedPolity } from "./ownerNames.js";
import {
  isParliamentarySystem, politicalSystemTypeOf, representationForSystem, sameOfficeholder,
} from "./politicalActors.js";
import { isPublicPoliticalEvidence as visible } from "./politicalConsequences.js";
import { readingWorld } from "./worldLookups.js";
import { applyElectionAssessment, validatedElectionPolls } from "./electionAssessment.js";
import { candidateBallot, candidateModel } from "./electionBallots.js";
import { sameElectionControl } from "./electionContinuity.js";
import { weights } from "./electionWeights.js";
import { openingChamber } from "./electionProjection.js";
import { contestedChamber } from "./electionReform.js";
import { adjustElectionDistricts, electionDistrictsError, estimateElectionDistricts } from "./electionDistricts.js";
import { ballotRoster, electionSettingsFor } from "./electionSettings.js";
import { electionAuthorityError } from "./politicalConstitution.js";
import { planPoliticalElections } from "./politicalElectionCalendar.js";
import { resolveElectionResult } from "./politicalElectionResult.js";
import { resolvePoliticalIdentity } from "./politicalIdentity.js";

const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.trim() : "";
const count = value => Number.isSafeInteger(value) && value >= 0;
const units = 10000;
const dated = (value,through) => !value?.stale && (value?.date == null || (valid(value.date) && compare(value.date,through) <= 0));
const sum = values => values.reduce((a,b) => a+b,0);
const byId = (a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

// Round simulated shares into exact integer units. Use canonical party order
// only to apportion fractional units. Authored legal ties go to the resolver.
function allocate(rows, total) {
  const denominator = sum(rows.map(item => item.weight));
  const quotas = rows.map(({id,weight}) => {
    const quota = weight/denominator*total;
    return {id,whole:Math.floor(quota),fraction:quota-Math.floor(quota)};
  }).sort((a,b) => b.fraction-a.fraction || byId(a,b));
  const extra = total-sum(quotas.map(item => item.whole));
  return new Map(quotas.map(({id,whole},i) => [id,whole+Number(i < extra)]));
}

function districtBallot(districts,weighted,size,twoRound=false) {
  const ids = weighted.map(row => row.id);
  const error = electionDistrictsError(districts,ids,size);
  if (error) return {reason:error};
  const prior = new Map(ids.map(id => [id,0]));
  for (const district of districts) {
    for (const row of district.results) prior.set(row.partyId,prior.get(row.partyId)+row.votes);
  }
  // Move local ballots halfway (in relative terms) toward current party
  // strength, capping any one adjustment at a doubling or halving. Never
  // introduce a party into a district it did not contest.
  const aggregate = sum([...prior.values()]);
  const strength = sum(weighted.map(item => item.weight));
  const multipliers = new Map(weighted.map(({id,weight}) => {
    const baseline = prior.get(id)/aggregate;
    const ratio = baseline && weight ? weight/strength/baseline : 0;
    return [id,ratio ? Math.max(0.5,Math.min(2,Math.sqrt(ratio))) : 0];
  }));
  return adjustElectionDistricts(districts,ids,multipliers,{unitsPerDistrict:twoRound ? 1000000 : units,twoRound})
    ?? {reason:"The district ballots cannot be reconciled."};
}

function legislature(chamber,rules,weighted,settings,projection) {
  const {seats,fields} = chamber;
  if (rules != null && !["pr","mixed","fptp"].includes(rules.system)) {
    return {reason:"Check the legislative election rules."};
  }
  const votes = allocate(weighted,units);
  // Only a legacy estimate supplies seats. Authored law is applied by the
  // same native resolver that checks complete legislative returns.
  const awards = rules ? null : allocate(projection?.weights ?? weighted.map(({id}) => ({id,weight:votes.get(id)})),seats);
  const results = weighted.map(({id}) => ({partyId:id,votes:votes.get(id),...(awards && {seats:awards.get(id)})}));
  const national = {...fields,results,totalVotes:units};
  if (rules?.system === "mixed" || rules?.system === "fptp") {
    const direct = districtBallot(settings?.districts,weighted,rules.districtCount ?? seats);
    if (direct.reason) return direct;
    if (rules.system === "fptp") return {method:"district plurality",fields:{...fields,...direct}};
    return {method:"mixed district and list ballot",fields:{...national,districts:direct.districts}};
  }
  return {method:rules ? "proportional ballot" : projection ? "opening chamber estimate" : "proportional seat estimate",fields:national};
}

// The model cannot drop contenders to turn an incomplete ballot into a
// decisive one. A declared final or an authored slate already names its
// candidates. Otherwise only a demonstrably inactive party can be omitted.
function missingContender(world,row,actor,parties,candidates,polls) {
  const absent=parties.filter(p => p.role!=="banned" && !p.residual && !candidates.has(p.id));
  if (!absent.length) return false;
  const cabinet=new Set([...list(actor.government.rulingPartyIds),...list(actor.government.coalitionPartyIds)]);
  for (const p of absent) {
    const s=p.support;
    const zero=typeof s==="number" ? s===0 : visible(s) && dated(s,row.latestDate) &&
      !s.stale && s.percent===0 && (s.basis!=="campaign-derived" || polls.get(p.id)?.percent===0);
    if (!zero || p.seats || p.role==="governing" || cabinet.has(p.id)) return true;
  }
  const ids=new Set(absent.map(p=>p.id));
  return list(world.politicalRecords).some(r => r?.kind==="campaign" && r.status==="confirmed" &&
    r.polityKey===row.polityKey && r.result?.electionId===row.id && valid(r.date) && dated(r,row.latestDate) &&
    visible(r) && visible(r.result) && (r.result.date==null || r.result.date===r.date) &&
    (r.result.polityKey==null || r.result.polityKey===row.polityKey) && list(r.result.partyIds).some(id=>ids.has(id)));
}

function executive(world, row, actor, parties, weighted, polls, nominated) {
  const rules = row.rules;
  const legacy = rules == null && row.kind === "head-of-state"
    && politicalSystemTypeOf(actor.politicalSystem) === "presidential_republic";
  if (!legacy && !["runoff","plurality","indirect"].includes(rules?.system)) {
    return {reason:"No supported rule for this executive ballot."};
  }
  const candidates = new Map();
  for (const {id,leader,residual,role} of parties) {
    if (role === "banned" || !leader || residual || !visible(leader) || !dated(leader,row.latestDate) || (leader.scope && leader.scope !== "national")) continue;
    const name = text(leader.name ?? leader);
    const candidateId = text(leader.id) || name;
    if (!candidateId) continue;
    if ([...candidates.values()].some(other => other.candidateId === candidateId || sameOfficeholder(leader,other.leader))) {
      return {reason:"Party leaders do not identify distinct candidates."};
    }
    candidates.set(id,{leader,candidateId});
  }
  const candidate = id => candidates.get(id)?.candidateId;
  let ballot = weighted.filter(item => candidates.has(item.id));
  if (ballot.length < 2) return {reason:"Two identifiable public candidates are needed."};
  const final = rules?.system === "runoff" && rules.finalists != null;
  if (final) {
    ballot = ballot.filter(item => list(rules.finalists).includes(candidate(item.id)));
    if (ballot.length !== 2) return {reason:"The named finalists need matching public candidate identities."};
  } else if (!nominated && missingContender(world,row,actor,parties,candidates,polls)) {
    return {reason:"The public candidate roster needs clarification."};
  }
  ballot.sort((a,b) => b.weight-a.weight || byId(a,b));
  if (legacy) {
    if (ballot[1].weight === ballot[2]?.weight) return {reason:"The second finalist is tied."};
    ballot = ballot.slice(0,2);
  }
  const indirect = rules?.system === "indirect";
  const totalVotes = indirect ? rules.electorCount : units;
  if (!count(totalVotes) || !totalVotes || !ballot[0].weight) return {reason:"Insufficient ballot or electorate evidence."};
  // Rounding to an odd electorate or to a fixed number of vote units may
  // otherwise decide an exact tie by party ID. A tied leading pair can still
  // advance together to the second round under an authored runoff rule.
  const firstRound = rules?.system === "runoff" && !final;
  if (!firstRound && ballot[0].weight === ballot[1].weight) return {reason:"A tied ballot needs a decision."};
  const votes = allocate(ballot,totalVotes);
  const results = ballot.map(({id}) => ({candidateId:candidate(id),votes:votes.get(id)}));
  if (firstRound && results[0].votes <= totalVotes/2 && ballot[1].weight === ballot[2]?.weight) {
    return {reason:"The second finalist is tied."};
  }
  const fields = {results,totalVotes};
  if (legacy) Object.assign(fields,{direct:true,final:true,source:"certified"});
  if (rules?.system === "runoff") fields.round = final ? 2 : 1;
  if (fields.round !== 1 || results[0].votes > totalVotes/2) fields.winnerId = results[0].candidateId;
  return {method:legacy ? "two-candidate presidential final" : indirect ? "elector ballot" : "executive ballot",fields};
}

// A prior request for returns with no evidence is a placeholder. Actual
// returns, including an unresolved tie or a certified winner, remain binding.
function preservesCount(record) {
  return record && (record.reason !== "Awaiting counted returns." || record.heldDate || record.disputed
    || record.winnerId || record.totalVotes != null || list(record.results).length || list(record.finalists).length);
}

// Only a complete native first round with two earned places can resume.
// A real partial count, tie, dispute or unknown return date stays open.
export function scheduledRunoff(row) {
  const prior = row?.partial;
  const date = prior?.runoffDate;
  if(row?.rules?.system==="district-runoff"){
    return row.scope==="national" && row.kind==="legislative" && prior?.status==="partial" &&
      prior.system==="district-runoff" && prior.simulated===true && prior.round===1 && !prior.disputed &&
      prior.heldDate===row.latestDate && prior.date===prior.heldDate && prior.runoffCount>0 &&
      Array.isArray(prior.districtVotes) && prior.districtVotes.length===prior.districtCount &&
      prior.voteScale===prior.totalVotes && valid(date) && compare(date,row.latestDate)>0 ? date : null;
  }
  if (row?.scope!=="national" || row.rules?.system!=="runoff" || row.rules.finalists ||
    !valid(date) || compare(date,row.latestDate)<=0 || prior?.status!=="partial" || prior.disputed ||
    prior.simulated!==true || prior.winnerId || !valid(prior.date) || compare(prior.date,date)>=0 ||
    prior.heldDate!==row.latestDate || prior.totalVotes!==units || prior.voteScale!==units ||
    !Array.isArray(prior.finalists) || prior.finalists.length!==2) return null;
  const entries = list(prior.results);
  if (entries.length<2 || entries.some(r=>!text(r?.candidateId) || !count(r.votes)) ||
    new Set(entries.map(r=>r.candidateId)).size!==entries.length || sum(entries.map(r=>r.votes))!==units) return null;
  const [a,b,c] = [...entries].sort((x,y)=>y.votes-x.votes);
  if (a.votes>units/2 || b.votes===c?.votes || prior.finalists[0]!==a.candidateId || prior.finalists[1]!==b.candidateId) return null;
  return date;
}

export function simulateElection(world,row,options) {
  return readingWorld(world,()=>computeElection(world,row,options));
}

function computeElection(world, row, {targetDate = row?.latestDate,seed = "",clarification,assessment} = {}) {
  if (!valid(targetDate) || !row?.id || !row.polityKey) return {reason:"Unknown contest or date."};
  const elections = planPoliticalElections(world,{polityKey:row.polityKey,originDate:targetDate,targetDate:"999999-12-31"})
    .filter(item => item.polityKey === row.polityKey && item.scope === "national");
  const opening = elections.find(item => item.id === row.id);
  let current = opening;
  if (!current || row.scope !== "national" || compare(current.latestDate,targetDate)>0) {
    return {reason:"A due national contest is required."};
  }
  const {polityKey,id} = current;
  const prior = current.partial;
  const followup = scheduledRunoff(current);
  if (followup) {
    if (compare(followup,targetDate)>0) return {reason:"The runoff is not due yet."};
    current = {...current,earliestDate:followup,latestDate:followup,
      rules:prior.districtVotes ? current.rules : {...current.rules,finalists:prior.finalists}};
  }
  const {rules,latestDate} = current;
  const records = list(world.politicalRecords).filter(item => item?.kind === "election" && item.polityKey === polityKey
    && item.result?.id === id);
  const partials = [current.partial,row.partial,...records.filter(r => r.status === "partial").map(r => r.result)];
  const priorKinds = new Set(partials.map(item => item?.kind).filter(kind => kind && kind !== "unspecified"));
  const conflicting = item => preservesCount(item) && (!followup || item.disputed || item.winnerId ||
    item.simulated!==true || item.date!==prior.date || item.heldDate!==prior.heldDate ||
    item.runoffDate!==followup || JSON.stringify(item.finalists)!==JSON.stringify(prior.finalists) ||
    JSON.stringify(item.results)!==JSON.stringify(prior.results) ||
    JSON.stringify(item.districtVotes)!==JSON.stringify(prior.districtVotes));
  if (partials.some(conflicting) || row.disputed || row.status === "disputed"
    || records.some(item => ["confirmed","disputed"].includes(item.status) || item.result.disputed)
    || list(world.politicalElectionCalendar?.records).some(item => item?.polityKey === polityKey && item.id === id
      && (item.disputed || item.status === "disputed"))) {
    return {reason:"Preserve the existing election record pending review."};
  }
  const actor = resolvePoliticalIdentity(world,polityKey)?.actor;
  const government = actor?.government;
  if (!government || !visible(actor) || !visible(government) || !dated(actor,latestDate) || !dated(government,latestDate) || isDissolvedPolity(world,polityKey)) {
    return {reason:"An active polity and public government are required."};
  }
  if (current.primary && government.electionRules != null && !rules) return {reason:"Invalid electoral rules."};
  const parties = [...list(actor.parties)];
  const representation = actor.politicalSystem?.representation ?? representationForSystem({
    type:actor.politicalSystem,parties,powerBlocs:actor.powerBlocs,
  });
  if (clarification != null && (typeof clarification !== "object" || Array.isArray(clarification)
    || Object.keys(clarification).length!==1 || !text(clarification.electionKind))) {
    return {reason:"Clarification may only identify the office."};
  }
  if (current.kind !== "unspecified") priorKinds.add(current.kind);
  if (priorKinds.size > 1) return {reason:"Conflicting prior election kinds need review."};
  let kind = [...priorKinds][0] ?? current.kind;
  if (kind === "unspecified") {
    if (elections.length !== 1 || !current.primary) return {reason:"Multiple national contests need distinct office assignments."};
    if ((isParliamentarySystem(actor.politicalSystem) && !rules) ||
        ["pr","mixed","fptp","district-runoff"].includes(rules?.system)) kind = "legislative";
    else if (clarification?.electionKind) kind = clarification.electionKind;
    else if (government.legislatureSeats > 0 && !electionAuthorityError(actor,"legislative")) {
      return {reason:"Identify the office on the national ballot.",needsClarification:"kind"};
    }
  }
  if (!["legislative","head-of-state","head-of-government"].includes(kind)
    || (clarification?.electionKind != null && clarification.electionKind !== kind)) {
    return {reason:"The election kind is missing or conflicts with the scenario."};
  }
  const error = electionAuthorityError(actor,kind);
  if (error) return {reason:error};
  parties.sort(byId);
  const settings = electionSettingsFor(actor,opening);
  if (followup && settings?.runoffDate!==followup) return {reason:"The runoff schedule changed."};
  if (!settings && list(government.electionSettings).some(item => item?.electionId === id)) {
    return {reason:"The election settings no longer match the contest."};
  }
  const chamber = kind === "legislative" ? contestedChamber(actor,current,settings) : null;
  if (chamber?.reason) return {reason:chamber.reason};
  const districtRunoff=rules?.system==="district-runoff";
  if(districtRunoff){
    if(!chamber || !settings?.runoffDate || (!settings.estimateDistricts && !settings.districts))
      return {reason:"District returns are needed under this election system."};
    if(followup){
      const recorded=records.find(item=>item.status==="partial")?.result;
      if(!recorded || JSON.stringify(recorded.alliances)!==JSON.stringify(prior.alliances) ||
        recorded.system!==prior.system || recorded.runoffCount!==prior.runoffCount ||
        recorded.legislatureSeats!==prior.legislatureSeats || recorded.totalVotes!==prior.totalVotes ||
        JSON.stringify(recorded.runoffTransfers)!==JSON.stringify(prior.runoffTransfers))
        return {reason:"Preserve the existing election record pending review."};
      const basis="Simulated district runoffs using the recorded first round.";
      const proposal={kind:"election",polityKey,electionId:id,electionKind:kind,scope:current.scope,
        heldDate:followup,outcome:"held",complete:true,reason:basis,round:2,...chamber.fields,
        results:structuredClone(prior.results),totalVotes:prior.totalVotes};
      const decision=resolveElectionResult(world,proposal,{date:targetDate});
      if(decision.status!=="confirmed")return {reason:decision.reason};
      return {proposal,basis,explanation:structuredClone(prior.explanation)};
    }
  }
  if (settings?.unopposedSeats) {
    const basis="One nominee per seat. No party allocation was supplied.";
    const proposal={kind:"election",polityKey,electionId:id,electionKind:kind,scope:current.scope,
      heldDate:latestDate,outcome:"held",complete:true,legislatureSeats:settings.unopposedSeats,results:[],reason:basis};
    const decision=resolveElectionResult(world,proposal,{date:targetDate});
    if (decision.status!=="confirmed") return {reason:decision.reason};
    return {proposal,basis,explanation:{mode:"simulated",method:"unopposed slate",randomSwing:false}};
  }
  const individual=candidateBallot(settings);
  if (individual && !["electoral","elite_factions"].includes(representation))
    return {reason:"An eligible direct ballot is required."};
  if (!individual && (representation !== "electoral" || parties.length < 2 || parties.some(p => !visible(p) || !dated(p,latestDate) || !text(p.id) || text(p.id) !== p.id)
    || new Set(parties.map(p => p.id)).size !== parties.length)) {
    return {reason:"A distinct public electoral party roster is required."};
  }
  const roster = ballotRoster(parties,settings);
  const randomSwing = settings?.mode === "simulated";
  const polls = individual ? new Map() : validatedElectionPolls({world,row:current,actor,seed});
  let initial = individual ? candidateModel(settings,current,government)
    : weights(current,parties,government,seed,randomSwing,polls,settings?.openingApproval);
  // A complete set of authored constituency returns can stand on its own
  // when there is no national reading. Never override an incompatible poll.
  if (!initial && districtRunoff && settings.districts && !polls.size && !randomSwing){
    const support=new Map(parties.map(p=>[p.id,0]));
    for(const district of settings.districts)for(const {partyId,votes} of district.results)
      support.set(partyId,support.get(partyId)+votes);
    const weighted=parties.map(p=>({id:p.id,weight:p.role==="banned" ? 0 : support.get(p.id)}));
    if(weighted.some(x=>x.weight>0))initial={weighted,signals:"previous district votes",factors:[]};
  }
  if (!initial) return {reason:polls.size ? "The confirmed polls cannot be reconciled with this ballot."
    : "Public support or prior representation is needed."};
  // Context can inform relative strength. Only the native contest and its
  // resolver decide who may stand, how votes convert to seats and who wins.
  const adjusted = individual || randomSwing || districtRunoff ? initial : applyElectionAssessment({
    world,row:current,actor,kind,parties:roster,model:initial,assessment,seed,clarification,polls,
  });
  // A generated opening chamber is independent evidence of representation.
  // Optional national vote interpretations supply no district evidence.
  const projection = chamber && !randomSwing && openingChamber(world,actor,current,parties,initial);
  function countBallot(model) {
    const contest = districtRunoff ? districtFirstRound(chamber,model.weighted,parties,settings,opening)
      : chamber ? legislature(chamber,rules,model.weighted,settings,projection)
      : executive(world,current,actor,roster,model.weighted,polls,Boolean(settings?.nominees));
    if (!contest.fields) return contest;
    const {fields} = contest;
    const method = individual ? "candidate estimates" : contest.method;
    const measure = rules?.system === "indirect" ? "electors" : "relative vote weights";
    const signals = fields.districts ? model.signals + ", district returns" : projection ? model.signals + ", opening representation" : model.signals;
    const basis = "Simulated " + method + " (" + measure + ") using " + signals + ".";
    const explanation = {mode:"simulated",method,signals,randomSwing,parties:model.factors,
      ...(individual && {candidateApproval:model.adjusted}),
      ...(settings?.openingApproval!=null && {openingApproval:settings.openingApproval}),
      ...(model.assessment && {assessment:model.assessment}),
      ...(projection && {openingChamber:projection.details}),
      ...(fields.districts && {districtCount:fields.districts.length})};
    const proposal = {kind:"election",polityKey,electionId:id,electionKind:kind,scope:current.scope,
      heldDate:latestDate,outcome:"held",complete:true,reason:basis,...fields};
    const decision = resolveElectionResult(world,proposal,{date:targetDate});
    if (decision.status === "confirmed" ||
        (districtRunoff && decision.status==="partial" && decision.result?.runoffCount>0) ||
        (decision.status === "partial" && decision.reason === "Runoff required."
      && decision.result?.finalists?.length === 2)) return {proposal,basis,explanation,receipt:decision.result};
    return {reason:decision.reason};
  }
  let outcome=countBallot(adjusted);
  if (adjusted.assessment?.changes?.length) {
    const native=countBallot(initial);
    if (!sameElectionControl(native.receipt,outcome.receipt,government)) outcome=native;
  }
  delete outcome.receipt;
  return outcome;
}

function districtFirstRound(chamber,weighted,parties,settings,row) {
  const returns = settings.estimateDistricts
    ? estimateElectionDistricts(weighted,parties,chamber.seats,JSON.stringify([row.polityKey,row.id]))
    : districtBallot(settings.districts,weighted,chamber.seats,true);
  if(!returns || returns.reason)return {reason:returns?.reason || "The district ballots cannot be reconciled."};
  return {method:"two-round districts",fields:{...chamber.fields,round:1,...returns}};
}
