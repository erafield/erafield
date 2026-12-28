/*! erafield | Front command delegation tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { runFronts } from "./engine.js";
import { frontInput, syntheticMap } from "./syntheticMap.js";
import { battlefieldOn } from "./testKit.js";
import { chosenOrdersOf, generalsOf, orderTroops } from "./command.js";
import { normalizeBattlefield } from "./record.js";
import { battlefieldForViewer } from "./view.js";
import { applyWarRoomOp, cleanWarRoomOp } from "./warRoomOps.js";
import { delegationOf, personalTroopsOf, DELEGATED_MARK } from "./warHandover.js";

const player = "Aland";
const sideB = ["Borduria"];
const map = () => syntheticMap({ layout: ["AAABBB", "AAABBB", "AAABBB"], legend: { A: player, B: "Borduria" },
  west: 20, north: 51, step: 1, stepLat: 0.65 });
const field = (ally = false) => {
  const troops = [22, 5].map((n,side) => Array.from({ length:n }, (_, i) =>
    ({ lng: side ? 23.1 : 22.9, lat: 49.2 + i * 1.6 / n, owner: !side && ally && i >= 16 ? 1 : 0 })));
  return battlefieldOn(map(), { sides: [ally ? [player, "Dacia"] : [player], sideB], troops });
};
const apply = (record, op, by = player) => {
  const result = applyWarRoomOp([record], { battlefield: record.name, ...op }, { player: by, date: record.asOf });
  assert.ifError(result.error);
  return result.record;
};
const give = (record, mode) => apply(record, { op: "delegate", mode });
const pass = (record, days = 1) => runFronts(frontInput(map(), {
  fromDate: record.asOf, days, staff: true, players: [player, "Borduria"], battlefields: [record],
  wars: [{ id: record.warId, title: "aland-war", status: "active", sideA: record.sides[0], sideB }],
})).battlefields[0];
const reload = record => normalizeBattlefield(JSON.parse(JSON.stringify(record)));
const personal = record => personalTroopsOf(record, 0, player);
const mode = record => delegationOf(record, 0, player);
const assigned = (record, mark) => chosenOrdersOf(record, 0).filter(order => order.mark === mark).flatMap(order => order.troops);

test("generals take command on the next morning, survive reload and reserve only new overrides", () => {
  const raw = field();
  assert.equal(mode(raw), "manual");
  assert.deepEqual(assigned(pass(raw), DELEGATED_MARK), []);
  const auto = give(raw, "generals");
  assert.equal(mode(raw), "manual");
  assert.equal(mode(auto), "generals");
  const first = pass(reload(auto));
  assert.equal(mode(first), "generals");
  assert.equal(assigned(first, DELEGATED_MARK).length, 22);
  assert.ok(first.orders.some(order => order.mark === DELEGATED_MARK && order.order === "advance" && order.by === player));
  const held = apply(first, { op: "order", troops: [3, 5], order: "hold" });
  assert.equal(mode(held), "hybrid");
  assert.deepEqual(personal(held), [3, 5]);
  const resumed = pass(reload(held));
  assert.deepEqual(personal(resumed), [3, 5]);
  const one = apply(resumed, { op: "release", troops: [3] });
  assert.deepEqual(personal(one), [5]);
  assert.equal(mode(apply(one, { op: "release", troops: [5] })), "generals");
  assert.ok(assigned(pass(reload(one)), DELEGATED_MARK).includes(3));
  assert.equal(mode(give(one, "generals")), "generals");
  assert.deepEqual(personal(give(one, "generals")), []);
  const manual = give(one, "manual");
  assert.equal(mode(manual), "manual");
  assert.deepEqual(manual.orders, one.orders);
  assert.deepEqual(personal(manual), [5]);
});

test("hybrid keeps personal orders through the staff review, full returns them and preserves projects and allied control", () => {
  let current = field(true);
  current = apply(current, { op: "order", order: "hold", troops: [16,17] }, "Dacia");
  current = orderTroops(current, { side: 0, troops: [6], by: player, order: "hold", mark: "plan:one" });
  current = apply(current, { op: "order", order: "hold", troops: [2,3] });
  const hybrid = pass(reload(give(current, "hybrid")));
  assert.deepEqual(personal(hybrid), [2,3]);
  assert.equal(mode(hybrid), "hybrid");
  assert.equal(mode(give(field(), "hybrid")), "hybrid");
  assert.deepEqual(personalTroopsOf(hybrid, 0, "Dacia"), [16,17]);
  assert.deepEqual(assigned(hybrid, "plan:one"), [6]);
  assert.equal(assigned(hybrid, DELEGATED_MARK).length, 13);
  assert.ok(assigned(hybrid, DELEGATED_MARK).every(id => id < 16));
  const full = give(hybrid, "generals");
  assert.deepEqual(personal(full), []);
  assert.deepEqual(assigned(full, "plan:one"), [6]);
  assert.deepEqual(personalTroopsOf(full, 0, "Dacia"), [16,17]);
  assert.equal(delegationOf(full, 0, "Dacia"), "manual");
  assert.deepEqual(personalTroopsOf(full, 0, "unknown"), []);
});

test("a general's explicit command supersedes automatic tasks, respecting personal Holds", () => {
  const held = apply(pass(give(field(), "generals")), { op: "order", troops: [0], order: "hold" });
  const general = generalsOf(held, 0, { member:player }).find(g => g.troops.includes(0));
  const chat = apply(held, { op: "talk", said: "Hold", orders: [{ command:general.command, order: "hold" }] });
  const mark = "general:" + general.command;
  assert.deepEqual(assigned(chat, mark), general.troops.filter(id => id !== 0));
  const all = give(chat, "generals");
  assert.deepEqual(assigned(all, mark), general.troops);
  assert.deepEqual(assigned(pass(all), mark), general.troops);
});

test("delegation stays local, owner-bound and private and rejects invalid fronts", () => {
  const record = field(), op = { op:"delegate", battlefield: record.name, mode:"generals" };
  assert.equal(cleanWarRoomOp(op), null);
  assert.deepEqual(cleanWarRoomOp({ ...op, by:"Dacia" }, { local:true }), op);
  const given = give(record, "generals");
  assert.equal(given.brief.carry.orderRevision, 1);
  assert.equal(delegationOf(battlefieldForViewer(given, "Borduria"),0,player), "manual");
  assert.equal(delegationOf(battlefieldForViewer(given, "Syldavia"),0,player), "manual");
  for (const status of ["closed","frozen","standing"]) assert.ok(applyWarRoomOp([{ ...record, status }], op, {player}).error);
  assert.ok(applyWarRoomOp([record], { ...op, mode:"all" }, {player}).error);
  assert.ok(applyWarRoomOp([record], op, {player:"Dacia"}).error);
});

test("the delegate clock respects manual reservations beyond arrival and across repeated staff reviews", () => {
  const automated = give(field(), "generals");
  const ordered = apply(automated, { op:"order", order:"dig in", troops:[1, 3] });
  const first = pass(ordered);
  assert.deepEqual(personal(first), [1,3]);
  const later = pass(reload(first), 12);
  assert.deepEqual(personal(later), [1,3]);
  assert.ok(assigned(later, DELEGATED_MARK).every(id => id !== 1 && id !== 3));
  assert.equal(mode(later), "hybrid");
  assert.deepEqual(personal(give(later, "generals")), []);
  assert.equal(mode(pass(reload(give(later, "manual")))), "manual");
});
