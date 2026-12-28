// Offline inputs and prescribed letters for E009/1. This module has no game caller.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeForces } from "../../src/runtime/forces/state.js";
import { diffGameDays } from "../../src/runtime/gameDates.js";
import { worldOf } from "../../src/runtime/forces/testKit.js";
import { CANONICAL_TURN_ASSETS } from "../../server/canonicalTurnSourceIfMatch.js";
import { startLandProof, planLandTurn, planLandUndo } from "./landTurn.js";
import * as store from "../../server/libraryStore.js";

export const sample = JSON.parse(readFileSync(new URL("./landTurn.v1.json", import.meta.url), "utf8"));
const { campaignId, viewer, date, war, region, army, formations, message, offer } = sample;
const enemy = war.sideB[0];
// These seats are supplied by the test owner, never by a chat message.
export const session = { campaignId, country: viewer, revision: 1,
  authority(seat, when, warId) {
    if (warId !== war.id || diffGameDays(date, when) < 0 || diffGameDays(when, sample.endExclusive) <= 0) return null;
    return seat === "home" ? viewer : seat === "away" ? enemy : null;
  },
};
export const read = key => store.readRuntimeJsonAsset(key).data;
export const current = () => Object.fromEntries(CANONICAL_TURN_ASSETS.map(k => [k, read(k)]));
export const publish = (payload, options) => store.writeRuntimeTurnState(payload, { landProof: session, ...options });

export function seed() {
  const w = worldOf({ layout: ["AABB", "AABB"], step: 0.2, legend: { A: viewer, B: enemy }, wars: [war] });
  const units = formations.map((f, row) => w.stand(f.owner, row, 1, { name: f.name, strength: 90 }).id);
  const attackers = [0, 1].map(row => w.stand(enemy, row, 2, { strength: 90 }).id);
  for (const [owner, ids, col] of [[viewer, units, 2], [enemy, attackers, 1]]) {
    w.order({ owner, units: ids, kind: "take", regions: [w.id(0, col), w.id(1, col)] });
  }
  // Author the fixture IDs once, before admission. Do not repair IDs on load.
  const city = w.id(0, 1);
  const rename = id => id === city ? region.id : id;
  const regions = w.map.regions.map(r => r.id === city ? { ...r, id: region.id, name: region.label } : r);
  const control = Object.fromEntries([...w.map.owners].map(([id, owner]) => [rename(id), owner]));
  const sovereignty = { ...control, [region.id]: region.sovereign };
  w.forces.armies = [army];
  for (const unit of w.forces.formations) if (unit.owner === viewer) unit.army = army.id;
  for (const order of w.forces.orders) {
    order.regions = order.regions.map(rename);
    order.issued = date;
  }
  const opening = JSON.parse(JSON.stringify({ campaignId, start: date, seed: "E009-fixed", era: 2,
    regions, control, sovereignty, manpower: { [viewer]: 100000, [enemy]: 100000 }, forces: w.forces, wars: [war] }));
  initialize(opening);
}

export function initialize(opening) {
  const recognition = { term: "recognize-baltic-independence", beneficiary: viewer };
  const world = startLandProof({ ...opening, recognition });
  const game = { country: viewer, gameDate: date, round: sample.round, canonicalCommitRevision: sample.revision,
    playerControl: { version: 1, revision: session.revision, formerCountries: [] } };
  store.createGame({ id: campaignId, name: "Land proof", gamePatch: game, setActive: true });
  store.writeRuntimeTurnState({ game, world, colors: {}, actions: [], events: [], chat: [], expectedGameId: campaignId }, { controlSession: JSON.stringify({ gameId: campaignId, revision: session.revision }) });
}

// A separate opening for the before/after exercise. One Baltic unit on
// Soviet ground, one in reserve, and an approaching Soviet formation.
export function seedContest() {
  const w = worldOf({ layout: ["AABBBBB", "~~~~~~~", "~~~~~~~", "A~~~~~~"],
    legend: { A: viewer, B: enemy }, step: 0.1, wars: [war] });
  const a = w.stand(viewer, 0, 2, { mode: "conquer", strength: 80, name: formations[0].name });
  w.stand(viewer, 3, 0, { mode: "station", name: formations[1].name });
  const b = w.stand(enemy, 0, 5, { mode: "station" });
  w.forces.armies = [army];
  for (const unit of w.forces.formations) if (unit.owner === viewer) unit.army = army.id;
  const city = w.id(0, 2);
  const regions = w.map.regions.map(r => r.id === city ? { ...r, id: region.id, name: region.label } : r);
  const control = Object.fromEntries([...w.map.owners].map(([id, owner]) => [id === city ? region.id : id, owner]));
  const on = sample.alternatives.find(a => a.id === "halt").date;
  const maneuvers = [
    { date: on, owner: viewer, kind: "move", units: [a.id], regions: [w.id(0, 0)], to: w.place(0, 0) },
    { date: on, owner: enemy, kind: "take", units: [b.id], regions: [region.id] },
  ];
  initialize(JSON.parse(JSON.stringify({ campaignId, start: date, seed: "E009-fixed", era: 2, regions, maneuvers,
    control, sovereignty: { ...control }, manpower: { [viewer]: 100000, [enemy]: 100000 }, forces: w.forces, wars: [war] })));
}

export function advance(state, days) {
  const { canonicalCommitRevision: expectedRevision, gameDate } = state.game;
  return { contract: sample.contract, campaignId, commandId: "advance-" + expectedRevision,
    expectedRevision, actor: viewer, date: gameDate, warId: war.id, kind: "advance", payload: { days } };
}

export function feed(fork) {
  const action = sample.alternatives.find(a => a.id === fork);
  const counter = sample.alternatives.find(a => a.id === "counter");
  const reversed = fork === "counter";
  const replaced = reversed || fork === "revision";
  const b = { ...offer, id: counter.newId, terms: counter.newTerms, issuedOn: counter.date,
    ...(reversed ? { from: enemy, to: viewer } : {}) };
  const dispatch = (id, when, away) => ({ campaignId, warId: war.id, id, date: when,
    actor: away ? enemy : viewer, seat: away ? "away" : "home" });
  const replyOn = replaced ? counter.replyOn : ["recapture", "accept"].includes(fork) ? action.date : null;
  return morning => ({
    message: morning === message.date ? message : null,
    proposal: morning === offer.issuedOn ? { ...dispatch("prompt-a", morning, false), offer }
      : replaced && morning === counter.date ? { ...dispatch("prompt-b", morning, reversed), replaces: "prompt-a", offer: b } : null,
    reply: morning === replyOn ? { ...dispatch("reply-a", morning, true), promptId: "prompt-a", verdict: "accept" } : null,
    halt: fork === "halt" && action.date === morning ? { kind: "halt", actor: action.issuer, warId: war.id,
      date: morning, payload: { armyId: army.id, formationIds: formations.map(f => f.id) } } : null,
    agreement: fork === "ceasefire" && action.date === morning ? { kind: "agreement", date: morning,
      warId: war.id, consents: action.consents } : null,
  });
}

export function step(days, fork = "talk") {
  const state = current();
  const command = advance(state, days);
  const payload = planLandTurn(state, command, session, feed(fork));
  publish(payload);
  return command;
}

export function undo(index) {
  // Undo writes no sidecars. Match the bytes actually present in this disposable game.
  const root = join(process.env.OH_DATA_DIR, "games", campaignId);
  function optional(file) {
    try { return JSON.parse(readFileSync(join(root, file), "utf8")); }
    catch (e) { if (e.code !== "ENOENT") throw e; }
  }
  const auxiliary = { advisor: optional("storage/advisor.json"), intercepts: optional("storage/intercepts.json"),
    flags: optional("flags.json") };
  return publish(planLandUndo(current(), campaignId, read("snapshots"), index, auxiliary));
}

// Map the committed exercise to the two briefings. Only the authenticated
// fixture owner sees orders. This is a projection, never a request credential.
export function briefing({ game, world, chat }, seat) {
  if (seat.campaignId !== campaignId || ![viewer, sample.parties[2]].includes(seat.country)) {
    throw new Error("Unknown exercise viewer");
  }
  const own = seat.country === viewer;
  if (own && (seat.revision !== game.playerControl.revision || seat.country !== game.country)) {
    throw new Error("Stale exercise seat");
  }
  const forces = normalizeForces(world.forces);
  const decisions = world.landProof.decisions;
  const agreement = decisions.findLast(d => d.kind === "agreement");
  const last = own && decisions.findLast(d => d.actor === viewer);
  const held = new Set(world.landProof.receipts.flatMap(r =>
    r.selection?.kind === "halt" ? r.selection.orders.map(o => o.orderId) : []));
  const members = forces.formations.filter(t => t.owner === viewer && t.army === army.id);
  const halted = last?.kind === "halt" && (!last.priorOrders ||
    (members.length > 0 && members.every(t => held.has(t.order))));
  const known = agreement ?? (halted || last?.kind === "resume" ? last : null);
  const state = agreement ? "ceasefire" : halted ? "own-halt" : "active";
  const visible = own && world.pendingOffer && diffGameDays(world.pendingOffer.issuedOn, game.gameDate) >= 0;
  return structuredClone({
    contract: sample.contract, campaignId, viewer: seat.country, date: game.gameDate,
    revision: game.canonicalCommitRevision, war: world.wars[0],
    region: { ...region, controller: own ? world.control[region.id] : null, sovereign: world.sovereignty[region.id] },
    army: own ? forces.armies.find(a => a.id === army.id) ?? null : null,
    formations: own ? forces.formations.filter(f => f.owner === viewer).map(f => ({
      ...f, currentOrder: forces.orders.find(o => o.id === f.order)?.kind ?? null,
    })) : [],
    fighting: { state, effectiveOn: known?.date ?? date, warId: war.id, armyId: halted && !agreement ? last.payload.armyId : null },
    visibleOffer: visible ? world.pendingOffer : null,
    correspondence: own ? chat.filter(m => m.id === message.id && m.visibility === "bilateral") : [],
    commitments: [],
  });
}
