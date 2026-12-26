/*! Open Historia - canonical NPC-initiated institutional business.
 *
 * The model selects among one native event-grounded opportunity and legally
 * eligible NPC sponsors. Canonical mutation re-evaluates the source and charter
 * against fresh world/events inside the write queue. A declined agenda is
 * recorded once; no country is enrolled or tasked by this path.
 */

import { mutateCanonicalTurnState } from "./gameState.js";
import { humanCountriesOf } from "./humanPolities.js";
import { diffGameDays } from "./gameDates.js";
import { normalizeInstitutions } from "./institutions.js";
import { consideredInstitutionAgenda, recordInstitutionAgendaDecision } from "./institutionAgendaLedger.js";
import { collectInstitutionAgendaOpportunities } from "./institutionalAgendaOpportunities.js";
import { applyInstitutionGovernanceCommand, applyInstitutionalDiplomaticReply } from "./institutionalGovernance.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const lower = (value) => clean(value).toLocaleLowerCase();
const list = (value) => Array.isArray(value) ? value : [];

const agendaAction = (actions) => {
  const entries = list(actions);
  if (!entries.length) return { decision: "declined", action: null };
  // The one-agenda pass may never smuggle votes or membership actions into
  // canonical state, even if it also included a plausible-looking proposal.
  if (entries.length !== 1) return { decision: "refused", action: null };
  if (entries[0]?.type === "send_message") {
    return { decision: "discussed", action: entries[0] };
  }
  if (entries[0]?.type !== "institution_lodge_proposal") {
    return { decision: "refused", action: null };
  }
  return { decision: "proposed", action: entries[0] };
};

export const applyInstitutionAgendaDecision = ({
  world: worldInput = {}, events: eventsInput = [], chats: chatsInput = [],
  playerCountry = "", humanCountries = [], date = "", candidate = null,
  actions = [], sourceCheckedDate = "",
} = {}) => {
  if (!candidate?.institutionId || !candidate?.sourceEventId || !date) return { changed: false, reason: "No dated institutional agenda source." };
  // A time skip is one in-game round, regardless of its calendar duration.
  // Verify the source against the day the engine selected it, before the
  // simulated period, then recheck the latest charter and eligibility NOW.
  // This avoids discarding all monthly-skip initiatives merely because the
  // originating public event is older than the agenda recency window at the
  // end of the turn. Caller round guards below prevent reusing a prior turn.
  const referenceDate = clean(sourceCheckedDate) || date;
  const span = diffGameDays(referenceDate, date);
  if (span === null || span < 0) {
    return { changed: false, reason: "Institutional agenda source observation is after the committed turn or invalid." };
  }
  const opportunities = collectInstitutionAgendaOpportunities({
    world: worldInput, events: eventsInput, playerCountry, humanCountries,
    date: referenceDate, maxInstitutions: 1,
    exactInstitutionId: candidate.institutionId, exactSourceEventId: candidate.sourceEventId,
  });
  const current = opportunities.find((item) => item.institutionId === candidate.institutionId
    && item.sourceEventId === candidate.sourceEventId);
  if (!current) return { changed: false, reason: "Institutional agenda source is stale or no longer legally eligible." };
  let { decision, action } = agendaAction(actions);
  let reason = "";
  let proposal = null;
  let world = worldInput;
  let chats = chatsInput;
  let events = eventsInput;
  let actorPolity = "";
  let dialogueMessageCount = 0;
  let dialogueMessageIds = [];
  if (decision === "discussed") {
    const actor = clean(action.actorName);
    const reply = clean(action.content);
    const eligibleActor = current.eligibleActors.find((entry) => lower(entry) === lower(actor));
    if (!eligibleActor || !reply || reply.length > 1400) {
      decision = "refused";
      reason = "Council discussion requires one eligible AI member and a non-empty message of at most 1400 characters.";
    } else {
      try {
        // Discussion is not a resolution. The existing Council channel owns
        // its transcript; the event receipt below owns provenance and replay
        // suppression. No model speech can mutate a formal proposal or vote.
        const posted = applyInstitutionalDiplomaticReply({
          world, chats, events,
          institutionId: current.institutionId,
          playerCountry, date,
          speakingAs: eligibleActor,
          reply,
        });
        world = posted.world;
        chats = posted.chats;
        events = posted.events;
        actorPolity = eligibleActor;
        const writtenMessages = list(posted.channel?.messages);
        const lastMessage = writtenMessages.at(-1);
        if (!clean(lastMessage?.id) || lastMessage.id !== posted.messageId || lower(lastMessage?.speaker) !== lower(eligibleActor)
          || clean(lastMessage?.text) !== reply) return { changed: false, reason: "Opening Council message has no durable canonical identity." };
        dialogueMessageCount = writtenMessages.length;
        dialogueMessageIds = [lastMessage.id];
      } catch (error) {
        decision = "refused";
        reason = clean(error?.message || error).slice(0, 240);
      }
    }
  }
  if (decision === "proposed") {
    const actor = clean(action.actorName);
    const type = clean(action.proposalType);
    const title = clean(action.title);
    const summary = clean(action.summary);
    if (!current.eligibleActors.some((entry) => lower(entry) === lower(actor))
      || !["declaration", "operational-mandate"].includes(type)
      || ((candidate.declaratoryOnly || current.declaratoryOnly) && type !== "declaration")
      || !title || title.length > 160 || !summary || summary.length > 2400) {
      decision = "refused";
      reason = "The proposed matter did not match an eligible NPC sponsor or the permitted decision types.";
    } else {
      try {
        // Decision mode travels in this specific native command, not the
        // already-full chat-action transport. The legal charter still checks
        // the exact proposal kind at the authority boundary.
        const applied = applyInstitutionGovernanceCommand({
          world, chats, events, institutionId: current.institutionId,
          playerCountry, date,
          command: {
            type: "lodge-proposal", proposer: actor,
            proposal: {
              type,
              title,
              summary,
              implementationMode: type === "declaration" ? "declaratory" : "operational",
              sourceEventIds: [current.sourceEventId],
            },
          },
        });
        world = applied.world;
        chats = applied.chats;
        events = applied.events;
        proposal = applied.proposal;
        actorPolity = actor;
      } catch (error) {
        decision = "refused";
        reason = clean(error?.message || error).slice(0, 240);
      }
    }
  }

  // Mark a considered event even when the Council chooses silence or the
  // model suggests an invalid motion. A provider failure is NOT a decision:
  // the caller must only commit after an actual AI response.
  const institutions = normalizeInstitutions(world.institutions, world);
  const institution = institutions.byId[current.institutionId];
  if (!institution || consideredInstitutionAgenda(institution).some((entry) => entry.sourceEventId === current.sourceEventId)) {
    return { changed: false, reason: "Institutional agenda source was already considered." };
  }
  institution.agendaConsiderations = recordInstitutionAgendaDecision(institution, {
    sourceEventId: current.sourceEventId,
    date,
    actorPolity,
    decision,
    proposalId: clean(proposal?.id),
    ...(decision === "discussed" && dialogueMessageCount >= 2 ? {
      dialogueStatus: "open", dialogueTurns: 0,
      dialogueMessageCount, dialogueMessageIds, dialogueLastDate: clean(date),
    } : {}),
  });
  institution.lastUpdatedDate = clean(date);
  institutions.byId[institution.id] = institution;
  world = { ...world, institutions };
  return {
    changed: true, world, chats, events, proposal,
    decision, reason, institutionId: current.institutionId, sourceEventId: current.sourceEventId,
  };
};

export const commitInstitutionAgendaDecision = async ({
  date = "", playerCountry = "", candidate = null, actions = [],
  expectedGameId = "", sourceCheckedDate = "", sourceGameRound = null,
} = {}) => {
  let result = null;
  const committed = await mutateCanonicalTurnState(({ world, events, chats, game }) => {
    const currentDate = clean(game?.gameDate);
    if (clean(date) !== currentDate || clean(playerCountry) !== clean(game?.country)) return null;
    if (clean(sourceCheckedDate)) {
      const before = Number(sourceGameRound);
      const after = Number(game?.round);
      if (sourceGameRound === null || sourceGameRound === undefined
        || !Number.isInteger(before) || !Number.isInteger(after) || after !== before + 1) return null;
      if (diffGameDays(sourceCheckedDate, currentDate) === null
        || diffGameDays(sourceCheckedDate, currentDate) < 0) return null;
    }
    result = applyInstitutionAgendaDecision({
      world, events, chats, date: currentDate, playerCountry,
      humanCountries: humanCountriesOf(game), candidate, actions, sourceCheckedDate,
    });
    return result.changed ? { world: result.world, chats: result.chats, events: result.events } : null;
  }, { expectedGameId });
  return {
    committed: Boolean(result?.changed && !committed?.skipped),
    canonical: committed?.published === false ? null : committed,
    decision: result?.decision || "",
    institutionId: result?.institutionId || "",
    proposalId: result?.proposal?.id || "",
    reason: result?.reason || "",
  };
};
