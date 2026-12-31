// E009/1 synthetic negative controls, deliberately unsafe inputs for native helpers.
import { buildIdleActorBundle } from "../../Game/AI/idleDiplomaticKnowledge.js";
import { buildIdleDiplomacyPoliticalDecisionSet, idleDiplomacyPoliticalContextText } from "../../Game/AI/idlePoliticalDiplomacyContext.js";
import { buildBoundedPoliticalDecisionContextSet } from "../../Game/AI/politicalDecisionContext.js";
import { buildWarStatsBlock } from "../../Game/AI/warStatsPrompt.js";
import { legacyInput, baltic, moscow, neutral } from "./conversationFixture.js";

export function idleFixture() {
  const { world } = legacyInput();
  // Simulate accidental crossing of E009 status into a legacy record.
  world.peaceOffers[1].status = "superseded";
  const byPolity = Object.fromEntries([baltic, moscow, neutral].map(polityKey => [polityKey, {
    polityKey, government: { form: "Republic" },
    domesticPressures: [polityKey === neutral ? "REVOKED-BRIEFING" : "PRIVATE-" + polityKey],
  }]));
  world.politicalActors = { schemaVersion: 6, byPolity };
  return { game: { country: baltic, gameDate: "1942-10-03", round: 7 }, world };
}

export function inspectIdle(bundle, speaker) {
  const scoped = buildIdleActorBundle(bundle, speaker);
  const decisions = buildIdleDiplomacyPoliticalDecisionSet(scoped, { speaker });
  const { world } = scoped;
  return {
    actor: speaker, control: world.regionOwnershipOverrides, weariness: world.warWeariness,
    offers: world.peaceOffers, political: idleDiplomacyPoliticalContextText(decisions),
    statistics: buildWarStatsBlock({ world, countries: [speaker], max: 2000 }),
  };
}

export const combinedCouncil = world => buildBoundedPoliticalDecisionContextSet(world, {
  actorPolities: [moscow, neutral], maxActors: 6, perActorMaxChars: 900, maxTotalChars: 6000,
  counterpartByActor: { [moscow]: neutral, [neutral]: moscow },
}).text;
