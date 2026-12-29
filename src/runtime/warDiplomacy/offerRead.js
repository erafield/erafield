// E009/1, offline. Read the owner's pinned bilateral table before composing a
// decision. No transcript search, normalization of archived rows or writeback.
import { compareGameDates, isCanonicalGameDate } from "../gameDates.js";
import { normalizePeaceOffer } from "../peaceTerms.js";
import { standing } from "./offers.js";

const key = s => typeof s === "string" && s.length > 0 && s.trim() === s;
const integer = n => Number.isSafeInteger(n) && n >= 0;
const record = o => !!o && typeof o === "object" && !Array.isArray(o);
const pair = (o, a, b) => (o.from === a && o.to === b) || (o.from === b && o.to === a);

// Compare canonical JSON including ordered clauses, independent of property order.
function same(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length
    && Array.from(a).every((item, i) => same(item, b[i]));
  if (!record(a) || !record(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && same(a[k], b[k]));
}

function authorized(owner, delivery, audience) {
  if (!record(owner) || !record(delivery) || !record(audience) || delivery.state !== "active"
    || delivery.caller !== audience.caller || !["direct", "idle"].includes(audience.caller) || audience.bilateralOnly !== true
    || !Array.isArray(audience.listeners) || audience.listeners.length !== 1
    || audience.listeners[0] !== owner.listener || audience.viewer !== owner.viewer
    || audience.threadId !== owner.threadId || owner.viewer === owner.listener
    || !Array.isArray(owner.parties) || !owner.parties.includes(owner.viewer)
    || !owner.parties.includes(owner.listener) || owner.war?.id !== owner.warId
    || !integer(owner.roleEpoch) || !integer(owner.revision)
    || !key(owner.date) || !isCanonicalGameDate(owner.date)) return false;
  return ["campaignId", "receipt", "warId", "threadId", "viewer", "listener"].every(k => key(owner[k]))
    && ["campaignId", "receipt", "warId", "threadId", "viewer", "listener", "date", "revision", "roleEpoch"]
      .every(k => owner[k] === delivery[k]);
}

const datedKeys = new Set(["id", "version", "warId", "from", "to", "regionId", "terms", "issuedOn", "expiresBefore", "status"]);

function dated(owner, delivery) {
  const { letters, replies } = owner.exchange;
  if (!Array.isArray(letters) || !letters.length || !Array.isArray(replies)) return null;
  const last = letters.at(-1);
  if (!key(last?.promptId) || last.promptId !== delivery.promptId || !record(last.offer)
    || !same(last.offer, owner.pendingOffer) || !same(last.offer, delivery.offer)) return null;
  const prompts = new Set(), ids = new Set();
  let prior = null, issued = null;
  for (const letter of letters) {
    const o = letter?.offer;
    if (!key(letter?.promptId) || !key(o?.id) || o.warId !== owner.warId
      || !pair(o, owner.viewer, owner.listener) || prompts.has(letter.promptId) || ids.has(o.id)
      || !key(o.issuedOn) || !isCanonicalGameDate(o.issuedOn)
      || (issued && compareGameDates(o.issuedOn, issued) < 0)
      || letter.replaces !== prior || o.status !== (letter === last ? "open" : "superseded")) return null;
    prompts.add(letter.promptId);
    ids.add(o.id);
    prior = letter.promptId;
    issued = o.issuedOn;
  }
  // The writer can retain an open row even after a verdict was reviewed.
  // Never offer a second decision on that prompt.
  if (replies.some(r => !prompts.has(r?.promptId) || r.promptId === last.promptId)) return null;
  const { offer, position } = last;
  const { region, recognition } = owner;
  if (!Object.keys(offer).every(k => datedKeys.has(k)) || !key(offer.regionId) || position?.id !== offer.regionId || region?.id !== offer.regionId
    || position.controller !== region.controller || position.sovereign !== region.sovereign
    || !pair(offer, region.controller, region.sovereign)
    || !integer(offer.version) || !offer.version || !key(offer.issuedOn) || !key(offer.expiresBefore)
    || standing(offer, owner).outcome !== "open") return null;
  const withdrawal = key(recognition?.term) && recognition.beneficiary === region.controller
    && same(offer.terms, ["withdraw-occupying-forces", recognition.term]);
  if (!withdrawal && !same(offer.terms, ["permanent-annexation"])) return null;
  return { kind: "review", offerId: offer.id, version: offer.version, warId: offer.warId,
    from: offer.from, to: offer.to, regionId: offer.regionId, terms: [...offer.terms],
    issuedOn: offer.issuedOn, expiresBefore: offer.expiresBefore };
}

function legacy(owner, delivery) {
  const o = owner.legacy;
  if (owner.source !== "raw-legacy" || o?.status !== "open" || Object.hasOwn(o, "answeredRound") || !key(o.id) || o.warId !== owner.warId || !pair(o, owner.viewer, owner.listener)
    || o.chatId !== owner.threadId || !integer(o.round) || !integer(owner.round) || owner.round < o.round
    || owner.round !== delivery.round || !record(o.terms) || !same(o, delivery.offer)
    || ["version", "issuedOn", "expiresBefore", "replaces", "regionId"].some(k => Object.hasOwn(o, k))
    || standing(o, owner).outcome !== "open") return null;
  const normalized = normalizePeaceOffer(o);
  if (!normalized || normalized.id !== o.id || normalized.warId !== o.warId
    || normalized.from !== o.from || normalized.to !== o.to || normalized.chatId !== o.chatId
    || !Object.keys(o.terms).every(k => Object.hasOwn(normalized.terms, k) && same(o.terms[k], normalized.terms[k]))) return null;
  return { kind: "legacy-review", offerId: o.id, warId: o.warId, from: o.from, to: o.to,
    round: o.round, terms: normalized.terms };
}

// Null is deliberately indistinguishable across absence, stale data and denial.
// The caller must not substitute a global offer or render this as a signed deal.
export function readDecisionOffer({ owner, delivery, audience } = {}) {
  if (!authorized(owner, delivery, audience)) return null;
  if (Object.hasOwn(owner, "exchange") || Object.hasOwn(owner, "pendingOffer")) {
    if (owner.source !== "exchange" || !record(owner.exchange) || Object.hasOwn(owner, "legacy")) return null;
    return dated(owner, delivery);
  }
  return legacy(owner, delivery);
}
