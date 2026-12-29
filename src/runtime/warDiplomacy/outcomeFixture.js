// Offline grants only. Identifiers mirror three independent WAR-1/007 QA
// checks. No journal, browser state or expected output provides authority.
import { baltic, moscow, neutral } from "./conversationFixture.js";

const checks = {
  "both": {
    "date": "1942-10-03",
    "revision": 4,
    "receipt": "\"oh-sha256-1263e55116ed24b86afe01e99408d4ebe61a355068e91c9ac2b270e6fea1fd5b\""
  },
  "split": {
    "date": "1942-10-03",
    "revision": 6,
    "receipt": "\"oh-sha256-65c16786a49c50b2628bc33cc1c858fe2820390414b88c17c62fb2f35d022f8c\""
  },
  "stop": {
    "date": "1942-10-04",
    "revision": 9,
    "receipt": "\"oh-sha256-20b10e0a7852195f449a218c612281c42bee25e5c8c47a7cccbd80f6a045cad1\""
  }
};
export const claim = "We hold Leningrad.  Are you ready to talk?";
export const agenda = "The postal convention is due for review.";

export function reading(branch, role = "away", caller = "direct", withLetter = true) {
  const head = { ...checks[branch] };
  const viewer = role === "neutral" ? neutral : role === "away" || role === "council" ? moscow : baltic;
  const listener = viewer === baltic ? moscow : baltic;
  const shared = ["neutral", "council"].includes(role);
  const parties = [baltic, moscow, neutral];
  const campaignId = "qa-contact", warId = "qa-war", regionId = "qa-city";
  const pin = { ...head, campaignId, warId, viewer, roleEpoch: 1 };
  const threadId = shared ? "public" : "pair";
  const audience = { viewer, threadId, caller: role === "council" ? "council" : caller,
    listeners: role === "council" ? [baltic, neutral] : [listener], bilateralOnly: !shared };
  const scope = { contract: "E009/1", campaignId, warId, viewer, subject: baltic,
    regionId, label: "Leningrad", date: head.date, revision: head.revision, parties, shared };
  const report = (field, value, access) => ({ campaignId, warId, regionId, field, value,
    observedOn: head.date, knownOn: head.date, revision: head.revision, receipt: head.receipt,
    sourceId: branch + "-" + field, audience: access });
  const reports = [report("sovereign", moscow, "public")];
  const controller = branch === "both" ? baltic : moscow;
  if (!shared && role !== "unobserved") reports.push(report("controller", controller, [moscow, baltic]));
  const owner = { ...pin, listener, threadId, parties, source: "exchange",
    war: { id: warId, sideA: [baltic], sideB: [moscow], status: "active" } };
  const grant = { ...pin, listener, threadId, caller, state: "active", regionId };
  const snapshot = { pin, audience: { ...audience, caller }, owner, battlefield: { scope, history: [head], reports },
    profile: { ...grant } };
  if (withLetter && !shared) {
    snapshot.chat = { id: threadId, player: baltic, countries: [{ name: moscow }],
      messages: [{ id: "cable", date: head.date, visibility: "bilateral", text: claim }] };
    snapshot.historyGrant = { ...grant, sourceReceipt: head.receipt, messageId: "cable", body: claim };
  }
  return { snapshot, current: { ...pin, regionId, agenda, access: "public",
    route: structuredClone(audience) } };
}

// Hypothetical later delivery only. The restored branch has no observation
// ancestor. Keep the abandoned packet in the queue as a negative control.
export function delayed(caller, undo = false) {
  const x = reading("both", "away", caller);
  const { snapshot: s, current } = x;
  const head = { date: "1942-10-04", revision: 5, receipt: undo ? "qa-restored" : "qa-later" };
  const { scope, reports, history } = s.battlefield;
  Object.assign(scope, { date: head.date, revision: head.revision });
  for (const row of [s.pin, s.owner, current, s.profile, s.historyGrant]) Object.assign(row, head);
  if (undo) history.length = 0;
  history.push(head);
  for (const row of reports) Object.assign(row, { knownOn: head.date, deliveryReceipt: "qa-later" });
  return x;
}

// Optional synthetic diplomatic overlay. No such proposal came from combat.
export function negotiation(caller) {
  const x = reading("both", "away", caller);
  const s = x.snapshot, { owner, profile } = s;
  const position = { id: profile.regionId, controller: baltic, sovereign: moscow };
  const a = { id: "withdrawal", version: 1, warId: owner.warId, from: baltic, to: moscow,
    regionId: position.id, terms: ["withdraw-occupying-forces", "recognition"],
    issuedOn: owner.date, expiresBefore: "1942-10-09", status: "superseded" };
  const b = { ...a, id: "revision-b", terms: ["permanent-annexation"], status: "open" };
  owner.region = position;
  owner.exchange = { letters: [{ promptId: "a", replaces: null, position, offer: a },
    { promptId: "b", replaces: "a", position, offer: b }], replies: [] };
  owner.pendingOffer = structuredClone(b);
  s.delivery = { ...profile, promptId: "b", offer: structuredClone(b) };
  s.proposal = { ...b, kind: "record-offer", campaignId: owner.campaignId,
    offerId: b.id, intent: "seek-annexation" };
  s.mandate = { ...profile, actor: moscow, id: "policy", backed: "withdraw-for-recognition" };
  s.disclosure = { ...profile, actor: moscow, sourceId: "brief", offerId: b.id, version: 1, terms: b.terms };
  return x;
}
