/*! erafield - public news from independent, retained event evidence. AGPL-3.0-or-later. */
import { isPublicPoliticalEvidence } from "../../runtime/politicalConsequences.js";
import { publicDatedEvent, readEventPressureRows } from "../../runtime/politicalEventPressure.js";
import { DEFAULT_STAT_INDEX_ROWS } from "../../runtime/statIndexDefinitions.js";
import { uiString } from "../../runtime/translator.js";

const list = value => Array.isArray(value) ? value : [];

// A refusal reason can contain provider input. Never present it verbatim.
// Only read native records bound to this public article, including after
// curation changes the event id. Scripted and election copy has its own owner.
function refusals(event) {
  if (!event?.politicalOutcomeIncomplete || event.scriptedBeat || !event.id ||
      !publicDatedEvent(event) || !isPublicPoliticalEvidence(event)) return [];
  return list(event.politicalOutcomes).filter(row => row?.kind === "legacy" &&
    row.status === "pending" && row.eventId === event.id && row.date === event.date &&
    isPublicPoliticalEvidence(row) && isPublicPoliticalEvidence(row.result));
}

export function politicalFailureNotice(event) {
  const failed = refusals(event);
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
  const failed = refusals(event);
  if (!failed.length || failed.length !== event.politicalOutcomes.length || event.orderClaimEvidence) return null;
  const polity = failed[0].polityKey;
  if (!polity || !list(event.concerns).includes(polity) || failed.some(row =>
    row.polityKey !== polity || (row.result.op !== "set-strategy" && row.reason !== "strategy"))) return null;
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
