/*! Open Historia - optional expected-game fence for native World writes. AGPL-3.0-or-later. */
// Shared by Desktop and the Web/Android store. An omitted fence preserves the
// existing runtime writer contract; malformed or mismatched fences fail closed.
// This is target identity, not authentication or permission to edit World.
import { sha256 } from "@noble/hashes/sha2.js";
import { assertActorStamp } from "./runtimeActorTransition.js";

// Route edits replace a whole World. Match the document the UI actually
// read, before normalization adds map claims, defaults or derived fields.
export const worldWriteBasis = (raw) => {
  const bytes = new TextEncoder().encode(JSON.stringify(raw));
  return Array.from(sha256(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
};

// Called inside the serialized store write, after actor and campaign checks.
export const assertWorldWriteBasis = (key, basis, actor, game, current) => {
  if (key !== "world" || typeof actor !== "string" || typeof basis !== "string"
    || !/^[0-9a-f]{64}$/.test(basis) || !current || Array.isArray(current) || typeof current !== "object") {
    throw new Error("Invalid World write precondition.");
  }
  assertActorStamp(JSON.parse(actor), game);
  if (basis !== worldWriteBasis(current)) throw new Error("The world changed. Review your orders and try again.");
};

export const assertExpectedRuntimeWorldGame = (assetKey, expectedGameId, activeGameId) => {
  if (expectedGameId === undefined) return;
  if (assetKey !== "world" || typeof expectedGameId !== "string"
    || !expectedGameId || expectedGameId !== expectedGameId.trim()) {
    throw new Error("Invalid expected game identity for a World write.");
  }
  if (activeGameId !== expectedGameId) {
    throw new Error(`World write belongs to game "${expectedGameId}", but "${activeGameId || "(none)"}" is active.`);
  }
};
