/*! Open Historia — the war room: what its panel and the map share: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/Map/warRoomStore.test.js
import test from "node:test";
import assert from "node:assert/strict";
import {
  closeWarRoom,
  getWarRoom,
  mayLeaveWarRoom,
  onWarRoomWay,
  openWarRoom,
  reportWarRoomWay,
  setWarRoom,
  showBattlefield,
  subscribeWarRoom,
  takeTool,
} from "./warRoomStore.js";

test("campaign unit navigation is cleared when leaving the War Room",()=>{
  closeWarRoom();
  openWarRoom("",-1);
  setWarRoom({independent:"corps",wing:"wing",fleet:"fleet"});
  assert.equal(getWarRoom().independent,"corps");
  assert.equal(getWarRoom().wing,"wing");
  closeWarRoom();
  for(const key of ["independent","wing","fleet"])assert.equal(getWarRoom()[key],"");
});

const watching = () => {
  let told = 0;
  const stop = subscribeWarRoom(() => { told += 1; });
  return { told: () => told, stop };
};

test("the war room opens on a battlefield with nothing in hand, and shuts to how it began", () => {
  closeWarRoom();
  const shut = getWarRoom();
  assert.deepEqual([shut.open, shut.battlefield, shut.side, shut.tool, shut.selected.length, shut.highlight], [false, "", -1, "pan", 0, -1]);
  const watch = watching();
  openWarRoom("The Alba Front", 1);
  const open = getWarRoom();
  assert.deepEqual([open.open, open.battlefield, open.side, open.tool], [true, "The Alba Front", 1, "pan"]);
  assert.ok(open.fit > shut.fit, "and asks for the battlefield to be fitted on the map");
  assert.equal(watch.told(), 1);
  closeWarRoom();
  assert.equal(getWarRoom(), shut, "the very same state as before");
  closeWarRoom();
  assert.equal(watch.told(), 2, "shutting what is shut tells nobody");
  watch.stop();
});

test("setting what is already there changes nothing and tells nobody", () => {
  closeWarRoom();
  openWarRoom("The Alba Front", 0);
  const watch = watching();
  setWarRoom({ selected: [3, 4, 5], highlight: 2 });
  const first = getWarRoom();
  assert.equal(watch.told(), 1);
  setWarRoom({ selected: [3, 4, 5], highlight: 2 });
  assert.equal(getWarRoom(), first, "the same lists and numbers: the same state");
  assert.equal(watch.told(), 1);
  setWarRoom({ selected: [3, 4] });
  assert.notEqual(getWarRoom(), first);
  assert.deepEqual([...getWarRoom().selected], [3, 4]);
  assert.throws(() => getWarRoom().selected.push(9), "what is shared cannot be changed behind the store's back");
  setWarRoom({ nonsense: true });
  assert.equal(getWarRoom().nonsense, undefined, "only what the store knows");
  setWarRoom(null);
  assert.equal(watch.told(), 2);
  watch.stop();
  closeWarRoom();
});

test("another battlefield puts down what was picked out on the last", () => {
  closeWarRoom();
  openWarRoom("The Alba Front", 0);
  setWarRoom({ selected: [1, 2], highlight: 1, tool: "route", pointed: "d1", plans: [{ id: "d1" }], known: [{ id: "known:0" }] });
  const before = getWarRoom().fit;
  showBattlefield("The Quiet Border", 1);
  const next = getWarRoom();
  assert.deepEqual([next.battlefield, next.side, next.tool, next.selected.length, next.highlight, next.pointed, next.plans.length, next.known.length], ["The Quiet Border", 1, "pan", 0, -1, "", 0, 0]);
  assert.ok(next.fit > before, "and the map is fitted to it");
  showBattlefield("The Quiet Border", 1);
  assert.equal(getWarRoom(), next, "the one already shown is left as it is");
  closeWarRoom();
});

test("a tool is taken up, and put down by taking it up again", () => {
  closeWarRoom();
  openWarRoom("The Alba Front", 0);
  takeTool("select");
  assert.equal(getWarRoom().tool, "select");
  takeTool("select");
  assert.equal(getWarRoom().tool, "pan");
  takeTool("replan", { replan: "project-1" });
  assert.deepEqual([getWarRoom().tool, getWarRoom().replan], ["replan", "project-1"]);
  // Another operation's arrow: still the tool, for that one.
  takeTool("replan", { replan: "project-2" });
  assert.deepEqual([getWarRoom().tool, getWarRoom().replan], ["replan", "project-2"]);
  takeTool("replan", { replan: "project-2" });
  assert.deepEqual([getWarRoom().tool, getWarRoom().replan], ["pan", ""]);
  takeTool("route");
  assert.equal(getWarRoom().replan, "", "no other tool keeps an operation in hand");
  takeTool("bulldozer");
  assert.equal(getWarRoom().tool, "route", "a tool there is not changes nothing");
  closeWarRoom();
});

test("a way drawn on the map is handed to whoever is listening, and to nobody once they have gone", () => {
  const heard = [];
  const stop = onWarRoomWay((tool, way, extra) => heard.push([tool, way.length, extra.replan ?? ""]));
  reportWarRoomWay("route", [[30, 50], [31, 50]]);
  reportWarRoomWay("replan", [[30, 50], [31, 50], [32, 50]], { replan: "project-1" });
  assert.deepEqual(heard, [["route", 2, ""], ["replan", 3, "project-1"]]);
  stop();
  reportWarRoomWay("route", [[30, 50], [31, 50]]);
  assert.equal(heard.length, 2);
  // A listener that fails does not take the map down with it.
  const quiet = console.error;
  console.error = () => {};
  try {
    const stopBad = onWarRoomWay(() => { throw new Error("no"); });
    assert.doesNotThrow(() => reportWarRoomWay("route", [[30, 50], [31, 50]]));
    stopBad();
  } finally {
    console.error = quiet;
  }
});

test("pending routes survive changing tools and prevent accidental exits", () => {
  closeWarRoom();
  openWarRoom("Alba", 0);
  setWarRoom({ routeDrafts: [{ troops: [3], way: [[1, 2], [4, 5]] }] });
  const drafts = getWarRoom().routeDrafts;
  for (const tool of ["select", "pan", "fortify", "route"]) {
    takeTool(tool);
    assert.equal(getWarRoom().routeDrafts, drafts);
    assert.equal(mayLeaveWarRoom(), false);
    assert.match(getWarRoom().routeWarning, /Issue or discard/);
  }
  setWarRoom({ reviewDay: 0 });
  assert.equal(getWarRoom().reviewDay, null);
  setWarRoom({ routeDrafts: [], issuingRoutes: true });
  assert.equal(mayLeaveWarRoom(), false);
  setWarRoom({ issuingRoutes: false });
  assert.equal(mayLeaveWarRoom(), true);
  closeWarRoom();
});

test("day zero of a review clears the live selection and consumes the first exit", () => {
  closeWarRoom();
  openWarRoom("Alba", 0);
  setWarRoom({ selected: [1, 2], tool: "route" });
  setWarRoom({ reviewDay: 0 });
  setWarRoom({ selected: [3] });
  takeTool("deploy");
  assert.deepEqual(getWarRoom().selected, []);
  assert.equal(getWarRoom().tool, "pan");
  assert.equal(mayLeaveWarRoom(), false);
  assert.equal(getWarRoom().reviewDay, null);
  assert.equal(mayLeaveWarRoom(), true);
  closeWarRoom();
});

test("a counter roster lasts through individual picks and clears on a box, a review or a new front", () => {
  closeWarRoom();
  openWarRoom("Alba", 0);
  const stack = [{ index: 2 }, { index: 5 }];
  setWarRoom({ selected: [2, 5], stack });
  setWarRoom({ selected: [2], stack });
  assert.deepEqual(getWarRoom().stack, stack);
  setWarRoom({ selected: [2, 3] });
  assert.deepEqual(getWarRoom().stack, []);
  setWarRoom({ selected: [5], stack });
  setWarRoom({ reviewDay: 2 });
  assert.deepEqual(getWarRoom().stack, []);
  setWarRoom({ reviewDay: null });
  setWarRoom({ selected: [2, 5], stack });
  showBattlefield("Other", 0);
  assert.deepEqual(getWarRoom().stack, []);
  closeWarRoom();
  setWarRoom({ reviewDay: 1 });
  assert.equal(getWarRoom().reviewDay, null);
});

test("turn playback and battle focus cannot leak across days, fronts or exit", () => {
  openWarRoom("North", 0);
  setWarRoom({ reviewPlaying: true, reviewDuration: 640 });
  assert.equal(getWarRoom().reviewPlaying, false);
  setWarRoom({ reviewDay: 0, reviewPlaying: true, reviewDuration: 640, focusedBattle: "first" });
  assert.equal(getWarRoom().reviewPlaying, true);
  setWarRoom({ reviewDay: 1 });
  assert.equal(getWarRoom().focusedBattle, "");
  setWarRoom({ reviewDay: 2, focusedBattle: "last" });
  assert.equal(getWarRoom().focusedBattle, "last");
  assert.equal(mayLeaveWarRoom(), false);
  assert.equal(getWarRoom().reviewPlaying, false);
  assert.equal(getWarRoom().reviewDuration, 0);
  setWarRoom({ focusedBattle: "inspected" });
  showBattlefield("South", 1);
  assert.equal(getWarRoom().focusedBattle, "");
  closeWarRoom();
});

test("Air and Supply cannot mix, and neither current report follows a replay", () => {
  closeWarRoom();
  try {
    openWarRoom("North", 0);
    setWarRoom({ aircraft: true, airspace: { front: "North" } });
    setWarRoom({ supply: true });
    assert.equal(getWarRoom().aircraft, false);
    assert.equal(getWarRoom().airspace, null);
    setWarRoom({ aircraft: true });
    assert.equal(getWarRoom().supply, false);
    setWarRoom({ fieldShade: { features: [] } });
    showBattlefield("South", 1);
    assert.equal(getWarRoom().fieldShade, null);
    setWarRoom({ supply: true, fieldShade: { features: [] } });
    setWarRoom({ reviewDay: 0 });
    assert.equal(getWarRoom().supply, false);
    assert.equal(getWarRoom().fieldShade, null);
    assert.equal(getWarRoom().aircraft, false);
  } finally { closeWarRoom(); }
});
