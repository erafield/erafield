/*! Open Historia - canonical scenario-opening issue consideration in existing Councils.
 *
 * A standing war/storyline can be discussed before a new event is generated.
 * This is not a charter grant, adopted resolution, treaty or extra model call.
 * The model chooses ONE optional issue/forum/speaker from a bounded native
 * source pool; the write revalidates all identities and membership.
 */
import { mutateCanonicalTurnState } from "./gameState.js";
import { diffGameDays } from "./gameDates.js";
import { humanCountriesOf } from "./humanPolities.js";
import { normalizeInstitutions } from "./institutions.js";
import { consideredInstitutionAgenda, institutionAgendaCanStart, isPendingInstitutionAgenda, recordInstitutionAgendaDecision } from "./institutionAgendaLedger.js";
import { applyInstitutionalDiplomaticReply } from "./institutionalGovernance.js";
import {
  institutionAgendaShared,
} from "./institutionalAgendaOpportunities.js";
import {
  collectCanonicalInstitutionIssues, resolveCanonicalInstitutionIssue,
  institutionIssueDiscussionScope,
} from "./institutionIssueRouting.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const lower = (value) => clean(value).toLocaleLowerCase();
const list = (value) => Array.isArray(value) ? value : [];
const member = (value) => lower(value?.status || "member") === "member" && clean(value?.polity);

const sourceForum = (world, institution, issue, humans, date, discovery = false) => {
  const scope = institutionIssueDiscussionScope(world, institution, issue, humans);
  if (!scope) return null;
  const members = list(institution.members).filter(member);
  const participants = new Set(issue.participants.map(lower));
  if (consideredInstitutionAgenda(institution).some((entry) => entry.sourceIssueRef === issue.issueRef)) return null;
  if (!discovery && !institutionAgendaCanStart(institution, date)) return null;
  const eligibleActors = members.filter((entry) => !humans.has(lower(entry.polity)))
    .sort((a, b) => Number(participants.has(lower(b.polity))) - Number(participants.has(lower(a.polity)))
      || clean(a.polity).localeCompare(clean(b.polity)))
    .slice(0, 6).map((entry) => clean(entry.polity));
  if (!eligibleActors.length) return null;
  return {
    institutionId: clean(institution.id),
    institutionName: clean(institution.name),
    kind: clean(institution.kind),
    ...scope,
    memberCount: members.length,
    sharedWithHuman: institutionAgendaShared(institution, humans),
    eligibleActors,
    // Descriptive context, never an inferred legal mandate.
    purpose: list(institution?.charter?.lifecycle?.purpose).map(clean).filter(Boolean).slice(0, 2),
    agendaTopics: list(institution?.charter?.lifecycle?.agendaTopics).map(clean).filter(Boolean).slice(0, 3),
  };
};

export const collectInstitutionOpeningIssueOpportunities = ({
  world = {}, events = [], date = "", playerCountry = "", humanCountries = [],
  maxIssues = 24, maxForums = 8, discovery = false,
} = {}) => {
  const humans = new Set([playerCountry, ...list(humanCountries)].map(lower).filter(Boolean));
  const source = world?.institutions?.byId || {};
  const institutions = Object.values(source).filter((row) => row?.id);
  if (institutions.length < 1) return [];
  const refs = new Set(collectCanonicalInstitutionIssues({ world, events, date, maxIssues })
    .filter((issue) => ["war", "storyline", "agreement"].includes(issue.kind)).map(issue => issue.issueRef));
  if (discovery) for (const institution of institutions) for (const entry of list(institution.agendaConsiderations)) {
    if (isPendingInstitutionAgenda(entry) && entry.sourceIssueRef) refs.add(entry.sourceIssueRef);
  }
  const ranked = [];
  for (const issueRef of refs) {
    const issue = resolveCanonicalInstitutionIssue({ world, events, date, issueRef });
    if (!issue) continue;
    const relevant = institutions.map((institution) => sourceForum(world, institution, issue, humans, date, discovery))
      .filter(Boolean)
      .sort((a, b) => Number(b.charterGrounded) - Number(a.charterGrounded)
        || b.matchedMemberCount - a.matchedMemberCount
        || a.memberCount - b.memberCount
        || a.institutionId.localeCompare(b.institutionId));
    const choices = discovery ? relevant : relevant.slice(0, Math.max(0, Math.min(12, maxForums)));
    if (!choices.length) continue;
    // One forum's decline is not a veto of another forum. Prefer issues not
    // yet considered anywhere, then the bounded canonical source order.
    const priorCount = institutions.filter((row) => consideredInstitutionAgenda(row)
      .some((entry) => entry.sourceIssueRef === issue.issueRef)).length;
    const sharedWithHuman = choices.some((forum) => forum.sharedWithHuman);
    ranked.push({ priorCount, sharedWithHuman, candidate: {
      kind: "opening-issue", sharedWithHuman, sourceIssueRef: issue.issueRef, sourceKind: issue.kind,
      sourceId: issue.sourceId, issueTitle: issue.title, issueSummary: issue.summary,
      participants: issue.participants, forumChoices: choices,
      eligibleActors: [...new Set(choices.flatMap((choice) => choice.eligibleActors))].slice(0, 6),
    } });
  }
  return ranked.sort((a, b) => a.priorCount - b.priorCount).map(row => row.candidate);
};

export const collectInstitutionOpeningIssueOpportunity = (options) => collectInstitutionOpeningIssueOpportunities(options)[0] || null;

export const institutionOpeningIssueActionsFromJump = (response, candidate) => {
  if (candidate?.kind !== "opening-issue" || !response
    || typeof response !== "object" || Array.isArray(response)
    || response.sourceIssueRef !== candidate.sourceIssueRef
    || Object.hasOwn(response, "sourceEventId")) return null;
  const forum = list(candidate.forumChoices)
    .find((choice) => choice.institutionId === clean(response.institutionId));
  if (!forum) return null;
  if (response.decision === "decline") return { institutionId: forum.institutionId, action: null };
  if (response.decision !== "discuss") return null;
  const actor = forum.eligibleActors.find((name) => lower(name) === lower(response.actorName));
  const content = clean(response.message);
  if (!actor || !content || content.length > 1400) return null;
  return { institutionId: forum.institutionId, action: { type: "send_message", actorName: actor, content } };
};

export const applyInstitutionOpeningIssueDecision = ({
  world: originalWorld = {}, events: originalEvents = [], chats: originalChats = [],
  date = "", sourceCheckedDate = "", playerCountry = "", humanCountries = [],
  candidate = null, result = null,
} = {}) => {
  if (candidate?.kind !== "opening-issue" || !clean(date) || !clean(sourceCheckedDate)
    || !result || !clean(result.institutionId) || !Object.hasOwn(result, "action")
    || (result.action !== null && (!result.action || typeof result.action !== "object" || Array.isArray(result.action))))
    return { changed: false, reason: "No source-bound Council opening decision." };
  const age = diffGameDays(sourceCheckedDate, date);
  if (age === null || age < 0) return { changed: false, reason: "Council issue source date is invalid." };
  const sourceAtStart = resolveCanonicalInstitutionIssue({
    world: originalWorld, events: originalEvents, date: sourceCheckedDate, issueRef: candidate.sourceIssueRef,
  });
  const sourceAtCommit = resolveCanonicalInstitutionIssue({
    world: originalWorld, events: originalEvents, date, issueRef: candidate.sourceIssueRef,
  });
  if (!sourceAtStart || !sourceAtCommit || sourceAtCommit.kind === "event"
    || sourceAtStart.sourceId !== candidate.sourceId
    || sourceAtStart.kind !== candidate.sourceKind
    || sourceAtStart.title !== candidate.issueTitle || sourceAtCommit.title !== candidate.issueTitle
    || JSON.stringify(sourceAtStart.participants) !== JSON.stringify(candidate.participants)) {
    return { changed: false, reason: "Canonical opening issue was altered, ended or does not match its source." };
  }
  const initialForum = list(candidate.forumChoices)
    .find((choice) => choice.institutionId === result.institutionId);
  const institution = originalWorld?.institutions?.byId?.[result.institutionId];
  const humans = new Set([playerCountry, ...list(humanCountries)].map(lower).filter(Boolean));
  const currentForum = sourceForum(originalWorld, institution, sourceAtCommit, humans, sourceCheckedDate);
  if (!initialForum || !currentForum
    || consideredInstitutionAgenda(institution).some((entry) => entry.sourceIssueRef === candidate.sourceIssueRef)) {
    return { changed: false, reason: "Council source, membership or prior consideration has changed." };
  }
  const action = result.action;
  if (action && (action.type !== "send_message"
    || !initialForum.eligibleActors.some((name) => lower(name) === lower(action.actorName))
    || !currentForum.eligibleActors.some((name) => lower(name) === lower(action.actorName))
    || !clean(action.content) || clean(action.content).length > 1400)) {
    return { changed: false, reason: "Opening discussion speaker or message is not authorized." };
  }
  let world = originalWorld;
  let chats = originalChats;
  let events = originalEvents;
  let dialogueMessageCount = 0;
  let dialogueMessageIds = [];
  let actorPolity = "";
  if (action) {
    const reply = clean(action.content);
    try {
      const posted = applyInstitutionalDiplomaticReply({
        world, chats, events, institutionId: currentForum.institutionId,
        playerCountry, date, speakingAs: clean(action.actorName), reply,
      });
      const tail = list(posted.channel?.messages).at(-1);
      if (!clean(tail?.id) || tail.id !== posted.messageId || lower(tail?.speaker) !== lower(action.actorName)
        || clean(tail?.text) !== reply) {
        return { changed: false, reason: "Opening Council message has no durable canonical identity." };
      }
      ({ world, chats, events } = posted);
      dialogueMessageCount = list(posted.channel.messages).length;
      dialogueMessageIds = [tail.id];
      actorPolity = clean(action.actorName);
    } catch (error) {
      return { changed: false, reason: clean(error?.message || error).slice(0, 240) };
    }
  }
  const institutions = normalizeInstitutions(world.institutions, world);
  const row = institutions.byId[currentForum.institutionId];
  if (!row || consideredInstitutionAgenda(row)
    .some((entry) => entry.sourceIssueRef === candidate.sourceIssueRef)) {
    return { changed: false, reason: "Council discussion receipt is no longer writable." };
  }
  row.agendaConsiderations = recordInstitutionAgendaDecision(row, {
    sourceIssueRef: candidate.sourceIssueRef,
    sourceEventId: "",
    date, actorPolity,
    decision: action ? "discussed" : "declined",
    proposalId: "",
    ...(action && dialogueMessageCount >= 2 ? {
      dialogueStatus: "open", dialogueTurns: 0, dialogueMessageCount, dialogueMessageIds, dialogueLastDate: date,
    } : {}),
  });
  row.lastUpdatedDate = date;
  institutions.byId[row.id] = row;
  return {
    changed: true, world: { ...world, institutions }, chats, events,
    institutionId: row.id, issueRef: candidate.sourceIssueRef,
    decision: action ? "discussed" : "declined",
  };
};

export const commitInstitutionOpeningIssueDecision = async ({
  date = "", playerCountry = "", candidate = null, result = null,
  expectedGameId = "", sourceCheckedDate = "", sourceGameRound = null,
} = {}) => {
  let applied = null;
  const committed = await mutateCanonicalTurnState(({ world, events, chats, game }) => {
    const before = Number(sourceGameRound), after = Number(game?.round);
    if (!clean(date) || clean(game?.gameDate) !== clean(date) || clean(game?.country) !== clean(playerCountry)
      || !clean(sourceCheckedDate) || sourceGameRound === null || sourceGameRound === undefined
      || !Number.isInteger(before) || !Number.isInteger(after) || after !== before + 1) return null;
    applied = applyInstitutionOpeningIssueDecision({
      world, events, chats, date, sourceCheckedDate, playerCountry,
      humanCountries: humanCountriesOf(game), candidate, result,
    });
    return applied.changed ? { world: applied.world, chats: applied.chats, events: applied.events } : null;
  }, { expectedGameId });
  return {
    committed: Boolean(applied?.changed && !committed?.skipped),
    canonical: committed?.published === false ? null : committed,
    institutionId: applied?.institutionId || "",
    issueRef: applied?.issueRef || "",
    decision: applied?.decision || "",
    reason: applied?.reason || "",
  };
};
