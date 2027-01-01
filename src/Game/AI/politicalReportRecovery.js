/*! erafield - public news from independent, retained event evidence. AGPL-3.0-or-later. */
import { compareGameDates, isCanonicalGameDate } from "../../runtime/gameDates.js";
import { canonicalTurnEventRound, duplicateEventIds } from "../../runtime/eventIdentity.js";
import { MISSING_OFFICE_ACT, OFFICE_PROCEDURE } from "../../runtime/politicalTransitions.js";
import { isPublicPoliticalEvidence } from "../../runtime/politicalConsequences.js";
import { publicDatedEvent, readEventPressureRows } from "../../runtime/politicalEventPressure.js";
import { DEFAULT_STAT_INDEX_ROWS } from "../../runtime/statIndexDefinitions.js";
import { uiString } from "../../runtime/translator.js";

const list = value => Array.isArray(value) ? value : [];
const visible = row => isPublicPoliticalEvidence(row) &&
  (row.visibleTo == null || Array.isArray(row.visibleTo) && row.visibleTo.length === 0);

// A refusal reason can contain provider input. Never present it verbatim.
// Only read native records bound to this public article, including after
// curation changes the event id. Scripted and election copy has its own owner.
const reportable = event => event?.politicalOutcomeIncomplete && !event.scriptedBeat &&
  !event.politicalScriptId && event.id && publicDatedEvent(event) && visible(event);

function refusals(event) {
  if (!reportable(event)) return [];
  return list(event.politicalOutcomes).filter(row => row?.kind === "legacy" &&
    row.status === "pending" && row.eventId === event.id && row.date === event.date &&
    visible(row) && visible(row.result));
}

function missingOffice(row) {
  return row.result?.op === "replace-leader" && row.reason === MISSING_OFFICE_ACT;
}

// Old articles lost their source text. Only report an appointment when
// the public country update and retained office operation agree exactly.
// Refusal text, player orders and the current (possibly later) cabinet are
// never sources of historical facts.
function officeReport(event,polity) {
  if (!visible(event.impacts)) return null;
  const ops = list(event.impacts.politicalActorOps).filter(op => op?.polityKey === polity &&
    ["replace-leader","set-government","set-political-system"].includes(op.op));
  const changes = list(event.impacts.polityChanges).filter(row => row?.code === polity && row.stats?.leader);
  if (!ops.length && !changes.length) {
    const title = uiString("Leadership change unconfirmed in {{polity}}",{polity});
    const description = uiString("No transfer of office was recorded. The report did not establish how the successor took office.");
    return {title,description,digest:description};
  }
  if (changes.length !== 1 || !ops.length || ops.length > 2) return null;
  const [change] = changes;
  const leader = change.stats.leader;
  if (change.operation !== "update" || !visible(change) ||
      !visible(change.stats) || typeof leader !== "string" ||
      !leader.trim() || leader.length > 150) return null;
  const offices = new Set();
  for (const op of ops) {
    if (op.op !== "replace-leader" || !visible(op)) return null;
    let args;
    try { args = JSON.parse(op.argsJson); } catch { return null; }
    if (args?.leader !== leader || !["headOfState","headOfGovernment"].includes(args.office) ||
        Object.keys(args).length !== 2 || offices.has(args.office)) return null;
    offices.add(args.office);
  }
  if (!offices.has("headOfState")) return null;
  const title = uiString("{{leader}} takes office as head of state in {{polity}}",{leader,polity});
  const description = offices.has("headOfGovernment")
    ? uiString("The appointment covered both head of state and head of government.")
    : uiString("The appointment as head of state was recorded.");
  return {title,description,digest:description};
}

export function politicalFailureKind(event) {
  const failed = refusals(event);
  if (!failed.length || failed.length !== event.politicalOutcomes.length) return "";
  if (failed.every(missingOffice)) return "office";
  return failed.every(row => row.result?.op === "set-strategy" || row.reason === "strategy") ? "strategy" : "";
}

export function politicalFailureNotice(event) {
  const failed = refusals(event);
  if (failed.length && failed.length === event.politicalOutcomes.length && failed.every(missingOffice))
    return uiString("One proposed appointment could not be verified.");
  const strategy = failed.find(row => row.result.op === "set-strategy");
  if (strategy) {
    if (strategy.reason === "set-strategy requires a patch containing goals, fears, ambitions and/or domesticPressures." ||
        strategy.reason === "A strategy patch can contain only goals, fears, ambitions and domesticPressures." ||
        strategy.reason === "Strategy values must be arrays of up to 32 non-empty strings.") {
      return uiString("The proposed strategy change was rejected. It must provide valid lists of goals, fears, ambitions or domestic pressures.");
    }
    return uiString("The proposed strategy change could not be applied.");
  }
  if (failed.some(row => row.reason === "strategy"))
    return uiString("The reported change in national strategy could not be verified.");
  return "";
}

// Reader-facing wording for the two directions of each public event axis.
// These describe political pressure, never an adopted policy or a public vote.
function position({issue,direction}) {
  if (direction === "neutral") return "";
  const positive = direction === "positive";
  switch (issue) {
    case "authoritarianism": return positive ? uiString("stronger executive authority") : uiString("stronger checks on executive power");
    case "immigration": return positive ? uiString("tighter immigration controls") : uiString("more open immigration policies");
    case "social_order": return positive ? uiString("traditional social norms") : uiString("greater social freedom");
    case "economic_intervention": return positive ? uiString("more state intervention") : uiString("a market-led economy");
    case "inequality": return positive ? uiString("economic equality") : uiString("keeping the current distribution of wealth");
    case "corruption": return positive ? uiString("action against corruption") : uiString("keeping the current safeguards against corruption");
    case "religion": return positive ? uiString("a larger role for religion") : uiString("a more secular society");
    case "environment": return positive ? uiString("environmental protection") : uiString("economic growth over environmental protection");
    case "reform": return positive ? uiString("institutional reform") : uiString("institutional continuity");
    default: return "";
  }
}

// Only numeric readings with known labels can enter prose. Never echo
// arbitrary scenario keys or infer a rise, decline or cause from one reading.
function publicReading(event, polity) {
  const changes = list(event.impacts?.polityChanges).filter(change => change?.code === polity);
  if (changes.length !== 1 || changes[0].operation !== "update") return null;
  const {stats} = changes[0];
  if (!visible(changes[0]) || !visible(stats)) return null;
  for (const {key,label} of DEFAULT_STAT_INDEX_ROWS) {
    const values = [stats.indices,stats.customStats].filter(source =>
      visible(source) && Object.hasOwn(source,key)).map(source => source[key]);
    const [value] = values;
    if (Number.isFinite(value) && value >= 0 && value <= 100 && values.every(n => n === value))
      return {metric:uiString(label), value};
  }
  return null;
}

const rejectedPoll = row => row.result?.op === "update-party" &&
  row.reason === "A generated party edit cannot certify a poll or native support estimate.";

// Report the recorded procedure. A vote does not install a government, a
// party agreement is not a cabinet, and a debate is not an election result.
// Do not quote the provider's summary or present a proposal as enacted.
function verifiedDivision(result) {
  const {votes,independents,threshold,passed,yes,quorum} = result;
  if (!Array.isArray(votes) || votes.some(vote => !vote?.partyId) ||
      new Set(votes.map(vote => vote.partyId)).size !== votes.length) return false;
  const roll = independents ? [...votes,independents] : votes;
  const count = n => Number.isSafeInteger(n) && n >= 0;
  if (!roll.length || !roll.every(visible) ||
      !["yes","no","abstain","absent"].every(key => count(result[key]) && roll.every(vote => count(vote[key])) &&
        roll.reduce((n,vote) => n + vote[key],0) === result[key])) return false;
  const present = yes + result.no + result.abstain;
  return result.quorate === true && count(quorum) && present > 0 && present >= quorum &&
    count(threshold) && threshold > 0 && passed === (yes >= threshold);
}

function procedureReport({kind,polityKey:polity,result}) {
  const {act,electionId,partyIds,yes,no} = result;
  let title, description;
  if (kind === "confidence" && verifiedDivision(result)) {
    if (act === "confidence") title = uiString("Confidence vote in {{polity}}",{polity});
    if (act === "no-confidence") title = uiString("No-confidence vote in {{polity}}",{polity});
    if (act === "investiture") title = uiString("Investiture vote in {{polity}}",{polity});
    description = result.passed
      ? uiString("The motion passed with {{yes}} votes in favour and {{no}} against.",{yes,no})
      : uiString("The motion failed with {{yes}} votes in favour and {{no}} against.",{yes,no});
  }
  if (typeof electionId === "string" && electionId && list(partyIds).length &&
      partyIds.every(id => typeof id === "string" && id.trim()) && new Set(partyIds).size === partyIds.length) {
    if (kind === "formation") {
      if (act === "talks") title = uiString("Coalition talks open in {{polity}}",{polity});
      if (act === "failed") title = uiString("Coalition talks end without agreement in {{polity}}",{polity});
      if (act === "agreement" && partyIds.length >= 2)
        title = uiString("Parties reach a coalition agreement in {{polity}}",{polity});
      description = uiString("The negotiations alone do not appoint a government.");
    }
    if (kind === "campaign" && act === "debate" && partyIds.length >= 2) {
      title = uiString("Parties debate ahead of the vote in {{polity}}",{polity});
      description = uiString("The debate involved {{count}} parties.",{count:partyIds.length});
    }
  }
  if (!title) return null;
  description += " " + uiString("Other political changes in this report remain unconfirmed.");
  return {title,description,digest:description};
}

function mixedReport(event) {
  const rows = list(event.politicalOutcomes);
  if (!rows.some(row => row?.status === "pending") || !rows.some(row => row?.status === "confirmed") ||
      new Set(rows.map(row => row?.id)).size !== rows.length ||
      rows.some(row => !row?.id || row.eventId !== event.id || row.date !== event.date ||
        !row.polityKey || !list(event.concerns).includes(row.polityKey) ||
        !visible(row) || !visible(row.result) ||
        !["pending","confirmed"].includes(row.status) || row.kind === "election" || row.result.op === "election" ||
        row.kind === "decision" && row.status === "confirmed")) return null;
  for (const row of rows) {
    if (row.status !== "confirmed" || row.reason ||
        row.result.polityKey != null && row.result.polityKey !== row.polityKey ||
        row.result.date != null && row.result.date !== event.date ||
        row.result.status != null && row.result.status !== "confirmed") continue;
    const report = procedureReport(row);
    if (report) return report;
  }
  return null;
}

// Pure projection for settlement, rebind and viewing old saves. An accepted
// pressure signal and a rejected strategy patch are independent facts. Never
// read generated prose, quotes, report metadata or private documents here.
export function recoverPoliticalReport(event) {
  if (event?.orderClaimEvidence || !reportable(event)) return null;
  const failed = refusals(event);
  if (!failed.length || failed.length !== list(event.politicalOutcomes).length) return mixedReport(event);
  const polity = failed[0].polityKey;
  // A refused protected-office write leaves no admitted operation from
  // which to infer concerns. The native refusal itself identifies the seat.
  // Never recover the claimed winner or an election from that refusal.
  if (failed.length === 1 && failed[0].reason === OFFICE_PROCEDURE &&
      failed[0].result.op === "replace-leader" && typeof polity === "string" && polity.trim() &&
      (!event.concerns || Array.isArray(event.concerns) && event.concerns.every(key => key === polity)) &&
      visible(event.impacts) && !list(event.impacts.politicalActorOps).length &&
      !list(event.impacts.polityChanges).some(row => row?.stats?.leader) && !list(event.politicalDevelopments).length) {
    const title = uiString("Transfer of office unconfirmed in {{polity}}", {polity});
    const description = uiString("This office requires a separate succession decision. The report did not establish a transfer of power.");
    return {title,description,digest:description};
  }
  if (!polity || !list(event.concerns).includes(polity) || failed.some(row => row.polityKey !== polity)) return null;
  if (failed.every(missingOffice)) return officeReport(event,polity);
  // A duplicated legacy appointment and a missing office receipt describe
  // the same gap. Neither confirms the named successor.
  if (failed.length === 2 && list(event.concerns).length === 1 &&
      !list(event.impacts?.politicalActorOps).length && !list(event.politicalDevelopments).length &&
      failed.some(row => row.result.op === "replace-leader" &&
        row.reason === "Duplicate political operation alongside an outcome.") &&
      failed.some(row => row.reason === "leadership" && list(row.result.expected).length === 1 &&
        ["headOfState","headOfGovernment"].includes(row.result.expected[0]))) return officeReport(event,polity);
  if (failed.length===1 && !list(event.impacts?.politicalActorOps).length) {
    const [row]=failed;
    if (row.reason==="government" && list(row.result?.expected).includes("form-coalition")) {
      const title=uiString("Cabinet formation unconfirmed in {{polity}}",{polity});
      const description=uiString("No appointment or change in coalition membership was confirmed in this report.");
      return {title,description,digest:description};
    }
    if (row.result?.op==="campaign-report" && row.reason==="The campaign report is missing its political address." &&
        row.result.id && !list(event.impacts?.politicalPressureSignals).length) {
      const title=uiString("Campaign activity unconfirmed in {{polity}}",{polity});
      const description=uiString("The report could not be linked to a party in this contest. No change in support was recorded.");
      return {title,description,digest:description};
    }
    if (row.result?.op==="election" && ["local","regional"].includes(row.result.scope)) {
      const title=uiString("Local results in {{polity}} await verification",{polity});
      const description=uiString("The report contains no certified local returns. It does not change the national legislature.");
      return {title,description,digest:description};
    }
  }
  if (failed.some(row => !["set-strategy","set-party-support","campaign-report"].includes(row.result.op) &&
      row.reason !== "strategy" && !rejectedPoll(row)) || !visible(event.impacts)) return null;
  const signals = readEventPressureRows(event.impacts?.politicalPressureSignals).rows
    .filter(row => row.polityKey === polity && row.direction !== "neutral");
  if (!signals.length && failed.every(rejectedPoll) && list(event.concerns).length === 1 &&
      !list(event.impacts?.politicalActorOps).length) {
    const title = uiString("Party support figures unconfirmed in {{polity}}",{polity});
    const description = uiString("The reported figures could not be verified as poll results.");
    return {title,description,digest:description};
  }
  if (!signals.length) return null;
  const {intensity} = signals[0];
  const demand = position(signals[0]);
  if (!demand) return null;
  const reading = publicReading(event,polity);
  const title = reading ? uiString("{{metric}} in {{polity}} stands at {{value}}", {polity,...reading})
    : uiString("Pressure for {{demand}} in {{polity}}", {polity,demand});
  const description = intensity === "major" ? uiString("Pressure for {{demand}} was strong.", {demand})
    : intensity === "moderate" ? uiString("Pressure for {{demand}} was moderate.", {demand})
    : uiString("Pressure for {{demand}} was limited.", {demand});
  return {title,description,digest:description};
}

// A ledger may retain sources from earlier turns, or cite several events for
// a single change. Require one current, public source and one surviving write.
// Never promote a proposal, a summary or even the agreement's title to news.
function diplomaticReport(event, merge, {agreementUpdates,relationUpdates}) {
  const round = canonicalTurnEventRound(event);
  if (round == null) return null;
  const eligible = (row, applied, ledger) => visible(row) && row.id &&
    row.updatedRound === round && row.lastUpdatedDate === event.date &&
    list(row.sourceEventIds).includes(event.id) && list(applied).filter(id => id === row.id).length === 1 &&
    ledger.filter(item => item?.id === row.id).length === 1;
  const bound = update => visible(update) &&
    list(update.eventIds).length === 1 && update.eventIds[0] === event.id;
  const pair = (a,b) => a !== b && [a,b].every(name => typeof name === "string" &&
    name.trim() && list(event.concerns).includes(name));

  for (const row of list(merge.world?.agreements)) {
    if (!eligible(row,merge.appliedAgreementIds,merge.world.agreements) || list(row.parties).length !== 2) continue;
    const [a,b] = row.parties;
    const updates = list(agreementUpdates).filter(item => item?.id === row.id);
    const [update] = updates;
    if (!pair(a,b) || updates.length !== 1 || !bound(update)) continue;
    if (update.op !== "break" && list(update.parties).length &&
        (update.parties.length !== 2 || !update.parties.includes(a) || !update.parties.includes(b))) continue;
    if (update.op === "break" && (list(update.parties).length !== 1 ||
        !row.parties.includes(update.parties[0]) || row.brokenBy !== update.parties[0])) continue;
    if (update.op === "start" && row.type === update.type && row.status === "active" && row.startedDate === event.date &&
        list(update.parties).length === 2) {
      switch (row.type) {
        case "trade_economic": return {title:uiString("{{a}} and {{b}} enter an economic agreement",{a,b})};
        case "non_aggression": return {title:uiString("{{a}} and {{b}} enter a non-aggression pact",{a,b})};
        case "alliance": return {title:uiString("{{a}} and {{b}} form an alliance",{a,b})};
        default: return {title:uiString("An agreement between {{a}} and {{b}} takes effect",{a,b})};
      }
    }
    if (update.op === "suspend" && row.status === "suspended")
      return {title:uiString("An agreement between {{a}} and {{b}} is suspended",{a,b})};
    if (update.op === "resume" && row.status === "active")
      return {title:uiString("An agreement between {{a}} and {{b}} resumes",{a,b})};
    if (["end","break","expire"].includes(update.op) && row.endedDate === event.date &&
        row.status === (update.op === "expire" ? "expired" : "ended"))
      return {title:uiString("An agreement between {{a}} and {{b}} ends",{a,b})};
  }

  for (const row of list(merge.world?.relations)) {
    if (!eligible(row,merge.appliedRelationIds,merge.world.relations)) continue;
    const {a,b,score} = row;
    if (!pair(a,b) || !Number.isInteger(score) || Math.abs(score) > 100 ||
        merge.world.relations.some(other => other !== row && (other?.a === a && other.b === b || other?.a === b && other.b === a))) continue;
    const updates = list(relationUpdates).filter(item =>
      (item?.a === a && item.b === b) || (item?.a === b && item.b === a));
    if (updates.length !== 1 || !bound(updates[0]) || updates[0].score !== score) continue;
    let title;
    switch (row.status) {
      case "friendly": title = uiString("Relations between {{a}} and {{b}} are friendly",{a,b}); break;
      case "cordial": title = uiString("Relations between {{a}} and {{b}} are cordial",{a,b}); break;
      case "neutral": title = uiString("Relations between {{a}} and {{b}} are neutral",{a,b}); break;
      case "cautious": title = uiString("Relations between {{a}} and {{b}} are cautious",{a,b}); break;
      case "strained": title = uiString("Relations between {{a}} and {{b}} are strained",{a,b}); break;
      case "hostile": title = uiString("Relations between {{a}} and {{b}} are hostile",{a,b}); break;
      case "rival": title = uiString("{{a}} and {{b}} are diplomatic rivals",{a,b}); break;
      default: continue;
    }
    return {title,reading:uiString("Their diplomatic score stands at {{score}} on a scale from -100 to 100.",{score})};
  }
  return null;
}

// Run after the diplomatic merge, on this turn's canonical events only.
// Do not change any proof, eligibility, agency, or the pending warning.
// Existing recoverable reports have to remain reproducible on an old save,
// when the current ledger may describe much later events.
export function applyPoliticalDiplomaticReports(events,merge,updates) {
  if (!merge?.world || !list(updates?.agreementUpdates).length && !list(updates?.relationUpdates).length) return;
  const duplicates = new Set(duplicateEventIds(events));
  for (const event of list(events)) {
    if (!reportable(event) || duplicates.has(event.id) || event.orderClaimEvidence || event.publicStatement ||
        list(event.politicalDevelopments).length || list(event.politicalOutcomes).some(row =>
          !visible(row) || !visible(row.result) ||
          row.eventId !== event.id || row.date !== event.date || row.kind === "election" ||
          row.result.op === "election" || row.status !== "pending") ||
        recoverPoliticalReport(event)) continue;
    const report = diplomaticReport(event,merge,updates);
    if (!report) continue;
    const {title,reading} = report;
    const description = [reading,uiString("Other political changes in this report remain unconfirmed.")].filter(Boolean).join(" ");
    Object.assign(event,{title,description,digest:description});
    delete event.quote;
  }
}

// Curation can remove a mandate after the segment synopsis was written.
// Use only the final, rebound articles. In particular, never quote a private
// article, the old synopsis, a draft, or any of the ledger's free text.
export function publicPoliticalSummary(events, previous, {rebuild=false}={}) {
  if (!previous || !rebuild && !list(events).some(event => event?.politicalOutcomeIncomplete)) return previous;
  const duplicates = new Set(duplicateEventIds(events));
  return events.filter(event => publicDatedEvent(event) && visible(event) &&
      event.id && !duplicates.has(event.id) && typeof event.title === "string")
    .map(event => event.title.replace(/\s+/gu," ").trim()).filter(Boolean).join(" \u00b7 ").slice(0,1200);
}

// Proposals disappear during settlement. Keep only a temporary comparison
// key from a public source, never a saved identifier or a claim of success.
// The key cannot authorize a write. Settlement below must independently
// refuse the exact source before its key can veto any later attribution.
const submittedSubjects = new WeakMap();
const normalized = text => typeof text === "string" ? text.normalize("NFC").trim() : "";
const eligibleSource = event => event?.id && publicDatedEvent(event) && visible(event) &&
  !event.scriptedBeat && !event.politicalScriptId && !event.publicStatement && !event.interactiveTranscript &&
  !event.orderClaimEvidence && (!event.source || event.source === "ai");
const parse = value => {
  if (typeof value !== "string") return value;
  if (value.length > 9000) return null;
  try { return JSON.parse(value); } catch { return null; }
};

export function captureRejectedPoliticalSubject(event, world) {
  submittedSubjects.delete(event);
  if (!eligibleSource(event) || list(event.concerns).length !== 1 || !visible(event.impacts)) return;
  const [polity] = event.concerns;
  const profile = world?.politicalActors?.byPolity?.[polity];
  if (!visible(profile)) return;
  const batch = parse(event.politicalProposals);
  const input = list(batch).length === 1 ? parse(batch[0]) : null;
  const changes = list(event.impacts.politicalActorOps).filter(op => op?.op === "replace-leader" &&
    op.polityKey === polity && visible(op));
  let name,office;
  if (input?.kind === "decision" && input.polityKey === polity && input.scope === "national" &&
      input.disposition === "enacted" && ["programme","policy"].includes(input.decisionType) &&
      normalized(input.actionId) && Object.keys(input).length === 7 && !changes.length) {
    name = normalized(input.name);
  } else if (changes.length === 1) {
    const args = parse(changes[0].argsJson);
    if (!visible(args) || !visible(args.leader) ||
        !["headOfGovernment","headOfState"].includes(args.office)) return;
    office = args.office;
    name = normalized(args.leader.name || args.leader);
    const incumbent = profile.government?.[office];
    if (normalized(incumbent?.name || incumbent) === name) return;
  }
  if (!name || name.length < 6 || name.length > 160 || !name.includes(" ") ||
      !normalized(event.title).includes(name) || !normalized(event.description).includes(name)) return;
  submittedSubjects.set(event,{name,office,polity,date:event.date,id:event.id});
}

function failedSubject(event) {
  const subject = submittedSubjects.get(event);
  if (!subject || !reportable(event) || !eligibleSource(event) ||
      subject.id !== event.id || subject.date !== event.date || event.concerns?.[0] !== subject.polity ||
      list(event.impacts?.politicalActorOps).length || list(event.politicalDevelopments).length) return;
  const rows = list(event.politicalOutcomes);
  if (!rows.every(row => visible(row) && visible(row.result) && row.eventId === event.id &&
      row.date === event.date && row.polityKey === subject.polity && row.status === "pending")) return;
  if (subject.office ? rows.some(row => row.kind === "legacy" && row.result.op === "replace-leader")
    : !rows.length || rows.some(row => row.kind === "decision")) return subject;
}

// A person can legitimately be interviewed or nominated despite a failed
// appointment. Withhold only an assertion made in that unconfirmed office.
// Likewise preserve debate about a bill and unrelated reports of protests.
function dependentLead(event,{name,office},government) {
  const body = normalized(event.description);
  const at = body.indexOf(name);
  if (normalized(event.title).includes(name)) return;
  // A repeated attempt to replace a caretaker can also be followed by
  // an economic bulletin attributing the figures to the rejected cabinet.
  // Never identify a person or issue authority from a surname. Withhold
  // only the explicit cabinet attribution, keeping unrelated figures.
  if (office === "headOfGovernment" && at < 0 && government?.status === "caretaker" &&
      event.kind === "economy" && list(event.concerns).length === 1) {
    const parts = name.split(" ");
    const surname = parts.at(-1);
    const holder = government.headOfGovernment;
    const incumbent = normalized(holder?.name || holder);
    if (parts.length !== 2 || surname.length < 4 || !incumbent || incumbent.split(" ").includes(surname)) return;
    const sentences = body.split(/(?<=[.!?])\s+/u);
    const keep = sentences.filter(line => ![" government"," administration"].some(role =>
      (" "+line).includes(" "+surname+role)));
    if (keep.length === sentences.length || keep.some(line => line.includes(surname))) return;
    return keep.join(" ");
  }
  if (at < 0 || at > 120) return;
  const prefix = body.slice(0,at).trim();
  const after = body.slice(at+name.length);
  if (office) {
    const labels = office === "headOfGovernment" ? ["Prime Minister","Head of Government","Premier","Chancellor"]
      : ["President","Head of State"];
    if (!labels.includes(prefix) || !after.startsWith(" ")) return;
    const end = after.search(/[.!?](?:\s|$)/u);
    // A closing sentence can still credit the new administration after
    // removing its unverified host. Do not retain that dependent claim.
    if (end < 0) return "";
    const remainder = after.slice(end+1).trim();
    return remainder.split(/(?<=[.!?])\s+/u).filter(line =>
      !/\bnew (?:\p{L}+ )?(?:government|cabinet|administration)\b/iu.test(line)).join(" ");
  }
  if (!/^(?:in response to|following|after|since) (?:the )?(?:enactment|passage|adoption|ratification) of (?:the )?$/iu.test(prefix+" ") ||
      !after.startsWith(", ")) return;
  const remaining = after.slice(2).trim();
  return remaining.charAt(0).toUpperCase()+remaining.slice(1);
}

export function reconcilePoliticalFollowups(events, world) {
  const batch = list(events);
  const duplicates = new Set(duplicateEventIds(batch));
  const failed = batch.filter(event => !duplicates.has(event?.id)).map(failedSubject).filter(Boolean);
  if (!failed.length) return false;
  let changed = false;
  for (const event of batch) {
    if (!eligibleSource(event) || duplicates.has(event.id) || event.politicalOutcomeIncomplete ||
        list(event.politicalOutcomes).length || list(event.politicalDevelopments).length ||
        list(event.impacts?.politicalActorOps).length || event.agency) continue;
    for (const subject of failed) {
      const {polity,name,office,date} = subject;
      if (!list(event.concerns).includes(polity) || compareGameDates(event.date,date) <= 0) continue;
      const body = dependentLead(event,subject,world?.politicalActors?.byPolity?.[polity]?.government);
      if (body === undefined || body.includes(name)) continue;
      // Do not contradict a subsequently admitted decision or appointment.
      const current = world?.politicalActors?.byPolity?.[polity]?.government?.[office];
      if (office && normalized(current?.name || current) === name) continue;
      if (list(world?.politicalRecords).some(row => row.polityKey === polity && row.status === "confirmed" &&
          visible(row) && visible(row.result) && isCanonicalGameDate(row.date) &&
          compareGameDates(row.date,event.date) <= 0 &&
          (office ? normalized(row.result[office]?.name || row.result[office]) === name :
            row.kind === "decision" && row.result.disposition === "enacted" && normalized(row.result.name) === name))) continue;
      const caution = office ? uiString("The appointment to office has not been confirmed.")
        : uiString("The report does not establish that the measure took effect.");
      event.description = [body,caution].filter(Boolean).join(" ");
      event.digest = caution;
      event.politicalOutcomeIncomplete = true;
      delete event.quote;
      changed = true;
      break;
    }
  }
  return changed;
}
