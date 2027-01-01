/*! erafield - native settlement for generated timeline events. AGPL-3.0-or-later. */
import { admitDevelopment,checkDevelopmentDependencies } from "./politicalDevelopmentWire.js";
import { bindWorldEventAuthorityRefs } from "./nativeWorldIntegrity.js";
import { readPoliticalProposals, rejectedBallotType, rejectedPoliticalTopic } from "./politicalOutcomeWire.js";
import { settleGeneratedPoliticalEvent,linkedRepairFor } from "./politicalClaimRepair.js";
import { bindCertifiedBallot, declaredPoliticalClaimRows, politicalCompletenessRowsForEvent, politicalImpactCompletenessIssue } from "./politicalImpactCompleteness.js";
import { applyPoliticalRecords, civilMandate, decisionEvidenceMatches, normalizePoliticalOutcomes, resolveGovernmentDecision } from "../../runtime/politicalDecisionRecords.js";
import { resolvePublicReaction } from "../../runtime/politicalDynamics.js";
import { electionDistrictsError } from "../../runtime/electionDistricts.js";
import { resolveElectionResult } from "../../runtime/politicalElectionResult.js";
import { advanceElectionCalendar, planPoliticalElections } from "../../runtime/politicalElectionCalendar.js";
import { pendingElectionReport } from "./electionReports.js";
import { captureRejectedPoliticalSubject, recoverPoliticalReport, publicPoliticalSummary } from "./politicalReportRecovery.js";
import { certifiedMandate, resolveCampaignProposal } from "../../runtime/politicalCampaign.js";
import { admittedCabinetChanges, resolvePoliticalTransition, vetLegacyPoliticalOperations, MISSING_OFFICE_ACT } from "../../runtime/politicalTransitions.js";
import { matchesScriptedPoliticalOperation, scriptedPoliticalRequirements } from "../../runtime/scriptedPoliticalOutcomes.js";
import { canonicalTurnEventRound } from "../../runtime/eventIdentity.js";
import { nameKey } from "../../../server/nameKey.js";
import { compareGameDates,isCanonicalGameDate } from "../../runtime/gameDates.js";
import { politicalMember, resolvePoliticalIdentity } from "../../runtime/politicalIdentity.js";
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
import {isPublicPoliticalEvidence,visiblePoliticalObservation} from "../../runtime/politicalVisibility.js";
const publicSource = event => isPublicPoliticalEvidence(event) &&
  !["draft","proposed","rejected"].includes(event.status);

// An order reference establishes whose action this is, not permission to
// turn a mention, a refusal or preliminary talks into a signature. Only
// complete affirmative directives can bind a party automatically. Resolve
// the entire partner list, including native names, against this legislature.
const agreementDirectives=[
  /^(?:please[ ,]+)?(?:sign|conclude|ratify|accept|approve|enter into) (?:a |the )?(?:coalition agreement|coalition pact) with /iu,
  /^(?:please[ ,]+)?(?:form|join|enter) (?:a |the )?coalition with /iu,
  /^(?:conclure|concluez|signer|signez|ratifier|ratifiez) (?:un |l['’])?accord de coalition avec /iu,
  /^(?:sluit|onderteken) (?:een |het )?coalitieakkoord met /iu,
  /^(?:zawrzyj|podpisz|zatwierdź) umowę koalicyjną z /iu,
  /^(?:parakstīt|paraksti|noslēgt|noslēdz) koalīcijas līgumu ar /iu,
  /^(?:заключить|заключи|подписать|подпиши) коалиционное соглашение с /iu,
  /^(?:укласти|уклади|підписати|підпиши) коаліційну угоду з /iu,
  /^(?:unterzeichne|unterzeichnen wir) (?:einen |den )?koalitionsvertrag mit /iu,
  /^(?:firmar|firma|firmemos|suscribir|suscribe) (?:un |el )?(?:acuerdo|pacto) de coalición con /iu,
  /^(?:assinar|assine|celebrar|celebre) (?:um |o )?acordo de coligação com /iu,
  /^(?:firmare|firma|sottoscrivi) (?:un |l['’])?accordo di coalizione con /iu,
];
function directsAgreement(actor,partners,order) {
  const input=text(order).normalize("NFC").replace(/\s+/gu," ").replace(/[.!]$/u,"");
  const prefix=agreementDirectives.find(pattern=>pattern.test(input));
  if (!prefix || !partners.length || partners.length>64) return false;
  const labels=[];
  for (const id of partners) {
    const party=politicalMember(actor,id);
    if (!party) return false;
    for (const name of [party.name,party.nameNative,party.shortName,party.shortNameNative,...list(party.aliases)])
      if (text(name) && politicalMember(actor,name)?.id===id) labels.push({id,label:text(name).normalize("NFC").toLowerCase()});
  }
  labels.sort((a,b)=>b.label.length-a.label.length);
  const remaining=new Set(partners);
  let rest=input.replace(prefix,"").toLowerCase();
  while (remaining.size) {
    const match=labels.find(x=>remaining.has(x.id) && rest.startsWith(x.label));
    if (!match) return false;
    remaining.delete(match.id);
    rest=rest.slice(match.label.length);
    if (!remaining.size) return !rest;
    const join=rest.match(/^(?:, |,? (?:and|&|et|en|i|un|и|та|і|und|y|e) )/u);
    if (!join) return false;
    rest=rest.slice(join[0].length);
  }
  return false;
}

// Talks, failed talks and agreements made entirely by other parties do
// not spend a human player's mandate. A signature by their governing party
// needs a retained civil order addressing the proposed partner(s).
function coalitionOrder(world,event,polityKey,partyIds,actions,game) {
  const actor=world?.politicalActors?.byPolity?.[polityKey];
  const id=event.agency?.authorityRef;
  if (!actor || !text(id) || !civilMandate(event,polityKey,id)) return;
  if (list(world.politicalRecords).some(row=>row.kind==="formation" && row.status==="confirmed" &&
      row.polityKey===polityKey && row.actionId===id)) return;
  const matches=list(actions).filter(row=>row?.id===id);
  const [action]=matches;
  if (matches.length!==1 || action.status!=="planned" || action.unitRevert ||
      action.kind && action.kind!=="action" || (action.ownerCode || game?.country)!==polityKey) return;
  const partners=partyIds.filter(key=>!list(actor.government?.rulingPartyIds).includes(key));
  if (!directsAgreement(actor,partners,action.rawInput || action.text)) return;
  return id;
}

// A stale, nonpublic, or not-yet-dated receipt cannot exhaust a mandate.
function witnessedAct(row,date) {
  return row && isCanonicalGameDate(row.date) && visiblePoliticalObservation(row,date) &&
    publicSource(row) && row.result && publicSource(row.result) && visiblePoliticalObservation(row.result,row.date) &&
    (row.result.polityKey == null || row.result.polityKey === row.polityKey) &&
    !["pending","partial"].includes(row.result.status);
}

function compile(world,event,proposal,proposals,options) {
  const {actions,playerCountry,players} = options;
  const {kind,polityKey,electionId} = proposal;
  const date = event.date;
  if (!publicSource(event) || !publicSource(proposal) || proposal.date !== undefined && proposal.date !== date)
    return pending("A public dated source is required.");
  if (Object.hasOwn(proposal,"successful") && proposal.successful !== true)
    return pending("The proposal has not taken effect.");
  if (["campaign","formation","confidence"].includes(kind)) {
    const answer=resolveCampaignProposal(world,proposal,{date,event});
    if (kind!=="formation" || answer.status!=="confirmed" || answer.result.act!=="agreement" ||
        ![playerCountry,...list(players)].some(token=>token===polityKey || resolvePoliticalIdentity(world,token)?.polityKey===polityKey))
      return answer;
    const government=world.politicalActors.byPolity[polityKey].government;
    if (!answer.result.partyIds.some(id=>list(government?.rulingPartyIds).includes(id))) return answer;
    const holder={events:[{...event,agency:undefined}]};
    bindWorldEventAuthorityRefs(holder,{world,gameCountry:playerCountry,humanCountries:players,actions});
    const bound=holder.events[0];
    const actionId=coalitionOrder(world,bound,polityKey,answer.result.partyIds,actions,{country:playerCountry});
    if (!actionId) return pending("The governing party needs a matching player order to agree.");
    event.agency=bound.agency;
    return {...answer,actionId};
  }
  let investitureConfirmed = false;
  if (power.has(kind) && proposal.act === "investiture") {
    const divisions = list(world.politicalRecords).filter(row => row.kind === "confidence" && row.polityKey === polityKey &&
      row.date === date && (row.result?.act || row.result?.subject?.act) === "investiture");
    if (divisions.some(row => row.status !== "confirmed" || row.result.passed !== true))
      return pending("A failed or unresolved division cannot install a government.");
    investitureConfirmed = divisions.length===1 && divisions.some(row => row.eventId===event.id &&
      witnessedAct(row,date)) &&
      proposals.some(p=>p.kind==="confidence" && p.polityKey===polityKey && p.act==="investiture");
  }
  if (kind === "decision") {
    const holder = {events:[{...event,agency:undefined}]};
    bindWorldEventAuthorityRefs(holder,{world,gameCountry:playerCountry,humanCountries:players,actions});
    const bound = holder.events[0];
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
  const dependency=certifiedMandate(list(world.politicalRecords),polityKey,date,electionId);
  if (power.has(kind) && (electionId || proposals.some(p => p.kind === "election" && p.polityKey === polityKey) ||
      list(world.politicalRecords).some(item => item.polityKey === polityKey && item.kind === "election" &&
        item.date === date && publicSource(item) && !item.stale)) && !dependency)
    return pending("Cite one current, confirmed national result for this transition.");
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
        item.status === "confirmed" && witnessedAct(item,date) && compareGameDates(item.date,dependency.date) >= 0 &&
        item.result.electionId === electionId && item.result.act === "inauguration"))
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
const rejectedTopics = new WeakMap();
// A provider may echo the bare calendar header without identifying the
// country. Never treat it as an act, as a return or as a source of facts.
// Only classify the refusal when the exact public obligation is unambiguous.
function calendarNotice(world,event,proposals) {
  if (proposals.length!==1 || proposals[0].kind!=="malformed" ||
      event.scriptedBeat || !publicSource(event) || list(event.concerns).length!==1 ||
      list(event.impacts?.politicalActorOps).length) return;
  const [polityKey]=event.concerns;
  let batch;
  try {
    const raw=event.politicalProposals;
    if ((typeof raw==="string" ? raw : JSON.stringify(raw)).length>9000) return;
    batch=typeof raw==="string" ? JSON.parse(raw) : raw;
  } catch { return; }
  const header=list(batch)[0];
  if (list(batch).length!==1 || !header || !text(header.electionId) || !world?.politicalActors?.byPolity?.[polityKey] ||
      !isPublicPoliticalEvidence(header) || !isPublicPoliticalEvidence(event.impacts) || event.stale || event.classified) return;
  if (header.kind==="campaign") {
    // A public event may echo a contest without an address. Record only
    // why it was refused. Never adopt its summary, stance or party claims.
    const fields=Object.keys(header);
    if (fields.length!==5 || fields.some(k=>!["kind","electionId","partyIds","short","summary","act"].includes(k)) ||
        !text(header.act) || !text(header.short || header.summary) || !list(header.partyIds).length) return;
    const windows=planPoliticalElections(world,{originDate:event.date,targetDate:event.date})
      .filter(row=>row.polityKey===polityKey && row.id===header.electionId && !row.partial);
    if (windows.length!==1) return;
    return {polityKey,reason:"The campaign report is missing its political address.",
      result:{op:"campaign-report",id:windows[0].id}};
  }
  if (header.kind!=="election" || header.complete!==true || !text(header.electionKind) || !text(header.scope)) return;
  const keys=Object.keys(header);
  const bare=keys.length===6 && text(header.reason) && header.reason.length<=240;
  const count=keys.length===7 && list(header.results).length>0 && list(header.results).length<=96 &&
    Number.isSafeInteger(header.totalVotes) && header.totalVotes>0;
  if (!bare && !count) return;
  if (["local","regional"].includes(header.scope) && header.electionKind===header.scope && bare)
    return {polityKey,result:{op:"election",scope:header.scope}};
  if (header.scope!=="national") return;
  const matches=planPoliticalElections(world,{originDate:event.date,targetDate:event.date})
    .filter(row=>row.polityKey===polityKey && row.scope==="national" && row.latestDate===event.date);
  if (matches.length!==1 || matches[0].partial || header.electionId!==matches[0].id || header.electionKind!==matches[0].kind) return;
  return {polityKey,result:{op:"election",id:matches[0].id,scope:"national",kind:matches[0].kind}};
}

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
function repeatsAuthoredOffice(refusal, authored, world, verifiedContinuity) {
  const {source,reason} = refusal;
  if (!authored.size || reason !== MISSING_OFFICE_ACT || source?.op !== "replace-leader" ||
      Object.keys(source).some(key => !["op","polityKey","argsJson"].includes(key))) return false;
  try {
    const {polityKey} = source;
    const args = JSON.parse(source.argsJson);
    const {office} = args;
    // A validated linked-role correction rechecked the complete set of
    // appointments. A name-only representation is then comparable with a
    // bare authored name. Never collapse independently identified people.
    const leader=verifiedContinuity && args.leader && typeof args.leader==="object" &&
      Object.keys(args.leader).join(",")==="name" ? args.leader.name : args.leader;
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
  delete event.politicalDevelopments;
  const developments=[];
  const proposals = readPoliticalProposals(event.politicalProposals).map(p => {
    if (p.kind==="development") {
      const row=admitDevelopment(world,event,p);
      if (!row) return {kind:"malformed",polityKey:p.polityKey,...(p.development==="exercise" && {act:"exercise"})};
      developments.push(row);
      return null;
    }
    // A malformed wire sentinel has no trustworthy target, even on a
    // single-country article that also carries another polity's operations.
    if (p.kind === "malformed") return p;
    const token = p.polityKey || (list(event.concerns).length === 1 ? event.concerns[0] : "");
    const key = resolvePoliticalIdentity(world,token)?.polityKey;
    return key ? {...p,polityKey:key} : p;
  }).filter(Boolean);
  if (developments.length) event.politicalDevelopments=developments;
  if (options[nativeDistricts] && proposals.length===1 && proposals[0].kind==="election")
    proposals[0].districts=options[nativeDistricts];
  rejectedTopics.delete(event);
  const topic = rejectedPoliticalTopic(event);
  if (topic && proposals.length === 1 && proposals[0].kind === "malformed" &&
      list(event.concerns).length === 1 && world?.politicalActors?.byPolity?.[event.concerns[0]] &&
      visiblePoliticalObservation(world.politicalActors.byPolity[event.concerns[0]],event.date)) {
    rejectedTopics.set(event,{kind:topic,polity:event.concerns[0],date:event.date,id:event.id});
  }
  const notice=options.nativeScheduledElections && calendarNotice(world,event,proposals);
  if (options.nativeScheduledElections) noteRejectedCount(world,event,proposals);
  captureRejectedPoliticalSubject(event, world);
  delete event.politicalProposals;
  delete event.politicalOutcomes;
  const reports = declaredElectionReports(world,claims);
  const isLinkedRepair=linkedRepairFor(event);
  const legacy = vetLegacyPoliticalOperations(world,event,{claimRows:claims,isAuthored,isLinkedRepair,
    nativeScheduledElections:options.nativeScheduledElections});
  // A second encoding cannot smuggle an operation around a refused proposal.
  const kept = legacy.operations.filter(op => {
    if (isAuthored(op)) return true;
    const polity = resolvePoliticalIdentity(world,op?.polityKey)?.polityKey || op?.polityKey;
    let appoints=false;
    if (["update-party","create-party","update-power-bloc"].includes(op.op)) {
      try {
        const args=JSON.parse(op.argsJson);
        appoints=[args.patch,args.party,args].some(data=>data && Object.hasOwn(data,"leader"));
      } catch { /* malformed operations are refused by native validation */ }
    }
    if (developments.some(d=>d.polityKey===polity && d.kind!=="exercise") &&
        (appoints || ["set-government","replace-leader","form-coalition","set-party-leader"].includes(op.op))) {
      legacy.refused.push({op:op.op,polityKey:polity,reason:"The native development resolves this office."});
      return false;
    }
    if (!proposals.some(p => p.kind === "malformed" && !p.polityKey ||
        p.polityKey === polity && p.kind !== "decision" && p.kind !== "reaction" &&
        !(p.kind === "election" && op?.op === "set-party-support"))) return true;
    legacy.refused.push({op:op?.op,polityKey:op?.polityKey,reason:"Duplicate political operation alongside an outcome."});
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
    const verifiedContinuity=!!event.politicalScriptId && kept.some(op=>op.polityKey===refusal.source?.polityKey &&
      isLinkedRepair(op) && settled.operations.some(applied=>applied.op===op.op && applied.argsJson===op.argsJson &&
        applied.polityKey===op.polityKey));
    if (!repeatsAuthoredOffice(refusal,authoredOperations,settled.world,verifiedContinuity)) settled.refused.push(refusal);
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
  if (notice && !outcomes.length && !settled.operations.length) {
    outcomes.push({id:keyFor({kind:"legacy",polityKey:notice.polityKey,issue:"election"},event),
      kind:"legacy",date:event.date,eventId:event.id,status:"pending",
      reason:"The election report has no corresponding certified outcome.",...notice});
  }

  // A legacy cabinet formation may have already passed both validation
  // stages without a typed proposal. Record the actual installed cabinet,
  // never infer an appointment from a vote, notification or the headline.
  if (options.nativeScheduledElections && publicSource(event) && !event.politicalScriptId) {
    for (const {polityKey,release,result} of admittedCabinetChanges(world,settled)) {
      if (proposals.some(row => row.polityKey === polityKey && power.has(row.kind))) continue;
      const row = {kind:"government",polityKey,date:event.date,eventId:event.id,status:"confirmed",result};
      row.id=keyFor(row,event);
      if (!normalizePoliticalOutcomes([row]).length || list(settled.world.politicalRecords).some(item=>item.id===row.id)) continue;
      if (release) {
        const operations=[{op:"set-government",polityKey,argsJson:JSON.stringify({patch:{status:null}})}];
        const installed=trial(settled.world,event,{status:"confirmed",result,operations});
        if (installed.answer.status!=="confirmed") continue;
        settled.operations.push(...installed.answer.operations);
        settled.world=installed.world;
      }
      outcomes.push(row);
      settled.world=applyPoliticalRecords(settled.world,[{...event,politicalOutcomes:[row]}]);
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
      row.status === "confirmed" && row.polityKey === polityKey && witnessedAct(row,event.date) &&
      compareGameDates(row.date,previous.date) > 0 &&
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
      ...(kind === "decision" && text(actionId) ? {actionId} : {}),
      ...(kind === "formation" && answer.actionId ? {actionId:answer.actionId} : {})};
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

// The subject of a refused submission is not evidence that the underlying
// event occurred. Report exactly which conclusion is unsupported.
function unverifiedSubmission(event) {
  if (!publicSource(event) || event.visibleTo?.length || event.scriptedBeat ||
      !publicSource(event.impacts) || list(event.concerns).length !== 1 ||
      list(event.impacts?.politicalActorOps).length) return;
  const polity = text(event.concerns[0]);
  if (!polity) return;
  const rows = list(event.politicalOutcomes);
  const [row] = rows;
  if (rows.length === 1 && row.kind === "decision" && row.status === "pending" &&
      row.reason === "unverified-mandate" && row.polityKey === polity &&
      row.eventId === event.id && row.date === event.date && publicSource(row) && publicSource(row.result)) {
    const title = uiString("Government measure unconfirmed in {{polity}}", {polity});
    const description = uiString("No matching government order was verified. This report does not establish that the measure took effect.");
    return {title,description,digest:description};
  }
  if (rows.length) return;
  const topic = rejectedTopics.get(event);
  if (!topic || topic.date !== event.date || topic.polity !== polity || topic.id !== event.id) return;
  let title, description;
  if (topic.kind === "measure") {
    title = uiString("Government measure unconfirmed in {{polity}}", {polity});
    description = uiString("The report did not establish that the measure took effect.");
  } else if (topic.kind === "defer") {
    title = uiString("Election delay unconfirmed in {{polity}}", {polity});
    description = uiString("This report establishes neither a postponement nor a new polling date.");
  } else if (topic.kind === "counts") {
    title = uiString("Parliamentary seat totals unconfirmed in {{polity}}", {polity});
    description = uiString("The figures could not be linked to a certified count. No seats changed hands on this evidence.");
  } else if (topic.kind === "campaign") {
    title = uiString("Campaign report unverified in {{polity}}", {polity});
    description = uiString("The report could not be matched to a campaign. It establishes no change in party support.");
  } else return;
  return {title,description,digest:description};
}

function describeUnsettled(event) {
  const report = pendingElectionReport(event) || recoverPoliticalReport(event) || unverifiedSubmission(event);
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
  if (decision && decision.result.disposition !== "enacted") {
    const labels = {polity:subject,measure:decision.result.name};
    event.title = decision.result.disposition === "submitted" ?
      uiString("{{polity}} submits {{measure}}",labels) : uiString("{{polity}} drafts {{measure}}",labels);
    event.description = uiString("This step does not establish enactment. Other political changes remain unconfirmed.");
    event.digest = event.description;
    delete event.quote;
    return;
  }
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
      describeUnsettled(event);
      redacted = true;
    }
  }
  // An unstructured summary may make the very claim the engine refused.
  // Build it from the visible headlines instead of sending that claim back.
  if (redacted && candidate.summary) candidate.summary = publicPoliticalSummary(candidate.events,candidate.summary);
}

// Event curation and Intervene can change which answers survive and allocate
// permanent event ids. Only retained proof can settle a player's objective.
export function bindPoliticalProof(events,actions,game,world = {}) {
  const returns = list(world.politicalRecords).filter(item => item.kind === "election");
  const existing = new Set(list(world.politicalRecords).map(item=>item.id));
  const bound = new Map();
  const agreements = new Set();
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
    if (!event.politicalOutcomes?.length) continue;
    event.politicalOutcomes = normalizePoliticalOutcomes(event.politicalOutcomes.map(record => {
      const row = {...record,id:permanentId(record,event),eventId:event.id};
      if (row.kind === "reaction" && bound.has(row.result?.previous))
        row.result = {...row.result,previous:bound.get(row.result.previous)};
      if (row.status !== "confirmed") return row;
      if (row.kind==="election" && publicSource(event) && !event.stale && !event.classified &&
          row.date===event.date) returns.push(row);
      if ((power.has(row.kind) || row.kind==="formation") && row.result?.electionId &&
          !certifiedMandate(returns,row.polityKey,row.date,row.result.electionId)) {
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
      if (row.kind==="formation" && row.actionId) {
        const key=JSON.stringify([row.polityKey,row.actionId]);
        if (!agreements.has(key) && row.actionId===coalitionOrder(world,event,row.polityKey,row.result.partyIds,actions,game)) {
          agreements.add(key);
          return row;
        }
        event.politicalOutcomeIncomplete=true;
        return {...row,status:"pending",reason:"The coalition order did not survive review.",result:{}};
      }
      if (row.kind !== "decision") return row;
      const matches = list(actions).filter(action => action.id === row.actionId);
      if (matches.length === 1 && decisionEvidenceMatches(event,row,matches[0],game)) return row;
      event.politicalOutcomeIncomplete = true;
      return {...row,status:"pending",reason:"unverified-mandate",result:{}};
    }));
    if (event.politicalOutcomeIncomplete && !event.politicalScriptId) describeUnsettled(event);
  }
  return checkDevelopmentDependencies(events,game,world);
}

export function verifyPoliticalProof(events,retained) {
  const byId = new Map(retained.map(event => [event.id,event]));
  for (const event of events) {
    const source = byId.get(event.id);
    if (event.politicalDevelopments?.length && (source?.date!==event.date ||
        JSON.stringify(source.politicalDevelopments)!==JSON.stringify(event.politicalDevelopments)))
      throw new Error("Political developments changed after turn settlement.");
    if (!event.politicalOutcomes?.length) continue;
    if (source?.date !== event.date || JSON.stringify(source.politicalOutcomes) !== JSON.stringify(event.politicalOutcomes))
      throw new Error("Political evidence changed after turn settlement.");
  }
}

export { advancePoliticalTurn } from "../../runtime/politicalDevelopments.js";
