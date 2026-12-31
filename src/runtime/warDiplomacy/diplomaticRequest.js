// Offline ordinary diplomacy. Only sections may enter the caller's context.
// Authority, journal identity and the reply binding stay with the owner.
import { isChatVisibleTo } from "../../Game/AI/chatVisibility.js";
import { prepareCorrespondence } from "./correspondenceSections.js";
import { evaluate } from "./offers.js";

const key = value => typeof value === "string" && value.trim() === value && value.length > 0;
function unique(rows, id) {
  const found = Array.isArray(rows) ? rows.filter(row => row?.id === id) : [];
  return found.length === 1 ? found[0] : null;
}

// An unrelated thread is never a fallback for the current war or proposal.
function unrelated({ current, snapshot, archive }) {
  const { route, archiveGrant: grant, viewer } = current;
  const { audience, battlefield, owner } = snapshot;
  const [listener] = route.listeners;
  if (grant?.state !== "active" || !key(grant.threadId) || !key(grant.messageId)
    || grant.threadId === route.threadId || battlefield.scope.shared !== false
    || !["direct","idle"].includes(route.caller) || route.caller !== grant.caller
    || route.caller !== audience.caller || grant.listener !== listener || listener === viewer
    || route.threadId !== audience.threadId || owner?.threadId !== route.threadId
    || ![route, audience].every(a => a.bilateralOnly === true && a.listeners?.length === 1 && a.listeners[0] === listener)
    || !["campaignId","warId","viewer","roleEpoch","date","receipt","revision"]
      .every(k => grant[k] === current[k] && owner[k] === current[k])) return [];
  const chat = unique(archive, grant.threadId);
  const m = unique(chat?.messages, grant.messageId);
  if (!m || m.visibility !== "bilateral" || typeof m.text !== "string" || m.text !== grant.body
    || !Array.isArray(chat.countries) || chat.countries.length !== 1 || ![viewer, listener].includes(chat.player)
    || !isChatVisibleTo(chat, viewer) || !isChatVisibleTo(chat, listener)
    || !battlefield.history.some(h => h.receipt === grant.sourceReceipt && h.date === m.date)) return [];
  return [{ date: m.date, text: m.text }];
}

// Never pass an order or command record to the idle projector. The owner
// supplies authenticated observations separately, including dated losses.
function selected(x) {
  if (!x?.snapshot) return null;
  const { pin, owner, audience, battlefield, chat, historyGrant, profile,
    proposal, disclosure, mandate, delivery, contact } = x.snapshot;
  return { current: x.current, world: x.world, catalog: x.catalog, snapshot: {
    pin, owner, audience, battlefield, chat, historyGrant, profile,
    proposal, disclosure, mandate, delivery, contact,
  } };
}

export function diplomaticRequest(x) {
  const prepared = prepareCorrespondence(selected(x));
  if (!prepared) return null;
  const sections = { ...prepared.sections, otherConversation: unrelated(x) };
  const saved = JSON.stringify(sections);
  const prompt = x.snapshot.delivery?.promptId;
  const requestId = x.current.requestId;
  function stillCurrent(fresh) {
    return prepared.stillCurrent(selected(fresh)) && JSON.stringify(sections) === saved
      && JSON.stringify({ ...prepared.sections, otherConversation: unrelated(fresh) }) === saved;
  }

  // Authenticated owner-side reply only. No command, transfer, vote or
  // recognition is written here. Revalidate atomically at the native writer.
  function review(fresh, packet) {
    const offer = sections.decision.review;
    if (!offer || !key(prompt) || packet?.promptId !== prompt || packet.requestId !== requestId
      || packet.command?.kind !== "reply" || packet.command.payload?.offerId !== offer.offerId
      || !stillCurrent(fresh)) return null;
    const { owner } = fresh.snapshot;
    const last = owner.exchange.letters.at(-1);
    const result = evaluate({
      ...owner, contract: "E009/1", authorizedParty: owner.viewer,
      offer: owner.pendingOffer, position: last.position,
      usedIds: owner.exchange.letters.map(row => row.offer.id),
    }, packet.command);
    return result.outcome === "eligible" ? result.proposedEffects[0] : null;
  }
  return { sections, stillCurrent, review };
}
