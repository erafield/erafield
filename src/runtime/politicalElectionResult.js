/*! erafield (election arithmetic and native operation proposals) - AGPL-3.0-or-later (see LICENSE). */
import { compareGameDates as compare, isCanonicalGameDate as dateValid } from "./gameDates.js";
import { electionAuthorityError } from "./politicalConstitution.js";
import { getPoliticalProfile, politicalSystemTypeOf } from "./politicalActors.js";
import { resolveScriptedPolityIdentity } from "./polityIdentity.js";
import { visiblePoliticalObservation } from "./politicalVisibility.js";
import { computeSeats, countDistrictRounds, districtVoteTable, readDistrictVoteTable } from "./electionDistricts.js";
import { electionChamberSize } from "./electionReform.js";
import { electionSettingsFor } from "./electionSettings.js";
import { planPoliticalElections, electionChangeError, competingChamberBallot } from "./politicalElectionCalendar.js";

const count = x => Number.isSafeInteger(x) && x >= 0;
const positive = x => count(x) && x > 0;
const list = x => Array.isArray(x) ? x : [];
const text = x => typeof x === "string" ? x.trim() : "";
const total = (rows, field) => rows.reduce((sum,row) => sum + row[field],0);
const sortedVotes = rows => [...rows].sort((a,b) => b.votes-a.votes);
const unique = (rows,field) => rows.every(row => text(row?.[field]) && row[field] === text(row[field]))
  && new Set(rows.map(row => row[field])).size === rows.length;
const completeVotes = (rows,sum) => positive(sum) && rows.every(row => count(row.votes)) && total(rows,"votes") === sum;
const extras = ["legislatureIndependentSeats","legislatureVacancies"];

const executiveWinner = (rows,proposal,rules,prior) => {
  const [first,second] = sortedVotes(rows);
  if (first.votes === second?.votes) return null;
  const majority = first.votes > Math.floor(proposal.totalVotes/2);
  if (rules.system === "indirect") {
    if (rules.electorCount !== proposal.totalVotes) return null;
    if (rules.method === "majority" && !majority) return null;
    if (!["majority","plurality"].includes(rules.method)) return null;
  } else if (rules.system === "runoff") {
    if (proposal.round === 1 && !majority) return null;
    if (proposal.round === 2) {
      const qualifiers = prior?.finalists ?? rules.finalists;
      if (rows.length !== 2 || !Array.isArray(qualifiers) || qualifiers.length !== 2
        || !rows.every(row => qualifiers.includes(row.candidateId))) return null;
    } else if (proposal.round !== 1) return null;
  } else if (rules.system !== "plurality") return null;
  return first.candidateId;
};

export const resolveElectionResult = (world, proposal, {date} = {}) => {
  const polityKey = resolveScriptedPolityIdentity(world,proposal?.polityKey);
  const pending = reason => ({status:"pending",reason,operations:[],result:null});
  if (!polityKey || proposal?.kind !== "election" || !dateValid(date)) return pending("Unknown polity, date or contest.");
  const actor = getPoliticalProfile(world,polityKey);
  const government = actor?.government ?? {};
  const outcome = proposal.outcome ?? "held";
  const held = outcome === "held";
  const kind = proposal.electionKind;
  // Deferrals and snap calls may predate the original election window.
  const windows = planPoliticalElections(world,{polityKey,originDate:date,targetDate:held ? date : "999999-12-31"});
  const row = windows.find(item => item.polityKey === polityKey && item.id === proposal.electionId);
  if (!actor || !row || (row.kind !== "unspecified" && row.kind !== kind)
    || (proposal.scope !== undefined && proposal.scope !== row.scope)) return pending("No matching election obligation.");
  const {id,scope,partial:prior} = row;
  const reason = text(proposal.reason) || (held ? "Election result confirmed." : "");
  const nextElection = proposal.nextElection === undefined && held
    ? {status:"unknown",kind,reason:"The next election date is not established."} : proposal.nextElection;
  const resolution = {id,kind,outcome,reason};
  const error = electionChangeError(row,resolution,nextElection,date);
  if (error) return pending(error);
  const operations = [];
  const operation = (op,args) => operations.push({op,polityKey,argsJson:JSON.stringify(args)});
  const base = {id,polityKey,kind,scope,date};
  const partial = (why,facts = {}) => ({
    status:"partial",reason:why,operations:[],result:{...base,status:"partial",reason:why,...facts},
  });
  const confirm = (facts = {},patch = {}) => {
    if (row.primary) operation("set-government",{patch:{...patch,nextElection},electionResolution:resolution});
    else if (Object.keys(patch).length) operation("set-government",{patch});
    return {status:"confirmed",reason,operations,result:{...base,status:"confirmed",outcome,reason,nextElection,...facts}};
  };
  if (nextElection.status === "scheduled") {
    const successorError = electionAuthorityError(actor,nextElection.kind,scope);
    if (successorError) return pending(successorError);
  }
  if (!held) {
    if (prior?.winnerId || prior?.heldDate || list(prior?.results).length || list(prior?.finalists).length ||
        list(proposal.results).length || proposal.winnerId || proposal.leader) {
      return pending("A schedule change cannot settle or reverse a result.");
    }
    return confirm();
  }

  const invalidAuthority = electionAuthorityError(actor,kind,scope);
  if (invalidAuthority) return pending(invalidAuthority);
  const heldDate = proposal.heldDate ?? prior?.heldDate ?? date;
  const isDistrictRunoff = row.rules?.system==="district-runoff";
  if (prior?.system==="district-runoff" && !isDistrictRunoff)
    return pending("Electoral rules changed before certification.");
  const secondDate = proposal.round === 2 && (prior?.finalists || isDistrictRunoff && prior?.round===1)
    && electionSettingsFor(actor,row)?.runoffDate;
  if (!dateValid(heldDate) || (secondDate ? heldDate!==secondDate : compare(heldDate,row.earliestDate)<0 || compare(heldDate,row.latestDate)>0)
    || compare(heldDate,date)>0) return pending("Election date outside its authorized window.");
  if (prior?.winnerId && (prior.winnerId !== proposal.winnerId || heldDate !== prior.heldDate)) {
    return pending("A confirmed winner cannot be reversed by a retry.");
  }
  const rules = row.rules ?? {};
  if (["none","non-electoral","succession"].includes(rules.system)) return pending("This office requires a succession decision.");
  if (["system","method","thresholdPercent","districtCount","mixedMode"].some(field =>
    proposal[field] !== undefined && proposal[field] !== rules[field])) return pending("The return conflicts with established election rules.");
  if (proposal.polling !== undefined || proposal.support !== undefined ||
    (proposal.source !== undefined && !["official","final","certified"].includes(proposal.source))) {
    return pending("An election requires actual returns.");
  }
  const legislative = kind === "legislative";
  const idField = legislative ? "partyId" : "candidateId";
  // Older saves can have a certified winner stored as a partial count.
  // Recheck the count under its original rules before closing the ballot.
  if (!legislative && prior?.winnerId && proposal.results === undefined) {
    if (prior.system !== rules.system) return pending("Electoral rules changed before certification.");
    proposal = {...proposal,results:prior.results,totalVotes:prior.totalVotes,complete:true,round:prior.round};
  }
  const settings = electionSettingsFor(actor,row);
  if (!settings && list(government.electionSettings).some(item => item?.electionId === row.id)) {
    return pending("The election settings no longer match the contest.");
  }
  const rows = list(proposal.results);
  // Only an explicitly authored one-nominee-per-seat slate can close
  // without party counts. A partial return is never an empty slate.
  if (settings?.unopposedSeats) {
    if (!legislative || scope!=="national" || proposal.complete!==true || !Array.isArray(proposal.results) ||
        rows.length || proposal.legislatureSeats!==settings.unopposedSeats ||
        ["winnerId","totalVotes","districts","round","leader","source","direct","final",...extras].some(k=>proposal[k]!==undefined) ||
        prior && (prior.disputed || prior.heldDate || prior.totalVotes!=null || prior.results?.length ||
          prior.finalists?.length || prior.reason!=="Awaiting counted returns.") ||
        competingChamberBallot(world,windows,row,heldDate))
      return pending("This unopposed ballot cannot certify a contested return.");
    return confirm({heldDate,unopposed:true,legislatureSeats:settings.unopposedSeats,results:[]});
  }
  if (!rows.length) return prior?.heldDate || prior?.results?.length
    ? pending("A retry cannot erase counted returns.") : partial("Awaiting counted returns.");
  if (rules.system === "runoff" && (prior?.finalists || rules.finalists) && proposal.round !== 2)
    return pending("A completed first round cannot be replaced by another first round.");
  if (!unique(rows,idField) || rows.some(item => item.support !== undefined || item.polling !== undefined ||
    ["seats","votes"].some(field => item[field] !== undefined && item[field] !== null && !count(item[field])))) {
    return pending("Invalid count or duplicate electoral identity.");
  }
  const nominees = new Map(list(settings?.nominees).map(person=>[person.id,person]));
  if (nominees.size) {
    const expected = list(prior?.finalists ?? rules.finalists);
    if (rows.some(item=>!nominees.has(item.candidateId) || (expected.length && !expected.includes(item.candidateId))))
      return pending("The return names a candidate outside the ballot.");
    if (proposal.complete && rows.length !== (expected.length || nominees.size))
      return pending("The return must account for every nominee.");
  }
  const facts = {heldDate,results:rows.map(item => ({
    ...(nominees.size && {candidateName:nominees.get(item.candidateId).name,
      ...(nominees.get(item.candidateId).partyId && {nomineePartyId:nominees.get(item.candidateId).partyId})}),
    [idField]:item[idField],...(count(item.votes) ? {votes:item.votes} : {}),...(count(item.seats) ? {seats:item.seats} : {}),
  }))};
  if (rules.system) facts.system = rules.system;
  if (proposal.complete !== undefined && typeof proposal.complete !== "boolean") return pending("Invalid count status.");
  if (proposal.complete === false) return partial("Counting is incomplete.",facts);
  const hasVotes = rows.some(item => count(item.votes));
  if (hasVotes) {
    if (proposal.complete !== true || !completeVotes(rows,proposal.totalVotes)) return partial("Vote totals do not reconcile.",facts);
    facts.totalVotes = proposal.totalVotes;
  }
  if (legislative) {
    if (scope !== "national") return partial("Subnational returns require a separate chamber.",facts);
    const parties = list(actor.parties);
    const partyIds = new Set(parties.map(party => party.id));
    if (rows.some(item => !partyIds.has(item.partyId))) return pending("Unknown party in electoral return.");
    if (rows.length !== partyIds.size) return partial("Missing party returns, including zero seats.",facts);
    if (competingChamberBallot(world,windows,row,heldDate)) return pending("Two ballots claim the same national chamber.");
    const capacity = electionChamberSize(actor,row,settings);
    if (!positive(capacity)) return partial("Unknown chamber size.",facts);
    if (proposal.legislatureSeats !== undefined && proposal.legislatureSeats !== capacity) return pending("Chamber size conflict.");
    let seats = capacity;
    const patch = {};
    for (const field of extras) {
      if (proposal[field] === undefined && government[field] === undefined) continue;
      if (!count(proposal[field])) return partial("Unaccounted independent or vacant seats.",facts);
      patch[field] = proposal[field];
      seats -= proposal[field];
    }
    if (seats < 0) return pending("Independent and vacant seats exceed chamber size.");
    if (capacity !== government.legislatureSeats) patch.legislatureSeats = capacity;
    if (row.rules != null && !rules.system) return pending("Incomplete legislative rules.");
    if (rules.system) {
      if (!hasVotes) return partial("The electoral rules require counted votes.",facts);
      if (["mixed","fptp"].includes(rules.system)) {
        const districts = settings?.districts;
        const ids = new Set(list(proposal.districts).map(district => district?.id));
        if (districts && (!Array.isArray(districts) || districts.length !== ids.size
          || districts.some(item => !ids.has(item?.id)))) {
          return pending("Districts conflict with the scheduled election.");
        }
      }
      let allocation;
      if(isDistrictRunoff){
        if(extras.some(k=>(proposal[k] ?? 0)!==(government[k] ?? 0)))
          return pending("The runoff cannot redistribute independent or vacant seats.");
        const district=resolveDistrictRounds({rows,proposal,prior,settings,seats,capacity,rules,heldDate,world,polityKey});
        if(district.error)return pending(district.error);
        Object.assign(facts,district.evidence);
        if(district.open)return partial("District runoffs required.",{...facts,...patch});
        allocation=district.allocation;
      } else allocation=computeSeats(rows,proposal,seats,rules);
      if (!allocation) return partial("Missing rule, district count, allocation or tie-break.",facts);
      if (rows.some(item => count(item.seats) && item.seats !== allocation.get(item.partyId))) return pending("Reported seats contradict the count.");
      for (const item of facts.results) item.seats = allocation.get(item.partyId);
      if (rules.system !== "pr" && !isDistrictRunoff) facts.districtCount = proposal.districts.length;
    }
    if (!facts.results.every(item => count(item.seats)) || total(facts.results,"seats") !== seats) {
      return partial("Complete seats or established allocation rules required.",facts);
    }
    for (const {partyId,seats} of facts.results) operation("update-party",{partyId,patch:{seats}});
    // A seat result supplies no authority for a cabinet or a party leader.
    return confirm({...facts,...patch,legislatureSeats:capacity},patch);
  }

  if (!hasVotes || rows.some(item => count(item.seats))) return partial("Executive contest needs complete vote counts.",facts);
  // A legacy presidential schedule can carry a certified direct final
  // without supplying a general rule for calculating winners from raw votes.
  const certifiedFinal = row.rules == null && row.kind === "head-of-state" && scope === "national"
    && politicalSystemTypeOf(actor.politicalSystem) === "presidential_republic"
    && proposal.source === "certified" && proposal.direct === true && proposal.final === true && rows.length === 2;
  const winnerId = certifiedFinal
    ? rows.find(item => item.votes > Math.floor(proposal.totalVotes / 2))?.candidateId
    : executiveWinner(rows,proposal,rules,prior);
  if (certifiedFinal) Object.assign(facts,{source:"certified",direct:true,final:true});
  if (!winnerId) {
    if (rules.system === "runoff" && proposal.round === 1) {
      const [first,second,third] = sortedVotes(rows);
      if (second && second.votes !== third?.votes) {
        facts.finalists = [first.candidateId,second.candidateId];
        if (settings?.runoffDate) facts.runoffDate = settings.runoffDate;
        return partial("Runoff required.",facts);
      }
    }
    return partial(row.rules == null ? "Missing electoral rules or a certified direct presidential final."
      : "Winner not established by the electoral rules.",facts);
  }
  if (winnerId !== proposal.winnerId || (prior?.winnerId && prior.winnerId !== winnerId)) {
    return pending("Declared winner contradicts the certified result.");
  }
  facts.winnerId = winnerId;
  if (rules.system === "runoff") {
    facts.round = proposal.round;
    if (proposal.round === 2) facts.finalists = prior?.finalists ?? rules.finalists;
  }
  // The certified ballot closes the obligation. Office tenure starts with
  // a separate, dated inauguration bound to this winner and contest.
  return confirm(facts);
};

// The first round fixes the constituency counts. On the runoff date replay
// those counts, never today's polls, party order or a second set of returns.
function resolveDistrictRounds({rows,proposal,prior,settings,seats,capacity,rules,heldDate,world,polityKey}) {
  const fail=reason=>({error:reason});
  const final=proposal.round===2;
  if(!settings?.runoffDate || rules.districtCount!=null && rules.districtCount!==seats ||
    ![1,2].includes(proposal.round) || proposal.winnerId!=null || proposal.finalists!=null ||
    proposal.legislatureSeats!==capacity || !proposal.complete || proposal.totalVotes==null)
    return fail("Check the two-round election settings and chamber size.");
  const transfers=settings.runoffTransfers ?? [];
  const estimated=settings.estimateDistricts===true;
  let districts=proposal.districts;
  if(final){
    if(districts!==undefined || heldDate!==settings.runoffDate || prior?.system!=="district-runoff" ||
      prior.status!=="partial" || prior.disputed || prior.winnerId || prior.round!==1 ||
      prior.runoffDate!==heldDate || prior.legislatureSeats!==capacity || prior.estimatedDistricts!==estimated ||
      prior.totalVotes!==proposal.totalVotes || prior.districtCount!==seats ||
      extras.some(key=>prior[key]!==proposal[key]) ||
      JSON.stringify(prior.runoffTransfers)!==JSON.stringify(transfers) ||
      JSON.stringify(prior.results)!==JSON.stringify(rows.map(({partyId,votes})=>({partyId,votes}))))
      return fail("The district runoff no longer matches the recorded first round.");
    if(list(world.politicalElectionCalendar?.records).some(x=>x.polityKey===polityKey && x.id!==prior.id &&
      x.scope==="national" && x.kind==="legislative" && x.status==="confirmed" && x.outcome==="held" &&
      dateValid(x.date) && compare(x.date,prior.date)>=0))
      return fail("A newer legislative election superseded this runoff.");
    districts=readDistrictVoteTable(prior);
  } else if(prior?.heldDate || prior?.disputed || prior?.results?.length){
    return fail("A retry cannot replace a recorded first round.");
  }
  if(!Array.isArray(districts) || districts.length!==seats ||
    (!estimated && !settings.districts) ||
    districts.some((d,i)=>!d || d.id!==(estimated ? "estimate-"+(i+1) : settings.districts[i]?.id)))
    return fail("Districts conflict with the scheduled election.");
  // A party may run in only part of the country. The saved table expands
  // missing candidates to zero, so check positive votes in both rounds.
  if(!estimated && districts.some((district,i)=>{
    const eligible=new Set(list(settings.districts[i].results).map(x=>x.partyId));
    return list(district.results).some(x=>x?.votes>0 && !eligible.has(x.partyId));
  }))return fail("A party received votes in a district it did not contest.");
  const allies=settings.useRunoffAllies!==false;
  const actor=getPoliticalProfile(world,polityKey);
  const bloc=new Set([...list(actor.government.rulingPartyIds),...list(actor.government.coalitionPartyIds)]);
  const alliances=final ? prior.alliances : !allies ? [] : actor.parties.map(p=>{
    const visible=visiblePoliticalObservation(p,heldDate) && !p.residual && p.role!=="banned";
    return [p.id,!!visible && bloc.has(p.id),visible && text(p.ideologyFamily) || ""];
  });
  if(final && (!Array.isArray(alliances) || alliances.length!==(allies ? rows.length : 0)))
    return fail("Party ties changed between rounds.");
  const count=countDistrictRounds(rows,districts,seats,transfers,final,alliances);
  if(!count)return fail("A district count is invalid or tied at a qualifying place.");
  if(final && (!count.runoffs || count.runoffs!==prior.runoffCount))
    return fail("The number of district runoffs changed.");
  const evidence={round:proposal.round,districtCount:seats,runoffCount:count.runoffs,
    estimatedDistricts:estimated,useRunoffAllies:allies,firstRoundDate:final ? prior.heldDate : heldDate};
  if(count.runoffs)evidence.runoffDate=settings.runoffDate;
  if(!final && count.runoffs){
    if(rows.some(x=>x.seats!=null))return fail("Wait for every district before assigning seats.");
    return {open:true,evidence:{...evidence,districtVotes:districtVoteTable(rows,districts),
      runoffTransfers:structuredClone(transfers),alliances,legislatureSeats:capacity}};
  }
  return {allocation:count.awards,evidence:{...evidence,reversals:count.reversals}};
}
