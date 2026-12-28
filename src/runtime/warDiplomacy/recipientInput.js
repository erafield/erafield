// E009/1 offline projection of the decision inputs at the FINAL route.
// The native owner supplies the current snapshot and independent grants.
// Never pass a previously generated private response into another audience.
import { isChatVisibleTo } from "../../Game/AI/chatVisibility.js";
import { battlefieldContext } from "./battlefield.js";
import { decisionEvidence } from "./decisionEvidence.js";
import { readDecisionOffer } from "./offerRead.js";

const key = s => typeof s === "string" && s.length > 0 && s.trim() === s;
const aligned = (pin, record) => ["campaignId", "warId", "date", "revision", "receipt", "roleEpoch", "viewer"]
  .every(k => record?.[k] === pin[k]);

// History authorization is independent of which offer is open. Project only
// the approved freeform entry, never chat summaries, raw offers or reactions.
function correspondence({ pin, audience, chat, historyGrant: grant, battlefield }) {
  const { viewer, threadId, caller, listeners: [listener] } = audience;
  if (!aligned(pin, grant) || grant.state !== "active" || grant.caller !== caller
    || grant.threadId !== threadId || grant.listener !== listener || !key(grant.messageId)
    || chat?.id !== threadId || !Array.isArray(chat.countries) || chat.countries.length !== 1
    || ![viewer, listener].includes(chat.player) || !isChatVisibleTo(chat, viewer)
    || !isChatVisibleTo(chat, listener) || !Array.isArray(chat.messages)) return [];
  const matches = chat.messages.filter(m => m?.id === grant.messageId);
  const [m] = matches;
  if (matches.length !== 1 || m.visibility !== "bilateral" || typeof m.text !== "string"
    || !m.text.trim() || !battlefield.history.some(h => h.receipt === grant.sourceReceipt && h.date === m.date)) return [];
  return [{ date: m.date, text: m.text }];
}

function matchesProposal(p, review) {
  return p && p.offerId === review.offerId && p.version === review.version
    && p.from === review.from && p.to === review.to && p.regionId === review.regionId
    && p.issuedOn === review.issuedOn && p.expiresBefore === review.expiresBefore
    && Array.isArray(p.terms) && p.terms.length === review.terms.length
    && review.terms.every((v, i) => v === p.terms[i]);
}

export function recipientInput(snapshot) {
  const { pin, audience, battlefield, owner, delivery, proposal, disclosure, mandate } = snapshot ?? {};
  const { scope, history, reports } = battlefield ?? {};
  if (!pin || !key(pin.receipt) || !Number.isSafeInteger(pin.roleEpoch) || pin.roleEpoch < 0
    || !Array.isArray(history) || history.at(-1)?.receipt !== pin.receipt
    || !Array.isArray(scope?.parties) || !Array.isArray(audience?.listeners)
    || !["direct", "idle", "council", "batch"].includes(audience.caller)
    || audience.viewer !== pin.viewer || !["viewer", "campaignId", "warId", "revision", "date"]
      .every(k => scope[k] === pin[k])) return null;

  const [listener] = audience.listeners;
  const privateRoute = scope.shared === false && ["direct", "idle"].includes(audience.caller) && audience.bilateralOnly === true
    && audience.listeners.length === 1 && key(listener) && listener !== pin.viewer && scope.parties.includes(listener)
    && aligned(pin, owner) && owner.listener === listener && key(audience.threadId) && owner.threadId === audience.threadId;
  const input = {
    scope: { ...scope, shared: !privateRoute }, history,
    reports: Array.isArray(reports) ? reports.filter(r => r?.audience === "public"
      || (privateRoute && Array.isArray(r?.audience) && r.audience.includes(listener))) : [],
  };
  const mode = privateRoute ? "idle" : "council";
  const evidence = decisionEvidence({ audience: mode, input });
  if (!evidence) return null;
  const result = { military: evidence.military, correspondence: [], review: null, pressure: null };
  if (!privateRoute) return result;
  result.correspondence = correspondence(snapshot);

  // The offer must not itself reveal an unobserved change of control. Match
  // both visible fields to the committed position within this same receipt.
  const current = input.reports.filter(r => r.receipt === pin.receipt
    && (r.deliveryReceipt === undefined || r.deliveryReceipt === pin.receipt));
  const { facts } = battlefieldContext(input.scope, current);
  if (owner.source !== "exchange" || owner.region?.id !== scope.regionId
    || !["controller", "sovereign"].every(k => facts[k].status === "fresh" && facts[k].value === owner.region[k])) return result;
  const review = readDecisionOffer({ owner, delivery, audience });
  if (!review || review.regionId !== scope.regionId) return result;
  result.review = review;
  if (matchesProposal(proposal, review) && disclosure?.roleEpoch === pin.roleEpoch
    && disclosure.threadId === audience.threadId && disclosure.listener === listener
    && disclosure.caller === audience.caller && mandate?.roleEpoch === pin.roleEpoch) {
    const checked = decisionEvidence({ audience: mode, input, proposal, disclosure, mandate });
    if (checked.pressure) result.pressure = {
      kind: checked.pressure.kind, backed: checked.pressure.backed, proposed: checked.pressure.proposed,
    };
  }
  return result;
}
