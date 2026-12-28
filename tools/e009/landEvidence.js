// E009/1 offline exercise only. The test owner supplies audience and a pinned
// commit. A chat message cannot select these, grant sight or change the turn.
import { runtimeAssetEtag } from "../../server/runtimeAssetEtags.js";
import { describeTerritoryForConversation } from "../../src/Game/AI/standingContext.js";
import { battlefieldContext } from "../../src/runtime/warDiplomacy/battlefield.js";
import { addGameDays } from "../../src/runtime/gameDates.js";
import { current, sample } from "./landTurnFixture.js";

function committedCity({ game, world }, pin) {
  const { landProof, ...surface } = world;
  const { positionTag, ...position } = landProof;
  const { opening, receipts } = position;
  const { region, war, campaignId } = sample;
  const elapsed = world.forces.clock - opening.forces.clock;
  if (pin.campaignId !== campaignId || opening.campaignId !== campaignId ||
      pin.date !== game.gameDate || pin.revision !== game.canonicalCommitRevision ||
      position.version !== 1 || world.wars.length !== 1 || world.wars[0].id !== war.id ||
      !Number.isInteger(elapsed) || elapsed < 0 || elapsed > 7 ||
      addGameDays(opening.start, elapsed) !== pin.date ||
      (receipts.length ? positionTag !== runtimeAssetEtag([position, surface]) : elapsed !== 0)) {
    throw new Error("Unmatched land commit");
  }
  let controller = opening.control[region.id];
  const sovereign = opening.sovereignty[region.id];
  let last = opening.start;
  for (const flip of world.flips) {
    if (flip.regionId !== region.id) continue;
    if (flip.kind !== "control" || flip.from !== controller || flip.date < last || flip.date >= pin.date) {
      throw new Error("Inconsistent control history");
    }
    last = flip.date;
    controller = flip.to;
  }
  if (controller !== world.control[region.id] || sovereign !== world.sovereignty[region.id] ||
      ![controller, sovereign].every(p => [...war.sideA, ...war.sideB].includes(p))) {
    throw new Error("Inconsistent standing");
  }
  return { controller, sovereign };
}

export async function readLandEvidence({ campaignId, viewer, shared, date, revision }) {
  const { region, contract, war, parties, viewer: subject } = sample;
  const pin = { campaignId, date, revision };
  const city = committedCity(current(), pin);
  const scope = { ...pin, contract, warId: war.id, regionId: region.id, label: region.label,
    subject, viewer, shared, parties };
  // Exercise assumption: both belligerents directly confirm current control
  // on each read. Only title is public. No inference about forces or losses.
  const reports = ["controller", "sovereign"].map(field => ({
    ...pin, warId: war.id, regionId: region.id, field, value: city[field],
    audience: field === "sovereign" ? "public" : [...war.sideA, ...war.sideB],
    observedOn: date, knownOn: date, sourceId: "exercise-" + revision + "-" + field,
  }));
  const filtered = battlefieldContext(scope, reports);
  if (!filtered) throw new Error("Invalid exercise audience");
  const { facts, summary } = filtered;
  const { controller, sovereign } = facts;
  // The legacy formatter can infer a missing party from catalog defaults.
  // Never pass a partial row or an unfiltered world to it.
  let standing = "";
  if (controller.status === "fresh" && sovereign.status === "fresh") {
    standing = await describeTerritoryForConversation({
      regionOwnershipOverrides: { [region.id]: controller.value },
      regionSovereigntyOverrides: { [region.id]: sovereign.value },
    }, () => [{ id: region.id, name: region.label, country: sovereign.value }], [viewer, subject]);
  }
  const context = [standing, summary].filter(Boolean).join("\n");
  if (context.length > 1800) throw new Error("Exercise context overflow");
  committedCity(current(), pin);
  // Only context is candidate prompt text. Facts and pin remain QA evidence.
  // The common example has bilateral visibility and a designated Soviet recipient.
  const direct = !shared && viewer === region.sovereign && sample.message.visibility === "bilateral";
  return { ...pin, facts, context, message: direct ? sample.message.text : null };
}
