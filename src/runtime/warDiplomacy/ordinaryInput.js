// Offline E009/1 slots. The owner supplies current independently of the
// prepared snapshot and approves the unrelated public agenda separately.
// A null result invalidates the request. Never fall back to cached text.
import { recipientInput } from "./recipientInput.js";
import { idleSituation } from "./idleSituation.js";
import { battlefieldContext } from "./battlefield.js";

const aligned = (pin, row) => ["campaignId", "warId", "viewer", "roleEpoch", "receipt", "date", "revision"]
  .every(key => pin[key] === row?.[key]);

function privatePair({ pin, audience, owner, battlefield }, route) {
  const [listener] = route.listeners;
  return ["direct", "idle"].includes(route.caller) && route.caller === audience.caller
    && route.bilateralOnly === true && audience.bilateralOnly === true && battlefield.scope.shared === false
    && route.listeners.length === 1 && audience.listeners?.length === 1
    && typeof listener === "string" && listener.trim() === listener && listener.length > 0
    && listener !== pin.viewer && listener === audience.listeners[0] && battlefield.scope.parties.includes(listener)
    && aligned(pin, owner) && listener === owner.listener && typeof route.threadId === "string"
    && route.threadId.trim() === route.threadId && route.threadId.length > 0
    && route.threadId === owner.threadId && route.threadId === audience.threadId;
}

// Direct correspondence needs the same dated provenance as idle decisions.
// Resolve delivery on this history even if an old observation survived Undo.
function visibleReports({ history, scope, reports }, listener) {
  const chain = new Map(history.map(h => [h?.receipt, h]));
  return (Array.isArray(reports) ? reports : []).filter(r => {
    const seen = chain.get(r?.receipt);
    if (!seen || seen.revision !== r.revision || seen.date !== r.observedOn) return false;
    const delivery = r.deliveryReceipt === undefined ? seen : chain.get(r.deliveryReceipt);
    return delivery && delivery.revision >= seen.revision && delivery.date === r.knownOn
      && (r.audience === "public" || (!scope.shared && Array.isArray(r.audience) && r.audience.includes(listener)))
      && ["fresh", "outdated"].includes(battlefieldContext(scope, [r])?.facts[r.field]?.status);
  });
}

function provenance({ scope, reports }) {
  const { facts } = battlefieldContext(scope, reports);
  const sources = {};
  for (const [field, fact] of Object.entries(facts)) {
    if (fact.status === "unknown") continue;
    const matches = reports.filter(r => r.field === field && r.revision === fact.revision && r.sourceId === fact.sourceId);
    if (matches.length !== 1) continue;
    const [row] = matches;
    sources[field] = { seen: row.observedOn, received: row.knownOn,
      access: row.audience === "public" ? "public" : "bilateral" };
  }
  return sources;
}

export function ordinaryInput({ snapshot, current } = {}) {
  const { pin, audience, battlefield, historyGrant, chat } = snapshot ?? {};
  const route = current?.route;
  if (!pin || !current || !aligned(pin, current) || current.regionId !== battlefield?.scope?.regionId
    || !Array.isArray(battlefield?.history) || !Array.isArray(battlefield.scope?.parties)
    || audience?.viewer !== pin.viewer || route?.viewer !== pin.viewer || !Array.isArray(route.listeners)
    || !["direct", "idle", "council"].includes(route.caller)) return null;

  const pair = privatePair(snapshot, route);
  const view = { ...battlefield, scope: { ...battlefield.scope, shared: !pair } };
  view.reports = visibleReports(view, route.listeners[0]);
  const message = Array.isArray(chat?.messages) && chat.messages.find(m => m?.id === historyGrant?.messageId);
  const input = {
    ...snapshot, audience: route, battlefield: view,
    historyGrant: pair && message && message.text === historyGrant?.body ? historyGrant : null,
  };
  const direct = route.caller === "direct" || (route.caller === "council" && audience.caller === "direct");
  const result = direct ? recipientInput(input) : idleSituation(input);
  if (!result) return null;
  return {
    ...result,
    sources: direct ? provenance(view) : result.sources,
    agenda: current.access === "public" && typeof current.agenda === "string" ? current.agenda : "",
  };
}
