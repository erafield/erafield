// Independent synthetic grants for WAR-1/008 decisions. No native journal IDs.
import { baltic, moscow, neutral } from "./conversationFixture.js";
import { claim, agenda } from "./outcomeFixture.js";
import { describeTerritoryFor } from "../../Game/AI/standingContext.js";
import { buildWarStatsBlock, describePeaceTalk, OWN_WARS_HEADING } from "../../Game/AI/warStatsPrompt.js";
import { buildIdleConversationBrief } from "../idleConversationContext.js";

export function correspondenceCase(name = "split", caller = "direct") {
  const date = name === "stop" ? "1942-10-04" : "1942-10-03";
  const revision = 1, receipt = "exercise-009-" + name;
  const campaignId = "four", warId = "east", regionId = "city", viewer = moscow;
  const parties = [baltic, moscow, neutral], listener = baltic, threadId = "letters";
  const pin = { campaignId, warId, viewer, date, revision, receipt, roleEpoch: 1 };
  const audience = { viewer, caller, listeners: [listener], threadId, bilateralOnly: true };
  const grant = { ...pin, caller, regionId, listener, threadId, state: "active" };
  const war = { id: warId, status: "active", sideA: [baltic], sideB: [moscow] };
  const scope = { contract: "E009/1", campaignId, warId, regionId, viewer, subject: baltic,
    label: "Leningrad", date, revision, parties, shared: false };
  const reports = ["sovereign", "controller"].map(field => ({ campaignId, warId, regionId,
    field, value: field === "controller" && name === "both" ? baltic : moscow,
    observedOn: date, knownOn: date, revision, receipt, sourceId: name + "-" + field,
    audience: field === "sovereign" ? "public" : [baltic, moscow] }));
  const chat = { id: threadId, player: baltic, countries: [{ name: moscow }], messages: [
    { id: "cable", date, visibility: "bilateral", text: claim },
    { id: "old", date, text: "ARCHIVED-PORT", speaker: baltic },
  ] };
  const snapshot = { pin, audience, chat, profile: grant,
    historyGrant: { ...grant, sourceReceipt: receipt, messageId: "cable", body: claim },
    battlefield: { scope, reports, history: [{ date, revision, receipt }] },
    owner: { ...pin, listener, threadId, parties, source: "exchange", war } };
  const other = "Northern Republic";
  const current = { ...pin, regionId, agenda, access: "public", route: structuredClone(audience),
    requestId: "generation-1", reportIds: reports.map(r => r.sourceId),
    legacyGrant: { ...grant, otherWarId: "east-2", otherRegionId: "city-2", opponent: other,
      complete: true } };
  const world = {
    wars: [war, { id: "east-2", status: "active", sideA: [moscow], sideB: [other] }],
    warWeariness: [{ country: moscow, value: 18 }, { country: other, value: 27 }],
    warResources: [{ country: moscow, value: 70 }],
    regionOwnershipOverrides: { city: baltic, "city-2": other },
    regionSovereigntyOverrides: { city: moscow, "city-2": moscow },
    peaceOffers: [{ id: "old", warId, from: baltic, to: moscow, round: 1, chatId: threadId,
      status: "superseded", terms: { conditions: ["ARCHIVED-PORT"] } }],
  };
  const catalog = [{ id: regionId, country: moscow, name: "Leningrad" },
    { id: "city-2", country: moscow, name: "North Harbour" }];
  return { snapshot, current, world, catalog };
}

// Deliberately unsafe ordinary sections for comparison only.
export function unfiltered({ snapshot, current, world, catalog }) {
  const direct = current.route.caller === "direct";
  return {
    agenda: current.agenda,
    territory: describeTerritoryFor(world, catalog, [moscow, baltic]),
    wars: buildWarStatsBlock({ world, countries: [moscow],
      ...(direct ? { heading: OWN_WARS_HEADING, max: 1800 } : { max: 2000 }) }),
    peace: direct ? describePeaceTalk({ world, speaker: moscow, player: baltic, form: "line" }) : "",
    conversation: direct ? snapshot.chat.messages.map(m => m.text) : buildIdleConversationBrief([snapshot.chat]).text,
  };
}

export function council(x) {
  Object.assign(x.current.route, { caller: "council", threadId: "collective",
    listeners: [baltic, neutral], bilateralOnly: false });
  return x;
}
