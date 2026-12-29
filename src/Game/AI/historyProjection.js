/*! erafield - detached history boundary. AGPL-3.0-or-later. */
import { applyEventImpactsToWorld, normalizeEvents } from "../../runtime/gameState.js";
import { compareGameDates, isGameDate } from "../../runtime/gameDates.js";
import { resolveScriptedPolityIdentity } from "../../runtime/polityIdentity.js";
import { screenTerritoryBasis } from "../../runtime/territoryBasis.js";

const list = value => Array.isArray(value) ? value : [];
const families = ["polityChanges", "regionTransfers", "regionControlOps", "regionClaims"];
const requireProjection = (ok, issue) => {
  if (!ok) throw new Error("Cannot verify history at this date: " + issue + ".");
};

// The ledger has already advanced wars, diplomacy, institutions, political
// actors and identity renames. Apply only the missing map and lifecycle rows
// to a detached copy. In particular never repeat a political or player order.
export function projectHistoryWorld({ world, ledgerWorld, payload, regionCatalog, colors }) {
  requireProjection(world && ledgerWorld && Array.isArray(payload?.events), "missing opening ledger");
  const events = [];
  let previous = "";
  for (const event of payload.events) {
    requireProjection(families.every(key => event?.impacts?.[key] == null || Array.isArray(event.impacts[key])),
      "invalid map operation list");
    const impacts = Object.fromEntries(families.map(key => [key, list(event?.impacts?.[key])]));
    if (!families.some(key => impacts[key].length)) continue;
    requireProjection(isGameDate(event.date) && (!previous || compareGameDates(previous, event.date) <= 0)
      && (!payload.stopDate || compareGameDates(event.date, payload.stopDate) <= 0), "invalid map chronology");
    previous = event.date;
    events.push({ id: event.id, date: event.date, title: event.title, description: event.description, impacts });
  }
  if (!events.length) return ledgerWorld;

  const normalized = normalizeEvents(events);
  requireProjection(normalized.length === events.length, "missing map event");
  const regions = new Map();
  for (const row of list(regionCatalog)) regions.set(row.id, !regions.has(row.id));
  const lifecycle = new Map();
  for (const [index, event] of normalized.entries()) {
    const impacts = event.impacts;
    for (const key of families) {
      requireProjection(list(impacts?.[key]).length === events[index].impacts[key].length, "incomplete map operation");
      if (key === "polityChanges") continue;
      for (const [i, row] of impacts[key].entries()) {
        requireProjection(!events[index].impacts[key][i].wholeCountry && regions.get(row.regionId), "unresolved region");
      }
    }
    requireProjection(!screenTerritoryBasis(impacts).actions.length, "unscreened territory change");
    for (const [i, row] of impacts.polityChanges.entries()) {
      const raw = events[index].impacts.polityChanges[i];
      const operation = String(raw.operation || raw.op || raw.action || "update").trim().toLowerCase();
      requireProjection(operation === row.operation && (operation !== "rename" || row.name), "invalid polity change");
      if (!["create", "restore", "dissolve"].includes(row.operation)) continue;
      const key = resolveScriptedPolityIdentity(ledgerWorld, row.code) || row.code;
      lifecycle.set(key, row.operation);
    }
  }

  const result = applyEventImpactsToWorld({
    world: structuredClone(ledgerWorld), colors, events, regionCatalog,
  }).world;
  // Native settlement may refuse a dissolution, for example when it would
  // orphan a region. A refused change must never support a subsequent verdict.
  for (const [key, operation] of lifecycle) {
    const status = result.polityOverrides?.[key]?.status;
    requireProjection(operation === "dissolve" ? status === "dissolved"
      : Boolean(resolveScriptedPolityIdentity(result, key)), "unsettled polity change");
  }
  return result;
}

// Preserve the inputs used at the last decision boundary, before the final
// directors, authority checks and curation can drop or alter an earlier fact.
// Exclude unrelated narration and units. Narrative citations have their own
// identity and visibility checks in confirmHistoryReceipts.
const proofFamilies = [...families, "politicalActorOps", "institutionLifecycleOps"];
const proofLedgers = ["warUpdates", "puppetUpdates"];
const digest = async data => {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  const result = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2, "0")).join("");
};

const projectedEffects = (events, originalId) => {
  const rows = [];
  for (const event of events) {
    if (!proofFamilies.some(key => list(event.impacts?.[key]).length)) continue;
    const impacts = Object.fromEntries(proofFamilies.map(key => [key, list(event.impacts?.[key])]));
    const [normalized] = normalizeEvents([{ ...event, impacts }]);
    requireProjection(normalized?.impacts && isGameDate(normalized.date), "invalid projected source");
    const operations = proofFamilies.map(key => {
      const entries = normalized.impacts[key];
      requireProjection(entries.length === impacts[key].length, "lost projected operation");
      // A country's name and aliases affect identity resolution. Ordinary
      // statistics on an update do not enter a political or territorial gate.
      if (key === "polityChanges") return entries
        .filter(row => row.operation !== "update" || row.name || row.aliases.length)
        .map(row => [row.operation, row.code, row.name, row.aliases]);
      return entries;
    });
    if (operations.some(group => group.length)) rows.push([originalId(event.id), normalized.date, operations]);
  }
  return rows;
};

const ledgerFacts = (updates, originalId) => updates.map(update => {
  // Segment-local indexes are discarded once a record has stable event IDs.
  // Never fingerprint their ordinal positions as campaign event identities.
  requireProjection(update && typeof update === "object", "invalid projected ledger");
  const { eventIndexes, eventIds, ...facts } = update;
  return [facts, list(eventIds).map(originalId), list(eventIds).length ? [] : list(eventIndexes)];
});

export async function historyProjectionProof(events, segments = []) {
  const ids = events.map(event => event.id);
  requireProjection(ids.every(Boolean) && new Set(ids).size === ids.length, "ambiguous segment event identity");
  const rows = projectedEffects(events, id => id);
  const ledgers = proofLedgers.map(key => segments.flatMap(segment => list(segment[key])));
  const counts = ledgers.map(entries => entries.length);
  const hash = await digest([rows, ...ledgers.map(entries => ledgerFacts(entries, id => id))]);
  return { ids, counts, hash, through: segments.at(-1)?.stopDate || "" };
}

export async function verifyHistoryProjection(proof, after, idMap, updates = {}) {
  if (!proof) return;
  const original = new Map();
  for (const id of proof.ids) {
    // Once canonical allocation runs, a dropped source cannot be rescued
    // by an old saved event sharing its temporary id.
    if (idMap.size && !idMap.has(id)) continue;
    const canonical = idMap.get(id) || id;
    requireProjection(!original.has(canonical), "merged projected identities");
    original.set(canonical, id);
  }
  if (proof.through) {
    const generated = new Set(idMap.values());
    const additions = after.filter(event => generated.has(event.id) && !original.has(event.id)
      && compareGameDates(event.date, proof.through) <= 0);
    requireProjection(!projectedEffects(additions, id => id).length, "new backdated effects");
  }
  const earlier = after.filter(event => original.has(event.id));
  const retained = new Set(earlier.map(event => event.id));
  requireProjection(retained.size === earlier.length, "duplicate retained event");
  const sourceId = id => {
    requireProjection(retained.has(id), "missing projected ledger source");
    return original.get(id);
  };
  const rows = projectedEffects(earlier, sourceId);
  const ledgers = proofLedgers.map((key, index) =>
    ledgerFacts(list(updates[key]).slice(0, proof.counts[index]), sourceId));
  requireProjection(await digest([rows, ...ledgers]) === proof.hash, "projected facts changed during review");
}
