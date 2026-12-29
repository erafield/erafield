/*! Open Historia - canonical storage generation checks shared by desktop and web. */
// This revision is a storage generation, NOT a gameplay round or date.
// The existing whole-turn journal (desktop) / IndexedDB game transaction (web)
// owns publishing it with the other six canonical domains.
export const CANONICAL_COMMIT_REVISION_FIELD = "canonicalCommitRevision";

export class CanonicalRevisionConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = "CanonicalRevisionConflictError";
  }
}

const hasRevision = (value) => Boolean(value) && typeof value === "object"
  && Object.prototype.hasOwnProperty.call(value, CANONICAL_COMMIT_REVISION_FIELD);

export const storedCanonicalCommitRevision = (game) => {
  if (!hasRevision(game)) return 0; // Unversioned legacy save, before first new commit.
  const value = game[CANONICAL_COMMIT_REVISION_FIELD];
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error("Stored canonical turn revision is invalid; refusing to overwrite this save.");
  }
  return value;
};

export const nextCanonicalCommitRevision = (payload, currentGame) => {
  const current = storedCanonicalCommitRevision(currentGame);
  const base = Object.prototype.hasOwnProperty.call(payload ?? {}, "baseRevision")
    ? payload.baseRevision
    : payload?.game?.[CANONICAL_COMMIT_REVISION_FIELD];
  // One-time compatibility for older, unversioned games. After a first commit,
  // every next publication must carry the preceding generation explicitly.
  const expected = base == null && current === 0 ? 0 : base;
  if (!Number.isSafeInteger(expected) || expected < 0 || expected !== current) {
    throw new CanonicalRevisionConflictError(
      `Canonical turn revision conflict: expected base ${String(expected)}, current ${current}. Refusing a stale or unversioned turn.`,
    );
  }
  if (current === Number.MAX_SAFE_INTEGER) {
    throw new Error("Canonical turn revision exhausted; refusing to wrap or reset it.");
  }
  return current + 1;
};

// Single-document game writes are not canonical turn commits. They must never
// change the storage generation, even if an older caller sends a stale game
// object, or an imported/AI-produced payload tries to choose its own revision.
export const preserveCanonicalCommitRevision = (submittedGame, currentGame) => {
  const next = { ...submittedGame };
  if (hasRevision(currentGame)) {
    next[CANONICAL_COMMIT_REVISION_FIELD] = storedCanonicalCommitRevision(currentGame);
  } else {
    delete next[CANONICAL_COMMIT_REVISION_FIELD];
  }
  return next;
};
