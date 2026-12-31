/*! erafield - bounded election context under native rules. AGPL-3.0-or-later. */
import {compareGameDates as compare, isCanonicalGameDate as date} from "./gameDates.js";
import {electionAssessmentEvidence} from "./electionAssessmentEvidence.js";
import {isPublicPoliticalEvidence as visible} from "./politicalConsequences.js";

const list = x => Array.isArray(x) ? x : [];
const pct = n => Number.isFinite(n) && n>=0 && n<=100;
const fields = (x,keys) => x && typeof x==="object" && !Array.isArray(x) &&
  Object.keys(x).length===keys.length && keys.every(k=>Object.hasOwn(x,k));

// Conditions describe one party on polling day. No model-supplied direction,
// numeric strength, candidate, legal change or prospective result is accepted.
const conditions = Object.freeze({
  "established-advantage":1, "opposition-fragmentation":-1, "broad-alliance":1,
  "weak-organisation":-1, "strong-candidate":1, "weak-candidate":-1,
  "incumbent-fatigue":-1, "efficient-geography":1, "dispersed-support":-1,
});
export const ELECTION_CONDITIONS = Object.freeze(Object.keys(conditions));

// Offer structural interpretations separately from disadvantages. A negative
// condition enters a request only through the public evidence for that vote.
export function electionInterpretations(kind,rules) {
  return ELECTION_CONDITIONS.filter(key=>conditions[key]>0 &&
    (key!=="strong-candidate" || kind!=="legislative") &&
    (key!=="efficient-geography" || (kind==="legislative" && ["mixed","fptp"].includes(rules?.system))));
}

// A new poll replaces an estimate, it isn't a bonus to be applied on top.
// Require the public ledger and current reading to agree. A conflict at the
// most recent date invalidates that party's reading regardless of array order.
export function validatedElectionPolls({world,row,actor,seed}) {
  const opening = date(seed) ? seed : actor.generationProvenance?.byPath?.government?.scenarioDate;
  const latest = new Map(), valid = new Map();
  for (const record of list(world.politicalRecords)) {
    const r=record?.result;
    if (record?.polityKey!==row.polityKey || record.kind!=="support" || record.status!=="confirmed" ||
        typeof record.eventId!=="string" || !record.eventId.trim() || !visible(record) || record.stale || !visible(r) || r.stale ||
        r.act!=="poll" || !pct(r.percent) || r.polityKey!==row.polityKey ||
        (r.electionId!=null && r.electionId!==row.id) || r.date!==record.date || !date(record.date) ||
        compare(record.date,row.latestDate)>0 || (date(opening) && compare(record.date,opening)<0)) continue;
    const old=latest.get(r.partyId);
    if (!old || compare(old.date,record.date)<0) latest.set(r.partyId,{date:record.date,percent:r.percent});
    else if (old.date===record.date && old.percent!==r.percent) old.conflict=true;
  }
  // Do not add two parties' measurements from different survey dates.
  // An unrelated, private or unconfirmed reading cannot invalidate a poll.
  let newest;
  for (const party of list(actor.parties)) {
    const poll=latest.get(party.id), s=party.support;
    if (!poll || poll.conflict || !visible(party) || party.role==="banned" || !visible(s) || s.stale ||
        (party.date!=null && (!date(party.date) || compare(party.date,poll.date)>0)) ||
        s.basis!=="campaign-derived" || s.percent!==poll.percent || (s.date!=null && s.date!==poll.date)) continue;
    if (newest && compare(poll.date,newest)<0) continue;
    if (newest!==poll.date) valid.clear();
    newest=poll.date;
    valid.set(party.id,{partyId:party.id,date:poll.date,percent:poll.percent});
  }
  return valid;
}

function applicable(party,condition,kind,actor,row) {
  if (!party || !visible(party) || (party.date!=null && (!date(party.date) || compare(party.date,row.latestDate)>0)) || party.residual || party.role==="banned" ||
      !Object.hasOwn(conditions,condition)) return false;
  const governs = [...list(actor.government.rulingPartyIds),...list(actor.government.coalitionPartyIds)].includes(party.id);
  if (condition==="incumbent-fatigue" && !governs) return false;
  if (condition==="opposition-fragmentation" && governs) return false;
  if (["efficient-geography","dispersed-support"].includes(condition) &&
      (kind!=="legislative" || !["fptp","mixed"].includes(row.rules?.system))) return false;
  if (kind==="legislative") return !["strong-candidate","weak-candidate"].includes(condition);
  const leader=party.leader;
  const id=leader?.id || leader?.name || leader;
  return !!id && visible(leader) && (!leader.scope || leader.scope==="national") &&
    (leader.date==null || (date(leader.date) && compare(leader.date,row.latestDate)<=0)) &&
    (!row.rules?.finalists || list(row.rules.finalists).includes(id));
}

function validate(assessment,row,actor,parties,kind) {
  if (!fields(assessment,["polityKey","electionId","electionKind","context"]) ||
      assessment.polityKey!==row.polityKey || assessment.electionId!==row.id ||
      assessment.electionKind!==kind || row.scope!=="national") return null;
  const x=assessment.context;
  if (!fields(x,["asOf","basis","confidence","factors"]) || !date(x.asOf) || x.asOf!==row.latestDate ||
      !["historical","scenario"].includes(x.basis) || !["medium","high"].includes(x.confidence) ||
      !Array.isArray(x.factors) || x.factors.length<1 || x.factors.length>8) return null;
  const roster=new Map(parties.map(p=>[p.id,p]));
  const groups=new Map();
  for (const item of x.factors) {
    if (!fields(item,["partyId","condition"]) || typeof item.condition!=="string" ||
        !applicable(roster.get(item.partyId),item.condition,kind,actor,row)) return null;
    const keys=groups.get(item.partyId) ?? [];
    if (keys.length>=2 || keys.includes(item.condition) ||
        (keys.length && conditions[keys[0]]!==conditions[item.condition])) return null;
    keys.push(item.condition);
    groups.set(item.partyId,keys);
  }
  return groups;
}

// Start from public support/representation. A measured campaign poll takes
// precedence across the ballot, including the other side of a two-way race.
// Interpretations can move vote estimates. The native count protects control.
// Confidence is self-reported, so even 'high' is capped at 6% of weight
// (not percentage points). These are simulation parameters, not vote data.
export function applyElectionAssessment({world,row,actor,parties,kind,model,assessment,seed,clarification,
  polls=validatedElectionPolls({world,row,actor,seed})}) {
  if (polls.size) {
    return {...model,assessment:{asOf:row.latestDate,basis:"polls",polls:[...polls.values()]
      .sort((a,b)=>a.partyId<b.partyId?-1:1).slice(0,24)}};
  }
  if (!assessment || clarification) return model;
  const groups=validate(assessment,row,actor,parties,kind);
  if (!groups) return model;
  const {basis,confidence,asOf}=assessment.context;
  // Match public evidence locally. A model cannot make its own penalty
  // true by citing itself or by repeating a condition at high confidence.
  const evidence=electionAssessmentEvidence(world,row,actor,kind);
  const changes=[];
  const weighted=model.weighted.map(item=>{
    const requested=groups.get(item.id);
    if (!requested || !item.weight) return item;
    const backed=condition=>evidence.some(f=>f.partyId===item.id && f.condition===condition);
    // Keep at most one speculative positive interpretation. A second
    // needs corroboration. Negative interpretations always require it.
    const keys=requested.filter(backed);
    const interpretation=requested.filter(k=>conditions[k]>0 && !backed(k)).sort()[0];
    if (interpretation) keys.push(interpretation);
    if (!keys.length) return item;
    const percent=(confidence==="high" ? 3 : 1.5)*conditions[keys[0]]*keys.length;
    changes.push({partyId:item.id,conditions:keys.sort(),percent});
    return {...item,weight:item.weight*(100+percent)/100};
  });
  if (!changes.length) return model;
  return {...model,weighted,signals:model.signals+", bounded political context",
    assessment:{asOf,basis,confidence,changes}};
}
