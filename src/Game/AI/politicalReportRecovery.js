/*! erafield - public news from independent, retained event evidence. AGPL-3.0-or-later. */
import { MISSING_OFFICE_ACT } from "../../runtime/politicalTransitions.js";
import { isPublicPoliticalEvidence } from "../../runtime/politicalConsequences.js";
import { publicDatedEvent, readEventPressureRows } from "../../runtime/politicalEventPressure.js";
import { DEFAULT_STAT_INDEX_ROWS } from "../../runtime/statIndexDefinitions.js";
import { uiString } from "../../runtime/translator.js";

const list = value => Array.isArray(value) ? value : [];

// A refusal reason can contain provider input. Never present it verbatim.
// Only read native records bound to this public article, including after
// curation changes the event id. Scripted and election copy has its own owner.
function refusals(event) {
  if (!event?.politicalOutcomeIncomplete || event.scriptedBeat || event.politicalScriptId || !event.id ||
      !publicDatedEvent(event) || !isPublicPoliticalEvidence(event)) return [];
  return list(event.politicalOutcomes).filter(row => row?.kind === "legacy" &&
    row.status === "pending" && row.eventId === event.id && row.date === event.date &&
    isPublicPoliticalEvidence(row) && isPublicPoliticalEvidence(row.result));
}

function missingOffice(row) {
  return row.result?.op === "replace-leader" && row.reason === MISSING_OFFICE_ACT;
}

// Old articles lost their source text. Only report an appointment when
// the public country update and retained office operation agree exactly.
// Refusal text, player orders and the current (possibly later) cabinet are
// never sources of historical facts.
function officeReport(event,polity) {
  if (!isPublicPoliticalEvidence(event.impacts)) return null;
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
  if (change.operation !== "update" || !isPublicPoliticalEvidence(change) ||
      !isPublicPoliticalEvidence(change.stats) || typeof leader !== "string" ||
      !leader.trim() || leader.length > 150) return null;
  const offices = new Set();
  for (const op of ops) {
    if (op.op !== "replace-leader" || !isPublicPoliticalEvidence(op)) return null;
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

// An old save can retain a successful office operation next to a failed
// programme. The programme is no evidence for (or against) the appointment.
// Only describe the dated operation. Never infer tenure, a death, a second
// office or a transfer of powers from today's government or the article.
function recordedOffice(event) {
  const visible = row => isPublicPoliticalEvidence(row) && !row.stale &&
    (row.visibleTo == null || Array.isArray(row.visibleTo) && !row.visibleTo.length);
  if (!event?.politicalOutcomeIncomplete || event.source !== "ai" || !event.id ||
      !publicDatedEvent(event) || !visible(event) || !visible(event.impacts) ||
      event.scriptedBeat || event.politicalScriptId || event.scriptedEventId ||
      event.orderClaimEvidence || event.publicStatement || event.impacts.spyOps?.length ||
      event.impacts.reports?.length || event.impacts.createdChats?.length) return null;
  const [record] = list(event.politicalOutcomes);
  if (!visible(record) || event.politicalOutcomes.length !== 1 || record.kind !== "decision" ||
      !visible(record.result) || record.status !== "pending" || record.eventId !== event.id ||
      record.date !== event.date || !record.actionId || !record.polityKey ||
      record.id !== "decision:" + JSON.stringify([record.polityKey,record.actionId])) return null;
  const polity = record.polityKey;
  if (!list(event.concerns).includes(polity)) return null;
  const ops = list(event.impacts.politicalActorOps);
  const changes = list(event.impacts.polityChanges);
  if (ops.some(op => !visible(op) || op.polityKey !== polity ||
      !["replace-leader","set-strategy","set-traits","set-party-support"].includes(op.op))) return null;
  const office = ops.filter(op => op.op === "replace-leader");
  if (office.length !== 1) return null;
  let args;
  try { args = JSON.parse(office[0].argsJson); } catch { return null; }
  if (!visible(args) || args.office !== "headOfState" || Object.keys(args).length !== 2 ||
      !visible(args.leader) || Object.keys(args.leader).length !== 1) return null;
  const leader = args.leader.name;
  if (typeof leader !== "string" || !leader.trim() || leader.length > 150 || /\p{Cc}/u.test(leader)) return null;
  if (changes.some(change => !visible(change) || change.code !== polity || change.operation !== "update" ||
      change.stats && (!visible(change.stats) || change.stats.leader && change.stats.leader !== leader))) return null;
  const title = uiString("{{leader}} listed as head of state in {{polity}}",{leader,polity});
  const description = uiString("The change of leadership was recorded. The separate government measure remains unconfirmed.");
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
  if (!isPublicPoliticalEvidence(changes[0]) || !isPublicPoliticalEvidence(stats)) return null;
  for (const {key,label} of DEFAULT_STAT_INDEX_ROWS) {
    const values = [stats.indices,stats.customStats].filter(source =>
      isPublicPoliticalEvidence(source) && Object.hasOwn(source,key)).map(source => source[key]);
    const [value] = values;
    if (Number.isFinite(value) && value >= 0 && value <= 100 && values.every(n => n === value))
      return {metric:uiString(label), value};
  }
  return null;
}

// Pure projection for settlement, rebind and viewing old saves. An accepted
// pressure signal and a rejected strategy patch are independent facts. Never
// read generated prose, quotes, report metadata or private documents here.
export function recoverPoliticalReport(event) {
  const office = recordedOffice(event);
  if (office) return office;
  const failed = refusals(event);
  if (!failed.length || failed.length !== event.politicalOutcomes.length || event.orderClaimEvidence) return null;
  const polity = failed[0].polityKey;
  if (!polity || !list(event.concerns).includes(polity) || failed.some(row => row.polityKey !== polity)) return null;
  if (failed.every(missingOffice)) return officeReport(event,polity);
  if (failed.some(row => row.result.op !== "set-strategy" && row.reason !== "strategy")) return null;
  const signals = readEventPressureRows(event.impacts?.politicalPressureSignals).rows
    .filter(row => row.polityKey === polity && row.direction !== "neutral");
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
