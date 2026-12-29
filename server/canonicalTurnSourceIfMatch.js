/*! Open Historia Beta P0.2q - six-domain source preconditions for whole-turn commits. */
// Single-asset World/Events edits do not bump the canonical Game revision.
// Resolved scenes may therefore supply fingerprints of every source document.
// All six comparisons must happen WITHIN the storage owner's publication
// boundary, before its durable journal or IndexedDB transaction writes.
// Legacy callers omit ifMatch and retain their established revision-CAS path.
import {
  assertRuntimeAssetIfMatch, isRuntimeAssetEtag, RuntimeAssetVersionHeaderError,
} from "./runtimeAssetEtags.js";

export const CANONICAL_TURN_ASSETS = Object.freeze([
  "actions", "chat", "events", "game", "colors", "world",
]);

export const validateCanonicalTurnSourceIfMatch = (ifMatch) => {
  if (ifMatch === undefined) return null;
  if (!ifMatch || typeof ifMatch !== "object" || Array.isArray(ifMatch)
    || Object.keys(ifMatch).length !== CANONICAL_TURN_ASSETS.length
    || !CANONICAL_TURN_ASSETS.every((key) => Object.hasOwn(ifMatch, key)
      && isRuntimeAssetEtag(ifMatch[key]))) {
    throw new RuntimeAssetVersionHeaderError();
  }
  return ifMatch;
};

export const assertCanonicalTurnSourceIfMatch = (ifMatch, readStored) => {
  const verified = validateCanonicalTurnSourceIfMatch(ifMatch);
  if (!verified) return;
  if (typeof readStored !== "function") throw new TypeError("Turn source check needs a stored-asset reader.");
  for (const key of CANONICAL_TURN_ASSETS) {
    assertRuntimeAssetIfMatch(key, verified[key], readStored(key));
  }
};
