/*! erafield - war start authority regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { applyWarUpdates, decodeWarUpdates, interpretWarLedger, settleWarLedger } from "./nativeWarLedger.js";
import { turnWarAndPeace } from "./warAndPeace.js";

const date = "2014-04-23";
const id = "war-ukraine-separatists-2014";
const pair = ["Ukraine", "Russian Federation"];
const event = (extra = {}) => ({
  id: "ev-1", title: "Clashes near Slovyansk", kind: "military", date,
  warId: id, combatants: [...pair], ...extra,
});
const apply = (candidate, world = {}) => applyWarUpdates({
  world, updates: candidate.warUpdates, events: candidate.events, stopDate: date, round: 2,
});
const standing = (extra = {}) => ({
  id: "current", status: "active", sideA: [pair[0]], sideB: [pair[1]], startedDate: "2014-04-01", ...extra,
});

test("a fresh tag and two combatants are not an order to go to war, even when repeated", () => {
  for (const names of [pair, [...pair].reverse()]) {
    const candidate = {
      authority: "gm", events: [event({ authority: "gm", combatants: [...names] }), event({ id: "ev-2" })],
    };
    interpretWarLedger(candidate);
    assert.deepEqual(decodeWarUpdates(candidate.warUpdates), []);
    const receipt = settleWarLedger(candidate, { authority: "skip" });
    assert.deepEqual(receipt.notes.map(note => note.key), ["warLinkRemoved", "warLinkRemoved"]);
    assert.deepEqual(candidate.events.map(e => [e.id, e.warId, e.combatants]), [["ev-1", "", []], ["ev-2", "", []]]);
    assert.equal(candidate.events[0].title, "Clashes near Slovyansk");
    assert.deepEqual(apply(candidate).wars, []);
    assert.deepEqual(settleWarLedger(candidate).notes, []);
  }
});

test("a start without named sides cannot infer the attacker or target from an event", () => {
  for (const record of ["~start~~~1~", "~start~~Russian Federation~1~", "~start~Ukraine~~1~"]) {
    const candidate = { events: [event()], warUpdates: id + record };
    const receipt = settleWarLedger(candidate);
    assert.equal(receipt.dropped.length, 1, record);
    assert.equal(candidate.events[0].warId, "");
    assert.deepEqual(candidate.events[0].combatants, []);
    assert.deepEqual(apply(candidate).wars, []);
  }
});

test("the explicit opponent controls, even when the article names another combatant", () => {
  const opponent = "Donbas Pro-Russian Militias";
  const candidate = { events: [event()], warUpdates: id + "~start~Ukraine~" + opponent + "~1~" };
  assert.deepEqual(settleWarLedger(candidate).notes, []);
  const [war] = apply(candidate).wars;
  assert.deepEqual([war.id, war.sideA, war.sideB], [id, ["Ukraine"], [opponent]]);
  assert.deepEqual(candidate.events[0].combatants, ["Ukraine"]);
});

test("only a unique live war accepts the same pair under a fresh tag", () => {
  for (const status of ["active", "ceasefire"]) {
    const world = { wars: [standing({ status })] };
    const candidate = { events: [event({ combatants: [...pair].reverse() })] };
    assert.deepEqual(settleWarLedger(candidate, { world }).notes, []);
    assert.equal(candidate.events[0].warId, "current");
    assert.deepEqual(apply(candidate, world).wars.map(w => [w.id, w.status]), [["current", status]]);
  }
  for (const wars of [[standing(), standing({ id: "parallel" })], [standing({ status: "ended", endedDate: "2014-04-20" })]]) {
    const candidate = { events: [event()] };
    assert.equal(settleWarLedger(candidate, { world: { wars } }).unbound.length, 1);
    assert.equal(candidate.events[0].warId, "");
    assert.deepEqual(apply(candidate, { wars }).appliedIds, []);
  }
});

test("unbound reporting cannot activate a defensive pact but an explicit declaration still does", () => {
  const world = normalizeWorldState({
    customRegions: true,
    regionOwnershipOverrides: { a: "Aland", b: "Borduria", c: "Cisland" },
    agreements: [{ id: "pact", type: "mutual_defense", title: "Northern Pact", status: "active",
      parties: ["Borduria", "Cisland"], startedDate: "2013-01-01", lastUpdatedDate: "2013-01-01" }],
  });
  const resolve = warUpdates => {
    const candidate = { events: [event({ warId: "border", combatants: ["Aland", "Borduria"] })], warUpdates };
    settleWarLedger(candidate, { world });
    return turnWarAndPeace({ world: apply(candidate, world).world, baseWorld: world, days: 1, date, round: 2, players: ["Aland"] });
  };
  const quiet = resolve("");
  assert.deepEqual(quiet.wars, []);
  assert.deepEqual(quiet.callsToArms, []);
  const attacked = resolve("border~start~Aland~Borduria~1~");
  assert.deepEqual(attacked.wars[0].sideB, ["Borduria", "Cisland"]);
  assert.deepEqual(attacked.callsToArms.map(call => [call.ally, call.status]), [["Cisland", "honoured"]]);
});

test("only the GM caller can request the administrator's implicit start shorthand", () => {
  const candidate = { events: [event()] };
  settleWarLedger(candidate, { authority: "gm" });
  assert.deepEqual(apply(candidate).wars.map(w => [w.id, w.sideA, w.sideB]), [[id, [pair[0]], [pair[1]]]]);
});
