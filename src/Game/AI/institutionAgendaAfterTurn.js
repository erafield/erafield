/*! Open Historia — post-turn Council dispatch; no provider calls. */
import { logDebugEvent } from "../../runtime/debugLog.js";
import { commitInstitutionAgendaDecision } from "../../runtime/institutionAgendaDecision.js";
import { institutionOpeningIssueActionsFromJump, commitInstitutionOpeningIssueDecision } from "../../runtime/institutionOpeningAgenda.js";
import { commitInstitutionDialogueDecision } from "../../runtime/institutionalDialogue.js";
import { commitAutonomousInstitutionProcedure } from "../../runtime/institutionAutonomousProcedure.js";
import { institutionAgendaActionsFromJump, institutionProcedureActionFromJump, institutionAgendaTraceContext } from "./institutionAgendaJump.js";

const normalizeString = (value) => String(value ?? "").trim();

// Reuse the echo/current generation from the native queued read-modify-write.
// Preserve turn metadata and avoid new reads, cloning or a second cache.
export const mergeCommittedTurnResult = (applied, canonical) => {
  if (!canonical || canonical.published === false || !applied?.game
    || canonical.game?.gameDate !== applied.game.gameDate
    || Number(canonical.game?.round) !== Number(applied.game.round)
    || canonical.game?.country !== applied.game.country) return applied;
  const chats = canonical.chat ?? canonical.chats;
  if (!canonical.world || !Array.isArray(canonical.events) || !Array.isArray(canonical.actions)
    || !Array.isArray(chats) || !canonical.colors) return applied;
  return { ...applied, world: canonical.world, game: canonical.game, events: canonical.events,
    actions: canonical.actions, chats, colors: canonical.colors };
};

export const applyPostTurnInstitutionAgenda = async (applied, { applyArgs, signal, date = "", canPublish = () => true }) => {
  // The Council initiative was decided by jumpForward itself. This contains
  // NO second AI call: native authority and provenance are checked against the
  // latest committed campaign, after the entire turn is written.
  const councilDraft = applyArgs.institutionAgendaDecision;
  const sourceCandidate = applyArgs.institutionAgendaCandidate;
  const councilDate = applied?.game?.gameDate || date || normalizeString(applyArgs.result?.stopDate);
  const councilPlayer = applied?.game?.country || applyArgs.baseGame?.country || "";
  const isProcedure = (kind) => ["member-amendment", "sponsor-review", "sponsor-submit"].includes(kind);
  let proceduralDecisionCommitted = false;
  let finalResult = applied;
  const logCouncilOutcome = (result) => {
    if (canPublish()) finalResult = mergeCommittedTurnResult(finalResult, result?.canonical);
    logDebugEvent("turn", "[Council agenda] Native commit outcome.", {
      ...institutionAgendaTraceContext(councilDraft?.candidate || sourceCandidate?.candidate),
      committed: result?.committed === true, decision: result?.decision || "",
      reason: result?.reason || (result?.committed ? "" : "Canonical write did not commit."),
    }, { problem: result?.committed !== true || result?.decision === "refused" });
  };
  if (councilDraft && !signal?.aborted && canPublish()) {
    const procedure = isProcedure(councilDraft.candidate?.kind);
    const openingResult = councilDraft.candidate?.kind === "opening-issue"
      ? institutionOpeningIssueActionsFromJump(councilDraft.decision, councilDraft.candidate) : null;
    const action = procedure
      ? institutionProcedureActionFromJump(councilDraft.decision, councilDraft.candidate)
      : null;
    const agendaActions = procedure ? null
      : institutionAgendaActionsFromJump(councilDraft.decision, councilDraft.candidate);
    // A real provider reply with forged/malformed sponsor-review fields is
    // still an unanswered review ATTEMPT, never acceptance. Limit repeated
    // independent review requests without imposing a penalty for outages or
    // absent provider-owned subdecisions.
    const invalidReview = procedure && councilDraft.candidate?.kind === "sponsor-review" && action === null;
    if (openingResult !== null || (procedure && (action !== null || invalidReview)) || (!procedure && agendaActions !== null)) {
      try {
        const common = {
          date: councilDate,
          playerCountry: councilPlayer,
          candidate: councilDraft.candidate,
          expectedGameId: applyArgs.campaignId,
          sourceCheckedDate: councilDraft.sourceCheckedDate,
          sourceGameRound: councilDraft.sourceGameRound,
        };
        if (openingResult !== null) {
          logCouncilOutcome(await commitInstitutionOpeningIssueDecision({ ...common, result: openingResult }));
        } else if (procedure) {
          const result = await commitAutonomousInstitutionProcedure({
            ...common, action: invalidReview ? { type: "" } : action,
          });
          proceduralDecisionCommitted = result.committed;
          logCouncilOutcome(result);
        } else {
          const commitCouncilDecision = councilDraft.candidate?.kind === "continuation"
            ? commitInstitutionDialogueDecision : commitInstitutionAgendaDecision;
          logCouncilOutcome(await commitCouncilDecision({ ...common, actions: agendaActions }));
        }
      } catch (error) {
        logDebugEvent("turn", "[Council agenda] Native commit threw.", {
          ...institutionAgendaTraceContext(councilDraft.candidate),
          reason: normalizeString(error?.message || error).slice(0, 240),
        }, { problem: true });
        console.warn("[institution autonomy] time-skip Council decision could not be recorded; the completed turn remains committed.", error);
      }
    } else {
      logDebugEvent("turn", "[Council agenda] Provider decision rejected by source or action decoder.",
        institutionAgendaTraceContext(councilDraft.candidate), { problem: true });
    }
  }
  // A provider's non-answer is not a negative amendment vote. Still record
  // that this independent member opportunity was presented during the turn,
  // so procedural flow need not spend an AI request every subsequent skip.
  if (sourceCandidate?.candidate?.kind === "member-amendment"
    && !proceduralDecisionCommitted && !signal?.aborted && canPublish()) {
    try {
      logCouncilOutcome(await commitAutonomousInstitutionProcedure({
        date: councilDate, playerCountry: councilPlayer,
        candidate: sourceCandidate.candidate, expectedGameId: applyArgs.campaignId,
        sourceCheckedDate: sourceCandidate.sourceCheckedDate,
        sourceGameRound: sourceCandidate.sourceGameRound,
        offerOnly: true,
      }));
    } catch (error) {
      console.warn("[institution autonomy] independent member consideration could not be recorded.", error);
    }
  }
  return finalResult;
};
