import test from "node:test";
import assert from "node:assert/strict";
import { canDraftRoute, counterHit, counterSelection, currentDrag, cycleMember, editingText, ownIndices, selectionAfter } from "./warRoomInput.js";
import { warCounterHits, publishWarLayout, clearWarLayout } from "./warCounters.js";

test("pick the actual counters in paint order, respecting sides, ownership and live roster", () => {
  const map = {};
  const stack = { x: 90, y: 120, width: 40, height: 24, side: 0, own: true, indices: [1, 2, 9] };
  const enemy = { ...stack, x: 120, side: 1, own: false };
  const ally = { ...stack, x: 60, own: false };
  publishWarLayout(map, "Front", [stack, enemy, ally], []);
  const hits = warCounterHits(map, "Front");
  const own = new Set([1, 2]);
  assert.deepEqual(ownIndices(counterHit(hits, [90, 130]), 0, own), [1, 2]);
  assert.deepEqual(ownIndices(counterHit(hits, [105, 120]), 0, own), []);
  assert.deepEqual(ownIndices(counterHit(hits, [75, 120]), 0, own), []);
  assert.equal(counterHit(hits, [99, 120]), stack, "edge padding cannot mask a direct hit");
  assert.equal(counterHit(hits, [140, 180]), null);
  assert.equal(counterHit(hits, [90, 135]), stack);
  assert.equal(counterHit(warCounterHits(map, "Elsewhere"), [90, 120]), null);
  clearWarLayout(map);
  assert.equal(warCounterHits(map, "Front").length, 0);
});

test("Shift toggles a stack, fills a partial stack and adds a box without duplicates", () => {
  const before = Object.freeze([1, 3]);
  assert.deepEqual(selectionAfter(before, [2, 1], false), [1, 2]);
  assert.deepEqual(selectionAfter(before, [2, 1], true), [1, 2, 3]);
  assert.deepEqual(selectionAfter(before, [3, 1], true), []);
  assert.deepEqual(selectionAfter(before, [3, 1], true, true), before);
  assert.deepEqual(selectionAfter(before, [], true), before);
  assert.deepEqual(selectionAfter(before, [], false), []);
});

test("direct orders need no Select tool but preserve authority, gesture and replay barriers", () => {
  const room = { open: true, tool: "pan", selected: [2], routeBinding: {}, battlefield: "East", canPlanRoutes: true };
  const held = { binding: room.routeBinding, selection: room.selected, tool: "pan" };
  assert.equal(canDraftRoute(room), true);
  assert.equal(canDraftRoute({ ...room, tool: "select" }), true);
  assert.equal(currentDrag(room, held, "East"), true);
  for (const patch of [{ reviewDay: 0 }, { commandsLocked: true }, { issuingRoutes: true }, { tool: "aircraft" }, { tool: "route" }]) {
    assert.equal(canDraftRoute({ ...room, ...patch }), false);
    assert.equal(currentDrag({ ...room, ...patch }, held, "East"), false);
  }
  for (const patch of [{ canPlanRoutes: false }, { routeBinding: null }, { selected: [] }, { planPreview: {} }]) {
    assert.equal(canDraftRoute({ ...room, ...patch }), false);
  }
  for (const patch of [{ selected: [2] }, { routeBinding: {} }, { open: false }, { battlefield: "Other" }]) {
    assert.equal(currentDrag({ ...room, ...patch }, held, "East"), false);
  }
  assert.equal(editingText({ tagName: "TEXTAREA" }), true);
  assert.equal(editingText({ isContentEditable: true }), true);
  assert.equal(editingText({ tagName: "DIV" }), false);
  assert.equal(editingText({ tagName: "INPUT", type: "range" }), false, "Escape exits replay after scrubbing");
  assert.equal(editingText({ tagName: "INPUT", type: "text" }), true);
});


test("Ctrl-click cycles individual live formations and the member list excludes allies", () => {
  const members = [1, 2, 9].map((index) => ({ index, label: "Unit " + index, strength: 70, kind: "armor", x: 100, y: 120 }));
  const counter = { indices: [1, 2, 9], members, side: 0, own: true };
  const own = new Set([1, 2]);
  const { picked, stack } = counterSelection(counter, 0, own);
  assert.deepEqual(picked, [1, 2]);
  assert.deepEqual(stack.map((entry) => entry.index), [1, 2]);
  assert.deepEqual(stack[0], { index: 1, label: "Unit 1", strength: 70, kind: "armor" });
  assert.deepEqual(counterSelection(counter, 1, own), { picked: [], stack: [] });
  assert.deepEqual(counterSelection(null, 0, own), { picked: [], stack: [] });
  assert.deepEqual(cycleMember(picked, []), [1]);
  assert.deepEqual(cycleMember(picked, [1]), [2]);
  assert.deepEqual(cycleMember(picked, [2]), [1]);
  assert.deepEqual(cycleMember(picked, [1, 2]), [1]);
});
