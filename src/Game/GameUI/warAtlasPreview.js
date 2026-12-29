import { applyRouteDrafts } from "../../runtime/fronts/warRoomOps.js";
import { assertActorStamp } from "../../../server/runtimeActorTransition.js";

// Same snapshotted front and actor boundary as Issue. No campaign writes.
export function previewWorld({ world, game }, { gameId, stamp, record, routes }, activeId, shared) {
  if (shared || !gameId || gameId !== activeId || !stamp) throw new Error("Reopen the campaign before rehearsing routes.");
  assertActorStamp(stamp, game);
  const result = applyRouteDrafts(world.battlefields, record, routes, {
    player: game.country, date: game.gameDate, wars: world.wars,
  });
  if (result.error) throw new Error(result.error);
  return { ...world, battlefields: result.battlefields };
}
