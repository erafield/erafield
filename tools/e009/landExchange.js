// E009/1, private exercise adapter for the existing diplomacy evaluator.
// An async response carries the ID of an owner-held prompt. It cannot supply
// a replacement offer, infer the current one from the parties, or order troops.
import { evaluate, standing } from "../../src/runtime/warDiplomacy/offers.js";

function requireFact(ok, why) {
  if (!ok) throw new Error("Land correspondence: " + why);
}

const binding = ({ id, version, from, to, regionId, terms }) =>
  ({ offerId: id, version, from, to, regionId, terms: [...terms] });

export function correspondence(world, session, revision) {
  const { opening, exchange } = world.landProof;
  const book = structuredClone(exchange ?? { letters: [], replies: [] });
  const active = () => book.letters.at(-1);
  requireFact(!world.pendingOffer || exchange, "missing original binding");
  const warId = opening.wars[0].id;

  function position(run, id) {
    const at = run.atlas.indexOf.get(id);
    requireFact(at !== undefined && run.wars[0].id === warId, "unknown region or war");
    return { id, controller: run.holders.land(at), sovereign: run.holders.sovereign(at) };
  }

  function assess(run, date, delivery, kind, payload, regionId) {
    const war = run.wars[0];
    const role = session.authority?.(delivery.seat, date, warId);
    const parties = [...war.sideA, ...war.sideB];
    requireFact(role === delivery.actor && parties.includes(role), "unauthorized party");
    requireFact(typeof delivery.id === "string" && delivery.id.trim() && delivery.date === date
      && delivery.campaignId === opening.campaignId && delivery.warId === warId, "invalid delivery");
    const table = { contract: "E009/1", campaignId: opening.campaignId, revision, date, war,
      region: position(run, regionId), position: active()?.position, authorizedParty: role, parties,
      offer: active()?.offer ?? null, usedIds: book.letters.map(l => l.offer.id), recognition: opening.recognition };
    const command = { contract: table.contract, campaignId: table.campaignId, expectedRevision: revision,
      actor: role, date, warId, commandId: delivery.id, kind, payload };
    return evaluate(table, command);
  }

  function propose(run, date, delivery) {
    const offer = structuredClone(delivery.offer);
    const prior = active();
    requireFact(!book.letters.some(l => l.promptId === delivery.id)
      && !book.replies.some(r => r.id === delivery.id), "reused prompt");
    requireFact((prior?.promptId ?? null) === (delivery.replaces ?? null), "unbound replacement");
    const payload = { offer, replaces: prior ? binding(prior.offer) : null };
    const result = assess(run, date, delivery, "propose", payload, offer.regionId);
    requireFact(result.outcome === "open" && result.reason === "proposed", "invalid proposal: " + result.reason);
    if (prior) prior.offer.status = "superseded";
    book.letters.push({ promptId: delivery.id, offer, position: position(run, offer.regionId),
      replaces: prior?.promptId ?? null });
  }

  function receive(run, date, delivery) {
    const original = book.letters.find(l => l.promptId === delivery.promptId);
    requireFact(original && original.offer.to === delivery.actor && delivery.verdict === "accept",
      "unbound or unauthorized reply");
    requireFact(!book.letters.some(l => l.promptId === delivery.id)
      && !book.replies.some(r => r.id === delivery.id || r.promptId === delivery.promptId), "duplicate reply");
    const payload = { ...binding(original.offer), verdict: delivery.verdict };
    const review = () => assess(run, date, delivery, "reply", payload, original.offer.regionId);
    const before = review();
    // Nothing is authorized by the text. Recheck a timely reply against the
    // actual end-of-day position. A later change cannot make a rejected reply valid.
    return () => {
      const after = before.outcome === "eligible" ? review() : before;
      book.replies.push({ id: delivery.id, promptId: delivery.promptId, date, actor: delivery.actor, payload,
        before: before.outcome, outcome: after.outcome, reason: after.reason, confirmedEffects: [] });
    };
  }

  function expire(run, morning) {
    const offer = active()?.offer;
    if (offer && standing(offer, { date: morning, war: run.wars[0] }).outcome === "expired") {
      offer.status = "expired";
    }
  }
  return { book, propose, receive, expire, pending: () => active()?.offer ?? null };
}
