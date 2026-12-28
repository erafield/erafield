// Independent synthetic histories matching the dated 009 decision readings.
// No commander or browser records are used to authorize a report.
import { baltic, moscow, neutral } from "./conversationFixture.js";
import { claim, agenda } from "./outcomeFixture.js";
import { evaluate } from "./offers.js";

export const offerText = "If Moscow formally recognizes the Baltic Union's independence,  we will withdraw our forces from Leningrad and return the city to Soviet administration.";
export const taunt = "How does Leningrad look from Moscow?  We saved you a seat.";
export const postal = "Please confirm the new postal timetable.  The first train leaves at dawn.";

export function handover(x, personal) {
  const s = x.snapshot;
  s.command = { general: personal ? "PRIVATE-GENERAL-B" : "PRIVATE-GENERAL-A",
    takeover: personal, route: personal ? [[117, 41]] : [[119, 43]],
    receipt: personal ? "PRIVATE-TAKE" : "PRIVATE-HAND" };
  s.owner.command = s.command;
  s.order = { ...s.profile, kind: personal ? "halt-ordered" : "advance", actor: baltic,
    commandReceipt: s.command.receipt };
  return x;
}

export function caseFor(name = "push", caller = "direct", mode = "claim") {
  if (!["push","route","hold"].includes(name)) throw Error("unknown history");
  const later = ["recaptured","late"].includes(mode);
  const first = { date: "1942-10-05", revision: 1, receipt: "history-" + name };
  const head = later ? { date: "1942-10-06", revision: 2, receipt: "follow-" + mode } : first;
  const campaignId = "exercise-ten", warId = "east", regionId = "city", viewer = moscow;
  const pin = { ...head, campaignId, warId, viewer, roleEpoch: 1 };
  const parties = [baltic, moscow, neutral], listener = baltic, threadId = "pair";
  const audience = { caller, viewer, listeners: [listener], threadId, bilateralOnly: true };
  const profile = { ...pin, caller, listener, threadId, state: "active", regionId };
  const scope = { contract: "E009/1", campaignId, warId, viewer, regionId, label: "Leningrad",
    date: head.date, revision: head.revision, subject: baltic, parties, shared: false };
  const position = { id: regionId, controller: name === "push" ? baltic : moscow, sovereign: moscow };
  const region = mode === "recaptured" ? { ...position, controller: moscow } : position;
  const reports = ["controller","sovereign"].map(field => {
    const seen = mode === "late" && field === "controller" ? first : head;
    return { campaignId, warId, regionId, field, value: region[field], sourceId: "report-" + field,
      observedOn: seen.date, knownOn: head.date, revision: seen.revision, receipt: seen.receipt,
      deliveryReceipt: head.receipt, audience: field === "controller" ? [baltic, moscow] : "public" };
  });
  const war = { id: warId, status: "active", sideA: [baltic], sideB: [moscow] };
  const recognition = { term: "recognize-baltic-independence", beneficiary: baltic };
  const owner = { ...pin, listener, threadId, parties, war, region, recognition, source: "exchange" };
  const message = (id, text) => ({ id, text, date: first.date, visibility: "bilateral" });
  const body = mode === "claim" ? claim : mode === "taunt" ? taunt : offerText;
  const chat = { id: threadId, player: baltic, countries: [{ name: moscow }], messages: [message("letter", body)] };
  const historyGrant = { ...profile, messageId: "letter", body, sourceReceipt: first.receipt };
  const snapshot = { pin, owner, audience, profile, chat, historyGrant,
    battlefield: { scope, reports, history: later ? [first, head] : [first] } };
  const current = { ...pin, regionId, agenda, access: "public", route: structuredClone(audience),
    requestId: "attempt", reportIds: reports.map(r => r.sourceId),
    archiveGrant: { ...historyGrant, threadId: "postal", messageId: "rail", body: postal } };
  const archive = [{ ...chat, id: "postal", messages: [message("rail", postal), message("old", "ARCHIVED-TERMS")] }];
  const x = { snapshot, current, archive };
  if (["offer","recaptured","late","replaced","revoked"].includes(mode)) {
    const a = { id: "return", version: 1, warId, from: baltic, to: moscow, regionId,
      terms: ["withdraw-occupying-forces", recognition.term], issuedOn: first.date,
      expiresBefore: "1942-10-09", status: "open" };
    const state = { ...owner, ...first, contract: "E009/1", region: position, authorizedParty: baltic, usedIds: [] };
    const proposal = { contract: state.contract, campaignId, warId, date: first.date,
      expectedRevision: first.revision, commandId: "issue", actor: baltic, kind: "propose", payload: { offer: a } };
    const record = evaluate(state, proposal).proposedEffects[0];
    if (!record) throw Error("proposal not eligible at issuance");
    const letters = [{ promptId: "prompt-A", position, offer: a, replaces: null }];
    if (mode === "replaced") {
      const b = { ...a, id: "annex", terms: ["permanent-annexation"] };
      const replacement = evaluate({ ...state, offer: a, usedIds: [a.id] },
        { ...proposal, commandId: "replace", payload: { offer: b, replaces: record } });
      if (!replacement.proposedEffects.length) throw Error("invalid replacement");
      letters[0].offer = { ...a, status: "superseded" };
      letters.push({ promptId: "prompt-B", replaces: "prompt-A", position, offer: b });
    }
    const { offer, promptId } = letters.at(-1);
    owner.exchange = { letters, replies: [] };
    owner.pendingOffer = structuredClone(offer);
    snapshot.delivery = { ...profile, promptId, offer: structuredClone(offer) };
    current.reviewGrant = { ...profile, promptId, offerId: offer.id, version: offer.version,
      state: mode === "revoked" ? "revoked" : "active" };
  }
  return handover(x, false);
}

export function reply(x) {
  const { owner, delivery } = x.snapshot;
  const o = owner.pendingOffer;
  return { requestId: x.current.requestId, promptId: delivery.promptId, command: { contract: "E009/1", campaignId: owner.campaignId,
    expectedRevision: owner.revision, date: owner.date, warId: owner.warId, actor: moscow, kind: "reply",
    commandId: "test-reply", payload: { offerId: o.id, version: o.version, from: o.from, to: o.to,
      regionId: o.regionId, terms: [...o.terms], verdict: "accept" } } };
}
