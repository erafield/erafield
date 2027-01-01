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
  const adoption = ["programme", "policy"].includes(value?.decisionType) && value.disposition === "enacted";
  const preparation = ["bill", "policy", "programme"].includes(value?.decisionType) &&
    ["drafted", "submitted"].includes(value.disposition);
  return token(value?.actionId) && (adoption || preparation) && value.scope === "national" &&
    token(value.name, 160) && value.name.length >= 2 && /[\p{L}\p{N}]/u.test(value.name);
}

function publicEvent(event) {
  return isPublicPoliticalEvidence(event) && isCanonicalGameDate(event.date) && !event.historyEvidenceExcluded &&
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

// An order limits which separately reported act can satisfy it. A reference
// to a bill never supplies a vote or enactment. An unclear order stays open.
// Use the original player words; an advisor's title cannot change the stage.
function addressesStage(action, result) {
  const raw = action.rawInput ?? action.text;
  if (typeof raw !== "string") return false;
  // A separate prohibition on spending or enactment is compatible with
  // filing a bill. It cannot grant an enactment or negate a stop condition.
  const source = raw.trim().normalize("NFC");
  const words = result.decisionType==="bill" && ["drafted","submitted"].includes(result.disposition) ?
    source.replace(/([.!;]\s+)do not (?:spend|enact|pass|appropriate|implement)(?: or (?:spend|enact|pass|appropriate|implement))?(?: anything| it)?(?: yet)?[.!]?$/iu,"$1").trim() : source;
  const name = result.name.normalize("NFC");
  if (/^(?:(?:the|a) )?(?:bill|proposal|policy|programme|draft|law)$/iu.test(name)) return false;
  const includesSubject = target => {
    const wordsOf = s => " " + (s.match(/[\p{L}\p{N}\p{M}]+/gu) || []).join(" ") + " ";
    return wordsOf(target.toLowerCase()).includes(wordsOf(name.toLowerCase()));
  };
  // Only an explicit direction in the primary clause can authorize the act.
  if (/\?|(?:^|[^\p{L}])(?:unless|if|pending|after approval|subject to|provided that|conditional on|do not|never|veto|si|sauf|sous réserve|falls|sofern|wenn|jeśli|jeżeli|ja|vienīgi|если|якщо|se aprovado)(?:$|[^\p{L}])/iu.test(words)) return false;
  const clause = words.split(/[,;.!?\r\n]/u,1)[0].trim();
  if (/\b(?:not|never|unless|if|without|whether|except|reject|oppose|cancel|delay|consider|study|discuss|investigate|withdraw)\b/iu.test(clause))
    return false;
  const staged = [
    ["drafted",/^(?:prepare a draft of|draft|rédiger|rédigez|redactar|entwerfen|opracować|sagatavot projektu|разработать проект|підготувати проєкт) (.+)$/iu],
    ["submitted",/^(?:soumettre|déposer|présenter|presentar|einreichen|przedłożyć|iesniegt|внести|подать) (.+)$/iu],
    ["enacted",/^(?:adopter|mettre en place|adoptar|establecer|einführen|beschließen|wprowadzić|ieviest|izveidot|создать|ввести|запровадити|створити) (.+)$/iu],
  ];
  for (const [stage,pattern] of staged) {
    const match=clause.match(pattern);
    if (!match) continue;
    if (stage==="enacted" && /(?:^|[^\p{L}])(?:loi|ley|gesetz|ustaw\p{L}*|likum\p{L}*|закон\p{L}*|прое?кт\p{L}*|проєкт\p{L}*)(?:$|[^\p{L}])/iu.test(clause)) return false;
    return result.disposition===stage && includesSubject(match[1]);
  }
  const prepare = clause.match(/^(?:(?:direct|instruct|order) [^,;.!?]{1,140}? to )?(draft|submit|table|introduce|present) (.+)$/iu);
  if (prepare) {
    const stage = prepare[1].toLowerCase() === "draft" ? "drafted" : "submitted";
    return result.disposition === stage && includesSubject(prepare[2]);
  }
  if (result.disposition !== "enacted" || /\b(?:draft|bill|statute|law|legislation|proposal|propose|submit|submission|debate|consultation)\b/iu.test(clause))
    return false;
  const direct = clause.match(/^(?:adopt|enact|establish|create|implement|launch|institute|approve) (.+)$/iu);
  // Legacy direct callers may supply a separate label without rawInput.
  // Normalized queued orders always have rawInput; a title cannot override it.
  if (direct) return includesSubject(direct[1]) || (!Object.hasOwn(action,"rawInput") && action.title === result.name);
  return ["を創設","を設立","を制定","を導入"].some(ending=>clause === name + ending);
}

// A model may reorder the nouns in a descriptive bill title. Never use
// that title as the adopted text. Reconstruct the subject from the player's
// own first clause and recheck it at settlement and after curation.
function filedSubject(action,proposal) {
  if (proposal.decisionType!=="bill" || !["submitted","drafted"].includes(proposal.disposition) ||
      typeof action.rawInput!=="string" || addressesStage(action,proposal)) return;
  const clause=action.rawInput.normalize("NFC").trim().split(/[,;.!?\r\n]/u,1)[0].trim();
  const match=clause.match(/^(?:draft|submit|table|introduce|present) ((?:a |the )?bill (?:to|for|on|concerning) .+)$/iu);
  if (!match || !token(match[1],160) || !/\bbill$/iu.test(proposal.name)) return;
  const words=s=>s.toLowerCase().normalize("NFC").match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  const labels=words(proposal.name),source=words(match[1]);
  if (new Set(labels.filter(word=>word.length>2 && word!=="bill")).size<2 ||
      labels.some(word=>!source.includes(word))) return;
  return match[1];
}

function orderMatches(action, polityKey, result, game) {
  return action?.status === "planned" && action.id === result.actionId &&
    (!action.kind || action.kind === "action") && !action.unitRevert &&
    (action.ownerCode || game?.country) === polityKey &&
    addressesStage(action, result);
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
  if (orders.length!==1) return pending("unverified-order");
  const subject=filedSubject(orders[0],proposal);
  if (subject) proposal={...proposal,name:subject};
  if (!orderMatches(orders[0], polityKey, proposal, game)) return pending("unverified-order");
  const prior = list(world.politicalRecords).find(row => row?.status === "confirmed" &&
    (row.id === id || (row.kind === "decision" && row.polityKey === polityKey && row.actionId === actionId)));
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
    (!row.recordedPolityKey || token(row.recordedPolityKey)) &&
    row.id === decisionId(row.recordedPolityKey || row.polityKey, row.actionId);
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
    ...(kind==="decision" && token(row.recordedPolityKey) ? {recordedPolityKey:row.recordedPolityKey} : {}),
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
      if (row.kind === "formation" && row.status === "confirmed" && row.actionId &&
          (!row.eventId || !civilMandate(event, row.polityKey, row.actionId))) continue;
      // A refused proposal cannot put somebody else's uncited order on hold.
      if (row.kind === "decision" && row.actionId && !list(event.impacts?.actionIds).includes(row.actionId)) continue;
      records ??= new Map(list(world?.politicalRecords).map(item => [item.id, item]));
      recordOutcome(records, { ...row, eventId: event.id });
    }
  }
  return records ? { ...world, politicalRecords: [...records.values()] } : world;
}
