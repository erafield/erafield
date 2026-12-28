// E009/1 offline policy. The native writer supplies a trusted, single-war table,
// including authority and the position captured at issuance. No world writes.
import { compareGameDates, isCanonicalGameDate } from "../gameDates.js";
import { withTurnPeaceOffers } from "../peaceTerms.js";

const id = (v) => typeof v === "string" && v.length > 0 && v.trim() === v;
const day = (v) => id(v) && isCanonicalGameDate(v);
const version = (v) => Number.isSafeInteger(v) && v > 0;
const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length
  && Array.from(a).every((term, i) => id(term) && term === b[i]);
const result = (o, outcome, reason, effectiveOn = null, proposedEffects = []) => ({
  outcome, reason, offerId: o?.id ?? null, version: o?.version ?? null, effectiveOn, proposedEffects,
});

const opponents = (o, war) => {
  if (!id(o?.warId) || war?.id !== o.warId || war.status !== "active"
    || !Array.isArray(war.sideA) || !Array.isArray(war.sideB)) return false;
  const side = (p) => Number(war.sideA.includes(p)) - Number(war.sideB.includes(p));
  return id(o.from) && id(o.to) && side(o.from) * side(o.to) === -1;
};

// Compatibility is read-only. Never pass dated entries through legacy normalization.
export const standing = (o, { date, round, war }) => {
  if (!id(o?.id) || o.status !== "open") return result(o, "refused", "not-open");
  if (!("issuedOn" in o || "expiresBefore" in o || "version" in o)) {
    if (!Number.isSafeInteger(round) || round < 0 || !war) return result(o, "refused", "invalid-context");
    const [legacy] = withTurnPeaceOffers([o], { wars: [war], round });
    if (!legacy) return result(o, "refused", "invalid-legacy");
    return legacy.status === "open" ? result(o, "open", "legacy") : result(o, "expired", "legacy-lapsed");
  }
  if (!version(o.version) || !day(date) || !day(o.issuedOn) || !day(o.expiresBefore)
    || compareGameDates(o.issuedOn, o.expiresBefore) >= 0) return result(o, "refused", "invalid-date-or-version");
  if (compareGameDates(date, o.issuedOn) < 0) return result(null, "refused", "not-issued");
  if (compareGameDates(date, o.expiresBefore) >= 0) return result(o, "expired", "expired", o.expiresBefore);
  if (!opponents(o, war)) return result(o, "refused", "wrong-war");
  return result(o, "open", "standing", o.issuedOn);
};

const bound = (o, p) => p?.offerId === o.id && p.version === o.version
  && p.from === o.from && p.to === o.to && p.regionId === o.regionId && same(o.terms, p.terms);

const intentOf = (terms, recognition, controller) => {
  // Synthetic clause vocabulary only. Never infer a country from a name in prose.
  if (id(recognition?.term) && recognition.beneficiary === controller
    && same(terms, ["withdraw-occupying-forces", recognition.term])) return "withdraw-for-recognition";
  if (same(terms, ["permanent-annexation"])) return "seek-annexation";
  return null;
};

const offerFields = new Set(["id", "version", "warId", "from", "to", "regionId", "terms", "issuedOn", "expiresBefore", "status"]);

const material = (state, o, position, proposing, replaces) => {
  const { region, date } = state;
  const intent = intentOf(o.terms, state.recognition, position?.controller);
  if (!intent || !Object.keys(o).every((key) => offerFields.has(key))) return result(o, "needs-review", "unsupported-term");
  const pair = [o.from, o.to];
  if (!id(o.regionId) || position?.id !== o.regionId || region?.id !== o.regionId
    || position.controller === position.sovereign || !pair.includes(position.controller)
    || !pair.includes(position.sovereign) || position.controller !== region.controller
    || position.sovereign !== region.sovereign) return result(o, "needs-review", "control-changed");
  const effect = {
    kind: proposing ? "record-offer" : "review-commitment",
    campaignId: state.campaignId, warId: o.warId, offerId: o.id, version: o.version,
    from: o.from, to: o.to, terms: [...o.terms], issuedOn: o.issuedOn, expiresBefore: o.expiresBefore,
    regionId: o.regionId, controller: region.controller, sovereign: region.sovereign,
    intent, knownTo: pair,
    ...(intent === "withdraw-for-recognition" ? { recognition: { term: state.recognition.term, beneficiary: region.controller } } : {}),
    ...(proposing ? { replaces } : {}),
  };
  return result(o, proposing ? "open" : "eligible", proposing ? "proposed" : "pending-review", date, [effect]);
};

export const evaluate = (state, command) => {
  const { contract, campaignId, revision, authorizedParty, date, parties, war, offer, usedIds } = state;
  const reject = (reason) => result(null, "refused", reason);
  if (contract !== "E009/1" || command?.contract !== contract || !id(campaignId)
    || command.campaignId !== campaignId || !id(command.commandId) || !Number.isSafeInteger(revision)
    || revision < 0 || command.expectedRevision !== revision || !day(date) || command.date !== date
    || !id(war?.id) || command.warId !== war.id) return reject("invalid-context");
  const known = (p) => id(p) && Array.isArray(parties) && parties.includes(p);
  const { actor, payload: p, kind } = command;
  if (!known(actor) || actor !== authorizedParty) return reject("unauthorized");
  if (kind === "message") {
    if (!known(p?.recipient) || p.recipient === actor || typeof p.text !== "string" || !p.text.trim()) return reject("invalid-message");
    return result(null, "open", "correspondence-only", date);
  }
  if (kind === "propose") {
    const next = p?.offer;
    if (!id(next?.id) || !Array.isArray(usedIds) || usedIds.includes(next.id) || next.id === offer?.id
      || next.from !== actor || !known(next.to) || next.issuedOn !== date || next.version !== 1) return reject("invalid-proposal");
    if (offer) {
      if (!version(offer.version) || !bound(offer, p.replaces) || standing(offer, state).outcome !== "open"
        || ![offer.from, offer.to].includes(next.to)
        || ![offer.from, offer.to].includes(actor)) return reject("stale-offer");
    } else if (p.replaces != null) return reject("stale-offer");
    const status = standing(next, state);
    if (status.outcome !== "open") return reject(status.reason);
    return material(state, next, state.region, true, offer?.id ?? null);
  }
  if (kind !== "reply" || !offer || !version(offer.version) || !id(p?.offerId) || !version(p.version)) return reject("unbound-reply");
  if (!known(offer.from) || !known(offer.to) || ![offer.from, offer.to].includes(actor)) return reject("unauthorized");
  if (p.offerId !== offer.id && (!Array.isArray(usedIds) || !usedIds.includes(p.offerId))) return reject("unknown-offer");
  if (p.offerId !== offer.id || offer.status === "superseded") return result({ id: p.offerId, version: p.version }, "superseded", "stale-offer");
  if (actor !== offer.to || !bound(offer, p)) return reject("stale-offer");
  const status = standing(offer, state);
  if (status.outcome !== "open") return status;
  if (p.verdict === "decline") return result(offer, "refused", "declined", date);
  if (p.verdict !== "accept") return reject("invalid-verdict");
  return material(state, offer, state.position, false, null);
};

// Owner-only, one authenticated mandate at a time. Never broadcast the review
// record. A briefing requires its own evidence, independent of Council membership.
export const objectionFor = (record, mandate, disclosure) => {
  if (!id(mandate?.actor) || !id(mandate.id) || !record || !id(record.offerId) || !id(record.campaignId)
    || mandate.campaignId !== record.campaignId
    || mandate.warId !== record.warId || mandate.regionId !== record.regionId
    || !["withdraw-for-recognition", "seek-annexation"].includes(mandate.backed)
    || mandate.backed === record.intent || !record.intent || record.intent !== intentOf(record.terms, record.recognition, record.controller)) return null;
  const direct = mandate.actor === record.from || mandate.actor === record.to;
  if (!direct && (disclosure?.actor !== mandate.actor || !id(disclosure.sourceId)
    || disclosure.campaignId !== record.campaignId || disclosure.warId !== record.warId
    || disclosure.offerId !== record.offerId || disclosure.version !== record.version)) return null;
  return {
    kind: "review-objection", campaignId: record.campaignId, actor: mandate.actor, mandateId: mandate.id,
    offerId: record.offerId, version: record.version, warId: record.warId, regionId: record.regionId,
    sourceId: direct ? record.offerId : disclosure.sourceId, backed: mandate.backed, proposed: record.intent,
  };
};
