/*! Open Historia - bounded organic continuation of an existing NPC Council discussion.
 *
 * Canonical agenda receipts own the source issue and the last known transcript
 * anchor. The model may offer one NEXT utterance or a legally scoped proposal
 * inside jumpForward. This module never accepts a new subject, invents a
 * participant, casts votes or treats discussion as collective institutional law.
 */
import { mutateCanonicalTurnState } from "./gameState.js";
import { diffGameDays } from "./gameDates.js";
import { humanCountriesOf } from "./humanPolities.js";
import { findInstitutionalChannel } from "./institutionalChannels.js";
import { institutionCanTableProposal, applyInstitutionalDiplomaticReply, applyInstitutionGovernanceCommand } from "./institutionalGovernance.js";
import { normalizeInstitutions, validInstitutionSourceIssueRef } from "./institutions.js";
import { resolveCanonicalInstitutionIssue, institutionIssueDiscussionScope } from "./institutionIssueRouting.js";
import { institutionalAgendaEventScope, institutionAgendaShared } from "./institutionalAgendaOpportunities.js";
import { consideredInstitutionAgenda } from "./institutionAgendaLedger.js";
import { readCouncilDialogueFloor, councilDialogueFloorToken } from "./institutionDialogueThread.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const lower = (value) => clean(value).toLocaleLowerCase();
const list = (value) => Array.isArray(value) ? value : [];
const MAX_DIALOGUE_TURNS = 3;
const MAX_DIALOGUE_AGE_DAYS = 90;

const memberMaySponsor = (institution, member, humans) => (
  clean(member?.polity)
  && lower(member?.status || "member") !== "suspended"
  && !humans.has(lower(member.polity))
  && (institutionCanTableProposal(institution, member.polity, { type: "declaration" })
    || institutionCanTableProposal(institution, member.polity, { type: "operational-mandate" }))
);

export const collectInstitutionDialogueOpportunities = ({
  world = {}, chats = [], events = [], date = "", playerCountry = "", humanCountries = [],
  maxInstitutions = 1,
} = {}) => {
  if (!clean(date) || maxInstitutions < 1) return [];
  const humans = new Set([playerCountry, ...list(humanCountries)].map(lower).filter(Boolean));
  const eventById = new Map();
  for (const event of list(events)) {
    const id = clean(event?.id);
    if (id) eventById.set(id, eventById.has(id) ? null : event);
  }
  const choices = [];
  for (const institution of Object.values(world?.institutions?.byId || {})) {
    if (!clean(institution?.id) || lower(institution?.status || "active") !== "active") continue;
    const root = consideredInstitutionAgenda(institution).at(-1);
    if (!root || root.decision !== "discussed" || root.dialogueStatus !== "open") continue;
    const sourceEventId = clean(root.sourceEventId);
    const sourceIssueRef = root.sourceIssueRef || "";
    // Exactly one native source kind. No invented timeline event for a war,
    // storyline or expressly remitted agreement already in canonical state.
    if (Boolean(sourceEventId) === Boolean(sourceIssueRef)) continue;
    const issue = sourceIssueRef && validInstitutionSourceIssueRef(sourceIssueRef)
      ? resolveCanonicalInstitutionIssue({ world, events, date, issueRef: sourceIssueRef }) : null;
    const event = sourceEventId ? eventById.get(sourceEventId) : null;
    const eventScope = event && institutionalAgendaEventScope(event, institution, world);
    if (sourceIssueRef
      ? (!issue || !institutionIssueDiscussionScope(world, institution, issue, humans))
      : !eventScope) continue;
    const channel = findInstitutionalChannel(chats, world, institution.id);
    const floor = readCouncilDialogueFloor({ institution, channel, humans, date });
    if (!floor) continue;
    const turns = Number(root.dialogueTurns);
    const count = list(channel.messages).length;
    const thread = floor.thread;
    const last = thread.at(-1);
    const recentStatements = thread.map((message) => ({
      speaker: clean(message.speaker), text: clean(message.text).slice(0, 1400),
    }));
    if (!list(institution.members).some((member) => lower(member.polity) === lower(last.speaker)
      && lower(member.status || "member") !== "suspended"
      && (!sourceIssueRef || lower(member.status || "member") === "member"))) continue;
    const lastActor = clean(last.speaker);
    const eligibleActors = list(institution.members)
      .filter((member) => memberMaySponsor(institution, member, humans) && lower(member.polity) !== lower(lastActor)
        && (!sourceIssueRef || lower(member.status || "member") === "member"))
      .map((member) => clean(member.polity)).slice(0, 6);
    // A second sovereign participant must actually exist. The model cannot
    // turn a single NPC member into a fictional back-and-forth with the human.
    if (!eligibleActors.length) continue;
    if (Object.values(institution.proposals || {}).some((proposal) => sourceIssueRef
      ? proposal?.sourceIssueRef === sourceIssueRef
      : list(proposal?.sourceEventIds).some((id) => clean(id) === sourceEventId))) continue;
    const source = sourceIssueRef ? issue : event;
    choices.push({
      kind: "continuation",
      institutionId: clean(institution.id),
      institutionName: clean(institution.name),
      ...(sourceIssueRef ? { sourceIssueRef, sourceParticipants: issue.participants } : {
        sourceEventId, declaratoryOnly: eventScope.declaratoryOnly,
      }),
      eventTitle: clean(source?.title).slice(0, 240),
      eventSummary: clean(sourceIssueRef ? source?.summary : source?.description).slice(0, 800),
      sourceMessageCount: count,
      sourceMessageIds: floor.ids,
      sourceFloor: councilDialogueFloorToken(channel, floor),
      sourceLastMessage: clean(last.text).slice(0, 1400),
      sourceLastSpeaker: lastActor,
      recentStatements,
      dialogueTurns: turns,
      serviceDate: root.lastOfferedDate || root.dialogueLastDate || root.date,
      previouslyOffered: true,
      sharedWithHuman: institutionAgendaShared(institution, humans),
      agendaPriority: 3,
      eligibleActors,
    });
  }
  return choices.sort((a, b) => a.institutionId.localeCompare(b.institutionId))
    .slice(0, Math.max(0, Math.floor(maxInstitutions)));
};

export const applyInstitutionDialogueDecision = ({
  world: worldInput = {}, chats: chatsInput = [], events: eventsInput = [],
  date = "", sourceCheckedDate = "", playerCountry = "", humanCountries = [],
  candidate = null, actions = [],
} = {}) => {
  if (candidate?.kind !== "continuation" || !clean(date) || !clean(sourceCheckedDate)) {
    return { changed: false, reason: "No source-bound NPC Council continuation." };
  }
  const days = diffGameDays(sourceCheckedDate, date);
  if (days === null || days < 0) return { changed: false, reason: "Council continuation date is invalid." };
  // Re-read the transcript and charter inside the state write. No model-chosen
  // source anchors are trusted. If an intervening player/NPC message appeared,
  // the previous response no longer has the conversational floor.
  const current = collectInstitutionDialogueOpportunities({
    world: worldInput, chats: chatsInput, events: eventsInput,
    date: sourceCheckedDate, playerCountry, humanCountries, maxInstitutions: 128,
  }).find((entry) => entry.institutionId === candidate.institutionId
    && entry.sourceEventId === candidate.sourceEventId
    && entry.sourceIssueRef === candidate.sourceIssueRef
    && JSON.stringify(entry.sourceParticipants) === JSON.stringify(candidate.sourceParticipants)
    && (!entry.sourceIssueRef || entry.eventTitle === candidate.eventTitle)
    && entry.sourceMessageCount === candidate.sourceMessageCount
    && JSON.stringify(entry.sourceMessageIds) === JSON.stringify(candidate.sourceMessageIds)
    && JSON.stringify(entry.sourceFloor) === JSON.stringify(candidate.sourceFloor)
    && entry.sourceLastMessage === candidate.sourceLastMessage
    && entry.sourceLastSpeaker === candidate.sourceLastSpeaker
    && JSON.stringify(entry.recentStatements) === JSON.stringify(candidate.recentStatements)
    && entry.dialogueTurns === candidate.dialogueTurns);
  if (!current) return { changed: false, reason: "Council channel, source or participant eligibility changed during the turn." };
  if (current.sourceIssueRef) {
    const issue = resolveCanonicalInstitutionIssue({
      world: worldInput, events: eventsInput, date, issueRef: current.sourceIssueRef,
    });
    const institution = worldInput?.institutions?.byId?.[current.institutionId];
    const humans = new Set([playerCountry, ...list(humanCountries)].map(lower).filter(Boolean));
    if (!issue || issue.title !== current.eventTitle
      || JSON.stringify(issue.participants) !== JSON.stringify(current.sourceParticipants)
      || !institutionIssueDiscussionScope(worldInput, institution, issue, humans))
      return { changed: false, reason: "Standing Council issue ended, changed or lost its forum scope." };
  }
  // A time skip may span far longer than the discussion was recent at its
  // start. Do not post a response to a months-old utterance after a year-long
  // jump; the decision belongs to the committed in-game date.
  const lastDate = consideredInstitutionAgenda(worldInput.institutions?.byId?.[current.institutionId]).at(-1)?.dialogueLastDate;
  const ageAtCommit = diffGameDays(lastDate, date);
  if (ageAtCommit === null || ageAtCommit < 0 || ageAtCommit > MAX_DIALOGUE_AGE_DAYS) {
    return { changed: false, reason: "Council conversation is too old at the end of this turn." };
  }
  const entries = list(actions);
  if (entries.length > 1 || (entries.length && !["send_message", "institution_lodge_proposal"].includes(entries[0]?.type))) {
    return { changed: false, reason: "Council continuation cannot cast votes or perform unrelated actions." };
  }
  const action = entries[0];
  const speaker = clean(action?.actorName);
  if (action && !current.eligibleActors.some((name) => lower(name) === lower(speaker))) {
    return { changed: false, reason: "Council reply or sponsorship requires a different eligible AI member." };
  }

  let decision = "declined";
  let world = worldInput;
  let chats = chatsInput;
  let events = eventsInput;
  let proposal = null;
  let postedMessageId = "";
  try {
    if (action?.type === "send_message") {
      const reply = clean(action.content);
      if (!reply || reply.length > 1400) return { changed: false, reason: "Council reply is blank or exceeds 1400 characters." };
      const posted = applyInstitutionalDiplomaticReply({
        world, chats, events, date, playerCountry,
        institutionId: current.institutionId, speakingAs: speaker, reply,
      });
      ({ world, chats, events } = posted);
      postedMessageId = posted.messageId;
      decision = "discussed";
    } else if (action?.type === "institution_lodge_proposal") {
      const type = clean(action.proposalType);
      const title = clean(action.title);
      const summary = clean(action.summary);
      if (!["declaration", "operational-mandate"].includes(type)
        || ((current.sourceIssueRef || current.declaratoryOnly || candidate.declaratoryOnly) && type !== "declaration")
        || !title || title.length > 160 || !summary || summary.length > 2400) {
        return { changed: false, reason: "Council proposal requires exact permitted type, title and summary." };
      }
      const lodged = applyInstitutionGovernanceCommand({
        world, chats, events, date, playerCountry,
        institutionId: current.institutionId,
        command: {
          type: "lodge-proposal", proposer: speaker,
          proposal: {
            type, title, summary,
            implementationMode: type === "declaration" ? "declaratory" : "operational",
            ...(current.sourceIssueRef
              ? { sourceIssueRef: current.sourceIssueRef, sourceEventIds: [] }
              : { sourceEventIds: [current.sourceEventId] }),
          },
        },
      });
      ({ world, chats, events, proposal } = lodged);
      decision = "proposed";
    }
  } catch (error) {
    return { changed: false, reason: clean(error?.message || error).slice(0, 240) };
  }
  const institutions = normalizeInstitutions(world.institutions, world);
  const institution = institutions.byId[current.institutionId];
  const root = consideredInstitutionAgenda(institution).at(-1);
  if (!root || clean(root.sourceEventId) !== clean(current.sourceEventId)
    || clean(root.sourceIssueRef) !== clean(current.sourceIssueRef) || root.dialogueStatus !== "open") {
    return { changed: false, reason: "Council source receipt disappeared." };
  }
  const currentChannel = findInstitutionalChannel(chats, world, current.institutionId);
  const tail = list(currentChannel?.messages).at(-1);
  if (decision === "discussed" && (!clean(tail?.id) || tail.id !== postedMessageId || current.sourceMessageIds.includes(tail.id)
    || lower(tail.speaker) !== lower(speaker) || clean(tail.text) !== clean(action.content))) {
    return { changed: false, reason: "Council continuation has no persisted reply." };
  }
  const steps = current.dialogueTurns + 1;
  const receipt = {
    ...root,
    dialogueTurns: steps,
    dialogueStatus: decision === "discussed" && steps < MAX_DIALOGUE_TURNS ? "open" : "closed",
    dialogueLastDate: clean(date),
    dialogueMessageCount: decision === "discussed"
      ? list(currentChannel.messages).length : current.sourceMessageCount,
    dialogueMessageIds: decision === "discussed" ? [...current.sourceMessageIds, tail.id] : current.sourceMessageIds,
    ...(proposal ? {
      proposalId: clean(proposal.id), dialogueProposalSponsor: clean(proposal.createdBy),
    } : {}),
  };
  institution.agendaConsiderations = list(institution.agendaConsiderations).map(entry => entry === root ? receipt : entry);
  institution.lastUpdatedDate = clean(date);
  institutions.byId[institution.id] = institution;
  world = { ...world, institutions };
  return { changed: true, world, chats, events, proposal, decision, institutionId: current.institutionId };
};

export const commitInstitutionDialogueDecision = async ({
  date = "", sourceCheckedDate = "", sourceGameRound = null, playerCountry = "",
  expectedGameId = "", candidate = null, actions = [],
} = {}) => {
  let result = null;
  const committed = await mutateCanonicalTurnState(({ world, chats, events, game }) => {
    const from = Number(sourceGameRound);
    const to = Number(game?.round);
    if (!clean(date) || clean(game?.gameDate) !== clean(date)
      || clean(game?.country) !== clean(playerCountry)
      || !clean(sourceCheckedDate)
      || sourceGameRound === null || sourceGameRound === undefined
      || !Number.isInteger(from) || !Number.isInteger(to) || to !== from + 1) return null;
    result = applyInstitutionDialogueDecision({
      world, chats, events, date, sourceCheckedDate,
      playerCountry, humanCountries: humanCountriesOf(game), candidate, actions,
    });
    return result.changed ? { world: result.world, chats: result.chats, events: result.events } : null;
  }, { expectedGameId });
  return {
    committed: Boolean(result?.changed && !committed?.skipped),
    canonical: committed?.published === false ? null : committed,
    decision: result?.decision || "",
    institutionId: result?.institutionId || "",
    proposalId: clean(result?.proposal?.id),
    reason: result?.reason || "",
  };
};
