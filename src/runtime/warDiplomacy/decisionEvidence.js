// Offline decision evidence. The owner selects the government, authenticates
// the active history and supplies current records. No generated reply or vote.
import { conversationMilitaryText } from "./conversation.js";
import { compareGameDates, isCanonicalGameDate } from "../gameDates.js";
import { objectionFor } from "./offers.js";

export function decisionEvidence({ audience, input, proposal, mandate, disclosure }) {
  const council = audience === "council";
  if (!council && audience !== "idle") return null;
  const scope = input?.scope;
  if (!scope || scope.shared !== council) return null;
  const military = conversationMilitaryText({
    ...input, caller: council ? "runChatActionBatch" : "buildDiplomaticSystemPrompt",
  });
  if (!military) return null;
  const result = { military, pressure: null };
  // No private pressure in a collective prompt. An individual member may
  // review a disclosed proposal privately. Disclosure alone grants no power.
  if (council || !proposal || !mandate || !disclosure) return result;
  const head = input.history.at(-1);
  if (!isCanonicalGameDate(proposal.issuedOn) || !isCanonicalGameDate(proposal.expiresBefore)
    || compareGameDates(proposal.issuedOn, scope.date) > 0 || compareGameDates(scope.date, proposal.expiresBefore) >= 0
    || !Number.isSafeInteger(proposal.version) || proposal.version < 1
    || proposal.kind !== "record-offer" || proposal.campaignId !== scope.campaignId
    || proposal.warId !== scope.warId || proposal.regionId !== scope.regionId
    || proposal.from === proposal.to || !scope.parties.includes(proposal.from)
    || !scope.parties.includes(proposal.to) || mandate.actor !== scope.viewer
    || disclosure.actor !== scope.viewer || disclosure.state !== "active"
    || disclosure.receipt !== head.receipt || disclosure.revision !== scope.revision
    || disclosure.date !== scope.date || disclosure.regionId !== scope.regionId
    || disclosure.campaignId !== scope.campaignId || disclosure.warId !== scope.warId
    || disclosure.offerId !== proposal.offerId || disclosure.version !== proposal.version
    || typeof disclosure.sourceId !== "string" || !disclosure.sourceId.trim()
    || !Array.isArray(proposal.terms) || !Array.isArray(disclosure.terms)
    || proposal.terms.length !== disclosure.terms.length
    || !proposal.terms.every((term, i) => term === disclosure.terms[i])) return result;
  result.pressure = objectionFor(proposal, mandate, disclosure);
  return result;
}
