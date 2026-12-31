// Only native admission creates outcomes. A programme is a fact of adoption,
// never an instruction to spend money, change a party or exercise another power.
import { isPublicPoliticalEvidence } from "./politicalVisibility.js";
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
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

function publicEvent(event) {
  return isPublicPoliticalEvidence(event) && isCanonicalGameDate(event.date) && !event.historyEvidenceExcluded &&
    (event.audience == null || (Array.isArray(event.audience) && !event.audience.length)) &&
    (event.visibility == null || event.visibility === "public") && event.public !== false &&
    !event.hidden && !event.private && !event.secret && !event.classified &&
    !event.draft && event.accepted !== false && !["proposed", "draft", "rejected"].includes(event.status);
}

function civilMandate(event, polityKey, actionId) {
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

// The excerpt identifies the object of the decision. It does not infer a
// mandate from the player's language or try to match the event's prose.
function orderMatches(action, polityKey, result, game) {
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
  if (!publicEvent(event) || event.date !== date || !civilMandate(event, polityKey, actionId))
    return pending("unverified-mandate");
  const actors = world?.politicalActors?.byPolity;
  if (!actors || !Object.hasOwn(actors, polityKey) || !plain(actors[polityKey]) ||
      isDissolvedPolity(world, polityKey)) return pending("inactive-polity");
  const orders = list(actions).filter(row => row?.id === actionId);
  if (orders.length !== 1 || !orderMatches(orders[0], polityKey, proposal, game))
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
    validDecisionRow(row) && civilMandate(event, row.polityKey, row.actionId) &&
    orderMatches(action, row.polityKey, row.result, game);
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
  if (!plain(row) || !isPublicPoliticalEvidence(row) || !isPublicPoliticalEvidence(row.result ?? {}) ||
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
  if (previous && (progress[row.status] <= progress[previous.status] ||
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
          (!row.eventId || !civilMandate(event, row.polityKey, row.actionId))) continue;
      // A refused proposal cannot put somebody else's uncited order on hold.
      if (row.kind === "decision" && row.actionId && !list(event.impacts?.actionIds).includes(row.actionId)) continue;
      records ??= new Map(list(world?.politicalRecords).map(item => [item.id, item]));
      recordOutcome(records, { ...row, eventId: event.id });
    }
  }
  return records ? { ...world, politicalRecords: [...records.values()] } : world;
}
