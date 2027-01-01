// Only native admission creates outcomes. A programme is a fact of adoption,
// never an instruction to spend money, change a party or exercise another power.
import { readCompositionValue } from "../../server/statComposition.js";
import { isPublicPoliticalEvidence } from "./politicalVisibility.js";
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { STAT_INDEX_KEY_PATTERN, validNativeReading } from "./statIndexDefinitions.js";
import { eventAgencyStructureReason } from "./eventAgency.js";
import { isDissolvedPolity } from "./ownerNames.js";

const kinds = new Set(["decision", "election", "government", "leadership", "constitution",
  "succession", "coalition", "support", "party-policy", "reaction", "party", "campaign", "formation", "confidence", "legacy", "malformed"]);
const decisionFields = ["actionId", "decisionType", "name", "scope", "disposition"];
const proposalFields = [...decisionFields, "kind", "polityKey"];
const reactions = new Set(["set-party-support", "set-strategy", "update-party", "update-power-bloc"]);
const list = value => Array.isArray(value) ? value : [];
const plain = value => value !== null && typeof value === "object" &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const token = (value, limit = 240) => typeof value === "string" && value.length > 0 &&
  value.length <= limit && value.trim() === value && ![...value].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
const decisionId = (polityKey, actionId) => "decision:" + JSON.stringify([polityKey, actionId]);

function civilDecision(value) {
  return token(value?.actionId) && ["programme", "policy"].includes(value?.decisionType) &&
    value.scope === "national" && value.disposition === "enacted" &&
    token(value.name, 160) && value.name.length >= 2 && /[\p{L}\p{N}]/u.test(value.name);
}

function publicRecord(value) {
  return isPublicPoliticalEvidence(value) && !value.stale &&
    (value.visibleTo == null || Array.isArray(value.visibleTo) && value.visibleTo.length === 0) &&
    !["proposed","draft","rejected"].includes(String(value.status || "").trim().toLowerCase());
}

function publicEvent(event) {
  return publicRecord(event) && isCanonicalGameDate(event.date) && !event.historyEvidenceExcluded &&
    (event.audience == null || (Array.isArray(event.audience) && !event.audience.length)) &&
    (event.visibility == null || event.visibility === "public") && event.public !== false &&
    !event.hidden && !event.private && !event.secret && !event.classified &&
    !event.draft && event.accepted !== false && !["proposed", "draft", "rejected"].includes(event.status);
}

export function civilMandate(event, polityKey, actionId) {
  const { agency, impacts } = event;
  if (event.scriptedBeat || eventAgencyStructureReason(agency) ||
      agency?.principalKind !== "polity" || agency.principal !== polityKey ||
      agency.sovereignPolity !== polityKey || agency.authority !== "player-order" ||
      agency.authorityRef !== actionId || !list(impacts?.actionIds).includes(actionId)) return false;
  if (list(agency.sovereignActors).some(actor => actor.polity !== polityKey ||
      actor.authority !== "player-order" || actor.authorityRef !== actionId)) return false;
  if (["unitOps", "strikes", "spyOps", "polityChanges", "institutionLifecycleOps", "regionClaims",
    "regionControlOps", "regionTransfers", "groupOps"].some(key => impacts[key]?.length)) return false;
  return list(impacts.politicalActorOps).every(op => reactions.has(op?.op));
}

// A local economic reading may accompany a programme. It neither grants
// authority nor enacts the programme. Apply exactly the same order check to
// the decision in isolation at admission and again after event curation.
// Do not use this exception for contact attempts or for any other effect.
const economicReadings = new Set(["gdp","gdpGrowth","inflation","budgetBalance","publicDebt","unemployment"]);
function localReading(change, polityKey, reportOnly) {
  if (!plain(change) || change.code !== polityKey || change.operation !== "update" ||
      !plain(change.stats) || !Object.keys(change.stats).length) return false;
  // Accept the empty defaults added by normalizePolityChange. Even an
  // empty tags array is an instruction to clear that country's tags.
  if (!Object.entries(change).every(([key,value]) => {
    if (["code","operation","stats"].includes(key)) return true;
    if (key === "aliases") return Array.isArray(value) && !value.length;
    if (["reputation","intelligence","tags"].includes(key)) return value === null;
    return ["name","color","note"].includes(key) && value === "";
  })) return false;
  return Object.entries(change.stats).every(([key,value]) => {
    if (key === "stability") return Number.isFinite(value) && value >= 0 && value <= 100;
    if (!plain(value) || !Object.keys(value).length) return false;
    if (key === "indices" || key === "customStats")
      return Object.entries(value).every(([id,n]) => STAT_INDEX_KEY_PATTERN.test(id) &&
        !["constructor","prototype"].includes(id) && (Number.isFinite(n)
          ? key !== "indices" || n >= 0 && n <= 100
          : reportOnly && key === "customStats" && Boolean(readCompositionValue(n))));
    return (key === "backend" || key === "economy") &&
      Object.entries(value).every(([id,n]) => economicReadings.has(id) && validNativeReading(id,n));
  });
}

export function decisionMandate(event, polityKey, actionId) {
  return checkMandate(event,polityKey,actionId,false);
}

// The player can receive a report with a valid composition statistic.
// This is never sufficient authority to record adoption of a policy.
export function reportedDecisionMandate(event, polityKey, actionId) {
  return checkMandate(event,polityKey,actionId,true);
}

function checkMandate(event, polityKey, actionId, reportOnly) {
  const {impacts} = event;
  if (!plain(impacts) || !publicRecord(impacts) || event.trigger || event.scriptedEventId ||
      event.outcomes?.length || event.scriptedBeat || event.politicalScriptId) return false;
  if (impacts.polityChanges == null) return civilMandate(event,polityKey,actionId);
  if (!Array.isArray(impacts.polityChanges)) return false;
  if (!impacts.polityChanges.length) return civilMandate(event,polityKey,actionId);
  if (event.source && event.source !== "ai") return false;
  if (!Object.entries(impacts).every(([key,value]) => {
    if (key === "actionIds" || key === "polityChanges") return true;
    if (!Array.isArray(value)) return false;
    if (!value.length) return true;
    return (key === "politicalPressureSignals" || key === "politicalActorOps") &&
      value.every(row => publicRecord(row) && row.polityKey === polityKey);
  })) return false;
  return event.kind === "player" && event.playerRelated === true && impacts.polityChanges.length === 1 &&
    localReading(impacts.polityChanges[0],polityKey,reportOnly) &&
    list(impacts.actionIds).length === 1 && list(event.concerns).length === 1 && event.concerns[0] === polityKey &&
    civilMandate({...event,impacts:{...impacts,polityChanges:[]}},polityKey,actionId);
}

// A request to approach another actor may be answered without binding them.
// Even a literal copy of such an order cannot certify an adopted programme.
const opening = /^(?:please[ ,]+)?(?:open|begin|start|initiate|launch|enter into|resume|request|seek) (?:(?:formal|informal|preliminary|exploratory|direct|initial|bilateral|coalition) )*(?:talks|negotiations|consultations|discussions|a dialogue|a meeting) (?:with|on|about|over|regarding|between)\s+/iu;
const translatedOpening = [
  /^(?:sākt|sāc|uzsākt|uzsāc|atsākt) (?:sarunas|konsultācijas) ar /iu,
  /^(?:начать|начни|открыть|возобновить) (?:переговоры|консультации) с /iu,
  /^(?:ouvrir|engager|entamer) (?:des |les )?(?:négociations|discussions|consultations) avec /iu,
  /^(?:abrir|iniciar) (?:negociaciones|consultas|conversaciones) con /iu,
  /^(?:rozpocząć|rozpocznij) (?:negocjacje|rozmowy|konsultacje) z /iu,
];
export function approachPrefix(command) {
  return opening.exec(command) || translatedOpening.find(form => form.test(command))?.exec(command);
}

// A compatibility check for legacy free-text orders. Never grant a new
// power from an AI headline. Unrecognised instructions remain pending.
function directPolicy(action,name) {
  const raw = action?.rawInput ?? action?.text;
  if (typeof raw !== "string" || !token(name,160)) return false;
  const command = raw.trim().normalize("NFC").replace(/[.!]$/u,"");
  const subject = name.normalize("NFC");
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*(?: [\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*){0,7}$/u.test(subject) ||
      /(?:^| )(?:if|unless|after|when|pending|without|provided|once|and|or|not|never|subject to|bill|draft|proposal|ja|если|si|jeśli|wenn)(?: |$)/iu.test(subject)) return false;
  const direct = /^(?:adopt|enact|implement|launch|institute|establish|approve|adopter|adoptar|einführen|wprowadzić|ieviest|izveidot|ввести|запровадити) (.+)$/iu.exec(command);
  return Boolean(direct && [subject,"a "+subject,"an "+subject,"the "+subject].includes(direct[1]));
}

function orderMatches(action, polityKey, result, game, event) {
  const request = action?.rawInput ?? action?.text;
  if (typeof request === "string" && approachPrefix(request.trim().normalize("NFC"))) return false;
  // Mixed reports need an explicit, single-step mandate. A question, a
  // condition, an excerpt from a longer order or a copied command is not
  // a policy name. Only a separate, bounded subject can go in the record.
  if (event.impacts?.polityChanges?.length && !directPolicy(action,result.name)) return false;
  return action?.status === "planned" && action.id === result.actionId &&
    (!action.kind || action.kind === "action") && !action.unitRevert &&
    (action.ownerCode || game?.country) === polityKey &&
    [action.text, action.title].some(text => typeof text === "string" && text.includes(result.name));
}

export function resolveGovernmentDecision(world, proposal, { date, event, actions, game } = {}) {
  const { actionId, polityKey } = proposal ?? {};
  const id = token(actionId) && token(polityKey) ? decisionId(polityKey, actionId) : "";
  const pending = reason => ({ id, status: "pending", reason, operations: [], result: {} });
  if (!id || !plain(proposal) || proposal.kind !== "decision" ||
      Object.keys(proposal).some(key => !proposalFields.includes(key)) || !civilDecision(proposal))
    return pending("invalid-decision");
  if (!publicEvent(event) || event.date !== date || !decisionMandate(event, polityKey, actionId))
    return pending("unverified-mandate");
  const actors = world?.politicalActors?.byPolity;
  if (!actors || !Object.hasOwn(actors, polityKey) || !plain(actors[polityKey]) ||
      isDissolvedPolity(world, polityKey)) return pending("inactive-polity");
  const orders = list(actions).filter(row => row?.id === actionId);
  if (orders.length !== 1 || !orderMatches(orders[0], polityKey, proposal, game, event))
    return pending("unverified-order");
  const prior = list(world.politicalRecords).find(row => row?.id === id && row.status === "confirmed");
  if (prior) return pending("decision-already-recorded");
  const result = Object.fromEntries(decisionFields.map(key => [key, proposal[key]]));
  return { id, status: "confirmed", reason: "", operations: [], result };
}

// Called again after event curation and assignment of permanent event IDs.
// A citation added after admission, even on the same event, gets no authority.
export function decisionEvidenceMatches(event, row, action, game) {
  return row?.kind === "decision" && row.status === "confirmed" && token(row.polityKey) &&
    token(row.eventId) && row.eventId === event?.id && row.date === event.date && publicEvent(event) &&
    validDecisionRow(row) && decisionMandate(event, row.polityKey, row.actionId) &&
    orderMatches(action, row.polityKey, row.result, game, event);
}

function validDecisionRow(row) {
  return civilDecision(row.result) && row.actionId === row.result.actionId &&
    Object.keys(row.result).every(key => decisionFields.includes(key)) &&
    row.id === decisionId(row.polityKey, row.actionId);
}

// Results are bounded snapshots, never executable operations. Reject a damaged
// snapshot as a whole; truncating a chamber or rounding shares invents facts.
function copyResult(value) {
  let remaining = 16384;
  function copy(node, depth) {
    if (--remaining < 0 || depth > 8) throw new RangeError();
    if (node === null || typeof node === "boolean" || Number.isFinite(node)) return node;
    if (typeof node === "string" && node.length <= 1024) return node;
    if (Array.isArray(node) && node.length <= 1024) return node.map(child => copy(child, depth + 1));
    if (!plain(node) || Object.keys(node).length > 1024) throw new TypeError();
    const result = {};
    for (const [key, child] of Object.entries(node)) {
      if (!token(key) || ["__proto__", "constructor", "prototype"].includes(key)) throw new TypeError();
      result[key] = copy(child, depth + 1);
    }
    return result;
  }
  try {
    const result = copy(value, 0);
    return JSON.stringify(result).length <= 262144 ? result : null;
  } catch {
    return null;
  }
}

function normalizeOutcome(row) {
  if (!plain(row) || !publicRecord(row) || !publicRecord(row.result ?? {}) ||
      !token(row.id, 1024) || !kinds.has(row.kind) ||
      !token(row.polityKey) || !token(row.date, 32) || !isCanonicalGameDate(row.date) ||
      !["pending", "partial", "confirmed"].includes(row.status)) return null;
  const { id, kind, polityKey, date, status, actionId, eventId } = row;
  if ((actionId && !token(actionId)) || (eventId && !token(eventId))) return null;
  if (kind === "decision" && status === "confirmed" && !validDecisionRow(row)) return null;
  const result = copyResult(row.result ?? {});
  if (!result) return null;
  const reason = typeof row.reason === "string" ? row.reason.slice(0, 360) : "";
  return { id, kind, polityKey, date, status, reason, result,
    ...(actionId ? { actionId } : {}), ...(eventId ? { eventId } : {}) };
}

const progress = { pending: 0, partial: 1, confirmed: 2 };
function recordOutcome(records, row) {
  const previous = records.get(row.id);
  // A later retained response can close an older pending order without
  // upgrading the underlying political evidence or replaying effects.
  const closed = previous?.status === "pending" && row.status === "pending" &&
    row.kind === "decision" && row.actionId && row.actionId === previous.actionId &&
    row.id === decisionId(row.polityKey,row.actionId) && row.eventId &&
    row.result.orderOutcome === "unverified" && previous.result?.orderOutcome !== "unverified";
  if (previous && ((!closed && progress[row.status] <= progress[previous.status]) ||
      previous.kind !== row.kind || previous.polityKey !== row.polityKey ||
      (previous.actionId && previous.actionId !== row.actionId) ||
      compareGameDates(row.date, previous.date) < 0)) return;
  records.set(row.id, row);
}

export function normalizePoliticalOutcomes(value) {
  const records = new Map();
  for (const source of list(value)) {
    const row = normalizeOutcome(source);
    if (row) recordOutcome(records, row);
  }
  return [...records.values()];
}

export const normalizePoliticalRecords = normalizePoliticalOutcomes;

// Confirm only the same outstanding obligation. Never replay effects from a
// ledger row, overwrite earlier proof, or infer the current government from it.
export function applyPoliticalRecords(world, events) {
  // The world was normalized at load. Preserve prior immutable snapshots instead
  // of copying every old vote count once per proposal in the current turn.
  let records;
  for (const event of list(events)) {
    if (!publicEvent(event) || !token(event.id)) continue;
    for (const row of normalizePoliticalOutcomes(event.politicalOutcomes)) {
      if (row.date !== event.date || (row.eventId && row.eventId !== event.id)) continue;
      if (row.kind === "decision" && row.status === "confirmed" &&
          (!row.eventId || !decisionMandate(event, row.polityKey, row.actionId))) continue;
      // A refused proposal cannot put somebody else's uncited order on hold.
      if (row.kind === "decision" && row.actionId && !list(event.impacts?.actionIds).includes(row.actionId)) continue;
      records ??= new Map(list(world?.politicalRecords).map(item => [item.id, item]));
      recordOutcome(records, { ...row, eventId: event.id });
    }
  }
  return records ? { ...world, politicalRecords: [...records.values()] } : world;
}
