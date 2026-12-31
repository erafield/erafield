// Prescribed offline evidence and commands only. No campaign reads.
import { addGameDays } from "../gameDates.js";

export function battlefieldExample(sample) {
  const { contract, campaignId, war, region, viewer, date, revision, message, parties } = sample;
  const recipient = region.sovereign;
  const scope = {
    contract, campaignId, warId: war.id, regionId: region.id, label: region.label,
    shared: false, subject: viewer, viewer: recipient, parties, date, revision,
  };
  const report = (at, field, value, audience = [recipient]) => ({
    campaignId, warId: war.id, regionId: region.id, field, value, audience,
    sourceId: at.revision + "-" + field, observedOn: at.date, knownOn: at.date, revision: at.revision,
  });
  const before = { ...scope, date: addGameDays(date, -1), revision: revision - 1 };
  const after = { ...scope, date: sample.alternatives.find(a => a.id === "recapture").date, revision: revision + 2 };
  const reports = [before, scope, after].flatMap(at => [
    report(at, "controller", at === scope ? region.controller : recipient),
    report(at, "sovereign", recipient, "public"),
  ]);
  reports.push({ ...report(scope, "troopsPresent", true), subject: viewer });
  return { before, occupied: scope, after, reports, text: message.text };
}

// A and a reversed-party counter B. The late reply has a fresh transport
// revision but retains the binding captured before the counter.
export function replyExample(sample, reverse = false) {
  const { contract, campaignId, offer, revision, war, region, parties } = sample;
  const alt = sample.alternatives.find(a => a.id === "counter");
  const a = reverse ? { ...offer, from: offer.to, to: offer.from } : { ...offer };
  const b = { ...a, id: alt.newId, issuedOn: alt.date, from: a.to, to: a.from, terms: alt.newTerms };
  const binding = { offerId: a.id, version: a.version, from: a.from, to: a.to, regionId: a.regionId, terms: [...a.terms] };
  const event = (date, actor, offset, kind, payload, current, expected, retained) => ({
    state: { contract, campaignId, revision: revision + offset, date, authorizedParty: actor, parties,
      war, region, position: region, offer: current, usedIds: [a, b].slice(0, offset).map(o => o.id),
      recognition: { term: a.terms[1], beneficiary: region.controller } },
    command: { contract, campaignId, commandId: (reverse ? "reverse-" : "forward-") + offset,
      date, actor, expectedRevision: revision + offset, warId: war.id, kind, payload },
    expected, retained,
  });
  const replaced = [{ ...a, status: "superseded" }, b];
  return [
    event(a.issuedOn, a.from, 0, "propose", { offer: a }, null, "open", [a]),
    event(b.issuedOn, b.from, 1, "propose", { offer: b, replaces: binding }, a, "open", replaced),
    event(alt.replyOn, a.to, 2, "reply", { ...binding, verdict: "accept" }, b, "superseded", replaced),
  ];
}
