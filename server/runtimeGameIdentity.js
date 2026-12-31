/*! Open Historia - pin runtime asset PUTs to their originating campaign. */
// Shared by the packaged desktop server and Vite's web/Android IndexedDB store.
// A missing expected ID is legacy/unbound (not authorization to infer an ID).
export const RUNTIME_EXPECTED_GAME_HEADER = "X-OpenHistoria-Game-Id";

export class RuntimeGameIdentityConflictError extends Error {
  constructor(expected, actual) {
    super(`Runtime write belongs to game "${expected}", but "${actual || "no game"}" is active; nothing was written.`);
    this.name = "RuntimeGameIdentityConflictError";
  }
}

export const assertRuntimeGameIdentity = (expectedGameId, currentGameId) => {
  const expected = String(expectedGameId ?? "").trim();
  if (!expected) return; // Legacy callers and the deliberate first-game auto-creation route.
  const current = String(currentGameId ?? "").trim();
  if (expected !== current) throw new RuntimeGameIdentityConflictError(expected, current);
};
