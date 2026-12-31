/*! erafield - public evidence for bounded electoral interpretations. AGPL-3.0-or-later. */
import {compareGameDates as compare, diffGameDays, isCanonicalGameDate as date} from "./gameDates.js";
import {visiblePoliticalObservation as visible} from "./politicalVisibility.js";

const list = x => Array.isArray(x) ? x : [];
const id = x => typeof x==="string" && x.trim() && x===x.trim();
const count = x => Number.isSafeInteger(x) && x>=0;
const later = (a,b) => !a || compare(a,b)<0 ? b : a;
const reset = new Set(["government","coalition","leadership","succession","constitution"]);

function motion(r) {
  if (!["confidence","no-confidence"].includes(r.act) || r.quorate!==true ||
      !count(r.yes) || !count(r.no) || !count(r.threshold) || !r.threshold ||
      r.passed!==(r.yes>=r.threshold) || !r.yes && !r.no) return null;
  return r.act==="confidence" ? !r.passed : r.passed;
}

// This is an eligibility check, not another vote adjustment. Offer the same
// dated facts to every provider and recompute them from the ledger at count.
// A campaign description, AI-supplied ID or approval level cannot mint proof.
export function electionAssessmentEvidence(world,row,actor,kind,asOf=row?.latestDate) {
  if (!date(asOf) || !date(row?.latestDate) || row.scope!=="national" ||
      !id(row.polityKey) || !id(row.id) || !["legislative","head-of-state","head-of-government"].includes(kind) ||
      (actor?.polityKey!=null && actor.polityKey!==row.polityKey)) return [];
  const cutoff=compare(asOf,row.latestDate)<0 ? asOf : row.latestDate;
  const gov=actor?.government;
  if (!visible(actor,cutoff) || !visible(gov,cutoff)) return [];
  const eligible=new Set(list(actor.parties).filter(p=>visible(p,cutoff) && id(p.id) &&
    p.role!=="banned" && !p.residual).map(p=>p.id));
  const ruling=list(gov.rulingPartyIds);
  const cabinet=new Set([...ruling,...list(gov.coalitionPartyIds)]);
  const known=ruling.length>0 && [...cabinet].every(key=>eligible.has(key)) &&
    list(gov.rulingParties).length<=ruling.length && list(gov.coalition).length<=list(gov.coalitionPartyIds).length;
  const opening=actor.generationProvenance?.byPath?.government;
  const start=visible(opening,cutoff) && date(opening.scenarioDate) ? opening.scenarioDate : null;
  const facts=new Map(), joint=new Map();
  function add(partyId,condition,when) {
    if (!eligible.has(partyId)) return;
    const key=JSON.stringify([partyId,condition]);
    facts.set(key,{partyId,condition,date:later(facts.get(key)?.date,when)});
  }
  let defeat,renewal;
  for (const record of list(world?.politicalRecords)) {
    const r=record?.result, when=record?.date;
    if (record?.polityKey!==row.polityKey || record.status!=="confirmed" || !id(record.eventId) ||
        !date(when) || !visible(record,cutoff) || !visible(r,cutoff) || compare(when,row.latestDate)>=0 ||
        (start && compare(when,start)<0) || (r.date!=null && r.date!==when) ||
        (r.polityKey!=null && r.polityKey!==row.polityKey)) continue;
    const age=diffGameDays(when,row.latestDate);
    if (age==null || age>90) continue;
    // Do not attribute a predecessor's loss of confidence to a new cabinet.
    if (reset.has(record.kind)) renewal=later(renewal,when);
    if (record.kind==="confidence" && age<=30) {
      const lost=motion(r);
      if (lost===true) defeat=later(defeat,when);
      if (lost===false) renewal=later(renewal,when);
    }
    if (record.kind==="campaign" && r.electionId===row.id && known) {
      const ids=list(r.partyIds);
      if (ids.length<2 || new Set(ids).size!==ids.length || !ids.every(key=>eligible.has(key))) continue;
      if (r.act==="attack" && ids.every(key=>!cabinet.has(key))) {
        for (const key of ids) add(key,"opposition-fragmentation",when);
      } else if (r.act==="endorsement") {
        for (const key of ids) joint.set(key,later(joint.get(key),when));
      }
    }
    if (record.kind==="party" && ["split","merger"].includes(r.act) && eligible.has(r.partyId)) {
      const moves=list(r.transfers);
      if (!moves.length || !moves.every(t=>visible(t,when) && id(t.fromPartyId) && t.fromPartyId!==r.partyId &&
          t.toPartyId===r.partyId && count(t.seats) && t.seats>0)) continue;
      if (r.act==="split") {
        for (const t of moves) add(t.fromPartyId,"weak-organisation",when);
      } else {
        add(r.partyId,"broad-alliance",when);
        joint.set(r.partyId,later(joint.get(r.partyId),when));
      }
    }
  }
  // Approval can contradict an interpretation but never generate one.
  if (defeat && known && (!renewal || compare(renewal,defeat)<0) && gov.status!=="caretaker" &&
      Number.isFinite(gov.approval) && gov.approval>=0 && gov.approval<50) {
    for (const partyId of cabinet) add(partyId,"incumbent-fatigue",defeat);
  }
  return [...facts.values()].filter(x=>x.condition!=="opposition-fragmentation" ||
    !joint.has(x.partyId) || compare(joint.get(x.partyId),x.date)<0)
    .sort((a,b)=>a.partyId===b.partyId ? a.condition<b.condition ? -1 : 1 : a.partyId<b.partyId ? -1 : 1);
}
