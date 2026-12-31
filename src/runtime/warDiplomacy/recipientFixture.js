// Synthetic snapshots only. Cases without a recorded position are branches
// holding the previous observed control, re-attested for this exercise.
import { sequence } from "./offerReadFixture.js";
import { example, letter, moscow, baltic, neutral } from "./conversationFixture.js";
import { idleFixture, inspectIdle, combinedCouncil } from "./decisionFixture.js";
import { resolveIdleInstitutionRoute } from "../../Game/AI/institutionIdleRouting.js";
import { addGameDays } from "../gameDates.js";
import { evaluate } from "./offers.js";

export function routeControl() {
  const bundle = idleFixture();
  const members = [baltic, moscow, neutral].map(polity => ({ polity, status: "member" }));
  bundle.world.institutions = { byId: { council: { id: "council", name: "Council", status: "active", members } } };
  const route = resolveIdleInstitutionRoute(bundle.world, {
    institutionId: "council", playerCountry: baltic, speaker: moscow,
  });
  const idle = inspectIdle(bundle, moscow);
  return { route: route?.id, statistics: idle.statistics, offers: idle.offers, combined: combinedCouncil(bundle.world) };
}

export function snapshot(day = 4, viewer = moscow, caller = "direct", reversed = false) {
  const listener = viewer === baltic ? moscow : baltic;
  const { owner, delivery } = sequence(Math.max(3, day), reversed);
  if (day === 2) {
    Object.assign(owner, { date: "1942-10-02", revision: 3, receipt: "branch-x-2",
      region: { ...owner.region, controller: moscow }, pendingOffer: null, exchange: { letters: [], replies: [] } });
  }
  Object.assign(owner, { viewer, listener });
  Object.assign(delivery, { viewer, listener, caller });
  const { campaignId, warId, threadId, date, revision, receipt, roleEpoch, region } = owner;
  const pin = { campaignId, warId, date, revision, receipt, roleEpoch, viewer };
  const audience = { caller, viewer, listeners: [listener], threadId, bilateralOnly: true };
  const template = example(day === 2 ? 0 : day < 7 ? 1 : 2);
  const scope = { ...template.scope, date, revision, viewer };
  const history = Array.from({ length: day - 1 }, (_, i) => ({
    date: addGameDays("1942-10-02", i), revision: i + 3, receipt: "branch-x-" + (i + 2),
  }));
  const reports = template.reports.map(r => ({ ...r, revision, receipt, observedOn: date, knownOn: date,
    sourceId: "exercise-" + revision + "-" + r.field, value: region[r.field] }));
  const chat = { id: threadId, player: baltic, countries: [{ name: moscow }],
    messages: [{ id: "m1", date: "1942-10-02", visibility: "bilateral", text: letter }] };
  const historyGrant = { ...pin, caller, listener, threadId, state: "active", messageId: "m1",
    sourceReceipt: "branch-x-2" };
  const input = { pin, audience, battlefield: { scope, history, reports }, chat, historyGrant,
    owner, delivery: day === 2 ? null : delivery };
  if (day >= 4 && day < 7) {
    const offer = owner.pendingOffer;
    const prior = { ...owner.exchange.letters[0].offer, status: "open" };
    const replaces = { offerId: prior.id, version: prior.version, from: prior.from, to: prior.to,
      regionId: prior.regionId, terms: [...prior.terms] };
    const state = { ...owner, contract: "E009/1", authorizedParty: offer.from, date: offer.issuedOn,
      offer: prior, usedIds: [prior.id] };
    const command = { contract: state.contract, campaignId, commandId: "fixture-material", warId, date: state.date,
      actor: offer.from, expectedRevision: revision, kind: "propose", payload: { offer, replaces } };
    input.proposal = evaluate(state, command).proposedEffects[0];
    const base = { actor: viewer, roleEpoch, campaignId, warId, regionId: region.id };
    input.mandate = { ...base, id: "cabinet-1", backed: "withdraw-for-recognition" };
    input.disclosure = { ...base, threadId, listener, caller, date, revision, receipt, state: "active",
      offerId: offer.id, version: offer.version, terms: [...offer.terms], sourceId: "briefing-b" };
  }
  return input;
}

export const toCouncil = input => ({
  ...input, audience: { ...input.audience, caller: "council", bilateralOnly: false,
    listeners: [baltic, neutral], threadId: "council" },
});
