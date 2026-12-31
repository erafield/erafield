/*! erafield - generic electoral accountability, AGPL-3.0-or-later. */
import { politicalIssueEntries } from "./politicalIssueRegistry.js";
import { visiblePoliticalObservation } from "./politicalVisibility.js";

const outcomes = new Set(["economic_stress","cost_of_living","unemployment","institutional_trust","war_weariness"]);
export const DEFAULT_ACCOUNTABILITY = 50;
const list = value => Array.isArray(value) ? value : [];

// Only public, comparable estimates in an actual electoral contest. This
// fallback never supplies a stance, candidate, poll or missing support.
export function accountabilityRoster(actor, date) {
  const gov = actor?.government;
  if (actor?.politicalSystem?.representation !== "electoral" || !visiblePoliticalObservation(actor,date)
    || !visiblePoliticalObservation(gov,date) || gov.status === "caretaker") return [];
  const ruling = new Set(list(gov.rulingPartyIds));
  const coalition = new Set(list(gov.coalitionPartyIds));
  const parties = list(actor.parties);
  const ids = new Set(parties.map(p=>p.id));
  if (!ruling.size || ids.size !== parties.length || [...ruling,...coalition].some(id=>!ids.has(id))
    || list(gov.rulingParties).length > ruling.size || list(gov.coalition).length > coalition.size) return [];
  const roster = [];
  for (const p of parties) {
    const share = p.support;
    if (!p.id || p.residual || (p.role && !["governing","coalition","opposition","extraParliamentary"].includes(p.role))
      || !visiblePoliticalObservation(p,date) || !visiblePoliticalObservation(share,date)
      || !Number.isFinite(share.percent) || share.percent <= 0 || share.percent >= 100
      || (share.basis && !["generated-estimate","native-response"].includes(share.basis))) continue;
    const profile = p.politicalResponse;
    const strength = profile?.accountability ?? (share.basis === "generated-estimate" ? DEFAULT_ACCOUNTABILITY : 0);
    roster.push({id:p.id, profile, strength, units:Math.round(share.percent*10),
      exposure:ruling.has(p.id) ? 1 : coalition.has(p.id) ? 0.65 : 0});
  }
  return roster.some(p=>p.exposure) && roster.some(p=>!p.exposure) ? roster : [];
}

// Allocate one budget per electorate. Splitting a coalition into several
// parties cannot multiply the shock. Stable IDs break equal remainders.
function distribute(rows, budget, sign, changes) {
  const total = rows.reduce((n,row)=>n+row.weight,0);
  const splits = rows.map(row=>{
    const exact = budget*row.weight/total;
    const units = Math.min(row.limit, Math.floor(exact));
    return {...row, units, remainder:exact-units};
  }).sort((a,b)=>b.remainder-a.remainder || (a.id < b.id ? -1 : 1));
  let left = budget - splits.reduce((n,row)=>n+row.units,0);
  while (left > 0) {
    for (const row of splits) {
      if (!left) break;
      if (row.units < row.limit) { row.units++; left--; }
    }
  }
  for (const row of splits) if (row.units) changes.set(row.id, sign*row.units/10);
}

export function accountabilityDeltas(actor, pressures, date) {
  const changes = new Map();
  let distress = 0, confidence = 0;
  const active = new Set();
  for (const [key,issue] of politicalIssueEntries(pressures?.issues)) {
    if (!outcomes.has(key)) continue;
    if (issue.strain || issue.salience) active.add(key);
    // Correlated economic readings are not independent voter pools.
    distress = Math.max(distress,issue.strain || 0);
    if (key !== "war_weariness") confidence = Math.max(confidence,-(issue.lean || 0)*(issue.salience || 0)/100);
  }
  const score = distress-confidence;
  if (!score) return changes;
  const gov = [], others = [];
  for (const row of accountabilityRoster(actor,date)) {
    if (!(row.strength > 0) || politicalIssueEntries(row.profile?.issues).some(([key])=>active.has(key))) continue;
    const losing = Boolean(row.exposure) === (score>0);
    const limit = losing ? row.units-1 : 1000-row.units;
    if (limit <= 0) continue;
    const strength = row.strength*(row.exposure || 1);
    (row.exposure ? gov : others).push({...row,limit,weight:row.units*strength});
  }
  if (!gov.length || !others.length) return changes;
  const average = rows => rows.reduce((n,p)=>n+p.weight,0)/rows.reduce((n,p)=>n+p.units,0);
  const capacity = rows => rows.reduce((n,p)=>n+p.limit,0);
  const budget = Math.min(capacity(gov),capacity(others),
    Math.round(0.12*Math.abs(score)*Math.min(average(gov),average(others))/100));
  if (!budget) return changes;
  distribute(gov,budget,-Math.sign(score),changes);
  distribute(others,budget,Math.sign(score),changes);
  return changes;
}
