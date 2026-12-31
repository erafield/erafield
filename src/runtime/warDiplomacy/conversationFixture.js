// Offline caller controls using the 002 committed dates, not the earlier
// hypothetical 1/2/6 October sequence. No live campaign, catalog or model.
import { describeTerritoryForConversation } from "../../Game/AI/standingContext.js";
import { buildWarStatsBlock, describePeaceTalk, OWN_WARS_HEADING } from "../../Game/AI/warStatsPrompt.js";

export const baltic = "Baltic Union";
export const moscow = "Soviet Union";
export const neutral = "Neutral Observer";
export const letter = "I trust the view from Leningrad has clarified our position. Ready to talk?";
export const positions = [
  ["1942-10-02", 3, moscow], ["1942-10-03", 4, baltic], ["1942-10-07", 5, moscow],
];

export function example(index = 1, caller = "buildDiplomaticSystemPrompt", viewer = moscow) {
  const [date, revision, owner] = positions[index];
  const scope = {
    contract: "E009/1", campaignId: "fixture-baltic", date, revision, warId: "war-baltic",
    regionId: "region-1", label: "Leningrad", subject: baltic, viewer, parties: [baltic, moscow, neutral],
    shared: caller === "runChatActionBatch",
  };
  const history = positions.slice(0, index + 1).map(([day, rev]) => ({
    date: day, revision: rev, receipt: "committed-" + rev,
  }));
  const reports = ["controller", "sovereign"].map(field => ({
    campaignId: scope.campaignId, warId: scope.warId, regionId: scope.regionId,
    revision, receipt: history.at(-1).receipt, observedOn: date, knownOn: date,
    audience: field === "controller" ? [baltic, moscow] : "public",
    sourceId: "exercise-" + revision + "-" + field, field, value: field === "controller" ? owner : moscow,
  }));
  return { caller, scope, history, reports };
}

export function legacyInput() {
  const war = { id: "war-baltic", status: "active", sideA: [baltic], sideB: [moscow] };
  const world = {
    wars: [war], regionOwnershipOverrides: { "region-1": baltic },
    regionSovereigntyOverrides: { "region-1": moscow }, warWeariness: [{ country: baltic, value: 82 }],
    peaceOffers: [
      { id: "other", warId: "second-war", from: moscow, to: "Third Government", round: 7,
        status: "open", chatId: "elsewhere", terms: { conditions: ["PRIVATE-OTHER-PORT"] } },
      { id: "pair", warId: war.id, from: baltic, to: moscow, round: 7,
        status: "open", chatId: "bilateral", terms: { conditions: ["PRIVATE-PAIR-RAIL"] } },
    ],
  };
  world.wars.push({ id: "second-war", status: "active", sideA: [moscow], sideB: ["Third Government"] });
  return { world, catalog: [{ id: "region-1", name: "Leningrad", country: moscow }] };
}

// Mirror just the overlapping summary slots. No prompt template or transport.
export async function legacySections({ world, catalog }, shared = false) {
  const countries = shared ? [moscow, neutral] : [moscow];
  const territory = await describeTerritoryForConversation(world, () => catalog, [baltic, ...countries]);
  const wars = buildWarStatsBlock({ world, countries, ...(shared ? { max: 2400 } : { heading: OWN_WARS_HEADING, max: 1800 }) });
  const peace = countries.map(speaker => describePeaceTalk({
    world, speaker, player: baltic, form: shared ? "field" : "line",
  })).filter(Boolean);
  return { territory, wars, peace, text: [territory, wars, ...peace].filter(Boolean).join("\n\n") };
}
