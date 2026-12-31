// erafield E009 W0 - isolated, read-only land rehearsal. No storage or provider routes.
// The cursor describes a prefix of ONE forecast. It is not a new turn, an
// authorization to publish, or a substitute for a saved campaign.
import { isDeepStrictEqual } from "node:util";
import { buildAtlas } from "../../src/runtime/forces/atlas.js";
import { createForcesRun } from "../../src/runtime/forces/run.js";
import { FORCES_VERSION, normalizeForces } from "../../src/runtime/forces/state.js";
import { addGameDays, diffGameDays, isCanonicalGameDate } from "../../src/runtime/gameDates.js";
import { assertCanonicalTurnSourceIfMatch, CANONICAL_TURN_ASSETS } from "../../server/canonicalTurnSourceIfMatch.js";
import { storedCanonicalCommitRevision } from "../../server/canonicalCommitRevision.js";
import { assertRuntimeGameIdentity } from "../../server/runtimeGameIdentity.js";
import { isRuntimeAssetEtag, runtimeAssetEtag } from "../../server/runtimeAssetEtags.js";

// Bound cold replay work until the campaign owner has a durable continuation contract.
const MAX_DAYS = 90;
const VERSION = 1;
const wire = value => JSON.parse(JSON.stringify(value));
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const id = value => typeof value === "string" && value.trim() === value && value.length > 0;
const check = (ok, detail) => { if (!ok) throw new Error("Land forecast: " + detail); };
const keysOnly = (value, names) => record(value) && Object.keys(value).every(key => names.includes(key));
const date = value => id(value) && isCanonicalGameDate(value);
const binding = source => runtimeAssetEtag([source.seed, source.era, source.regions, source.control,
  source.sovereignty, source.ceasefires === undefined ? [] : source.ceasefires]);

function admitForces(raw) {
  check(record(raw) && raw.v === FORCES_VERSION && Number.isSafeInteger(raw.clock) && raw.clock >= 0,
    "missing or invalid Forces version or clock");
  const forces = normalizeForces(wire(raw));
  // The legacy reader can repair a broken record. A rehearsal must not silently
  // drop a formation, invent a reference or change the source it was handed.
  check(isDeepStrictEqual(wire(forces), wire(raw)), "noncanonical Forces record");
  check(!forces.fleets.length && !forces.yards.length && !forces.seas && !forces.skies, "land only");
  const units = new Map(forces.formations.map(u => [u.id, u]));
  const armies = new Map(forces.armies.map(a => [a.id, a]));
  const orders = new Map(forces.orders.map(o => [o.id, o]));
  check(new Set([...units.keys(), ...armies.keys(), ...orders.keys()]).size === units.size + armies.size + orders.size,
    "ambiguous military identity");
  for (const unit of units.values()) {
    if (unit.army) check(armies.get(unit.army)?.owner === unit.owner, "foreign army");
    if (unit.order) {
      const order = orders.get(unit.order);
      check(order?.owner === unit.owner && order.units.includes(unit.id), "invalid order assignment");
    }
  }
  for (const order of orders.values()) {
    if (order.state !== "standing" && order.state !== "under-way") continue;
    check(order.units.length && order.units.every(key => units.get(key)?.owner === order.owner), "unknown or foreign unit");
    if (order.army) check(armies.get(order.army)?.owner === order.owner, "unknown or foreign army");
  }
  check(forces.parts.every(part => date(part.due)), "invalid deferred order date");
  return forces;
}

function schedule(wars, events, start) {
  const active = new Set(), ends = new Map();
  for (const war of wars) {
    check(id(war?.id) && !active.has(war.id) && war.status === "active"
      && [war.sideA, war.sideB].every(side => Array.isArray(side) && side.length && side.every(id))
      && !war.sideA.some(owner => war.sideB.includes(owner)), "invalid active war");
    active.add(war.id);
  }
  for (const entry of events) {
    check(keysOnly(entry, ["date", "warId"]) && date(entry.date) && active.has(entry.warId)
      && !ends.has(entry.warId), "invalid ceasefire");
    const day = diffGameDays(start, entry.date);
    check(day >= 0 && day < MAX_DAYS, "ceasefire outside forecast");
    ends.set(entry.warId, day);
  }
  const due = new Set(ends.values());
  return (run, day) => {
    if (due.has(day)) run.setWars(run.wars.map(war =>
      ends.get(war.id) === day ? { ...war, status: "ceasefire" } : war));
  };
}

// Trusted, reduced land inputs from a caller. No story directives, AI results,
// custom hooks or provider payloads. Control and sovereignty are independent.
export function openLandForecast(source, cursor = null) {
  check(keysOnly(source, ["campaignId", "state", "seed", "era", "regions", "control", "sovereignty", "ceasefires"]),
    "unexpected input");
  const { campaignId, state, seed, era, regions, control, sovereignty, ceasefires = [] } = source;
  check(id(campaignId) && id(seed) && Number.isInteger(era) && era >= 0 && era <= 3, "invalid campaign, seed or era");
  check(record(state) && CANONICAL_TURN_ASSETS.every(k => Object.hasOwn(state, k) && state[k] != null)
    && record(state.game) && record(state.world), "incomplete canonical source");
  const { game, world } = state;
  const start = game.gameDate;
  check(date(start) && Array.isArray(world.wars) && Array.isArray(ceasefires), "invalid starting date or wars");
  check(world.battlefields === undefined || (Array.isArray(world.battlefields) && !world.battlefields.length),
    "legacy battlefields present");
  const baseRevision = storedCanonicalCommitRevision(game);
  const ifMatch = Object.fromEntries(CANONICAL_TURN_ASSETS.map(k => [k, runtimeAssetEtag(state[k])]));
  const inputTag = binding(source);
  if (cursor !== null) {
    check(keysOnly(cursor, ["version", "campaignId", "baseRevision", "ifMatch", "inputTag", "days", "resultTag"])
      && cursor.version === VERSION && id(cursor.campaignId) && record(cursor.ifMatch)
      && typeof cursor.resultTag === "string" && isRuntimeAssetEtag(cursor.resultTag)
      && Number.isInteger(cursor.days) && cursor.days > 0 && cursor.days <= MAX_DAYS, "invalid cursor");
    assertRuntimeGameIdentity(cursor.campaignId, campaignId);
    check(cursor.baseRevision === baseRevision, "revision conflict");
    assertCanonicalTurnSourceIfMatch(cursor.ifMatch, k => state[k]);
    check(cursor.inputTag === inputTag, "forecast input changed");
  }
  const forces = admitForces(world.forces);
  check(Array.isArray(regions) && regions.length && record(control) && record(sovereignty)
    && regions.every(r => id(r?.id) && [control, sovereignty].every(table =>
      Object.hasOwn(table, r.id) && id(table[r.id]))), "missing land ownership");
  const atlas = buildAtlas(wire(regions));
  check(atlas.regions.length === regions.length, "invalid or duplicate regions");
  for (const order of forces.orders) {
    if (order.state === "standing" || order.state === "under-way") {
      check(order.regions.every(key => atlas.indexOf.has(key)), "unknown target region");
    }
  }
  const wars = wire(world.wars);
  const input = {
    wars, forces, seed, era, atlas,
    controllerOf: key => control[key], sovereignOf: key => sovereignty[key],
    dateOf: day => addGameDays(start, day), daysSince: when => diffGameDays(when, start) ?? NaN,
    onDay: schedule(wars, ceasefires, start),
  };
  let elapsed = 0, checkpoint = null;

  // Fork before stepping. A failure at any point leaves the prior morning
  // intact. Return JSON values only, never references into the live run.
  function advance(days) {
    check(Number.isInteger(days) && days > 0 && days <= MAX_DAYS - elapsed, "invalid day count");
    const stop = elapsed + days;
    // The returned date is the next morning, after the last completed day.
    const through = addGameDays(start, stop);
    check(through && forces.clock + stop <= 1e7, "calendar or clock overflow");
    assertCanonicalTurnSourceIfMatch(ifMatch, k => source.state[k]);
    check(source.campaignId === campaignId && inputTag === binding(source), "forecast input changed");
    const run = createForcesRun(input, checkpoint);
    for (let day = elapsed; day < stop; day++) run.step();
    const next = run.checkpoint();
    const result = wire(run.result());
    check(result.days === stop && result.forces.clock === forces.clock + stop, "inconsistent timeline");
    const receipt = { version: VERSION, campaignId, baseRevision, ifMatch: { ...ifMatch },
      inputTag, days: stop, resultTag: runtimeAssetEtag(result) };
    checkpoint = next;
    elapsed = stop;
    return { through, cursor: receipt, result };
  }
  // Cold resume replays only the bounded prefix from the exact source. A
  // serialized result cannot reconstruct contact, routing and combat state.
  if (cursor !== null) check(advance(cursor.days).cursor.resultTag === cursor.resultTag, "replay mismatch");
  return { advance };
}
