// Synthetic owner inputs following E-WAR-1/002 landExchange and feed.
// These are separate snapshots, not a simulator or a persistence format.
import { baltic, moscow, neutral } from "./conversationFixture.js";
import { idleFixture, inspectIdle } from "./decisionFixture.js";
import { normalizePeaceOffer } from "../peaceTerms.js";
import { addGameDays } from "../gameDates.js";

export function legacyControl(status = "superseded") {
  const bundle = idleFixture();
  const raw = bundle.world.peaceOffers[1];
  raw.status = status;
  return { raw, normalized: normalizePeaceOffer(raw), statistics: inspectIdle(bundle, moscow).statistics };
}

export function sequence(day = 5, reversed = false) {
  const date = addGameDays("1942-10-02", day - 2);
  const position = { id: "region-1", controller: baltic, sovereign: moscow };
  const war = { id: "war-baltic", status: "active", sideA: [baltic], sideB: [moscow] };
  const a = { id: "offer-a", version: 1, warId: war.id, from: baltic, to: moscow, regionId: position.id,
    terms: ["withdraw-occupying-forces", "recognize-baltic-independence"],
    issuedOn: "1942-10-03", expiresBefore: "1942-10-09", status: day >= 4 ? "superseded" : "open" };
  const b = { ...a, id: "offer-b", terms: ["permanent-annexation"], issuedOn: "1942-10-04",
    status: day >= 9 ? "expired" : "open", ...(reversed ? { from: moscow, to: baltic } : {}) };
  const letters = [{ promptId: "prompt-a", replaces: null, position, offer: a }];
  if (day >= 4) letters.push({ promptId: "prompt-b", replaces: "prompt-a", position, offer: b });
  const reply = { id: "reply-a", promptId: "prompt-a", actor: moscow, date: "1942-10-05",
    payload: { offerId: a.id, version: a.version, from: a.from, to: a.to, regionId: a.regionId,
      terms: [...a.terms], verdict: "accept" }, before: "superseded", outcome: "superseded",
    reason: "stale-offer", confirmedEffects: [] };
  const current = letters.at(-1);
  const pin = { campaignId: "fixture-baltic", revision: day + 1, date, receipt: "branch-x-" + day,
    warId: war.id, threadId: "bilateral", viewer: moscow, listener: baltic, roleEpoch: 1 };
  const owner = { ...pin, source: "exchange", war, parties: [baltic, moscow, neutral], region: day >= 7 ? { ...position, controller: moscow } : position,
    exchange: { letters, replies: day >= 6 ? [reply] : [] }, pendingOffer: structuredClone(current.offer),
    recognition: { term: a.terms[1], beneficiary: baltic } };
  const delivery = { ...pin, caller: "direct", state: "active", promptId: current.promptId, offer: structuredClone(current.offer) };
  return { owner, delivery, audience: { caller: "direct", viewer: moscow, listeners: [baltic], threadId: pin.threadId, bilateralOnly: true } };
}

export function legacyAt(round) {
  const input = sequence(3);
  const legacy = legacyControl("open").raw;
  const { owner, delivery } = input;
  delete owner.exchange;
  owner.round = round;
  owner.source = "raw-legacy";
  owner.legacy = legacy;
  delete owner.pendingOffer;
  delivery.offer = structuredClone(legacy);
  delete delivery.promptId;
  delivery.round = round;
  return input;
}
