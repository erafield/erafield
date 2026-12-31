/*! erafield - scripted history recovery. AGPL-3.0-or-later (see LICENSE). */
// A bounded, per-campaign crash journal for a held decision. Contains only
// checked native receipts, never model prompts, explanations or save data.
// The accepted save remains authoritative. Abandoned branches are forgotten.
import { historyPendingValid } from "./scriptedHistoryPlan.js";

const encode = async value => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
};
const list = rows => Array.isArray(rows) ? rows : [];
const keyOf = id => "erafield:history:v1:" + encodeURIComponent(id);
const record = value => Boolean(value && typeof value === "object" && !Array.isArray(value));
const maxBytes = 512 * 1024;
const oversized = raw => raw.length > maxBytes || new TextEncoder().encode(raw).byteLength > maxBytes;
const invalid = () => new Error("Saved history checks could not be verified. Restore the last safe turn before retrying.");

// Hash only inputs read by the history gate. Never depend on a global search
// index, recent unrelated chat, or a changing order of async requests.
export const historyScope = async ({ campaignId, game, world, events, date, resolvedState, direction }) => encode([
  "history-v1", campaignId, game.round, game.gameDate, game.country, game.playerControl,
  game.scriptedEventDates, direction?.scriptedEvents, date, resolvedState, world.politicalActors, world.polityOverrides,
  world.ownerCodes, world.wars, world.puppets, world.institutions, world.regionOwnershipOverrides,
  world.customRegions, Object.keys(world.countryStats ?? {}), Object.keys(world.powerStatus?.byPolity ?? {}),
  list(events).map(e => [e.id, e.date, e.title, e.description, e.summary, e.text, e.source,
    e.headline, e.name, e.draft, e.accepted, e.status, !!e.trigger, !!e.outcomes,
    e.kind, e.audience, e.visibility, e.hidden, e.private, e.secret, e.classified, e.public, e.campaignId, e.historyEvidenceExcluded]),
]);

export function forgetHistoryRecovery(campaignId, storage) {
  if (!campaignId) return;
  try { (storage ?? globalThis.localStorage)?.removeItem(keyOf(campaignId)); }
  catch { /* Committed and restored games always outrank cached decisions. */ }
}

export function historyRecovery(campaignId, round, storage = globalThis.localStorage) {
  if (!campaignId || !storage) throw new Error("Local storage is unavailable for history checks.");
  const key = keyOf(campaignId);
  const read = () => {
    const raw = storage.getItem(key);
    if (raw == null) return {};
    try {
      if (oversized(raw)) throw invalid();
      const saved = JSON.parse(raw);
      if (!record(saved) || !Object.hasOwn(saved, "round") || !record(saved.entries)) throw invalid();
      if (saved.round !== round) return {};
      return saved.entries;
    } catch { throw invalid(); }
  };
  const rowsFor = (data, scope) => {
    if (!scope || scope in Object.prototype) throw invalid();
    if (!Object.hasOwn(data, scope)) return {};
    if (!record(data[scope]) || !Object.keys(data[scope]).length) throw invalid();
    return data[scope];
  };
  return {
    async restore(scope) {
      const entries = rowsFor(read(), scope);
      for (const [id, row] of Object.entries(entries)) {
        if (!id || id in Object.prototype || !await historyPendingValid(row)) throw invalid();
      }
      return entries;
    },
    keep(scope, pending) {
      const entries = read();
      if (!Object.keys(pending).length) return;
      entries[scope] = { ...rowsFor(entries, scope), ...pending };
      const raw = JSON.stringify({ round, entries });
      if (oversized(raw)) throw new Error("History checks need a shorter jump.");
      try { storage.setItem(key, raw); }
      catch { throw new Error("Cannot save the pending history check on this device. Free local storage and retry."); }
    },
  };
}
