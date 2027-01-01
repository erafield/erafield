/*! Open Historia — Player focus: how much of a jump belongs to the player © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run the tests: node --test src/Game/AI/playerFocus.test.js
//
// A player chooses how much of each jump is about their own country: World
// first, Balanced, Focused or Spotlight. Each level is a minimum share of Player
// events, the mirror of the world share a scenario author sets for World events
// (worldDirection.js). When the two ask for more than the whole jump, the
// player's focus wins and the world keeps what is left (docs/adr/0003).
//
// The minimum only counts what the player actually has going on. A quiet
// stretch lowers it rather than inventing Player events, and the World fills
// the jump up to its usual event count, never beyond it.
//
// Rules on plain data, tested under bare node. gameplay.js gathers the data.
import { civilMandate, reportedDecisionMandate, decisionEvidenceMatches, approachPrefix } from "../../runtime/politicalDecisionRecords.js";
import { isDissolvedPolity } from "../../runtime/ownerNames.js";
import { validateEventPressure } from "../../runtime/politicalEventPressure.js";
import { readPoliticalNarrative } from "../../runtime/politicalNarrative.js";
import { canonicalTurnEventRound, duplicateEventIds } from "../../runtime/eventIdentity.js";
import { compareGameDates, isCanonicalGameDate } from "../../runtime/gameDates.js";
import { humanCountriesOf } from "../../runtime/humanPolities.js";

const asText = (value) => String(value ?? "").trim();

export const PLAYER_FOCUS_LEVELS = Object.freeze([
  Object.freeze({ key: "world-first", label: "World first", share: 25, contextShare: 1 }),
  Object.freeze({ key: "balanced", label: "Balanced", share: 40, contextShare: 1 }),
  Object.freeze({ key: "focused", label: "Focused", share: 60, contextShare: 0.6 }),
  Object.freeze({ key: "spotlight", label: "Spotlight", share: 75, contextShare: 0.4 }),
]);

export const PLAYER_FOCUS_DEFAULT = "balanced";

const levelOf = (focus) => PLAYER_FOCUS_LEVELS.find((level) => level.key === normalizePlayerFocus(focus));

export const normalizePlayerFocus = (value) => {
  const key = asText(value).toLowerCase().replace(/[\s_]+/g, "-");
  return PLAYER_FOCUS_LEVELS.some((level) => level.key === key) ? key : PLAYER_FOCUS_DEFAULT;
};

// --- Player events ---
//
// Anything involving the player's polity: what it does, what is done to it or
// said about it, and what happens inside its territory, so riots in Lahore are
// the British Empire's even when the event never names it. The simulator says
// which by marking the event playerRelated (the directive below tells it to),
// and the mark is all that is counted. The player's names and the names of the
// places it holds used to be looked for in the event's words too: a game told
// in Chinese has no spaces to find a name between, a name in another case or
// language ("Россия", "России") was another word, and "Georgia" the US state
// read as the country. The same period counted differently in every language.
export const isPlayerEvent = (event) => event?.playerRelated === true;

// A name or a title, case, accents and spacing aside, for the exact comparisons
// below (whose Project, whose war, which order was given already); never for
// finding a name in prose.
const fold = (value) => ` ${asText(value).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()} `;

// --- What the player has going on ---
//
// Everything a jump could write a Player event about, for its window:
//   order       a queued order                         — must be answered
//   milestone   a checkpoint of one of the player's Projects the engine
//               reaches in the window (projectEngine.js, the period's
//               forecast) — must be told
//   target      one of the player's Projects the engine completes, sets up or
//               stalls in the window — must be told
//   storyline   an unresolved Storyline the player is part of
//   war         a war the player is in
//   relation    a relation with the player that moved recently
//   chat        a thread with the player carrying recent diplomatic memory
//   consequence one of the player's own recent events, so it can be followed through
// `required` marks what the jump must give an outcome; the rest is what the
// player's share may be drawn from. Only the player's own Board entries count.
const RECENT_DAYS = 60;
const CHAT_MEMORY_DAYS = 90;
const MAX_CONSEQUENCES = 3;
// What the engine decided for a Project this period that the jump must tell.
const TOLD_OUTCOMES = new Set(["milestone", "complete", "established", "stall"]);

const asArray = (value) => (Array.isArray(value) ? value : []);
const nameKey = (value) => fold(value).trim();

// A date as a count of days: proleptic Gregorian, negative years included.
export const dayNumber = (iso) => {
  const match = /^(-?)(\d{1,4})-(\d{2})-(\d{2})/.exec(asText(iso));
  if (!match) return null;
  const date = new Date(0);
  date.setUTCFullYear(Number(match[2]) * (match[1] ? -1 : 1), Number(match[3]) - 1, Number(match[4]));
  const value = Math.round(date.getTime() / 86400000);
  return Number.isFinite(value) ? value : null;
};

const isPlayersEntry = (project, playerKeys) => {
  const owner = nameKey(project?.ownerCode);
  return !owner || playerKeys.has(owner);
};

export const collectPlayerMaterial = ({
  playerNames = [],
  isPlayerEvent: playersEvent = isPlayerEvent,
  originDate = "",
  targetDate = "",
  actions = [],
  projects = [],
  // The period's outcomes, as the engine forecast them (projectEngine.js
  // tickProjects): what happens to the Projects is decided, and the jump tells it.
  projectOutcomes = [],
  storylines = [],
  wars = [],
  relations = [],
  chats = [],
  recentEvents = [],
} = {}) => {
  const playerKeys = new Set(asArray(playerNames).map(nameKey).filter(Boolean));
  const isPlayer = (name) => playerKeys.has(nameKey(name));
  const origin = dayNumber(originDate);
  const end = dayNumber(targetDate) ?? origin;
  const within = (iso, from, to) => {
    const day = dayNumber(iso);
    return day !== null && (from === null || day >= from) && (to === null || day <= to);
  };
  const recentFrom = origin === null ? null : origin - RECENT_DAYS;
  const items = [];

  for (const action of asArray(actions)) {
    if (asText(action?.status) !== "planned") continue;
    // In a shared game every order names the polity that gave it (ownerCode).
    const owner = asText(action.ownerCode);
    const label = asText(action.text || action.rawInput);
    items.push({ kind: "order", id: asText(action.id), label: owner ? `(${owner}) ${label}` : label, overdue: action.overdue === true, required: true });
  }

  for (const outcome of asArray(projectOutcomes)) {
    if (!TOLD_OUTCOMES.has(asText(outcome?.type))) continue;
    const project = asArray(projects).find((entry) => asText(entry?.name) === asText(outcome.project));
    if (!project || !isPlayersEntry(project, playerKeys)) continue;
    const name = asText(project.name);
    const date = asText(outcome.date);
    const label = outcome.type === "milestone"
      ? `${name}: reaches "${asText(outcome.milestone)}" on ${date}`
      : outcome.type === "complete" ? `${name}: completed on ${date}`
        : outcome.type === "established" ? `${name}: set up and running from ${date}`
          : `${name}: stalls for want of funds on ${date}`;
    items.push({
      kind: outcome.type === "milestone" ? "milestone" : "target",
      id: `${asText(project.id)}:${outcome.type}:${asText(outcome.milestone)}`,
      projectId: asText(project.id),
      projectName: name,
      label,
      date,
      required: true,
    });
  }

  for (const storyline of asArray(storylines)) {
    if (asText(storyline?.status) === "resolved" || !asArray(storyline?.participants).some(isPlayer)) continue;
    items.push({ kind: "storyline", id: asText(storyline.id), label: asText(storyline.title), required: false });
  }

  for (const war of asArray(wars)) {
    if (asText(war?.status) === "ended" || ![...asArray(war?.sideA), ...asArray(war?.sideB)].some(isPlayer)) continue;
    items.push({ kind: "war", id: asText(war.id), label: asText(war.title), required: false });
  }

  for (const relation of asArray(relations)) {
    const other = isPlayer(relation?.a) ? relation?.b : isPlayer(relation?.b) ? relation?.a : "";
    if (!asText(other) || !within(relation.lastUpdatedDate, recentFrom, end)) continue;
    items.push({ kind: "relation", id: asText(relation.id) || asText(other), label: `Relations with ${asText(other)}: ${asText(relation.status)}`, required: false });
  }

  const chatFrom = origin === null ? null : origin - CHAT_MEMORY_DAYS;
  for (const chat of asArray(chats)) {
    if (!asArray(chat?.countries).some((country) => isPlayer(typeof country === "string" ? country : country?.name ?? country?.code))) continue;
    const remembered = asArray(chat.messages).some((message) => asText(message?.memorySummary) && within(message.time, chatFrom, end));
    if (remembered) items.push({ kind: "chat", id: asText(chat.id), label: asText(chat.title), required: false });
  }

  const consequences = asArray(recentEvents)
    .filter((event) => within(event?.date, recentFrom, origin) && playersEvent(event))
    .slice(-MAX_CONSEQUENCES);
  for (const event of consequences) {
    items.push({ kind: "consequence", id: asText(event.id), label: asText(event.title), date: asText(event.date), required: false });
  }

  return items;
};

// The two minimums a jump is held to, in percent.
export const combinedShares = ({ focus, worldShare = 0 } = {}) => {
  const player = levelOf(focus).share;
  const world = Math.max(0, Math.min(Number(worldShare) || 0, 100 - player));
  return { player, world };
};

// Below this many events a share is not a meaningful thing to ask for — the
// same threshold the world share uses (worldDirection.js).
export const PLAYER_FOCUS_MIN_EVENTS = 3;

// null when the minimum is met or does not apply; otherwise what to tell the
// simulator at the top of its next turn. Never a reason to ask again.
export const playerFocusShortfall = (events, { focus, isPlayerEvent: playersEvent = isPlayerEvent, material = [], playerName = "" } = {}) => {
  const list = asArray(events);
  if (list.length < PLAYER_FOCUS_MIN_EVENTS) return null;
  const level = levelOf(focus);
  const needed = Math.min(Math.ceil((list.length * level.share) / 100), asArray(material).length);
  const have = list.filter((event) => playersEvent(event)).length;
  if (have >= needed) return null;
  const player = asText(playerName) || "the player's polity";
  return {
    needed,
    have,
    text: `${have} of your ${list.length} events ${have === 1 ? "was" : "were"} marked playerRelated; the player's focus (${level.label}) asks for at least ${needed} while ${player} has this much going on. `
      + `Give ${player}'s orders, Projects, wars, Storylines and recent events their consequences before reaching for distant news, and mark each such event playerRelated.`,
  };
};

// --- After the jump: orders ---
//
// A queued order is resolved only by an event that says so in its actionIds.
// One the jump left unanswered stays queued, marked overdue, and the next jump
// is told to answer it first. Resolving the whole queue whenever a jump ran is
// how orders used to disappear with nothing to show for them.
// A queued entry no event could ever cite is settled by the engine instead: a
// Deploy request, which the unit engine accepts, and a chat request, which is
// answered by the conversation opening. Only an ordinary order needs an event.
//
// Never match an order by an event's words. An event that shared most of an order's longer
// words used to be given its id (citeNarratedOrders, gone 2026-11-13): in
// English it closed whichever order shared the most words, the wrong one among
// orders about the same treaty or the same fleet, and in Chinese, Japanese or
// any inflected language it never matched at all. An order told without its id
// is carried over as overdue, and the next skip is told to answer it by id.
export const actionNeedsEvent = (action) => asText(action?.kind) !== "chat" && !action?.unitRevert;

// A government label without a government operation cannot undo a separately
// admitted player outcome. Recheck the retained event after sorting/curation.
// Authority identifies the acting polity. Only original, exact order IDs count.
const independentOrderIds = (event) => {
  const proof = event?.orderClaimEvidence;
  const agency = event?.agency;
  const ids = asArray(event?.impacts?.actionIds);
  const ops = asArray(event?.impacts?.politicalActorOps);
  if (!proof?.polityKey || agency?.authority !== "player-order" ||
      agency.sovereignPolity !== proof.polityKey || agency.principal !== proof.polityKey ||
      !agency.authorityRef || !ids.includes(agency.authorityRef) || !asArray(proof.actionIds).includes(agency.authorityRef) ||
      !ops.length || ops.some(op=>op?.op!=="set-strategy" || op.polityKey!==proof.polityKey) ||
      event.scriptedBeat) return new Set();
  return new Set(proof.actionIds);
};

// An invitation need not succeed to answer an order to open talks. Only the
// player's own imperative may limit an order to that narrow scope. Do not
// derive scope from an advisor title, a citation or the generated article.
// This conservative compatibility guard covers only explicit imperatives.
// An unrecognised or ambiguous request stays queued for a direct answer.
const shortName = /^(?:\p{L}+(?:[-'’]\p{L}+)* ){0,2}\p{L}+(?:[-'’]\p{L}+)*$/u;
function requestsApproach(action, typed = false) {
  const raw = action.rawInput ?? action.text;
  if (typeof raw !== "string" || raw.length > 600) return false;
  const command = raw.trim().normalize("NFC").replace(/[.!]$/u, "");
  const start = approachPrefix(command);
  if (!start) return false;
  if (/[;:.!?\r\n&/]|,(?! in exchange for )/iu.test(command)) return false;
  if (/(?:^|[^\p{L}])(?:if|unless|then|also|only|not|never|instead|except|after|provided|subject to|conditional on|once|pending|or|when|until|without|whether|before|while|ja|un|pēc|если|после|и|si|sauf|et|y|después|jeśli|oraz|i)(?!\p{L})/iu.test(command)) return false;
  // Only short names or noun phrases may fill the counterparty slot. A
  // condition or another clause can follow a perfectly good opening verb.
  // Retain a bargaining objective and a separate offer of terms, but never
  // turn them into evidence of an agreement.
  const tail = command.slice(start[0].length);
  const [recipients, topic] = tail.split(/ (?:for|about|over|on|regarding) (.+)/iu, 2);
  // For a separately declared consultation, also allow a formal name
  // with connecting articles. Ordinary prose has no such corroboration.
  const officialName = /^(?:the )?\p{Lu}\p{L}*(?: (?:of |de |the )?\p{Lu}\p{L}*){1,6}$/u;
  if (!recipients.split(/ and /iu).every(name => shortName.test(name) || typed && officialName.test(name))) return false;
  if (topic) {
    const terms = topic.split(typed ? /,? in exchange for /iu : /, in exchange for /iu);
    if (terms.length === 1) {
      if (!topic.split(/ and /iu).every(term => shortName.test(term))) return false;
    } else {
      // An explicit exchange may name several terms on either side.
      // Abstain on a long clause rather than guessing which verb governs it.
      if (terms.length !== 2 || !terms.every(side => side.split(/ (?:and|of|on|to) /iu)
        .every(part => /^(?:(?:a|an|the) )?(?:\p{L}+ ){0,3}\p{L}+$/iu.test(part)))) return false;
    }
  }
  // Permit lists of nominal objects. Ambiguous coordination could be another
  // instruction ("and sign ..."), so leave it open rather than guessing verbs.
  const parts = command.split(/\s+and\s+/iu);
  return parts.slice(1).every(part => /^(?:the|a|an|their|our|\p{L}+(?:cy|tion|ity|ism|ness|ics))\s+\p{L}/iu.test(part));
}

// The attributed account can veto a mismatch, never confer credit. A harvest
// report may carry economic pressure too. It is not a report of contact.
const passiveOpening = /^(?:talks|negotiations|consultations|discussions) (?:began|begin|opened|started|resumed)\b/iu;
const contactReports = [
  /\b(?:opens?|opened|begins?|began|starts?|started|initiates?|initiated|resumes?|resumed) (?:[\p{L}-]+ ){0,4}(?:talks|negotiations|consultations|discussions|dialogue|meeting)\b/iu,
  passiveOpening,
  /\b(?:declines?|declined|refuses?|refused|rejects?|rejected|sends?|sent) (?:an? |the )?(?:invitation|approach|overture)\b/iu,
];
const translatedReports = [
  /(?:^|[^\p{L}])(?:uzsāk|uzsāka|sāk|sāka|atsāk|atsāka) (?:sarunas|konsultācijas)/iu,
  /(?:^|[^\p{L}])(?:начал[аи]?|открыл[аи]?|возобновил[аи]?) (?:переговоры|консультации)/iu,
  /\b(?:ouvre|engage|entame) (?:des |les )?(?:négociations|discussions|consultations)/iu,
  /\b(?:abre|inicia) (?:negociaciones|consultas|conversaciones)/iu,
  /\brozpoczyna (?:negocjacje|rozmowy|konsultacje)/iu,
];
const deniesAttempt = [
  /\b(?:no|not|never|\w+n['’]t|cancelled|canceled|postponed|delayed)\b/iu,
  /\b(?:will|would|may|might|should|could|refuses? to|failed to|unable to|yet to|plans? to|expected to|rumou?red to|prepares? to) (?:\w+ ){0,2}(?:beg[aiu]n|open|start|contact|approach|meet|hold|initiate|send|invite|(?:take|took) place|(?:go|went) ahead)/iu,
  /(?:^|[^\p{L}])(?:nenotika|nesākās|nav|не|pas|jamais|no se|nie)(?!\p{L})/iu,
];
// A headline saying that someone claims talks began, or describing what
// would happen if talks began, is not a report of present contact. Match
// a direct subject and predicate, rather than a phrase anywhere in it.
const directSubject = /^(?:(?:[Tt]he )?\p{L}+|\p{Lu}\p{L}*(?: \p{Lu}\p{L}*){1,2})$/u;
function directReport(title) {
  for (const form of [...contactReports, ...translatedReports]) {
    const match = form.exec(title);
    if (!match) continue;
    const subject = title.slice(0, match.index).trim();
    const suffix = title.slice(match.index + match[0].length).trim();
    if (form !== passiveOpening && !directSubject.test(subject) &&
        !/^\p{Lu}\p{L}* and \p{Lu}\p{L}*$/u.test(subject)) continue;
    if (!suffix || (translatedReports.includes(form) && shortName.test(suffix))) return true;
    const topic = /^(?:with|on|about|over|regarding|between) (?:the )?(.+)$/iu.exec(suffix);
    if (topic && shortName.test(topic[1])) return true;
  }
  return false;
}

function concernsContact(account) {
  const denies = line => deniesAttempt.some(form => form.test(line));
  if (denies(account.title) || account.title.includes("?")) return false;
  if (!directReport(account.title)) return false;
  // A failure to reach agreement is compatible with opening talks. For
  // any other negation, withhold credit even if a different sentence
  // looks affirmative. Do not stop at the first positive sentence.
  let corroborated = false;
  for (const sentence of account.description.split(/[.!?\n]+/u)) {
    const line = sentence.trim();
    if (/^(?:\p{L}+ ){1,3}have not reached (?:an )?agreement$/iu.test(line)) {
      corroborated = true;
      continue;
    }
    if (/^no agreement has been signed$/iu.test(line)) continue;
    if (denies(line)) return false;
    const approach = /^(.+?) approach(?:ed|es) (.+)$/iu.exec(line);
    if (directReport(line) || (approach && directSubject.test(approach[1]) && shortName.test(approach[2])))
      corroborated = true;
  }
  return corroborated;
}

// A refusal of the terms is compatible with confirmed contact. For an
// independently recorded response, check the headline, lead and any later
// denial of contact. The ordinary article-only fallback stays stricter.
function contradictsContact(event) {
  const veto = line => deniesAttempt.some(form => form.test(line));
  const [lead,...rest] = asText(event.description).split(/[.!?\n]+/u);
  if (!lead || veto(event.title) || veto(lead)) return true;
  return rest.some(line => veto(line) &&
    /\b(?:invitation|approach\w*|talks|negotiations|meeting|contact\w*|consultations|dialogue|invite\w*|met|sent|beg[aiu]n|took place)\b/iu.test(line));
}

// An explicit consultation and a matching domestic reaction can describe
// contact even when a provider puts that act in the policy field. Neither
// the report nor this interpretation can pass legislation or bind anyone.
export function reportedConsultation(event, proposal, actions, world) {
  const {actionId,polityKey} = proposal;
  if (proposal.kind !== "decision" || !["consultation","programme","policy"].includes(proposal.decisionType) ||
      proposal.scope !== "national" || proposal.disposition !== "enacted" ||
      !asText(proposal.name) || typeof proposal.name !== "string" || proposal.name.length > 160 ||
      !actionId || !polityKey || Object.keys(proposal).length !== 7 ||
      event.kind !== "player" || !event.playerRelated || event.source && event.source !== "ai" ||
      event.stale || event.trigger || event.outcomes?.length || event.scriptedBeat || event.scriptedEventId ||
      event.politicalScriptId || event.publicStatement || event.politicalOutcomeIncomplete ||
      event.agency?.sovereignActors?.length !== 1 || !civilMandate(event,polityKey,actionId) ||
      asArray(event.concerns).length !== 1 || event.concerns[0] !== polityKey ||
      asArray(event.impacts.actionIds).length !== 1 || Object.entries(event.impacts).some(([key,value]) =>
        !["actionIds","politicalPressureSignals"].includes(key) && (!Array.isArray(value) || value.length))) return false;
  const [action,...extra] = asArray(actions).filter(row => row?.id === actionId);
  if (!action || extra.length || action.status !== "planned" || action.kind !== "action" ||
      action.unitRevert || action.ownerCode && action.ownerCode !== polityKey || !requestsApproach(action,true)) return false;
  const reaction = validateEventPressure(event,world);
  if (!reaction.error && reaction.rows.length > 0 && reaction.rows.every(row => row.polityKey === polityKey) &&
      directReport(asText(event.title)) && !contradictsContact(event))
    return "attempted";
  // A contact order can never create an outstanding programme. An
  // unsupported claim leaves the original order open for a later answer.
  return "unproven";
}

function currentPlayerEvent(event, round, game, throughDate, followup = false) {
  if (!event || event.stale || event.trigger || event.outcomes || event.draft ||
      event.accepted === false || event.historyEvidenceExcluded ||
      ["draft","proposed","rejected"].includes(asText(event.status).toLowerCase())) return false;
  return event.source === "ai" && (event.kind === "player" || followup) && event.playerRelated === true &&
    Number.isSafeInteger(round) && Number.isSafeInteger(game?.round) && round === game.round + 1 &&
    canonicalTurnEventRound(event) === round && isCanonicalGameDate(game.gameDate) &&
    isCanonicalGameDate(throughDate) && isCanonicalGameDate(event.date) &&
    compareGameDates(event.date, game.gameDate) >= 0 && compareGameDates(event.date, throughDate) <= 0;
}

// Credit only a retained player mandate with an independent, admitted public
// response. This closes the contact request alone. It never writes a political
// record, changes a party, or treats pressure as consent to an agreement.
function attemptedOrderId(event, actions, {round, game, world, throughDate} = {}) {
  const ids = event?.impacts?.actionIds;
  if (!Array.isArray(ids) || ids.length !== 1 || !asText(ids[0]) || ids[0] !== asText(ids[0]) ||
      !currentPlayerEvent(event,round,game,throughDate) || event.politicalOutcomes?.length ||
      event.agency?.sovereignActors?.length !== 1 || event.impacts.projectOps?.length) return null;
  const [actionId] = ids;
  const candidates = asArray(actions).filter(row => row?.id === actionId);
  const action = candidates[0];
  const polityKey = action?.ownerCode || game.country;
  if (!polityKey || !humanCountriesOf(game).includes(polityKey) || candidates.length !== 1 || action.status !== "planned" ||
      action.kind !== "action" || action.unitRevert ||
      !civilMandate(event, polityKey, actionId)) return null;
  const reaction = validateEventPressure(event, world);
  if (reaction.error || !reaction.rows.length || reaction.rows.some(row => row.polityKey !== polityKey)) return null;
  const account = readPoliticalNarrative(event);
  if (!account || !requestsApproach(action) || !concernsContact(account)) return null;
  return actionId;
}

const reportedDecision = row => row?.status === "pending" && (
  row.reason === "unverified-order" || row.reason === "contact-unverified" ||
  (["invalid-decision","unverified-mandate"].includes(row.reason) && row.result?.submittedEnactment === true));

// A retained account may end an order's trip through the queue without
// establishing the political claim. It cannot supply an actor, an order
// id or an outcome. All three must already be tied to the same turn.
function reportedWithoutProof(action, actions, events, duplicates, {round,game,world,throughDate}) {
  const {id} = action;
  if (action.kind !== "action" || !id || id !== asText(id) ||
      actions.filter(row => row?.id === id).length !== 1) return false;
  const [event,...extra] = events.filter(row => asArray(row?.impacts?.actionIds).includes(id));
  const row = asArray(event?.politicalOutcomes).find(item => item?.kind === "decision");
  if (!event || extra.length || duplicates.has(event.id) ||
      !currentPlayerEvent(event,round,game,throughDate,row?.result?.followup === true) || !readPoliticalNarrative(event) ||
      event.agency?.sovereignActors?.length !== 1 || event.impacts.actionIds.length !== 1 ||
      event.impacts.projectOps?.length) return false;
  const polity = action.ownerCode || game.country;
  const actors = world?.politicalActors?.byPolity;
  if (!polity || !humanCountriesOf(game).includes(polity) || !actors || !Object.hasOwn(actors,polity) ||
      !actors[polity] || typeof actors[polity] !== "object" || Array.isArray(actors[polity]) ||
      isDissolvedPolity(world,polity) || !reportedDecisionMandate(event,polity,id)) return false;

  // The reader has already checked each receipt's identity and visibility.
  // Only an individually addressed final response can leave the queue.
  if (!reportedDecision(row) || row.actionId !== id || row.polityKey !== polity ||
      asArray(world.politicalRecords).some(saved => saved?.kind === "decision" && saved.actionId === id &&
        (!reportedDecision(saved) || saved.id !== row.id || saved.polityKey !== polity))) return false;
  if (row.reason === "contact-unverified") return requestsApproach(action,true);
  // Admission has already checked a sole, typed final response. A
  // conjunction in the player's instruction is not an outstanding task.
  // This route can close only as unverified, never as an enacted policy.
  if (row.result?.submittedEnactment === true)
    return !approachPrefix(asText(action.rawInput ?? action.text));
  // Older saves lack the typed disposition. Do not guess about a compound request.
  const input = asText(action.rawInput ?? action.text).replace(/[.!]$/u,"");
  return Boolean(input && !approachPrefix(input) &&
    !/[;:.!?\r\n&/]|\b(?:and|then|if|unless|until|after|when)\b/iu.test(input));
}

export const settleOrders = (actions, events, { round, game, world, throughDate, closeReportedOrders = false } = {}) => {
  // A citation identifies an order. It does not prove a political effect.
  // Held turns may retry the failure. A kept turn can close a fully
  // addressed but unverified response without crediting its consequences.
  const cited = asArray(events);
  const answered = new Set(), independent = new Map(), blocked = new Set();
  const duplicates = new Set(duplicateEventIds(cited));
  const attempts = new Set(), outstandingMandates = new Set(), directAnswers = new Map();
  // A later skip must still prove an outstanding decision after save/reload.
  const decisions = new Map(), pendingDecisions = new Set();
  for (const row of asArray(world?.politicalRecords)) {
    if (row?.kind === "decision" && row.status !== "confirmed" && row.actionId)
      pendingDecisions.add(row.actionId);
  }
  for (const event of cited) {
    const outcomes = asArray(event?.politicalOutcomes);
    const primary = outcomes.filter(row => row?.kind === "decision");
    if (primary.length) {
      // Only a primary mandate may settle an administrative decision. Extra
      // citations and separately admitted reactions cannot answer other orders.
      for (const id of asArray(event.impacts?.actionIds)) {
        const claim = primary.find(row => row.actionId === id);
        if (claim) {
          pendingDecisions.add(id);
          if (claim.status === "confirmed" && !decisions.has(id)) decisions.set(id, { event, claim });
        }
        blocked.add(id);
      }
      continue;
    }
    const incomplete = event?.politicalOutcomeIncomplete === true ||
      outcomes.some(row => row?.status === "pending" || row?.status === "partial");
    // A native primary reference for a generated player event is the
    // first owned citation, not evidence that every cited order succeeded.
    // If the article only lists ids, require separate responses. Preserve
    // independently settled actions, explicit mandates and legacy callers.
    const ids = asArray(event?.impacts?.actionIds);
    if (!incomplete && event?.source === "ai" && event.kind === "player" && event.playerRelated &&
        new Set(ids).size > 1 && !outcomes.length &&
        !Object.entries(event.impacts).some(([key,value]) => key !== "actionIds" && Array.isArray(value) && value.length))
      continue;
    const eligible = incomplete ? independentOrderIds(event) : null;
    const attempt = incomplete && !duplicates.has(event?.id) &&
      attemptedOrderId(event, actions, {round, game, world, throughDate});
    for (const id of asArray(event?.impacts?.actionIds).map(asText).filter(Boolean)) {
      const primaryOrder = event.agency?.authority === "player-order" && event.agency.authorityRef === id;
      if (!eligible) {
        answered.add(id);
        if (primaryOrder && !duplicates.has(event.id) && event.impacts.actionIds.length === 1 &&
            event.agency.sovereignActors?.length === 1 &&
            currentPlayerEvent(event,round,game,throughDate) &&
            civilMandate(event,event.agency.sovereignPolity,id))
          directAnswers.set(id,event.agency.sovereignPolity);
      } else if (eligible.has(id)) independent.set(id,event.orderClaimEvidence.polityKey);
      else if (attempt === id && !attempts.has(id)) attempts.add(id);
      else {
        blocked.add(id);
        // An unresolved primary order stays protected even if privacy rules
        // or a previous save removed the player's article. Ordinary legacy
        // citations without a dated player event retain their old behaviour.
        if (primaryOrder && (readPoliticalNarrative(event) ||
            (event.source === "ai" && event.kind === "player" && event.playerRelated === true)))
          outstandingMandates.add(id);
      }
    }
  }
  // The round an order was carried out in, so the advisor can tell an order it
  // just gave from one it gave months ago (repeatedOrder below).
  const stamp = Number.isInteger(round) ? { resolvedRound: round } : {};
  return asArray(actions).map((action) => {
    if (asText(action?.status) !== "planned") return action;
    if (!actionNeedsEvent(action)) {
      const { overdue: _overdue, ...rest } = action;
      return { ...rest, status: "resolved", ...stamp };
    }
    const id = asText(action.id);
    // A separate event may independently answer the order. When an
    // incomplete account is tied to its primary mandate, another passing
    // citation alone cannot replace the missing answer.
    const complete = answered.has(id) && (!outstandingMandates.has(id) ||
      (directAnswers.has(id) && directAnswers.get(id) === (action.ownerCode || game?.country)));
    const separate = independent.has(id) && (!action.ownerCode || action.ownerCode === independent.get(id));
    const proof = decisions.get(id);
    const enacted = proof && decisionEvidenceMatches(proof.event, proof.claim, action, game);
    if (enacted || (!pendingDecisions.has(id) && (complete ||
        (!blocked.has(id) && (separate || attempts.has(id)))))) {
      const { overdue: _overdue, ...rest } = action;
      return { ...rest, status: "resolved", ...stamp };
    }
    if (closeReportedOrders === true && pendingDecisions.has(id) &&
        reportedWithoutProof(action,actions,cited,duplicates,{round,game,world,throughDate})) {
      const { overdue: _overdue, ...rest } = action;
      return { ...rest, status:"resolved", resolution:"unverified", ...stamp };
    }
    return action.overdue === true ? action : { ...action, overdue: true };
  });
};

// The order already given under this title: one still queued, or one carried
// out in the last two skips. The advisor re-queued orders word for word when the
// player only asked how things stood; a second copy is not a second order. An
// order settled before rounds were recorded cannot be dated, so it never blocks.
// The whole title, compared exactly (case, accents and spacing aside), never a
// share of its words: a new entry carries no id of the order it repeats (one
// that names an existing id is an edit of that order, advisorBlocks.js).
export const repeatedOrder = (actions, title, { round } = {}) => {
  const wanted = fold(title).replace(/\s+/g, " ").trim();
  if (!wanted) return null;
  // An unverified answer stops automatic retries, not a deliberate new order.
  const recent = (action) => action?.resolution !== "unverified" && Number.isInteger(action?.resolvedRound)
    && Number.isInteger(round) && action.resolvedRound >= round - 1;
  return asArray(actions).find((action) =>
    fold(action?.title).replace(/\s+/g, " ").trim() === wanted
    && (asText(action?.status) === "planned" || (asText(action?.status) === "resolved" && recent(action)))) || null;
};

// --- The filler filter ---
//
// An event that answers one of the player's orders (its actionIds), or that
// tells of a Project the engine moves this period (one of its
// board ops addresses that Project, by its id or by the board's own name for
// it, as the board's ops find an entry: projects.js opTargetsEntry), is exactly
// what the player asked the jump for. The filler filter may not remove it,
// however routine it reads; the rest of the player's events are judged as
// usual. A Project's name found in the event's words used to spare it too,
// which a telling in another language or another case of the name never did.
// `boardOpsOf(event)`: the board ops an event carried. A folded skip has lifted
// them off its events by the time the filter runs (gameplay.js
// foldedTurnReview), so the caller looks them up; by default, the event's own.
export const createSpareTest = (material, { boardOpsOf = (event) => asArray(event?.impacts?.projectOps) } = {}) => {
  const due = asArray(material).filter((item) => item?.required && asText(item.projectId));
  const dueIds = new Set(due.map((item) => asText(item.projectId)));
  const dueNames = new Set(due.map((item) => asText(item.projectName).toLowerCase()).filter(Boolean));
  const movesDueProject = (op) => dueIds.has(asText(op?.projectId || op?.id))
    || dueNames.has(asText(op?.name).toLowerCase());
  return (event) => {
    if (asArray(event?.impacts?.actionIds).length) return true;
    if (!dueIds.size) return false;
    return asArray(boardOpsOf(event)).some(movesDueProject);
  };
};

// --- The jump's context ---
//
// How much of the other powers' part of the jump context survives: all of it
// at World first and Balanced, about 60% at Focused, about 40% at Spotlight.
// Items arrive ranked, most pressing first, so the world keeps its strongest
// lanes and evidence and loses the weakest; everything about the player stays,
// and at least one world item always does.
export const trimWorldForFocus = (items, { focus, isPlayerItem = () => false } = {}) => {
  const list = asArray(items);
  const worldCount = list.filter((item) => !isPlayerItem(item)).length;
  const keep = Math.max(1, Math.ceil(worldCount * levelOf(focus).contextShare));
  let kept = 0;
  return list.filter((item) => {
    if (isPlayerItem(item)) return true;
    kept += 1;
    return kept <= keep;
  });
};

// --- What the simulator is told ---
//
// Appended by code after the scenario's own guidance, beside the world
// direction block, so an author's edits cannot remove it. It names the level
// and its minimum, lists what the jump must answer (overdue orders first, each
// with the id its event cites in actionIds), and what the player's share may be
// drawn from. A quiet stretch asks for no share at all.
const MATERIAL_HEADINGS = {
  storyline: "Storylines",
  war: "Wars",
  relation: "Relations",
  chat: "Diplomatic threads",
  consequence: "Recent events to follow through",
};

// `ordersAbove`: the prompt lists the orders with their ids and words already
// (a time skip's [This Round], promptContext.js buildActionHistoryText ids), so
// they are named here by id alone.
export const buildPlayerFocusDirective = ({ focus, worldShare = 0, material = [], playerName = "", ordersAbove = false } = {}) => {
  const level = levelOf(focus);
  const player = asText(playerName) || "the player's polity";
  const items = asArray(material);
  const heading = `[Player Focus — ${level.label}, chosen by the player]`;
  if (!items.length) {
    return `${heading}\n${player} has nothing in particular going on this period: no orders, no dates due, no open threads. Let the world fill the period, within its usual number of events; do not invent business for ${player}.`;
  }
  const { player: playerShare } = combinedShares({ focus, worldShare });
  const orders = items.filter((item) => item.kind === "order").sort((a, b) => Number(b.overdue === true) - Number(a.overdue === true));
  const due = items.filter((item) => item.required && item.kind !== "order");
  const optional = items.filter((item) => !item.required);
  const lines = [
    heading,
    `At least ${playerShare}% of this period's events should be Player events — anything ${player} does, anything done to or said about ${player}, and anything that happens inside ${player}'s territory — but never more than the ${items.length} thing${items.length === 1 ? "" : "s"} listed below gives reason for. `
      + `Mark every Player event playerRelated: that mark is what the engine counts. `
      + `The share is a minimum only as far as the items below allow, not a quota to fill: never invent business for ${player} to reach it, and when these run out the world fills the period within its usual number of events.`,
  ];
  if (orders.length) {
    lines.push("", `ORDERS${ordersAbove ? " (their words are under [This Round] above, by the same ids)" : ""} — every one gets an outcome this period (success, partial success, delay or failure), in an event that lists its id in actionIds. One event may answer several orders when they are genuinely the same thing.`);
    for (const order of orders) lines.push(`- [${order.id}]${ordersAbove ? "" : ` ${order.label}`}${order.overdue ? " (OVERDUE: carried over unanswered from the last period; answer it first)" : ""}`);
  }
  if (due.length) {
    lines.push("", `DECIDED THIS PERIOD — what the engine has already worked out for ${player}'s Projects: tell each in an event on its date that names the Project exactly. It happens as listed; never say otherwise.`);
    for (const item of due) lines.push(`- ${item.label}`);
  }
  const grouped = new Map();
  for (const item of optional) grouped.set(item.kind, [...(grouped.get(item.kind) ?? []), item]);
  if (grouped.size) {
    lines.push("", `ALSO GOING ON — draw ${player}'s share from these, following through on what earlier events set in motion.`);
    for (const [kind, group] of grouped) lines.push(`${MATERIAL_HEADINGS[kind] ?? kind}: ${group.map((item) => item.label).join("; ")}`);
  }
  return lines.join("\n");
};
