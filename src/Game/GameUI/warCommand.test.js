/*! erafield | Front command selection and handovers. AGPL-3.0-or-later (see LICENSE). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { warCommandAction, warCommandState } from "./warRoomControl.js";

const formation = {
  ownTroops: [0, 1, 2, 4], personal: [0, 2], selected: [0, 1],
};

test("a full handover covers every personal formation on this front, even without a selection", () => {
  const state = warCommandState({ ...formation, mode: "manual", selected: [] });
  assert.equal(state.total, 4);
  assert.deepEqual(warCommandAction(state, "generals"), { target: "generals", troops: [0, 2] });
  assert.deepEqual(warCommandAction(state, "hybrid"), { target: "hybrid", troops: [] });
  assert.equal(warCommandAction(state, "release"), null);
});

test("handing back an army in Hybrid removes only that army's direct orders", () => {
  const state = warCommandState({ ...formation, mode: "hybrid", selected: [0, 1, 3, 0],
    personal: [0, 2, 3, 2] });
  assert.deepEqual(state.direct, [0, 2]);
  assert.deepEqual(warCommandAction(state, "release"), { target: "release", troops: [0] });
  assert.deepEqual(warCommandAction(state, "manual"), { target: "manual", troops: [] });
  assert.deepEqual(warCommandAction(state, "generals"), { target: "generals", troops: [0, 2] });
  assert.deepEqual(formation, { ownTroops: [0, 1, 2, 4], personal: [0, 2], selected: [0, 1] });
});

test("a direct takeover changes Full AI to Hybrid and leaves a complete handover available", () => {
  const state = warCommandState({ ...formation, mode: "generals" });
  assert.equal(state.mode, "hybrid");
  assert.deepEqual(warCommandAction(state, "generals").troops, [0, 2]);
  const full = warCommandState({ ...formation, mode: "generals", personal: [] });
  assert.equal(full.mode, "generals");
  assert.equal(warCommandAction(full, "generals"), null);
  const hybrid = warCommandState({ ...formation, mode: "hybrid", personal: [] });
  assert.equal(hybrid.mode, "hybrid");
  assert.equal(warCommandAction(hybrid, "release"), null);
});

test("unrelated selections, repeated mode changes, unknown actions and empty rosters issue nothing", () => {
  const state = warCommandState({ ...formation, mode: "hybrid", selected: [1, 3, 4] });
  for (const target of ["release", "hybrid", "withdraw", undefined]) {
    assert.equal(warCommandAction(state, target), null);
  }
  const empty = warCommandState({ ...formation, mode: "manual", ownTroops: [] });
  assert.equal(warCommandAction(empty, "generals"), null);
  assert.equal(warCommandAction(empty, "hybrid"), null);
});

test("changing the front, player, selection or command lock dismisses a pending release", () => {
  const source = readFileSync(new URL("./WarCommand.jsx", import.meta.url), "utf8");
  assert.match(source, /!disabled && pending\?\.record === record && pending\.selected === selected/);
  assert.match(source, /pending\.player === player && pending\.side === side/);
  assert.match(source, /locked \|\| shared \|\| drafting \|\| saving \|\| record\.status !== "active" \|\| record\.home/);
  assert.match(source, /if \(action\.troops\.length\) setPending/);
  assert.match(source, /onRelease\(action\.troops\)/);
  assert.match(source, /aria-pressed=\{mode === value\}/);
  assert.match(source, /event\.key === "Escape"/);
});
