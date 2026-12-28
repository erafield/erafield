/*! Open Historia - content-addressed runtime asset preconditions. */
// Pure synchronous helper, shared by packaged server/ and Vite/IndexedDB.
// A hash describes the JSON STORED for a Game-owned asset, not a normalized
// presentation copy or the simulation's round/date.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

const CONDITIONABLE_GAME_ASSETS = new Set([
  "actions", "advisor", "chat", "colors", "events", "game", "prompts",
  "world", "intercepts", "shared", "flags", "tags", "institutionLogos",
]);

export const supportsRuntimeAssetIfMatch = (key) => CONDITIONABLE_GAME_ASSETS.has(key);

const utf8 = new TextEncoder();
export const runtimeAssetEtag = (stored) => {
  const payload = stored === undefined ? "missing" : `json:${JSON.stringify(stored)}`;
  return `"oh-sha256-${bytesToHex(sha256(utf8.encode(payload)))}"`;
};
export const isRuntimeAssetEtag = (tag) => /^"oh-sha256-[0-9a-f]{64}"$/.test(String(tag ?? ""));

export class RuntimeAssetVersionConflictError extends Error {
  constructor(key) {
    super(`The stored ${key} document changed since it was read; refusing to overwrite newer data.`);
    this.name = "RuntimeAssetVersionConflictError";
  }
}
export class RuntimeAssetVersionHeaderError extends Error {
  constructor() {
    super("Invalid or unsupported If-Match header for a runtime asset write.");
    this.name = "RuntimeAssetVersionHeaderError";
  }
}

export const assertRuntimeAssetIfMatch = (key, supplied, stored) => {
  if (supplied === undefined || supplied === null) return; // legacy API compatibility
  if (!supportsRuntimeAssetIfMatch(key) || !isRuntimeAssetEtag(supplied)) {
    throw new RuntimeAssetVersionHeaderError();
  }
  if (supplied !== runtimeAssetEtag(stored)) throw new RuntimeAssetVersionConflictError(key);
};
