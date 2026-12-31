// Offline section selection for the ordinary leader and idle callers.
// Inputs are authenticated by the owner. Never feed an assembled prompt,
// archived conversation or global summary back into these slots.
import { ordinaryInput } from "./ordinaryInput.js";
import { describeTerritoryFor } from "../../Game/AI/standingContext.js";
import { buildWarStatsBlock, OWN_WARS_HEADING } from "../../Game/AI/warStatsPrompt.js";

const key = s => typeof s === "string" && s.length > 0 && s.trim() === s;
function unique(rows, field, id) {
  const found = Array.isArray(rows) ? rows.filter(row => row?.[field] === id) : [];
  return found.length === 1 ? found[0] : null;
}

function metric(rows, country) {
  const value = unique(rows, "country", country)?.value;
  return Number.isFinite(value) && value >= 0 && value <= 100 ? { country, value } : null;
}

// This exercise authorizes one complete unrelated two-party war, one
// contested region and explicit national figures. Missing data must not
// become zero losses, full stores or a recommendation about an E009 war.
function unrelated({ current, snapshot, world, catalog }) {
  const { legacyGrant: grant, route, viewer } = current;
  const empty = { territory: "", wars: "" };
  if (grant?.state !== "active" || grant.complete !== true || !world
    || !["direct", "idle"].includes(route.caller) || route.bilateralOnly !== true
    || route.listeners.length !== 1 || route.listeners[0] !== grant.listener
    || route.caller !== grant.caller || route.threadId !== grant.threadId
    || !key(grant.threadId) || !key(grant.listener) || viewer === grant.listener
    || snapshot.owner?.threadId !== grant.threadId || snapshot.owner?.listener !== grant.listener
    || snapshot.battlefield.scope.shared !== false || snapshot.audience.bilateralOnly !== true
    || snapshot.audience.threadId !== grant.threadId || snapshot.audience.caller !== grant.caller
    || snapshot.audience.listeners?.length !== 1 || snapshot.audience.listeners[0] !== grant.listener
    || !["campaignId", "receipt", "revision", "date", "roleEpoch", "warId", "regionId", "viewer"]
      .every(k => grant[k] === current[k] && (k === "regionId" || snapshot.owner[k] === current[k]))) return empty;

  const { otherWarId: id, otherRegionId: region, opponent } = grant;
  if (![id, region, opponent].every(key) || id === current.warId || region === current.regionId
    || [viewer, grant.listener].includes(opponent)) return empty;
  const war = unique(world.wars, "id", id);
  const place = unique(catalog, "id", region);
  const sides = [war?.sideA, war?.sideB];
  if (war?.status !== "active" || !key(place?.name)
    || !sides.every(side => Array.isArray(side) && side.length === 1)
    || ![viewer, opponent].every(p => sides.some(side => side[0] === p))) return empty;
  const controller = world.regionOwnershipOverrides?.[region];
  const sovereign = world.regionSovereigntyOverrides?.[region];
  const weariness = [viewer, opponent].map(p => metric(world.warWeariness, p));
  const supplies = metric(world.warResources, viewer);
  if (!weariness.every(Boolean) || !supplies || ![controller, sovereign].every(p => [viewer, opponent].includes(p))) return empty;

  // Stats also scan offers, battlefields by participant, air strikes and
  // country-wide obligations. A filtered wars array alone is insufficient.
  const selected = {
    wars: [{ id, status: war.status, sideA: [...war.sideA], sideB: [...war.sideB] }],
    regionOwnershipOverrides: { [region]: controller },
    regionSovereigntyOverrides: { [region]: sovereign },
    warWeariness: weariness, warResources: [supplies],
  };
  return {
    territory: describeTerritoryFor(selected, [{ id: region, name: place.name, country: sovereign }], [viewer]),
    wars: buildWarStatsBlock({ world: selected, countries: [viewer],
      ...(route.caller === "direct" ? { heading: OWN_WARS_HEADING, max: 1800 } : { max: 2000 }) }),
  };
}

function assemble(input) {
  const { current, snapshot } = input ?? {};
  const field = snapshot?.battlefield;
  if (!key(current?.requestId) || !field || !Array.isArray(field.reports)) return null;
  const allowed = new Set(Array.isArray(current.reportIds) ? current.reportIds : []);
  const reports = field.reports.filter(r => key(r?.sourceId) && allowed.has(r.sourceId)
    && unique(field.reports, "sourceId", r.sourceId) === r);
  // The pending row and its delivery may both be from a superseded prompt.
  // Require independent current authorization for this exact offer version.
  const { delivery } = snapshot;
  const live = current.reviewGrant;
  const authorized = live?.state === "active" && key(live.promptId)
    && live.promptId === delivery?.promptId && live.offerId === delivery.offer?.id
    && live.version === delivery.offer?.version && live.regionId === current.regionId
    && ["campaignId", "receipt", "revision", "date", "roleEpoch", "warId", "viewer"]
      .every(k => live[k] === current[k]);
  const decision = ordinaryInput({ current, snapshot: { ...snapshot,
    delivery: authorized ? delivery : null, battlefield: { ...field, reports } } });
  if (!decision) return null;
  // One authorized conversation and one review slot, even when empty.
  // Never run describePeaceTalk or buildIdleConversationBrief on the raw pair.
  const sections = { decision, ...unrelated(input) };
  // Owner rotates requestId on invalidation, including Undo/reapply. Bind
  // the exact destination and current proposal prompt outside model input.
  const binding = JSON.stringify([current.requestId, current.campaignId, current.warId, current.regionId,
    current.viewer, current.roleEpoch, current.date, current.revision, current.receipt,
    current.route, current.reportIds, snapshot.historyGrant?.messageId, snapshot.delivery?.promptId,
    current.legacyGrant?.otherWarId, current.legacyGrant?.otherRegionId]);
  return { sections, binding };
}

export function prepareCorrespondence(input) {
  const prepared = assemble(input);
  if (!prepared) return null;
  const original = JSON.stringify(prepared.sections);
  return {
    sections: prepared.sections,
    stillCurrent(fresh) {
      const next = assemble(fresh);
      return next?.binding === prepared.binding && JSON.stringify(next.sections) === original
        && JSON.stringify(prepared.sections) === original;
    },
  };
}
