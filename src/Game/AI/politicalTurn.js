/*! erafield - native settlement for generated timeline events. AGPL-3.0-or-later. */
import { readPoliticalNarrative, retainPoliticalNarrative } from "../../runtime/politicalNarrative.js";
import { reportedConsultation } from "./playerFocus.js";
import { bindWorldEventAuthorityRefs } from "./nativeWorldIntegrity.js";
import { readPoliticalProposals, rejectedBallotType } from "./politicalOutcomeWire.js";
import { settleGeneratedPoliticalEvent } from "./politicalClaimRepair.js";
import { bindCertifiedBallot, declaredPoliticalClaimRows, politicalCompletenessRowsForEvent, politicalImpactCompletenessIssue } from "./politicalImpactCompleteness.js";
import { applyPoliticalRecords, decisionMandate, decisionEvidenceMatches, normalizePoliticalOutcomes, resolveGovernmentDecision } from "../../runtime/politicalDecisionRecords.js";
import { resolvePublicReaction } from "../../runtime/politicalDynamics.js";
import { electionDistrictsError } from "../../runtime/electionDistricts.js";
import { resolveElectionResult } from "../../runtime/politicalElectionResult.js";
import { advanceElectionCalendar, planPoliticalElections } from "../../runtime/politicalElectionCalendar.js";
import { pendingElectionReport } from "./electionReports.js";
import { recoverPoliticalReport } from "./politicalReportRecovery.js";
import { resolveCampaignProposal } from "../../runtime/politicalCampaign.js";
import { resolvePoliticalTransition, vetLegacyPoliticalOperations, MISSING_OFFICE_ACT } from "../../runtime/politicalTransitions.js";
import { matchesScriptedPoliticalOperation, scriptedPoliticalRequirements } from "../../runtime/scriptedPoliticalOutcomes.js";
import { canonicalTurnEventRound } from "../../runtime/eventIdentity.js";
import { nameKey } from "../../../server/nameKey.js";
import { compareGameDates } from "../../runtime/gameDates.js";
import { resolvePoliticalIdentity } from "../../runtime/politicalIdentity.js";
import { uiString } from "../../runtime/translator.js";

const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.trim() : "";
const power = new Set(["government","coalition","leadership","constitution","succession"]);
const pending = reason => ({status:"pending",reason,operations:[],result:{}});
const keyFor = (proposal,event) => {
  const {kind,polityKey,partyId,actorId,office,electionId,actionId,issue} = proposal;
  if (kind === "decision" && text(actionId)) return "decision:" + JSON.stringify([polityKey,actionId]);
  if (kind === "election" && text(electionId)) return "election:" + JSON.stringify([polityKey,electionId]);
  if (["campaign","formation","confidence"].includes(kind)) {
    return kind + ":" + JSON.stringify([polityKey,event.date,text(electionId),text(proposal.act),event.id]);
  }
  return kind + ":" + JSON.stringify([polityKey,event.date,partyId || actorId || "",office || issue || "",event.id]);
};
import {isPublicPoliticalEvidence} from "../../runtime/politicalVisibility.js";
const publicSource = event => isPublicPoliticalEvidence(event) &&
  !["draft","proposed","rejected"].includes(event.status);

function compile(world,event,proposal,proposals,options) {
  const {actions,playerCountry,players} = options;
  const {kind,polityKey,electionId} = proposal;
  const date = event.date;
  if (!publicSource(event) || !publicSource(proposal) || proposal.date !== undefined && proposal.date !== date)
    return pending("A public dated source is required.");
  if (Object.hasOwn(proposal,"successful") && proposal.successful !== true)
    return pending("The proposal has not taken effect.");
  if (["campaign","formation","confidence"].includes(kind)) return resolveCampaignProposal(world,proposal,{date,event});
  let investitureConfirmed = false;
  if (power.has(kind) && proposal.act === "investiture") {
    const divisions = list(world.politicalRecords).filter(row => row.kind === "confidence" && row.polityKey === polityKey &&
      row.date === date && (row.result?.act || row.result?.subject?.act) === "investiture");
    if (divisions.some(row => row.status !== "confirmed" || row.result.passed !== true))
      return pending("A failed or unresolved division cannot install a government.");
    investitureConfirmed = divisions.some(row => row.eventId === event.id);
  }
  if (kind === "decision") {
    const holder = {events:[{...event,agency:undefined}]};
    bindWorldEventAuthorityRefs(holder,{world,gameCountry:playerCountry,humanCountries:players,actions});
    // Authority binding may discard citations it cannot resolve. Test the
    // submitted impacts, including any extra citations, against that mandate.
    const bound = {...event,agency:holder.events[0].agency};
    const decision = resolveGovernmentDecision(world,proposal,{date,event:bound,actions,game:{country:playerCountry}});
    if (decision.status === "confirmed") event.agency = bound.agency;
    return decision;
  }
  if (kind === "reaction") return resolvePublicReaction(world,proposal,event);
  if (kind === "election") {
    // Main-jump proposals are narrative input. A scheduled national ballot
    // can be postponed for an evidenced reason, never decided on this wire.
    if (options.nativeScheduledElections && (proposal.outcome ?? "held")==="held") {
      const match = planPoliticalElections(world,{originDate:date,targetDate:"999999-12-31"})
        .find(row=>row.polityKey===polityKey && row.id===electionId);
      if (match?.scope==="national" && (!match.partial || match.partial.reason==="Awaiting counted returns." ||
        (match.partial.simulated && match.partial.runoffDate)))
        return pending("Scheduled national returns are settled by the election calendar.");
    }
    return resolveElectionResult(world,proposal,{date});
  }
  const certified = list(world.politicalRecords).filter(item => item.kind === "election" &&
    item.status === "confirmed" && item.result?.outcome === "held" && item.result.scope === "national" &&
    item.polityKey === polityKey && compareGameDates(item.date,date) <= 0);
  const dependency = certified.find(item => item.result.id === electionId);
  if (power.has(kind) && (proposals.some(p => p.kind === "election" && p.polityKey === polityKey) ||
      list(world.politicalRecords).some(item => item.polityKey === polityKey && item.kind === "election" &&
        item.date === date)) && !dependency) return pending("Cite the confirmed national result for this transition.");
  if (dependency && certified.some(item => compareGameDates(item.date,dependency.date) > 0 &&
      item.result.kind === dependency.result.kind)) return pending("A newer result supersedes this mandate.");
  const inauguration = kind === "leadership" && proposal.act === "inauguration";
  if (inauguration) {
    const office = dependency?.result.kind === "head-of-state" ? "headOfState"
      : dependency?.result.kind === "head-of-government" ? "headOfGovernment" : null;
    if (!office || proposal.office !== office || !text(dependency.result.winnerId) ||
        dependency.result.winnerId !== proposal.leader?.id)
      return pending("Inauguration requires the certified winner for this office.");
    const winner = list(dependency.result.results).find(row=>row.candidateId===dependency.result.winnerId);
    if (winner?.candidateName && nameKey(winner.candidateName)!==nameKey(proposal.leader.name))
      return pending("The winner's name does not match the certified candidate.");
    if (list(world.politicalRecords).some(item => item.polityKey === polityKey && item.kind === "leadership" &&
        item.status === "confirmed" && item.result.electionId === electionId && item.result.act === "inauguration"))
      return pending("This inauguration has already taken effect.");
  } else if (power.has(kind) && dependency && dependency.result.kind !== "legislative") {
    return pending("An executive ballot cannot authorize this transition.");
  }
  return resolvePoliticalTransition(world,proposal,{date,investitureConfirmed,electionConfirmed:inauguration,
    confirmedElectionId:dependency?.result.id});
}

function trial(world,event,answer) {
  if (answer.status !== "confirmed" || !answer.operations.length) return {answer,world};
  // Every component must survive the existing strict native validators against
  // the same opening state. Trial operations never escape on partial failure.
  const probe = {id:event.id,date:event.date,title:event.title,impacts:{politicalActorOps:answer.operations}};
  if (answer.result?.unopposed) for (const entry of answer.operations) bindCertifiedBallot(entry,answer.result);
  const applied = settleGeneratedPoliticalEvent(world,probe);
  if (applied.refused.length || applied.operations.length !== answer.operations.length)
    return {answer:pending(applied.refused[0]?.reason || "Incomplete transition."),world};
  probe.impacts.politicalActorOps = applied.operations;
  for (const entry of applied.operations) bindCertifiedBallot(entry,answer.result);
  const issue = politicalImpactCompletenessIssue(probe,{world,claimRows:politicalCompletenessRowsForEvent(null,probe,world)});
  if (issue) return {answer:pending(issue.message),world};
  return {answer:{...answer,operations:applied.operations},world:applied.world};
}

// Claims bind to event objects before sorting. Neither story text nor a
// list of concerned countries identifies a result, a delay or its owner.
// Keep simultaneous declarations distinct even on a renamed polity.
function declaredElectionReports(world, claims) {
  const subjects = new Map();
  for (const claim of claims) {
    const effects = list(claim.effects);
    if (!effects.includes("election") && !effects.includes("election-schedule")) continue;
    const polityKey = resolvePoliticalIdentity(world,claim.polityKey)?.polityKey || text(claim.polityKey);
    const report = subjects.get(polityKey) || {polityKey,held:false,schedule:false};
    report.held ||= effects.includes("election");
    report.schedule ||= effects.includes("election-schedule");
    subjects.set(polityKey,report);
  }
  return [...subjects.values()];
}

// A failed transport cannot supply a polity or a winner. It may identify
// a duplicate warning only when a separate native completeness issue names
// the same polity and kind as the one deadline below. No authority to apply.
const failedCounts = new WeakMap();
function noteRejectedCount(world,event,proposals) {
  failedCounts.delete(event);
  const type = rejectedBallotType(event);
  if (!type || proposals.length !== 1 || proposals[0].kind !== "malformed" ||
      event.scriptedBeat || !publicSource(event) || list(event.concerns).length !== 1) return;
  const [polityKey] = event.concerns;
  const matches = planPoliticalElections(world,{originDate:event.date,targetDate:event.date})
    .filter(row => row.polityKey === polityKey && row.scope === "national" && row.latestDate === event.date);
  if (matches.length !== 1 || matches[0].partial) return;
  const {kind,id} = matches[0];
  failedCounts.set(event,{type,polityKey,kind,id,date:event.date,eventId:event.id});
}

function failedCountReceipt(event,issue,polityKey) {
  const count = failedCounts.get(event);
  if (!count || count.date !== event.date || count.eventId !== event.id || count.polityKey !== polityKey ||
      issue.id && issue.id !== event.id || list(issue.expected).length !== 1 ||
      list(event.politicalOutcomes).length || list(event.impacts?.politicalActorOps).length) return;
  const [expected] = issue.expected;
  let kind;
  if (count.type === "legislative" && issue.kind === "election-result" && expected === "party seat result") {
    kind = "legislative";
  } else if (count.type === "executive" && ["leadership","leadership-result"].includes(issue.kind)) {
    if (expected === "headOfState") kind = "head-of-state";
    if (expected === "headOfGovernment") kind = "head-of-government";
  }
  if (kind && (count.kind === "unspecified" || count.kind === kind)) return {op:"election",id:count.id,kind};
}

// Locally counted district ballots can exceed the text budget for a model
// response. Only this call can supply the detached, strictly typed counts.
// The proposal still goes through the wire parser and the resolver rechecks
// the roster, law, size, schedule and totals. No event field can opt in.
const nativeDistricts = Symbol("nativeDistricts");
export function settleCountedElection(world,event,proposal) {
  const {districts,...header}=proposal;
  event.politicalProposals=[header];
  if(districts===undefined)return settlePoliticalTurnEvent(world,event);
  const parties=list(header.results).map(row=>row?.partyId);
  if(header.kind!=="election" || header.electionKind!=="legislative" ||
    electionDistrictsError(districts,parties,districts?.length) ||
    districts.some(d=>d.id.length>240 || Object.keys(d).some(k=>!["id","results","totalVotes"].includes(k)) ||
      d.results.some(r=>Object.keys(r).some(k=>!["partyId","votes"].includes(k))))){
    delete event.politicalProposals;
    return {refused:[{op:"election",reason:"Invalid district returns."}],operations:[],world};
  }
  return settlePoliticalTurnEvent(world,event,{[nativeDistricts]:structuredClone(districts)});
}

// A provider sometimes repeats a scripted succession as a bare office
// operation. Never apply that copy. Suppress its warning only when a separate
// authoritative operation actually installed that exact person in that office.
function repeatsAuthoredOffice(refusal, authored, world) {
  const {source,reason} = refusal;
  if (!authored.size || reason !== MISSING_OFFICE_ACT || source?.op !== "replace-leader" ||
      Object.keys(source).some(key => !["op","polityKey","argsJson"].includes(key))) return false;
  try {
    const {polityKey} = source;
    const args = JSON.parse(source.argsJson);
    const {office,leader} = args;
    if (!["headOfState","headOfGovernment"].includes(office) || !text(leader) ||
        Object.keys(args).length !== 2) return false;
    const holder = resolvePoliticalIdentity(world,polityKey)?.actor.government?.[office];
    if ((typeof holder === "string" ? holder : holder?.name) !== leader) return false;
    return [...authored].some(op => {
      if (op.op !== source.op || op.polityKey !== polityKey) return false;
      const verified = JSON.parse(op.argsJson);
      return verified.office === office && verified.leader === leader && Object.keys(verified).length === 2;
    });
  } catch { return false; }
}

export function settlePoliticalTurnEvent(world,event,options = {}) {
  const {authoredChanges = [],scriptedNativeOutcomes = [],claimContext,admit = settleGeneratedPoliticalEvent} = options;
  event.impacts ??= {};
  const claims = declaredPoliticalClaimRows(claimContext,event);
  const authored = scriptedPoliticalRequirements(scriptedNativeOutcomes).filter(req => req.eventId === event.id && req.date === event.date);
  const isAuthored = op => authored.some(req => matchesScriptedPoliticalOperation(op,req));
  delete event.politicalNarrative;
  const proposals = readPoliticalProposals(event.politicalProposals).map(p => {
    // A malformed wire sentinel has no trustworthy target, even on a
    // single-country article that also carries another polity's operations.
    if (p.kind === "malformed") return p;
    const token = p.polityKey || (list(event.concerns).length === 1 ? event.concerns[0] : "");
    const key = resolvePoliticalIdentity(world,token)?.polityKey;
    return key ? {...p,polityKey:key} : p;
  });
  if (options[nativeDistricts] && proposals.length===1 && proposals[0].kind==="election")
    proposals[0].districts=options[nativeDistricts];
  if (options.nativeScheduledElections) noteRejectedCount(world,event,proposals);
  delete event.politicalProposals;
  delete event.politicalOutcomes;
  const reports = declaredElectionReports(world,claims);
  const legacy = vetLegacyPoliticalOperations(world,event,{claimRows:claims,isAuthored,
    nativeScheduledElections:options.nativeScheduledElections});
  // A second encoding cannot smuggle an operation around a refused proposal.
  const kept = legacy.operations.filter(op => {
    if (isAuthored(op)) return true;
    const polity = resolvePoliticalIdentity(world,op?.polityKey)?.polityKey || op?.polityKey;
    const unknown = proposals.some(p => p.kind === "malformed" && !p.polityKey);
    if (!unknown && !proposals.some(p => p.polityKey === polity && p.kind !== "decision" && p.kind !== "reaction" &&
        !(p.kind === "election" && op?.op === "set-party-support"))) return true;
    legacy.refused.push({op:op?.op,polityKey:op?.polityKey,reason:unknown
      ? "An unaddressed political proposal prevents validation of a parallel operation."
      : "Duplicate political operation alongside an outcome."});
    return false;
  });
  if (Array.isArray(event.impacts.politicalActorOps)) event.impacts.politicalActorOps = kept;
  const authoredOperations = new Set();
  const settled = admit(world,event,{authoredChanges,scriptedNativeOutcomes,authoredOperations});
  // Provenance is for presentation only. The caller matched the due scenario
  // beat. A provider-supplied label or a saved id grants no write authority.
  delete event.politicalScriptId;
  if (text(options.verifiedBeatId) && options.verifiedBeatId === event.scriptedBeat &&
      options.verifiedBeatId.length <= 256) event.politicalScriptId = options.verifiedBeatId;
  for (const refusal of legacy.refused) {
    if (!repeatsAuthoredOffice(refusal,authoredOperations,settled.world)) settled.refused.push(refusal);
  }
  if (Array.isArray(event.impacts.politicalActorOps)) event.impacts.politicalActorOps = settled.operations;
  const outcomes = [];
  if (settled.refused.length) {
    for (const refusal of settled.refused) {
      const polityKey = refusal.polityKey || refusal.source?.polityKey;
      if (polityKey) outcomes.push({id:keyFor({kind:"legacy",polityKey,issue:refusal.op},event),kind:"legacy",polityKey,
        date:event.date,eventId:event.id,status:"pending",reason:refusal.reason,result:{op:refusal.op || ""}});
    }
  }
  // A contact request with an actual public response is an ordinary
  // player event. Never create an enacted (or pending) government measure
  // from that contact. Leave every other malformed proposal on the usual
  // refusal path. Bind authority from the order ledger, never the provider.
  // A parallel strategy claim has its own completeness check. It cannot
  // enact an order or stop an independently cited consultation being heard.
  const onlyPriorities = options.reportOrderOutcomes && claims.length === 1 &&
    claims[0].polityKey === proposals[0]?.polityKey && claims[0].effects?.length === 1 &&
    claims[0].effects[0] === "strategy";
  if (proposals.length === 1 && proposals[0].kind === "decision" &&
      (!claims.length || onlyPriorities) && !reports.length && !settled.refused.length && !settled.operations.length &&
      publicSource(event) && !event.visibleTo?.length && !event.audience?.length) {
    const holder = {events:[{...event,agency:undefined}]};
    bindWorldEventAuthorityRefs(holder,{world,gameCountry:options.playerCountry,
      humanCountries:options.players,actions:options.actions});
    const bound={...event,agency:holder.events[0].agency};
    const contact = reportedConsultation(bound,proposals[0],options.actions,world);
    if (contact) {
      event.agency=bound.agency;
      const polityKey = proposals[0].polityKey;
      if (contact === "attempted") settled.adjusted.push({op:"nonbinding consultation",polityKey});
      else {
        settled.refused.push({op:"decision",polityKey,reason:"The order authorised contact only. No response was established."});
        if (options.reportOrderOutcomes) {
          const proposal = proposals[0];
          event.politicalOutcomes = normalizePoliticalOutcomes([{id:keyFor(proposal,event),kind:"decision",
            polityKey,actionId:proposal.actionId,eventId:event.id,date:event.date,status:"pending",
            reason:"contact-unverified",result:{}}]);
        }
      }
      return settled;
    }
  }
  // Votes before appointments, independently of array order. A poll cannot
  // stand in for votes and a partial tally cannot create a new ministry.
  const priority = {campaign:1,election:2,confidence:3,formation:4};
  const sorted = [...proposals].sort((a,b) => (priority[a.kind] || 5)-(priority[b.kind] || 5));
  for (const input of sorted) {
    const {retryId,...proposal} = input;
    const {kind,polityKey,actionId} = proposal;
    const requestedId = keyFor(proposal,event);
    // Older saves keyed a same-day act to the provider's temporary id.
    // Leave the original ledger intact and disambiguate only a fresh act.
    const old = !retryId && !["decision","election"].includes(kind) &&
      list(settled.world.politicalRecords).find(item => item.id === requestedId && item.eventId !== event.id &&
        canonicalTurnEventRound({id:item.eventId,date:item.date}) !== null);
    const id = old ? kind + ":" + JSON.stringify([polityKey,event.date,requestedId,old.eventId,event.id]) : requestedId;
    const subject = Object.fromEntries(["actorId","partyId","issue","office","electionId","act"]
      .filter(field => text(proposal[field]) && proposal[field].length <= 240).map(field => [field,proposal[field]]));
    const previous = list(settled.world.politicalRecords).find(row => row.id === (retryId || id));
    // Clarifying a past ambiguity cannot replace a government which has
    // meanwhile been lawfully installed or rewrite a newer party position.
    const superseded = previous && list(settled.world.politicalRecords).some(row =>
      row.status === "confirmed" && row.polityKey === polityKey && compareGameDates(row.date,previous.date) > 0 &&
      (power.has(kind) && power.has(row.kind) ||
       ["support","party-policy","reaction"].includes(kind) && row.kind === kind &&
        (row.result?.partyId || row.result?.actorId) === (subject.partyId || subject.actorId)));
    const retry = retryId && previous?.kind === kind && previous.polityKey === polityKey &&
      Object.entries(previous.result?.subject || {}).every(([field,value]) => subject[field] === value) &&
      previous.status !== "confirmed" && compareGameDates(previous.date,event.date) <= 0 &&
      (!["election","decision"].includes(kind) || retryId === id);
    let answer;
    if (kind === "malformed") answer = pending("Malformed political outcome.");
    else if (superseded || retryId && !retry || previous?.status === "confirmed") answer = pending("Stale or unknown political reference.");
    else if (proposals.filter(p => keyFor(p,event) === requestedId).length !== 1 ||
        power.has(kind) && proposals.some(p => p !== input && p.polityKey === polityKey && power.has(p.kind)))
      answer = pending("Conflicting political decisions in one report.");
    else if (kept.some(op => op.polityKey === polityKey && isAuthored(op)))
      answer = pending("The scenario already supplies this outcome.");
    else {
      try { answer = compile(settled.world,event,proposal,proposals,options); }
      catch { answer = pending("Invalid political evidence."); }
    }
    // Normalize failures without committing any part of a rejected group.
    const beforeTrialWorld = settled.world;
    let result;
    try {
      result = trial(settled.world,event,answer);
    } catch {
      // Trial mutations are detached. Refuse this group without losing
      // independent outcomes in the same report.
      result = {world:beforeTrialWorld,answer:pending("Invalid political operation.")};
    }
    answer = result.answer;
    if (power.has(kind) && proposal.electionId && answer.status === "confirmed") {
      answer.result = {...answer.result, electionId:proposal.electionId};
    }
    const row = {id:retry ? retryId : id,kind,polityKey,date:event.date,eventId:event.id,
      status:answer.status,reason:answer.reason,result:answer.status === "pending" && Object.keys(subject).length
        ? {...answer.result,subject} : answer.result || {},
      ...(kind === "decision" && text(actionId) ? {actionId} : {})};
    // Distinguish an attempted final disposition from an intermediate
    // draft. Only the former can close as unverified, never as adoption.
    if (options.reportOrderOutcomes && kind === "decision" && row.status === "pending" &&
        ["invalid-decision","unverified-order","unverified-mandate"].includes(row.reason) &&
        proposals.length === 1 && proposal.scope === "national" && list(event.impacts.actionIds).includes(actionId) &&
        list(options.actions).filter(a => a.id === actionId && a.status === "planned" && a.kind === "action" &&
          (a.ownerCode || options.playerCountry) === polityKey).length === 1 &&
        ["programme","policy"].includes(proposal.decisionType) && proposal.disposition === "enacted" &&
        text(proposal.name) && Object.keys(proposal).length === 7)
      row.result = {...row.result,submittedEnactment:true};
    if (!normalizePoliticalOutcomes([row]).length) {
      settled.refused.push({op:kind,polityKey,reason:"Invalid or unaddressed political evidence."});
      continue;
    }
    if (kind === "election" && (proposal.assumesOffice === true ||
        ["government","cabinet","coalition","headOfGovernment","headOfState","rulingPartyIds","coalitionPartyIds",
          "leader","partyLeaders","blocLeaders"].some(field => Object.hasOwn(proposal,field)))) {
      const reason = "Government formation requires a separate dated act.";
      settled.refused.push({op:"government",polityKey,reason});
      outcomes.push({id:keyFor({kind:"government",polityKey},event),kind:"government",polityKey,date:event.date,
        eventId:event.id,status:"pending",reason,result:{subject:{electionId:proposal.electionId}}});
    }
    if (row.status !== "confirmed") settled.refused.push({op:kind,polityKey,reason:row.reason});
    else settled.operations.push(...answer.operations);
    outcomes.push(row);
    settled.world = applyPoliticalRecords(result.world,[{...event,politicalOutcomes:[row]}]);
    if (kind === "election" && row.status !== "pending") {
      const source = {...event,politicalOutcomes:[row],impacts:{politicalActorOps:answer.operations}};
      settled.world = advanceElectionCalendar(settled.world,[source],{originWorld:beforeTrialWorld,originDate:event.date,targetDate:event.date});
    }
  }
  // A newly announced schedule can be a validated legacy write. It never
  // settles a counted ballot. Check only operations admitted for this event.
  const scheduled = polityKey => settled.operations.some(operation => {
    if (text(operation.op) !== "set-government" ||
        (resolvePoliticalIdentity(world,operation.polityKey)?.polityKey || text(operation.polityKey)) !== polityKey) return false;
    try {
      const args = JSON.parse(operation.argsJson);
      return args.electionResolution?.outcome !== "held" && args.patch?.nextElection?.status === "scheduled";
    } catch { return false; }
  });
  for (const {polityKey,held,schedule} of reports) {
    const ballots = outcomes.filter(row => row.polityKey === polityKey && row.kind === "election");
    if (ballots.some(row => row.status !== "confirmed")) continue; // already withheld
    const counted = ballots.some(row => row.result.scope === "national" &&
      row.result.kind === "legislative" && row.result.outcome === "held");
    const rescheduled = ballots.some(row => row.result.scope === "national" &&
      ["deferred","suspended","superseded"].includes(row.result.outcome));
    if ((!held || counted) && (!schedule || rescheduled || scheduled(polityKey))) continue;
    const reason = "The election report has no corresponding certified outcome.";
    settled.refused.push({op:"election",polityKey,reason});
    if (polityKey) outcomes.push({id:keyFor({kind:"legacy",polityKey,issue:"election"},event),kind:"legacy",
      polityKey,date:event.date,eventId:event.id,status:"pending",reason,result:{op:"election"}});
  }
  if (outcomes.length) event.politicalOutcomes = normalizePoliticalOutcomes(outcomes);
  return settled;
}

function describeUnsettled(event) {
  const report = pendingElectionReport(event) || recoverPoliticalReport(event);
  if (report) {
    Object.assign(event,report);
    delete event.quote;
    return;
  }
  const rows = list(event.politicalOutcomes);
  const decision = rows.find(row => row.kind === "decision" && row.status === "confirmed");
  const election = rows.find(row => row.kind === "election");
  const polity = decision?.polityKey || election?.polityKey || rows[0]?.polityKey || event.concerns?.[0];
  const subject = polity || uiString("Political World");
  event.title = decision ? uiString("{{polity}} enacts {{measure}}",{polity:subject,measure:decision.result.name}) :
    election?.status === "confirmed" && election.result.scope === "national" && election.result.winnerId &&
      !rows.some(row => row.status === "confirmed" && row.result?.act === "inauguration" &&
        row.polityKey === election.polityKey && row.result.electionId === election.result.id) ? uiString("{{polity}} awaits the transfer of office",{polity:subject}) :
      uiString("Political report from {{polity}}",{polity:subject});
  event.description = decision ? uiString("The government measure took effect. Other political changes remain unconfirmed.") :
    uiString("Some political changes remain unconfirmed. Consult Political World for the current offices and representation.");
  event.digest = event.description;
  delete event.quote;
}

export function finalizePoliticalReports(candidate,issues,claimContext) {
  let redacted = false;
  for (const [index,event] of list(candidate.events).entries()) {
    if (!event?.politicalOutcomeIncomplete) continue;
    const issue = issues.find(row => row.index === index);
    if (issue) {
      const declared = declaredPoliticalClaimRows(claimContext,event);
      const polityKey = issue.polityKey || (declared.length === 1 && declared[0].polityKey) ||
        list(event.impacts?.politicalActorOps)[0]?.polityKey;
      if (polityKey) {
        const extra = {kind:"legacy",polityKey,date:event.date,eventId:event.id,status:"pending",
          reason:issue.kind || "Missing political evidence.",result:{expected:list(issue.expected)}};
        if (issue.polityKey || declared.length === 1) {
          const count = failedCountReceipt(event,issue,polityKey);
          if (count) Object.assign(extra.result,count);
        }
        extra.id = keyFor(extra,event);
        event.politicalOutcomes = normalizePoliticalOutcomes([...list(event.politicalOutcomes),extra]);
      }
    }
    // A genuine scenario report survives rebinding. It still cannot be used
    // as history evidence for an unconfirmed outcome.
    if (!event.politicalScriptId) {
      // Retain a public account only on admission, before generating the
      // authoritative fallback. Never promote the article into evidence.
      // Bare election diagnostics may contain a rejected slate or a
      // claimant's name. They are never themselves news. Only the actual
      // dispatched article has a source or a timeline category.
      const electoral = rejectedBallotType(event) || issue?.kind?.startsWith("election") ||
        list(event.politicalOutcomes).some(row => row.kind === "election" || row.result?.op === "election");
      if (!electoral || event.source === "ai" || ["world","player","politics","diplomacy"].includes(event.kind))
        retainPoliticalNarrative(event);
      describeUnsettled(event);
      redacted = true;
    }
  }
  // An unstructured summary may make the very claim the engine refused.
  // Build it from the visible headlines instead of sending that claim back.
  if (redacted && candidate.summary) candidate.summary = list(candidate.events)
    .filter(publicSource).map(event => text(event.title)).filter(Boolean).join(" · ").slice(0,1200);
}

// An earlier multi-order article may have identified the measure without
// a valid mandate. A later *individual* answer should not be read as proof
// of adoption, nor should its appearance keep the same instruction cycling.
// Require an earlier dated ledger entry and a new native primary reference.
// Never infer that a policy passed from the text or the map marker.
function attachOrderFollowup(event,actions,game,world) {
  const ids = list(event?.impacts?.actionIds);
  if (ids.length !== 1 || event.source !== "ai" || !event.playerRelated || !publicSource(event) ||
      !event.title || !event.description || event.politicalOutcomeIncomplete || event.orderClaimEvidence ||
      event.publicStatement || event.scriptedBeat || event.politicalScriptId || event.trigger ||
      event.outcomes?.length || event.stale || event.agency?.sovereignActors?.length !== 1 ||
      Object.entries(event.impacts).some(([k,v]) => !["actionIds","markerOps"].includes(k) &&
        (Array.isArray(v) ? v.length : v != null))) return;
  const [action,...others] = list(actions).filter(item => item?.id === ids[0]);
  if (others.length || !action?.overdue || action.status !== "planned" || action.kind !== "action" ||
      action.unitRevert) return;
  const polityKey = action.ownerCode || game?.country;
  if (!polityKey || list(event.concerns).length !== 1 || event.concerns[0] !== polityKey ||
      !decisionMandate(event,polityKey,action.id)) return;
  const id = keyFor({kind:"decision",polityKey,actionId:action.id},event);
  const old = list(world.politicalRecords).find(item => item.id === id);
  const previous = canonicalTurnEventRound({id:old?.eventId,date:old?.date});
  const current = canonicalTurnEventRound(event);
  if (old?.kind !== "decision" || old.status !== "pending" || old.polityKey !== polityKey ||
      old.actionId !== action.id || !old.result?.submittedEnactment || old.result.orderOutcome ||
      !previous || !current || previous >= current || compareGameDates(old.date,event.date) > 0) return;
  event.politicalOutcomes = [{id,kind:"decision",polityKey,actionId:action.id,
    date:event.date,eventId:event.id,status:"pending",reason:"unverified-mandate",
    result:{submittedEnactment:true,followup:true}}];
  event.politicalOutcomeIncomplete = true;
  retainPoliticalNarrative(event);
}

// Event curation and Intervene can change which answers survive and allocate
// permanent event ids. Only retained proof can settle a player's objective.
export function bindPoliticalProof(events,actions,game,world = {}) {
  const returns = list(world.politicalRecords).filter(item => item.kind === "election");
  const existing = new Set(list(world.politicalRecords).map(item=>item.id));
  const bound = new Map();
  // Ballot and order ids are permanent across retries. Other generated
  // ledger ids must follow the allocator, including reaction chains.
  const permanentId = (record,event) => {
    const {id,kind,eventId} = record;
    if (existing.has(id) || kind === "election" || kind === "decision" ||
        !text(id).startsWith(kind + ":[") || canonicalTurnEventRound(event) === null) return id;
    if (bound.has(id)) return bound.get(id);
    let parts;
    try { parts = JSON.parse(id.slice(kind.length+1)); } catch { return id; }
    if (!Array.isArray(parts) || parts.length !== 5 || parts[0] !== record.polityKey ||
        parts[1] !== record.date || parts[4] !== eventId) return id;
    parts[4] = event.id;
    const canonical = kind + ":" + JSON.stringify(parts);
    if (canonical.length > 1024) return id;
    bound.set(id,canonical);
    return canonical;
  };
  for (const event of events) {
    if (!event.politicalOutcomes?.length && world.politicalRecords?.length)
      attachOrderFollowup(event,actions,game,world);
    if (!event.politicalOutcomes?.length) continue;
    const previouslyIncomplete = event.politicalOutcomeIncomplete;
    event.politicalOutcomes = normalizePoliticalOutcomes(event.politicalOutcomes.map(record => {
      const row = {...record,id:permanentId(record,event),eventId:event.id};
      if (row.kind === "reaction" && bound.has(row.result?.previous))
        row.result = {...row.result,previous:bound.get(row.result.previous)};
      if (row.status !== "confirmed") return row;
      if (row.kind === "election") returns.push(row);
      if ((power.has(row.kind) || row.kind === "formation") && row.result?.electionId && !returns.some(item =>
        item.polityKey === row.polityKey && item.status === "confirmed" &&
        item.result?.id === row.result.electionId && item.result.outcome === "held" &&
        item.result.scope === "national" && compareGameDates(item.date,row.date) <= 0)) {
        // A ministry whose ballot was removed by curation has no remaining
        // authority. Only the same polity's government and linked posts are
        // dependent. Independent polls and decisions still settle.
        if (power.has(row.kind)) event.impacts.politicalActorOps = list(event.impacts.politicalActorOps).filter(op => {
          if (op.polityKey !== row.polityKey) return true;
          if (["set-government","set-political-system"].includes(op.op)) return false;
          if (!["update-party","update-power-bloc"].includes(op.op)) return true;
          const patch = JSON.parse(op.argsJson).patch;
          return !patch || !Object.hasOwn(patch,"leader");
        });
        event.politicalOutcomeIncomplete = true;
        return {...row,status:"pending",reason:"The election source did not survive review.",result:{}};
      }
      if (row.kind !== "decision") return row;
      const matches = list(actions).filter(action => action.id === row.actionId);
      if (matches.length === 1 && decisionEvidenceMatches(event,row,matches[0],game)) return row;
      event.politicalOutcomeIncomplete = true;
      return {...row,status:"pending",reason:"unverified-mandate",result:{}};
    }));
    if (event.politicalOutcomeIncomplete && !event.politicalScriptId) {
      // Curation can remove a mandate or a ballot after initial admission.
      // Capture the article on that first failure, never a fallback headline.
      if (!previouslyIncomplete) retainPoliticalNarrative(event);
      describeUnsettled(event);
    }
  }
}

// Called only after final curation and native order settlement. The queue
// disposition belongs on the matching public receipt, not in the order
// proposal. It cannot certify a policy or supply new political effects.
export function recordUnverifiedOrders(events,actions,round) {
  const closed = new Map(list(actions).filter(action => action?.status === "resolved" &&
    action.resolution === "unverified" && action.resolvedRound === round).map(action => [action.id,action]));
  if (!closed.size) return;
  for (const event of events) {
    const ids = list(event?.impacts?.actionIds);
    const order = ids.length === 1 && closed.get(ids[0]);
    if (!order || !event.politicalOutcomeIncomplete || !readPoliticalNarrative(event) ||
        event.agency?.authority !== "player-order" || event.agency.authorityRef !== order.id) continue;
    event.politicalOutcomes = list(event.politicalOutcomes).map(row =>
      row.kind === "decision" && row.status === "pending" && row.actionId === order.id &&
      row.polityKey === event.agency.sovereignPolity && (!order.ownerCode || order.ownerCode === row.polityKey) &&
      row.eventId === event.id && row.date === event.date
        ? {...row,result:{...row.result,orderOutcome:"unverified"}} : row);
  }
}

// Normalize the mandate shape independently of key order after save normalization.
function orderMandate({agency} = {}) {
  if (!agency) return null;
  return [agency.principalKind,agency.principal,agency.sovereignPolity,agency.authority,agency.authorityRef,
    list(agency.sovereignActors).map(actor => [actor.polity,actor.authority,actor.authorityRef])];
}

export function verifyPoliticalProof(events,retained) {
  const byId = new Map(retained.map(event => [event.id,event]));
  for (const event of events) {
    const source = byId.get(event.id);
    // A nonbinding approach needs the same mandate and public reaction
    // after event curation, even when no political decision took effect.
    if (event.agency?.authority === "player-order" && !event.politicalOutcomes?.length &&
        event.impacts?.politicalPressureSignals?.length && readPoliticalNarrative(event) &&
        (source?.date !== event.date || JSON.stringify(orderMandate(source)) !== JSON.stringify(orderMandate(event)) ||
         JSON.stringify(readPoliticalNarrative(source)) !== JSON.stringify(readPoliticalNarrative(event)) ||
         JSON.stringify(source.impacts?.actionIds) !== JSON.stringify(event.impacts.actionIds) ||
         JSON.stringify(source.impacts?.politicalPressureSignals) !== JSON.stringify(event.impacts.politicalPressureSignals)))
      throw new Error("Order evidence changed after turn settlement.");
    if (!event.politicalOutcomes?.length) continue;
    if (source?.date !== event.date || JSON.stringify(source.politicalOutcomes) !== JSON.stringify(event.politicalOutcomes))
      throw new Error("Political evidence changed after turn settlement.");
  }
}

export function advancePoliticalTurn(world,events,options) {
  const through = options?.targetDate;
  const retained = through ? list(events).filter(event => event?.date && compareGameDates(event.date,through) <= 0) : events;
  const recorded = applyPoliticalRecords(world,retained);
  return advanceElectionCalendar(recorded,retained,options);
}
