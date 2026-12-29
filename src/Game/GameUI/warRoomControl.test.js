import assert from "node:assert/strict";
import test from "node:test";
import { frontReserveWarning, summarizeWarRoomControl } from "./warRoomControl.js";

const general = { command: 1, name: "Bravo", troops: [2, 3, 5, 6, 8, 9] };
const input = {
  player: "Republic of Latvia", ownTroops: [2, 3, 4, 5, 6, 8, 9], generals: [general], orders: [],
};
const marked = (troops, { mark = "general:1", by = input.player } = {}) => ({ troops, mark, by });
const summary = (args) => summarizeWarRoomControl({ ...input, ...args });

test("completed personal control outlasts the chosen order and army membership alone shows standing duty", () => {
  assert.deepEqual(summary({ selected: [2, 3], manual: { 2: true } }), {
    personal: 1, commanded: [], other: 0, standing: 1,
  });
});

test("mixed selection distinguishes personal orders, active general orders, other orders, and standing duty", () => {
  assert.deepEqual(summary({
    selected: [2, 3, 4, 5, 6, 8, 8, 9, 22],
    manual: { 2: true, 22: true },
    orders: [
      marked([2, 3]),
      marked([4], { mark: "", by: "" }),
      marked([5], { mark: "general:0" }),
      marked([6], { by: "Republic of Lithuania" }),
      marked([9], { mark: "project:one" }),
    ],
  }), { personal: 2, commanded: [{ command: 1, name: "Bravo", count: 1 }], other: 3, standing: 1 });
});

test("a delegated assignment counts under the serving general for the player only", () => {
  const orders = [marked([2, 3], { mark: "delegated" }), marked([5], { mark: "delegated", by: "Other" })];
  assert.deepEqual(summary({ selected: [2, 3, 5], orders }), {
    personal: 0, commanded: [{ command: 1, name: "Bravo", count: 2 }], other: 1, standing: 0,
  });
});

test("an issued frontal assault is personal only for its owner", () => {
  const orders = [marked([2], { mark: "frontage" }), marked([3], { mark: "frontage", by: "Other" })];
  assert.deepEqual(summary({ selected: [2, 3], orders }), { personal: 1, commanded: [], other: 1, standing: 0 });
});

test("Release can put the formation on a serving order or on standing duty", () => {
  const selected = [2];
  assert.deepEqual(summary({ selected, orders: [marked(selected)] }), {
    personal: 0, commanded: [{ command: 1, name: "Bravo", count: 1 }], other: 0, standing: 0,
  });
  assert.deepEqual(summary({ selected }), { personal: 0, commanded: [], other: 0, standing: 1 });
});

test("an order whose mark matches is still other when it lacks an owner or the formation lacks a roster entry", () => {
  assert.deepEqual(summary({
    selected: [2, 4],
    orders: [marked([2], { by: "" }), marked([4])],
  }), { personal: 0, commanded: [], other: 2, standing: 0 });
});

test("front reserve warnings use only a participating side's active, unmasked report", () => {
  const record = {
    status: "active",
    sides: [["Latvia", "Estonia"], ["Lithuania"]],
    brief: { strength: [{ n: 8, reserves: "thin" }, { n: 5, reserves: "none" }] },
  };
  assert.equal(frontReserveWarning(record, 0, " ESTONIA "), "thin");
  assert.equal(frontReserveWarning(record, 1, "Lithuania"), "none");
  assert.equal(frontReserveWarning(record, 1, "Latvia"), null);
  assert.equal(frontReserveWarning(record, 0, "Observer"), null);
  assert.equal(frontReserveWarning(record, -1, "Latvia"), null);
  for (const status of ["standing", "frozen", "closed"]) {
    assert.equal(frontReserveWarning({ ...record, status }, 0, "Latvia"), null);
  }
  for (const value of [undefined, { n: 0, reserves: "none" }, { n: 9, reserves: 0 }, { n: 9, reserves: "ample" }]) {
    assert.equal(frontReserveWarning({ ...record, brief: { strength: [value] } }, 0, "Latvia"), null);
  }
});
