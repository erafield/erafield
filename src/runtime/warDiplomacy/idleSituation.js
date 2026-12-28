// Offline decision slots for one native-selected idle speaker. Only the owner
// can authenticate the final route, public labels and per-recipient grants.
import { buildIdleDiplomacyPoliticalDecisionSet } from "../../Game/AI/idlePoliticalDiplomacyContext.js";
import { recipientInput } from "./recipientInput.js";
import { battlefieldContext } from "./battlefield.js";

const aligned = (pin, row) => ["campaignId", "warId", "date", "revision", "receipt", "roleEpoch", "viewer"]
  .every(k => pin[k] === row?.[k]);

// Annotate only visible facts. Keep receipt and source identifiers out of text.
// recipientInput has already checked the complete ordered history.
function sources({ scope, history, reports }, listener) {
  const receipts = new Map(history.map(h => [h.receipt, h]));
  const rows = (Array.isArray(reports) ? reports : []).filter(r => {
    const seen = receipts.get(r?.receipt);
    const delivered = r?.deliveryReceipt === undefined ? seen : receipts.get(r.deliveryReceipt);
    return seen && delivered && seen.revision === r.revision && seen.date === r.observedOn
      && delivered.revision >= seen.revision && delivered.date === r.knownOn
      && (r.audience === "public" || (listener && Array.isArray(r.audience) && r.audience.includes(listener)));
  });
  const view = { ...scope, shared: !listener };
  const { facts } = battlefieldContext(view, rows);
  const result = {};
  for (const [field, fact] of Object.entries(facts)) {
    if (fact.status === "unknown") continue;
    const matches = rows.filter(r => r.field === field && r.revision === fact.revision
      && r.sourceId === fact.sourceId && battlefieldContext(view, [r]).facts[field].status !== "unknown");
    if (matches.length !== 1) continue;
    const [row] = matches;
    result[field] = { access: row.audience === "public" ? "public" : "bilateral",
      seen: row.observedOn, received: row.knownOn };
  }
  return result;
}

// Only a confirmed two-party war may carry these bilateral disclosures.
function opponents({ pin, owner }, listener) {
  const { war } = owner;
  return war?.id === pin.warId && war.status === "active"
    && [war.sideA, war.sideB].every(side => Array.isArray(side) && side.length === 1)
    && [war.sideA[0], war.sideB[0]].includes(pin.viewer)
    && [war.sideA[0], war.sideB[0]].includes(listener);
}

// Use only the native relationship. Full capsule text supplies default power
// and disposition even when the owner has provided no such information.
function background({ pin, owner }, listener) {
  const { war } = owner;
  const speaker = pin.viewer;
  const actor = { polityKey: speaker };
  const world = {
    politicalActors: { schemaVersion: 6, byPolity: { [speaker]: actor } },
    wars: [{ id: pin.warId, status: war.status, sideA: [...war.sideA], sideB: [...war.sideB] }],
  };
  const bundle = { game: { country: listener, gameDate: pin.date }, world };
  const [context] = buildIdleDiplomacyPoliticalDecisionSet(bundle, { speaker }).contexts;
  const [row] = context?.bilateral?.wars ?? [];
  return row?.id === pin.warId && row.relationship === "belligerents"
    ? speaker + " and " + listener + " | " + row.relationship + " | war " + row.status : "";
}

export function idleSituation(x) {
  if (!["idle", "council"].includes(x?.audience?.caller)) return null;
  const base = recipientInput(x);
  if (!base) return null;
  const { pin, battlefield, audience, owner, profile, order, contact } = x;
  const { threadId, listeners, caller } = audience;
  const [other] = listeners;
  const listener = caller === "idle" && audience.bilateralOnly === true && !battlefield.scope.shared
    && listeners.length === 1 && other !== pin.viewer && battlefield.scope.parties.includes(other)
    && typeof other === "string" && other && other.trim() === other
    && typeof threadId === "string" && threadId && threadId.trim() === threadId
    && aligned(pin, owner) && owner.listener === other && owner.threadId === threadId ? other : null;
  const permitted = row => listener && opponents(x, listener) && aligned(pin, row) && row.state === "active"
    && row.listener === listener && row.caller === caller && row.threadId === threadId
    && row.regionId === battlefield.scope.regionId;
  return {
    ...base, sources: sources(battlefield, listener),
    political: permitted(profile) ? background(x, listener) : "",
    order: permitted(order) && order.kind === "halt-ordered" && [listener, pin.viewer].includes(order.actor)
      ? { kind: order.kind, actor: order.actor, date: pin.date, access: "bilateral" } : null,
    contact: permitted(contact) && contact.kind === "fighting-observed"
      ? { kind: contact.kind, date: pin.date, access: "bilateral" } : null,
  };
}
