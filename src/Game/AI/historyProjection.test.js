/*! erafield - detached history boundary cases. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { allocateCanonicalTurnEventIds, remapLedgerEventIds } from "../../runtime/eventIdentity.js";
import { historyProjectionProof, verifyHistoryProjection, projectHistoryWorld } from "./historyProjection.js";
import { evaluateScriptedEventCondition } from "./scriptedEventResolution.js";
import { normalizeEvents, normalizeWorldState } from "../../runtime/gameState.js";
import { advancePoliticalActorPreview } from "../../runtime/politicalEventPreview.js";

const world = normalizeWorldState({
  customRegions: true, ownerCodes: ["Northland", "Southland"],
  polityOverrides: Object.fromEntries(["Northland", "Southland"].map(code => [code, { code, name: code, status: "active" }])),
  regionOwnershipOverrides: { coast: "Northland", port: "Southland" },
  politicalActors: { byPolity: { Southland: { polityKey: "Southland", government: { headOfGovernment: "Chief" } } } },
});
const regionCatalog = [{ id: "coast", country: "Northland" }, { id: "port", country: "Southland" }];
const story = impacts => ({ id: "entry", title: "Test", description: "Test event", date: "1914-09-11", impacts });
const run = (impacts, options = {}) => projectHistoryWorld({
  world, ledgerWorld: world, payload: { events: [story(impacts)] }, regionCatalog, ...options,
});

test("projected founding and cession feed the next gate, leaving the opening world intact", () => {
  const snapshot = structuredClone(world);
  const projected = run({
    polityChanges: [{ operation: "create", code: "Free Coast" }, { operation: "dissolve", code: "Northland" }],
    regionTransfers: [{ regionId: "coast", fromCode: "Northland", toCode: "Free Coast" }],
  });
  assert.deepEqual(world, snapshot);
  for (const condition of [
    { type: "polity_exists", polityId: "Free Coast" },
    { type: "polity_not_exists", polityId: "Northland" },
    { type: "polity_controls_region", polityId: "Free Coast", regionId: "coast" },
  ]) assert.equal(evaluateScriptedEventCondition(condition, projected).matched, true);
});

test("control, sovereignty and contests stay distinct, advanced political state survives", () => {
  const ledgerWorld = structuredClone(world);
  ledgerWorld.politicalActors.byPolity.Southland.government.headOfGovernment = "Successor";
  const projected = run({
    regionControlOps: [
      { op: "control", regionId: "coast", toCode: "Southland", fromCode: "Northland" },
      { op: "contest", regionId: "port", actorCode: "Northland", fromCode: "Southland" },
    ],
    politicalActorOps: [{ op: "set-government", polityKey: "Southland", argsJson: '{"patch":{"headOfGovernment":null}}' }],
  }, { ledgerWorld });
  assert.equal(projected.regionOwnershipOverrides.coast, "Southland");
  assert.equal(projected.regionSovereigntyOverrides.coast, "Northland");
  assert.equal(projected.regionOwnershipOverrides.port, "Southland");
  assert.deepEqual(projected.regionClaimants.port, ["Northland"]);
  assert.equal(projected.politicalActors.byPolity.Southland.government.headOfGovernment, "Successor");
  assert.equal(ledgerWorld.regionOwnershipOverrides.coast, "Northland");
});

test("an already previewed rename cannot recreate a second polity", () => {
  const impacts = { polityChanges: [{ operation: "rename", code: "Northland", name: "Republic of the North" }] };
  const ledgerWorld = advancePoliticalActorPreview(world, [story(impacts)]);
  const projected = run(impacts, { ledgerWorld });
  assert.equal(projected.regionOwnershipOverrides.coast, "Republic of the North");
  assert.equal(projected.polityOverrides.Northland, undefined);
});

test("no map change takes the fast path. Ambiguous maps and refused dissolution hold", () => {
  assert.equal(run({}), world);
  const transfer = { regionTransfers: [{ regionId: "coast", toCode: "Southland" }] };
  assert.throws(() => run(transfer, { regionCatalog: [] }), /unresolved region/);
  assert.throws(() => run(transfer, { regionCatalog: [...regionCatalog, ...regionCatalog] }), /unresolved region/);
  assert.throws(() => run({ regionTransfers: [{ regionId: "coast" }] }), /incomplete map operation/);
  assert.throws(() => run({ polityChanges: [{ operation: "invent", code: "Northland" }] }), /invalid polity change/);
  assert.throws(() => run({ regionTransfers: {} }), /invalid map operation list/);
  assert.throws(() => run({ polityChanges: [{ operation: "dissolve", code: "Northland" }] }), /unsettled polity change/);
});

test("projected map, office, lifecycle and ledger sources survive actual canonical ID remapping", async () => {
  const sources = [story({
    regionTransfers: [{ regionId: "coast", fromCode: "Northland", toCode: "Southland" }],
    polityChanges: [{ operation: "create", code: "Free Coast" }],
    politicalActorOps: [{ op: "set-government", polityKey: "Southland", argsJson: '{"patch":{"headOfGovernment":null}}' }],
  }), { ...story({}), id: "ordinary" }];
  const payload = {
    stopDate: sources[0].date,
    warUpdates: [{ id: "w", op: "start", eventIds: ["entry"], eventIndexes: [0], actors: ["Northland"], opponents: ["Southland"] }],
    puppetUpdates: [{ id: "p", op: "install", eventIds: ["entry"], overlord: "Southland", puppet: "Free Coast" }],
  };
  const proof = JSON.parse(JSON.stringify(await historyProjectionProof(sources, [payload])));
  const { events, idMap } = allocateCanonicalTurnEventIds({ newEvents: normalizeEvents(sources), round: 7 });
  const retained = normalizeEvents(events);
  const ledgers = Object.fromEntries(Object.entries(payload).map(([key, rows]) => [key, remapLedgerEventIds(rows, idMap)]));
  await verifyHistoryProjection(proof, retained, idMap, ledgers);
  await verifyHistoryProjection(proof, retained.slice(0, 1), idMap, ledgers);
  const added = new Map([...idMap, ["new", "canonical-added"]]);
  const extra = { ...retained[0], id: "canonical-added" };
  await assert.rejects(verifyHistoryProjection(proof, [...retained, extra], added, ledgers), /new backdated effects/);
  await verifyHistoryProjection(proof, [...retained, { ...extra, date: "1914-10-01" }], added, ledgers);
  await assert.rejects(verifyHistoryProjection(proof, sources, new Map([["ordinary", "ordinary"]]), payload), /missing projected/);
  await verifyHistoryProjection(proof, retained, idMap, { ...ledgers, warUpdates: [...ledgers.warUpdates, { op: "end" }] });
  for (const key of ["regionTransfers", "polityChanges", "politicalActorOps"]) {
    const changed = structuredClone(retained);
    changed[0].impacts[key] = [];
    await assert.rejects(verifyHistoryProjection(proof, changed, idMap, ledgers), /projected facts/);
  }
  for (const key of ["warUpdates", "puppetUpdates"]) {
    await assert.rejects(verifyHistoryProjection(proof, retained, idMap, { ...ledgers, [key]: [] }), /projected facts/);
  }
  await assert.rejects(verifyHistoryProjection(proof, [], idMap, ledgers), /missing projected/);
});

test("plain uncited records need no effect, but cannot acquire one unnoticed", async () => {
  const plain = story({});
  const proof = await historyProjectionProof([plain]);
  await verifyHistoryProjection(proof, [], new Map());
  await verifyHistoryProjection(proof, [{ ...plain, title: "Edited wording" }], new Map());
  await assert.rejects(verifyHistoryProjection(proof, [story({
    regionControlOps: [{ op: "control", regionId: "coast", fromCode: "Northland", toCode: "Southland" }],
  })], new Map()), /projected facts/);
  await assert.rejects(historyProjectionProof([plain, plain]), /ambiguous segment/);
});
