// erafield E009. Internal, single-player fixture only. No route accepts a client archive.
// Executed synchronously by the desktop owner after recovery and before journal acceptance.
import { isDeepStrictEqual } from "node:util";
import { assertCanonicalTurnSourceIfMatch, CANONICAL_TURN_ASSETS } from "./canonicalTurnSourceIfMatch.js";
import { nextCanonicalCommitRevision } from "./canonicalCommitRevision.js";
import { actorStamp, assertActorIdentity } from "./runtimeActorTransition.js";
import { runtimeAssetEtag } from "./runtimeAssetEtags.js";
import { assertExtendedTurnSize, prepareTurnRestoreTransaction } from "./turnRestoreTransaction.js";

const check = (ok, why) => { if (!ok) throw new Error("Land turn: " + why); };
const stamp = (gameId, assets, archive) => runtimeAssetEtag([gameId, assets, archive]);

// Recover exactly the accepted archive, never reevaluate a half-written source.
export function verifyLandArchive(journal, gameId) {
  check(journal.gameId === gameId && journal.assets.world?.landProof?.opening?.campaignId === gameId
    && Array.isArray(journal.archive)
    && journal.archive.every(s => s?.campaignId === gameId && s.state)
    && journal.seal === stamp(gameId, journal.assets, journal.archive), "damaged or foreign journal");
}

export function prepareLandArchive(payload, assets, { gameId, currentGame, session, readStored, readArchive }) {
  const who = actorStamp(currentGame);
  const op = payload.restorePoint;
  const undo = op?.kind === "undo";
  check(session?.campaignId === gameId && session.country === who.country && session.revision === who.revision
    && !currentGame.humanCountries?.length && !Object.keys(readStored("shared") ?? {}).length,
    "wrong campaign or controlling actor");
  check((undo || op?.kind === "append") && payload[undo ? "expectedRestoreActor" : "expectedTurnActor"]
    && assets.game.country === who.country && isDeepStrictEqual(assets.game.playerControl, currentGame.playerControl)
    && !assets.game.humanCountries?.length && payload.ifMatch && Number.isSafeInteger(payload.baseRevision),
    "incomplete source or actor change");
  assertExtendedTurnSize(payload);
  const revision = nextCanonicalCommitRevision(payload, currentGame);
  assertCanonicalTurnSourceIfMatch(payload.ifMatch, readStored);
  const archive = readArchive();
  const plan = prepareTurnRestoreTransaction(payload, { gameId, currentGame, archive, readStored });
  check(!Object.keys(plan.auxiliary).length, "no auxiliary writes in this proof");
  if (undo) {
    // Every intervening actor epoch is checked again inside the owner.
    for (let i = 0; i <= op.index; i++) {
      const snap = archive[i];
      check(snap?.campaignId === gameId && snap.round === who.round - i - 1, "invalid archive prefix");
      assertActorIdentity(who, snap.state.game);
    }
    const selected = archive[op.index];
    check(selected.id === op.snapshotId && selected.campaignId === gameId
      && isDeepStrictEqual(assets, selected.state), "restore differs from selected state");
  } else {
    check(!op.snapshot.shared && CANONICAL_TURN_ASSETS.every(k => isDeepStrictEqual(op.snapshot.state[k], readStored(k))),
      "snapshot differs from stored source");
  }
  assets.game = { ...assets.game, canonicalCommitRevision: revision };
  const accepted = { version: 2, kind: "land-proof", gameId, archive: plan.archive,
    seal: stamp(gameId, assets, plan.archive) };
  verifyLandArchive({ ...accepted, assets }, gameId);
  return accepted;
}
