/*! erafield - dated parliamentary commitments and confidence. AGPL-3.0-or-later. */
import { addGameDays, compareGameDates as compare, diffGameDays, isCanonicalGameDate as valid } from "./gameDates.js";
import { isParliamentarySystem } from "./politicalActors.js";
import { domesticConstraint } from "./politicalBehavior.js";
import { certifiedMandate, parliamentaryParty as eligible, politicalChamber, resolveCampaignProposal } from "./politicalCampaign.js";
import { activeDemands } from "./politicalDynamics.js";
import { resolvePoliticalTransition } from "./politicalTransitions.js";
import { visiblePoliticalObservation as visible } from "./politicalVisibility.js";

const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.trim() : "";
const dayCount = (value,min) => Number.isSafeInteger(value) && value >= min && value <= 365;
const due = (when,date) => valid(when) && compare(when,date) <= 0;
const recent = (when,date) => due(when,date) && diffGameDays(when,date) <= 30;
const members = g => [...list(g.rulingPartyIds),...list(g.coalitionPartyIds)];

export function politicalAutonomyRulesError(rules) {
  if (rules == null) return "";
  if (typeof rules !== "object" || Array.isArray(rules)
    || Object.keys(rules).some(key => !["bargainingDays","confidenceTrigger","confidenceDays","loss","independents"].includes(key)))
    return "Check the rules for parliamentary decisions.";
  if (Object.hasOwn(rules,"bargainingDays") && !dayCount(rules.bargainingDays,1))
    return "Allow between 1 and 365 days to answer a proposal.";
  if (Object.hasOwn(rules,"confidenceDays") && !dayCount(rules.confidenceDays,0))
    return "Allow between 0 and 365 days for a confidence vote.";
  if (Object.hasOwn(rules,"confidenceTrigger") && !["none","withdrawal","minority","motion"].includes(rules.confidenceTrigger))
    return "Choose when a confidence vote is required.";
  if (Object.hasOwn(rules,"loss") && !["review","caretaker"].includes(rules.loss))
    return "Choose what follows a loss of confidence.";
  if (Object.hasOwn(rules,"independents") && !["review","absent","abstain"].includes(rules.independents))
    return "Choose how to handle independent seats without voting instructions.";
  return "";
}

// A promise belongs to this cabinet. A change of premier, membership or
// recorded tenure ends the old offers even if the country key is unchanged.
function cabinetKey(actor,government) {
  const head = government.headOfGovernment;
  return JSON.stringify([government.cabinetId || government.id,head?.id || head?.name,actor.officeTenure?.headOfGovernment?.since,
    list(government.rulingPartyIds).slice().sort(),list(government.coalitionPartyIds).slice().sort(),government.status]);
}

// Compare interests, never infer a vote count from a poll. Only public
// reasons can leave this calculation. Internal pressure and disposition
// affect the choice, but must never become public claims about motives.
function interests(actor,party,allies,date,demands) {
  const opposition = demands.filter(row => row.result.actorId === party.id && row.result.stance === "oppose");
  const priority = list(party.publicPriorities).some(item => text(item) &&
    allies.some(p => list(p.publicPriorities).includes(item)));
  const ideology = party.ideologyFamily && allies.some(p => p.ideologyFamily === party.ideologyFamily);
  const response = party.politicalResponse || {};
  const alignment = Object.entries(response.issues || {}).reduce((score,[key,issue]) => {
    if (!(issue?.sensitivity >= 50) || !Number.isFinite(issue.position)) return score;
    const positions = allies.map(p => p.politicalResponse?.issues?.[key]?.position).filter(Number.isFinite);
    if (!positions.length) return score;
    const distance = Math.abs(issue.position - positions.reduce((a,b)=>a+b,0)/positions.length);
    return score + (distance <= 20 ? 1 : distance >= 100 ? -1 : 0);
  },0);
  const current = actor.politicalPressures;
  const strain = recent(current?.updatedAt,date) ? current.issues : null;
  const pressure = opposition.some(row => row.result.intensity === "major" &&
    strain?.[row.result.issue]?.strain >= 50 && (response.issues?.[row.result.issue]?.sensitivity ?? 50) >= 50);
  const disposition = actor.behavioralDisposition;
  const willing = recent(disposition?.updatedAt,date) && disposition.riskTolerance >= 60;
  const support = visible(party.support,date) ? party.support.percent : null;
  const prospects = Number.isFinite(support) && support > 100 * party.seats / actor.government.legislatureSeats + 5;
  const capable = response.organization >= 60 && response.credibility >= 50;
  const reasons = [];
  if (priority) reasons.push("a shared public priority");
  if (ideology) reasons.push("a common political tradition");
  if (opposition.length) reasons.push("an unresolved public objection");
  return {
    reasons,
    aligned: !opposition.length && alignment >= 0 && (priority || ideology || alignment > 0),
    challenge: pressure && capable && (willing || prospects) && !(response.inertia >= 75),
    demand: opposition.find(row => row.result.intensity === "major" && (pressure || recent(row.date,date))),
  };
}

// A configured division follows recorded pledges and government membership.
// Opposition may vote against. An unaligned party abstains. Never assign
// votes to a residual bucket, a vacant seat or an unknown independent.
function division(world,polityKey,date,actor,pledged,withdrawn,rules,motion) {
  const chamber = politicalChamber(actor);
  const act = motion.act;
  const proposal = {kind:"confidence",act,polityKey};
  const pending = reason => ({status:"pending",reason});
  if (!chamber || chamber.vacancies === null) return pending("Reconcile all occupied and vacant seats before voting.");
  if (!["confidence","no-confidence","investiture"].includes(act)) return pending("Identify the motion before voting.");
  if (["yes","no","passed","threshold","quorum","method","quorate"].some(key=>Object.hasOwn(motion,key)))
    return pending("Supply the division instead of an asserted outcome.");
  if (motion.votes !== undefined) {
    if (!Array.isArray(motion.votes) || motion.votes.some(row => !actor.parties.some(p => p.id === row?.partyId)))
      return pending("Use the recorded party IDs for the division.");
    proposal.votes = motion.votes;
    if (motion.independents !== undefined) proposal.independents = motion.independents;
  } else {
    if (act === "investiture" || motion.independents !== undefined)
      return pending("Record a complete division for the proposed government.");
    const roll = (seats,field) => ({yes:0,no:0,abstain:0,absent:0,[field]:seats});
    proposal.votes = [];
    for (const p of actor.parties) {
      if (!p.seats) continue;
      if (!eligible(p)) return pending("The division needs instructions for every represented group.");
      const backing = pledged.has(p.id);
      const against = withdrawn.has(p.id) || p.role === "opposition";
      const field = !backing && !against ? "abstain" : backing === (act === "confidence") ? "yes" : "no";
      proposal.votes.push({partyId:p.id,...roll(p.seats,field)});
    }
    if (chamber.independents) {
      if (!["absent","abstain"].includes(rules.independents)) return pending("Record how the independent members voted.");
      proposal.independents = roll(chamber.independents,rules.independents);
    }
  }
  return resolveCampaignProposal(world,proposal,{date,event:{id:motion.id,date}});
}

// Previously certified divisions can reach the same date through the legacy
// campaign pipeline. Reconcile the original roll, never trust a bare verdict.
// Nothing before an intervening election or appointment binds a new cabinet.
function existingDivisions(history,date) {
  const change = history.findLastIndex(row => row.kind === "government" ||
    row.kind === "leadership" && row.result.headOfGovernment ||
    row.kind === "election" && row.result.kind === "legislative" && row.result.scope === "national" && row.result.outcome === "held");
  return history.slice(change+1).filter(row=>row.date === date && row.kind === "confidence" && text(row.id)
    && (!row.result.scope || row.result.scope === "national"));
}

function reconcile(world,polityKey,date,actor,pledged,withdrawn,rules,record) {
  const {act,votes,independents} = record.result;
  if (Array.isArray(votes)) {
    const checked = division(world,polityKey,date,actor,pledged,withdrawn,rules,{id:record.id,act,votes,independents});
    if (checked.status === "confirmed" && ["yes","no","abstain","absent","threshold","quorum","method","quorate","passed"]
      .every(key=>checked.result[key] === record.result[key])) return checked;
  }
  return {status:"pending",reason:"The recorded vote does not reconcile with the chamber and rules."};
}

// Called once per effective date, including deadlines between time skips.
// The caller owns durable development IDs and commits the returned operations.
// No write to the supplied actor, memory, division, records or obligations.
export function resolvePoliticalAutonomy({
  date,polityKey,actor,memory,developments,obligations,records,player = false,inactive = false,rules = actor?.government?.autonomyRules,
} = {}) {
  const out = {memory,operations:[],reports:[],obligations:[],cancelIds:[],decisions:[]};
  const rows = list(developments).filter(d => d?.date === date && text(d.id) && !["proposed","rejected","deferred"].includes(d.status)
    && (!d.polityKey || d.polityKey === polityKey) && visible(d,date)
    && ["withdraw_support","bargain","confidence","formation"].includes(d.kind));
  if (!valid(date) || !text(polityKey) || (!rows.length && !memory && !rules && !list(obligations).length)) return out;
  const decide = (row,status,reason = "") => {
    if (row) out.decisions.push({id:row.id,status,reason});
  };
  const report = (kind,title,description,result,row) => {
    out.reports.push({kind,title,description,result,...(row?.id && {sourceId:row.id})});
  };
  const refuse = reason => {
    for (const row of rows) decide(row,"deferred",reason);
    return out;
  };
  let government = actor?.government;
  if (!visible(actor,date) || !visible(government,date) || actor.polityKey && actor.polityKey !== polityKey
      || !Array.isArray(actor.parties) || actor.parties.some(p => !visible(p,date)))
    return refuse("A current public parliamentary record is required.");
  if (inactive || !isParliamentarySystem(actor.politicalSystem) || ["none","appointed"].includes(government.constitution?.legislature)) {
    // An interruption of parliamentary authority is not a postponement.
    // No parliamentary deadline can mature here or bind a restored chamber.
    const stopped = list(obligations).filter(row=>row?.id && !row.closed && !row.officeId &&
      (!row.polityKey || row.polityKey === polityKey) && ["confidence","bargain"].includes(row.kind));
    out.cancelIds = [...new Set(stopped.map(row=>row.id))];
    if (memory) {
      out.memory = {...memory,offers:[],answered:[],outside:[]};
      if (memory.motion || list(memory.outside).length || stopped.some(row=>row.kind === "confidence"))
        out.memory.reviewOnReturn = true;
      delete out.memory.motion;
    }
    return refuse("A national parliamentary procedure is required.");
  }
  const problem = politicalAutonomyRulesError(rules);
  if (problem) return refuse(problem);
  rules ??= {};
  const parties = actor.parties;
  const byParty = new Map(parties.map(p=>[p.id,p]));
  const cabinet = members(government);
  if (byParty.size !== parties.length || parties.some(p=>!text(p.id)) || new Set(cabinet).size !== cabinet.length
      || cabinet.some(id=>!eligible(byParty.get(id))) || list(government.rulingParties).length > list(government.rulingPartyIds).length
      || list(government.coalition).length > list(government.coalitionPartyIds).length)
    return refuse("Resolve the parties and governing membership before testing support.");

  const history = list(records).filter(row => row?.polityKey === polityKey && row.status === "confirmed" &&
    due(row.date,date) && visible(row,date) && visible(row.result,date)).sort((a,b)=>compare(a.date,b.date));
  const world = {politicalActors:{byPolity:{[polityKey]:actor}},politicalRecords:history};
  const demands = activeDemands(world,date);
  const old = memory?.cabinet === cabinetKey(actor,government) ? memory : null;
  const open = list(obligations).filter(row=>row && !row.closed && !row.officeId && (!row.polityKey || row.polityKey === polityKey));
  const latest = history.findLast(row=>row.kind === "election" && row.result.kind === "legislative" &&
    row.result.scope === "national" && row.result.outcome === "held" && text(row.result.id));
  const mandate = certifiedMandate(history,polityKey,date,latest?.result.id);
  // Older saves have no recorded chamber identity. A prior election in the
  // ledger alone is not evidence that it superseded the current commitments.
  const newChamber = old && mandate && mandate.result.id !== old.mandateId &&
    (Object.hasOwn(old,"mandateId") || mandate.date === date || open.some(o=>valid(o.date) && compare(o.date,mandate.date)<0));
  const withdrawn = new Set(list(old?.withdrawn).filter(id=>eligible(byParty.get(id))));
  const pledged = new Set([...cabinet,...list(old?.outside)].filter(id=>!withdrawn.has(id) && eligible(byParty.get(id))));
  const pending = new Map(list(old?.offers).filter(o=>valid(o?.due) && text(o.partyId)).map(o=>[o.partyId,o]));
  const answered = new Set(list(old?.answered));
  let motion = valid(old?.motion?.due) ? old.motion : null;
  let tested = old?.tested;
  // A roll-call already used remains spent across the status change it caused.
  let observed = memory?.observed;
  function cancel(kind,partyId) {
    for (const row of open) {
      if (row.kind === kind && (!partyId || row.partyId === partyId) && row.id && !out.cancelIds.includes(row.id))
        out.cancelIds.push(row.id);
    }
    out.obligations = out.obligations.filter(row => row.kind !== kind || partyId && row.partyId !== partyId);
  }
  function queue(kind,reason,fields = {}) {
    if ([...open,...out.obligations].some(row=>row.kind === kind && row.partyId === fields.partyId && row.due === fields.due
        && (!row.id || !out.cancelIds.includes(row.id)))) return;
    out.obligations.push({kind,reason,...fields});
  }
  if (old?.reviewOnReturn) queue("confidence_review","Establish support after the interruption of parliamentary authority.");
  if (memory && !old) {
    cancel("bargain");
    cancel("bargain_review");
    cancel("confidence");
    cancel("confidence_review");
    if (government.status !== "caretaker") cancel("formation_review");
  }
  // Do not conduct the old chamber's pending roll-call with newly elected
  // members or accept offers made for the old allocation of seats. A return
  // alone neither replaces the government nor reverses a party's withdrawal.
  if (newChamber) {
    cancel("bargain");
    pending.clear();
    answered.clear();
    if (motion) {
      cancel("confidence");
      motion = null;
      queue("confidence_review","Check whether the new legislature must hear the previous confidence motion.");
    }
  }
  const opposed = (partyId,terms) => demands.some(({result:r})=>r.actorId === partyId && r.stance === "oppose" &&
    (!terms || r.issue === terms.issue && r.objective === terms.objective));
  for (const row of open) {
    if (mandate && row.kind === "formation_review" && row.electionId && row.electionId !== mandate.result.id &&
        row.id && !out.cancelIds.includes(row.id)) out.cancelIds.push(row.id);
    if (row.kind === "bargain_review" && !opposed(row.partyId,row.terms)) {
      cancel("bargain_review",row.partyId);
      answered.delete(row.partyId);
    }
  }
  const chamber = politicalChamber(actor);
  const backing = () => {
    if (!chamber || chamber.vacancies === null) return null;
    return [...pledged].reduce((n,id)=>n+byParty.get(id).seats,0);
  };
  const arithmetic = () => backing() === null ? "The division needs a complete chamber." :
    backing()+" of "+chamber.seats+" seats back the cabinet. An absolute majority takes "+chamber.majority+".";
  const issue = p => interests(actor,p,members(government).filter(id=>id!==p.id).map(id=>byParty.get(id)),date,demands);
  let withdrew = false;
  function withdraw(row,p,mode) {
    if (!eligible(p) || !["issue","support","coalition"].includes(mode) || (mode !== "coalition" && !pledged.has(p.id)))
      return decide(row,"rejected","The party has no matching commitment to withdraw.");
    if (mode === "issue") {
      if (!text(row.issue)) return decide(row,"deferred","Identify the issue under dispute.");
      decide(row,"confirmed");
      report("withdraw_support",p.name+" opposes a measure","The party retains its confidence pledge.",{partyId:p.id,mode,issue:row.issue},row);
      return;
    }
    if (mode === "coalition") {
      if (!list(government.coalitionPartyIds).includes(p.id))
        return decide(row,"rejected","The party is not a coalition partner.");
      const next = resolvePoliticalTransition(world,{kind:"coalition",act:"reshuffle",scope:"national",polityKey,
        rulingPartyIds:list(government.rulingPartyIds),coalitionPartyIds:government.coalitionPartyIds.filter(id=>id!==p.id)},{date});
      if (next.status !== "confirmed") return decide(row,"deferred",next.reason);
      out.operations.push(...next.operations);
      government = {...government,coalitionPartyIds:next.result.coalitionPartyIds};
    }
    withdrew ||= pledged.has(p.id);
    withdrawn.add(p.id);
    pledged.delete(p.id);
    pending.delete(p.id);
    cancel("bargain",p.id);
    decide(row,"confirmed");
    report("withdraw_support",p.name+(mode === "coalition" ? " leaves the coalition" : " withdraws support"),
      arithmetic(),{partyId:p.id,mode,seats:backing()},row);
  }
  function offer(p,type,why,row,objection) {
    if (!rules.bargainingDays) return decide(row,"deferred","No negotiating deadline has been set.");
    if (!eligible(p) || !(p.seats > 0) || list(government.rulingPartyIds).includes(p.id)
        || pending.has(p.id) || !row && withdrawn.has(p.id) || pledged.has(p.id) !== (type === "demand"))
      return decide(row,"rejected","The party cannot make that offer.");
    const deadline = addGameDays(date,rules.bargainingDays);
    if (!valid(deadline)) return decide(row,"deferred","The negotiating deadline is outside the calendar.");
    const description = type === "demand" ? "The coalition partner wants a concession over "+why+"." :
      "The party offers its "+p.seats+" seats on confidence in exchange for talks"+(why ? " over "+why : "")+".";
    const note = description+" "+arithmetic()+" Answer by "+deadline+" or the offer expires.";
    const terms = objection && {issue:objection.issue,objective:objection.objective};
    pending.set(p.id,{partyId:p.id,type,due:deadline,...(type === "outside" && {seats:p.seats}),...(terms && {terms})});
    queue("bargain",note,{partyId:p.id,due:deadline});
    decide(row,"confirmed");
    report("bargain",p.name+(type === "demand" ? " seeks a concession" : " offers conditional support"),note,
      {partyId:p.id,act:"offer",type,due:deadline},row);
  }
  function answer(p,act,row) {
    const offer = pending.get(p?.id);
    if (!offer || !eligible(p) || !(p.seats > 0) || row && compare(date,offer.due) > 0)
      return decide(row,"rejected","No current offer from this party.");
    if (row && player && row.authorized !== true)
      return decide(row,"deferred","The player must decide whether to accept these terms.");
    pending.delete(p.id);
    cancel("bargain",p.id);
    answered.add(p.id);
    const accepted = act === "accept";
    if (accepted) {
      withdrawn.delete(p.id);
      pledged.add(p.id);
    }
    decide(row,"confirmed");
    const result = accepted ? (offer.type === "demand" ? "The cabinet agrees to talks." : "The party promises confidence alone.") :
      act === "reject" ? "The cabinet declines the offer." : "The deadline passes without agreement.";
    report("bargain",p.name+(accepted ? " reaches a deal" : " ends talks"),result+" "+arithmetic(),
      {act,partyId:p.id,type:offer.type,seats:backing()},row);
    if (offer.type === "demand" && accepted) queue("bargain_review",
      "Talks were promised to "+p.name+". Check the unresolved demand separately.",
      {partyId:p.id,...(offer.terms && {terms:offer.terms})});
    if (offer.type === "demand" && !accepted && issue(p).challenge) withdraw(null,p,"support");
  }

  // A transfer can change the offered seats between turns. A dispute may
  // also be resolved independently. Neither grants consent to different terms.
  const changedTerms = new Set();
  for (const offer of pending.values()) {
    const p = byParty.get(offer.partyId);
    if (!eligible(p) || !(offer.seats !== undefined && offer.seats !== p.seats ||
        offer.terms && !opposed(p.id,offer.terms))) continue;
    pending.delete(p.id);
    cancel("bargain",p.id);
    changedTerms.add(p.id);
    report("bargain",p.name+" ends talks","The original terms no longer apply.",
      {act:"expired",partyId:p.id,type:offer.type,seats:backing()});
  }

  const votes = [];
  const replies = new Map();
  const wrongCabinet = row => [row.cabinetId,row.target].some(id=>
    id !== undefined && (!text(id) || id !== (government.cabinetId || government.id)));
  const wrongScope = row => row.scope && row.scope !== "national" && !(row.scope === "party" && row.kind === "withdraw_support");
  for (const row of rows) {
    if (row.kind !== "bargain" || !["accept","reject"].includes(row.act) || player && row.authorized !== true ||
        wrongCabinet(row) || wrongScope(row)) continue;
    if (!replies.has(row.partyId)) replies.set(row.partyId,row.act);
    else if (replies.get(row.partyId) !== row.act) replies.set(row.partyId,"disputed");
  }
  for (const row of rows) {
    const p = byParty.get(row.partyId);
    if (row.kind !== "formation" && wrongCabinet(row)) {
      decide(row,"deferred","Identify the sitting cabinet targeted by this action.");
    } else if (wrongScope(row)) {
      decide(row,"rejected","A local act cannot determine national support.");
    } else if (row.kind === "formation") {
      const parties = list(row.partyIds);
      if (parties.some(id=>!eligible(byParty.get(id)))) {
        decide(row,"rejected","Identify the negotiating parties by their current IDs.");
        continue;
      }
      if (player && row.act === "agreement" && row.authorized !== true && parties.some(id=>list(government.rulingPartyIds).includes(id))) {
        decide(row,"deferred","The player must agree to enter a coalition.");
        continue;
      }
      const result = resolveCampaignProposal(world,{kind:"formation",polityKey,act:row.act,
        electionId:row.electionId,partyIds:parties,summary:text(row.summary) || "Cabinet negotiations."},{date,event:{id:row.id,date}});
      if (result.status !== "confirmed") {
        decide(row,"deferred",result.reason);
        continue;
      }
      decide(row,"confirmed");
      report("formation",row.act === "agreement" ? "Coalition agreement reached" : "Cabinet negotiations",
        result.result.summary+" A separate act is needed to install a government.",result.result,row);
      if (row.act === "agreement") queue("formation_review","Confirm the appointment and any required investiture.",{electionId:row.electionId});
    } else if (government.status === "caretaker" || !government.headOfGovernment || !list(government.rulingPartyIds).length) {
      decide(row,"deferred","Identify the sitting cabinet before testing its support.");
    } else if (row.kind === "withdraw_support") {
      if (player && list(government.rulingPartyIds).includes(row.partyId) && row.authorized !== true)
        decide(row,"deferred","The governing party needs the player's instruction.");
      else withdraw(row,p,row.mode ?? (row.issue != null ? "issue" : "support"));
    } else if (row.kind === "confidence") {
      votes.push(row);
    } else if (row.act === "offer") {
      offer(p,pledged.has(p?.id) ? "demand" : "outside","a negotiated settlement",row);
    } else if (replies.get(row.partyId) === "disputed") {
      decide(row,"deferred","Conflicting responses require a decision.");
    } else if (["accept","reject"].includes(row.act)) answer(p,row.act,row);
    else decide(row,"rejected","Specify the offer or a response to it.");
  }

  const sitting = government.status !== "caretaker" && government.headOfGovernment && list(government.rulingPartyIds).length > 0;
  if (!sitting) {
    pending.clear();
    motion = null;
    cancel("confidence");
    cancel("bargain");
  }
  const seeking = backing() !== null && backing() < chamber.majority;
  for (const offer of pending.values()) {
    const p = byParty.get(offer.partyId);
    if (!eligible(p) || !(p.seats > 0)) {
      cancel("bargain",offer.partyId);
      pending.delete(offer.partyId);
    } else if (due(offer.due,date)) {
      // Silence cannot commit the player, even under pressure. An opposition
      // party remains free to withdraw or challenge at its own deadline.
      const agrees = offer.type === "demand" ? domesticConstraint(actor,date) && issue(p).demand :
        issue(p).aligned && seeking;
      answer(p,player || replies.get(p.id) === "disputed" ? "expired" : agrees ? "accept" : "reject");
    }
  }

  const minority = () => backing() !== null && backing() < chamber.majority;
  let challenger;
  if (sitting && !newChamber && (rules.bargainingDays || rules.confidenceTrigger === "motion") && (minority() || demands.length)) {
    const willing = [];
    for (const p of parties) {
      if (!(p.seats > 0) || !eligible(p) || pending.has(p.id) || answered.has(p.id)
          || changedTerms.has(p.id) || list(government.rulingPartyIds).includes(p.id)) continue;
      const choice = issue(p);
      if (pledged.has(p.id)) {
        if (rules.bargainingDays && choice.demand) offer(p,"demand",
          text(choice.demand.result.objective).slice(0,160) || "an unresolved public objection",null,choice.demand.result);
      } else if (minority() && choice.challenge && p.role === "opposition") willing.push(p);
      else if (rules.bargainingDays && minority() && !withdrawn.has(p.id) && choice.aligned)
        offer(p,"outside",choice.reasons[0]);
    }
    // A tie leaves several possible sponsors. A stable ID is not a mandate.
    willing.sort((a,b)=>b.seats-a.seats);
    if (willing.length && willing[0].seats !== willing[1]?.seats) challenger = willing[0];
  }
  // A minority alone carries no legal implication. The scenario chooses
  // whether it entails a vote and what, if anything, follows defeat.
  const signature = () => JSON.stringify([chamber?.seats,backing(),[...pledged].sort()]);
  const certified = sitting ? existingDivisions(history,date) : [];
  const existing = certified.length === 1 ? certified[0] : null;
  const trigger = rules.confidenceTrigger;
  const required = trigger === "withdrawal" && withdrew || trigger === "minority" && minority()
    || trigger === "motion" && challenger;
  if (sitting && !motion && !votes.length && !certified.length && required && (withdrew || tested !== signature())) {
    if (rules.confidenceDays == null || !valid(addGameDays(date,rules.confidenceDays))) {
      queue("confidence_review","Establish when the required confidence motion must be heard.");
    } else {
      const due = addGameDays(date,rules.confidenceDays);
      const act = trigger === "motion" ? "no-confidence" : "confidence";
      motion = {id:"division-"+date,act,due};
      const reason = arithmetic()+" The vote is due on "+due+".";
      queue("confidence",reason,{act,due});
      report("motion",act === "no-confidence" ? challenger.name+" challenges the cabinet" : "A confidence vote is due",
        reason,{act,due,...(act === "no-confidence" && {partyId:challenger.id})});
    }
  }

  if (votes.length > 1 || certified.length > 1 || existing && votes.length &&
      ![existing.id,existing.eventId].includes(votes[0].id)) {
    if (motion && due(motion.due,date)) {
      cancel("confidence");
      motion = null;
    }
    for (const row of votes) decide(row,"deferred","Resolve competing divisions in their recorded order.");
    queue("confidence_review","Identify the order and scope of the competing motions.");
  } else if (existing && observed === existing.id) {
    decide(votes[0],"confirmed");
  } else if (votes.length || existing || motion && due(motion.due,date)) {
    const row = votes[0];
    const current = existing?.result || row || motion;
    const result = existing ? reconcile(world,polityKey,date,actor,pledged,withdrawn,rules,existing) :
      row && row.votes === undefined && (row.authorized !== true || row.act === "investiture")
        ? {status:"pending",reason:"An authorised motion or recorded division is required."}
        : division(world,polityKey,date,actor,pledged,withdrawn,rules,current);
    if (result.status !== "confirmed") {
      decide(row,"deferred",result.reason);
      queue("confidence_review",result.reason);
    } else {
      decide(row,"confirmed");
      const tally = result.result;
      const lost = tally.quorate && (tally.act === "no-confidence" ? tally.passed : tally.act === "confidence" && !tally.passed);
      const outcome = !tally.quorate ? "Quorum was not reached." : tally.passed ? "The motion passed." : "The motion failed.";
      const subject = tally.act === "investiture" ? "Investiture" : tally.act === "no-confidence" ? "No confidence" : "Confidence";
      const detail = tally.yes+" for, "+tally.no+" against, "+tally.abstain+" abstaining and "+tally.absent+" absent. "+
        chamber.vacancies+" vacant. "+tally.threshold+" votes required. "+outcome;
      if (existing) observed = existing.id;
      else report("confidence",subject+" vote",detail,tally,row);
      cancel("confidence_review");
      if (!tally.quorate) queue("confidence_review","A further division requires quorum.");
      else if (tally.act === "investiture") {
        queue("formation_review",tally.passed ? "Confirm the appointment separately." : "Resume cabinet negotiations.");
      } else if (lost) {
        if (rules.loss === "caretaker") {
          // Limit the incumbent in place. No appointment, new tenure,
          // change to governing parties or inferred succession authority.
          out.operations.push({op:"set-government",polityKey,argsJson:JSON.stringify({patch:{status:"caretaker"}})});
          government = {...government,status:"caretaker"};
          report("caretaker","Cabinet continues in a caretaker role",
            "The incumbent stays in office pending a lawful transfer.",{act:"caretaker"},row || existing);
          cancel("bargain");
          cancel("bargain_review");
          cancel("confidence");
          motion = null;
          pending.clear();
          queue("formation_review","Establish a government under the applicable appointment rules.");
        } else queue("confidence_review","Confidence has been lost. Determine the next lawful step.");
      }
    }
    if (motion && (current.act === motion.act && result.status === "confirmed" || due(motion.due,date))) {
      cancel("confidence");
      motion = null;
    }
    tested = signature();
  }

  if (memory || out.obligations.length || pending.size || answered.size || withdrawn.size || motion || tested || [...pledged].some(id=>!cabinet.includes(id))) {
    out.memory = {cabinet:cabinetKey(actor,government),mandateId:mandate?.result.id ?? old?.mandateId ?? null,
      withdrawn:[...withdrawn].sort(),
      outside:[...pledged].filter(id=>!cabinet.includes(id)).sort(),offers:[...pending.values()],
      answered:[...answered].sort(),...(motion && {motion}),...(tested && {tested}),...(observed && {observed})};
  }
  return out;
}
