/*! erafield - public constraints on political initiatives. AGPL-3.0-or-later. */
import { compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { visiblePoliticalObservation as visible } from "./politicalVisibility.js";
import { politicalCampaignState } from "./politicalCampaign.js";
import { activeDemands } from "./politicalDynamics.js";
import { isDissolvedPolity } from "./ownerNames.js";

const list = value => Array.isArray(value) ? value : [];
const confirmed = (row, date) => row?.status === "confirmed" &&
  typeof row.eventId === "string" && row.eventId.trim() && isCanonicalGameDate(row.date) &&
  visible(row,date) && visible(row.result,date);
const recent = (when, date) => {
  const age = diffGameDays(when,date);
  return age != null && age >= 0 && age <= 30;
};

// A motion can constrain a negotiation. It cannot itself remove a leader,
// repudiate a treaty, enact a law or commit a human player to an action.
function direction(actor, records, friction, date) {
  const view = politicalCampaignState(actor,records,[]);
  const vote = view.confidence;
  if (view.nextStep === "confidence" && vote?.quorate !== false && recent(vote.date,date) &&
      Number.isSafeInteger(vote.yes) && Number.isSafeInteger(vote.no) && vote.yes >= 0 && vote.no >= 0 &&
      (vote.act === "confidence" && vote.passed === false || vote.act === "no-confidence" && vote.passed === true)) {
    return {priority:9,reason:"Confidence lost. Seek parliamentary backing or a caretaker arrangement before new commitments."};
  }
  if (view.inauguration && recent(view.inauguration.certifiedOn,date))
    return {priority:8,reason:"Transfer pending. Check the lawful handover. Only the current officeholder can act in that office."};
  if (view.formation && view.formation.status !== "formed" && recent(view.formation.date,date))
    return {priority:8,reason:"Cabinet formation open. Test coalition support before offering binding terms. The ballot alone appoints nobody."};
  if (friction)
    return {priority:7,reason:"Governing partner objects. Seek concessions or alternative support. A protest alone does not break the coalition."};
  const cabinet = records.findLast(row =>
    (row.kind === "government" || row.kind === "leadership" || row.kind === "succession") &&
    (row.result.headOfGovernment || row.result.headOfState));
  if (cabinet && recent(cabinet.date,date) && view.chamber?.standing !== "caretaker")
    return {priority:7,transfer:true,reason:"New leadership. Recheck inherited negotiating positions and honour existing commitments unless separately changed."};
  if (view.chamber?.standing === "caretaker")
    return {priority:0,reason:"Caretaker cabinet. Prefer interim steps and verify authority for lasting commitments."};
  if (view.chamber?.standing === "minority")
    return {priority:0,reason:"Minority cabinet. Seek outside votes for legislation or ratification. Keep offers conditional where approval is needed."};
  return null;
}

// Private pressures may affect the actor's own decisions. Never include a
// private metric or an actor's inferred motive in the public evidence list.
export function domesticConstraint(actor,date) {
  if (!isCanonicalGameDate(date) || !visible(actor,date)) return "";
  const pressures = actor.politicalPressures;
  const current = isCanonicalGameDate(pressures?.updatedAt) && recent(pressures.updatedAt,date);
  const strain = key => current ? pressures.issues?.[key]?.strain : undefined;
  const acute = key => Number.isFinite(strain(key)) && strain(key) >= 50;
  if (acute("war_weariness"))
    return "War weariness is high. Explore limited objectives, negotiations or a pause before escalating. No ceasefire is automatic.";
  if (["cost_of_living","economic_stress","unemployment"].some(acute))
    return "Domestic economic strain is high. Prioritise relief and seek phased or cheaper terms on costly commitments.";
  if (acute("institutional_trust"))
    return "Trust is strained. Seek verifiable safeguards and broader backing before expanding executive discretion.";
  // A weak mandate constrains choices even in a quiet scenario without
  // a national statistics sheet. It cannot prove a particular grievance.
  const government = actor.government;
  if (!visible(government,date)) return "";
  const weak = value => Number.isFinite(value) && value >= 0 && value <= 25;
  if (weak(government.stability))
    return "Government stability is low. Secure institutional backing and plan in stages before making lasting commitments.";
  if (weak(government.approval))
    return "Government approval is low. Seek broader support and explain the domestic costs before taking on new obligations.";
  return "";
}

export function politicalBehaviorIndex(world,date) {
  const result = new Map();
  if (!isCanonicalGameDate(date)) return result;
  const byKey = new Map(), dissent = new Map();
  for (const row of list(world?.politicalRecords)) {
    if (!confirmed(row,date) || !["confidence","formation","government","leadership","election","succession","constitution","reaction"].includes(row.kind)) continue;
    if (!byKey.has(row.polityKey)) byKey.set(row.polityKey,[]);
    byKey.get(row.polityKey).push(row);
  }
  for (const [key,rows] of byKey) {
    rows.sort((a,b)=>compareGameDates(a.date,b.date));
    const objections = activeDemands({politicalRecords:rows},date).filter(row =>
      row.result.stance === "oppose" && row.result.intensity === "major" && recent(row.date,date));
    if (objections.length) dissent.set(key,new Set(objections.map(row=>row.result.actorId)));
  }
  for (const [key,actor] of Object.entries(world?.politicalActors?.byPolity || {})) {
    if (!visible(actor,date) || !visible(actor.government,date) || isDissolvedPolity(world,key) ||
        list(actor.parties).some(p => !visible(p,date))) continue;
    const ids = dissent.get(key);
    const members = [...list(actor.government.rulingPartyIds),...list(actor.government.coalitionPartyIds)];
    const friction = ids && list(actor.parties).some(p=>!p.residual && p.role !== "banned" && ids.has(p.id) && members.includes(p.id));
    const choice = direction(actor,byKey.get(key) || [],friction,date);
    if (choice) result.set(key,choice);
  }
  return result;
}
