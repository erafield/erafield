/*! erafield - War Room atlas and order overlay regressions. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { movementOrders, publishWarLayout, warBattleAt, warCounterHits } from "./warCounters.js";
import { counterHit, counterSelection } from "./warRoomInput.js";
import { paintWarRoom } from "./warRoomInk.js";
import { reportsForMap } from "./warBattlePins.js";
import { paintGraticule } from "./warInkGrid.js";
import { warArmyColor } from "./warInkPalette.js";
import { rankTowns } from "./warInkTowns.js";

// Record canvas primitives so an order only passes if it actually reaches
// the overlay with its visible number and the correct final bearing.
const canvas = () => {
  const draws = { labels: [], strokes: [], arrows: [], flags: [], lines: [], arcs: [], fills: [] };
  let dash = [], path = [], origin;
  const ctx = new Proxy({
    beginPath() { path = []; },
    arc(x, y, radius, from, to) { draws.arcs.push({ x, y, radius, from, to }); },
    moveTo(x, y) { path.push([x, y]); },
    fill() { draws.fills.push({ color: this.fillStyle, path }); },
    setLineDash(value) { dash = value; },
    stroke() { draws.strokes.push({ color: this.strokeStyle, dash, path }); },
    fillText(label, x, y) { draws.labels.push({ label, x, y, color: this.fillStyle }); },
    translate(x, y) { origin = { x, y }; },
    rotate(angle) { draws.arrows.push({ ...origin, angle }); },
    drawImage(flag) { draws.flags.push(flag); },
    lineTo(x, y) { draws.lines.push([x, y]); path.push([x, y]); },
    measureText(label) { return { width: label.length * 9 }; },
  }, { get: (obj, key) => obj[key] ?? (() => {}) });
  return { ctx, draws };
};
const map = {
  getCenter: () => ({ lng: 0, lat: 0 }), getZoom: () => 6,
  getBounds: () => ({ getWest: () => -4, getEast: () => 4, getSouth: () => -3, getNorth: () => 3 }),
  project: ([lng, lat]) => ({ x: 400 + lng * 100, y: 300 - lat * 100 }),
};
const member = (index, lng = -2) => ({
  index, at: [lng, 0], owner: "A", own: true, friendly: true, side: 0,
  command: 2, kind: "armor", state: "holding", strength: 78,
});
const first = { way: [[-2, 0], [1, 0]], troops: [0], direct: true };
const second = { way: [[-2, 0], [0, 0], [0, 2], [0, 2]], troops: [1] };
const base = { orders: [], rows: [member(0), member(1, -2.05)], selected: new Set(), lines: [], events: [] };
const paint = (patch, motion, flags = new Map(), width = 800, height = 600, now = 0) => {
  const { ctx, draws } = canvas();
  const layout = paintWarRoom(ctx, map, { ...base, ...patch }, width, height, flags, motion, now);
  const numbers = draws.labels.filter(({ label }) => /^\d+$/.test(label)).map(({ label }) => label);
  return { ...layout, ...draws, numbers };
};

test("draft numbers follow the list through redraw, undo and an unprojectable formation", () => {
  const drafts = [first, second];
  const orders = movementOrders([], drafts);
  const view = paint({ orders });
  assert.deepEqual(view.numbers, ["1", "2"]);
  const [east, north] = view.arrows;
  assert.equal(east.angle, 0);
  assert.equal(east.y, 300);
  assert.ok(east.x < 500 && east.x > 470);
  assert.equal(north.angle, -Math.PI / 2);
  assert.equal(north.x, 400);
  assert.ok(north.y > 100 && north.y < 130);
  assert.ok(view.strokes.some(({ color, dash }) => color === "#ffd66f" && dash.length));
  assert.deepEqual(paint({ orders, rows: [member(1)] }).numbers, ["2"]);
  assert.deepEqual(paint({ orders: movementOrders([], [second]) }).numbers, ["1"]);
  assert.deepEqual(paint({ orders: movementOrders([], drafts) }).numbers, ["1", "2"]);
});

test("issued routes land on the endpoint in solid blue and do not consume draft numbers", () => {
  const plan = { kind: "route", id: "issued", ways: [first.way], picked: first.troops };
  const view = paint({ orders: movementOrders([plan], [second], "issued") });
  assert.deepEqual(view.numbers, ["1"]);
  assert.deepEqual(view.arrows[0], { x: 500, y: 300, angle: 0 });
  assert.ok(view.strokes.some(({ color, dash }) => color === "#91c7d7" && !dash.length));
});

test("coincident destinations keep both numbers clear of the active report", () => {
  const view = paint({
    events: [{ lng: 1, lat: 0, id: "report", ours: "defender", advanced: false }],
    orders: movementOrders([], [first, { ...first, troops: [1] }]),
  });
  const [a, b] = view.labels.filter(({ label }) => /^\d+$/.test(label));
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 34);
  for (const p of [a, b]) assert.ok(Math.hypot(p.x - 500, p.y - 300) > 34);
  for (const p of [...view.battles, ...view.arrows]) assert.deepEqual([p.x, p.y], [500, 300]);
});

test("hiding layers removes their ink and pin hits while preserving live counter locations", () => {
  const motion = {};
  const model = {
    events: [{ lng: -2, lat: 0, id: "report", ours: "defender", advanced: false }],
    lines: [[[-1.95, 1], [-1.95, -1]]],
    orders: movementOrders([], [first]),
  };
  const visible = paint(model, motion);
  publishWarLayout(map, "front", visible.counters, visible.battles);
  assert.equal(warBattleAt(map, "front", 200, 300), "report");
  assert.ok(visible.strokes.some(({ color }) => color === "#f8ebc3"));
  const hidden = paint({ ...model, showBattles: false, showOrders: false, showFront: false, showMarkers: false }, motion);
  publishWarLayout(map, "front", hidden.counters, hidden.battles);
  assert.equal(warBattleAt(map, "front", 200, 300), null);
  assert.deepEqual(hidden.arrows, []);
  assert.deepEqual(hidden.numbers, []);
  assert.ok(!hidden.strokes.some(({ color }) => color === "#f8ebc3" || color.startsWith("rgba(248,235,195,")));
  assert.deepEqual(warCounterHits(map, "front"), visible.counters);
  const restored = paint(model, motion);
  assert.deepEqual(restored.battles, visible.battles);
  assert.deepEqual(restored.counters, visible.counters);
});

test("selection marks and national flags preserve the actual stack and its hit rectangle", () => {
  const flag = {};
  for (const [width, height] of [[1440, 900], [3440, 1440]]) {
    const motion = {};
    const before = paint({}, motion, new Map(), width, height);
    assert.ok(before.labels.some(({ label, color }) => label === "A3" && color === warArmyColor(2)));
    assert.ok(before.labels.some(({ label }) => label === "A"));
    const selected = paint({ selected: new Set([1]) }, motion, new Map([["A", flag]]), width, height);
    assert.deepEqual(selected.flags, [flag]);
    assert.ok(selected.labels.some(({ label }) => label === "1/2"));
    assert.ok(selected.strokes.some(({ color }) => color === "#ffda7c"));
    const { x, y } = before.counters[0];
    const hit = counterHit(selected.counters, [x, y]);
    assert.equal(hit.picked, 1);
    assert.equal(hit.x, x);
    assert.equal(hit.y, y);
    assert.deepEqual(counterSelection(hit, 0, new Set([0, 1])).picked, [0, 1]);
  }
});

test("the graticule follows the visible world copy across the antimeridian", () => {
  const { ctx, draws } = canvas();
  const wrapped = {
    ...map, getCenter: () => ({ lng: 180, lat: 0 }),
    getBounds: () => ({ ...map.getBounds(), getWest: () => 176, getEast: () => -176 }),
    project: ([lng, lat]) => ({ x: lng, y: lat }),
  };
  paintGraticule(ctx, wrapped);
  assert.ok(draws.lines.some(([x, y]) => x === 180 && y === 3));
  assert.ok(draws.lines.some(([x, y]) => x === 184 && y === 0));
  assert.ok(draws.lines.every(([x, y]) => x >= 171 && x <= 189 && Number.isFinite(y)));
});

test("scenario town names prioritize capitals, clear counters and disappear without current-day data", () => {
  const cities = [
    { name: "Local", lng: 0, lat: 0, population: 10000, capital: false },
    { name: "Renamed", lng: 0, lat: 0, population: 500, capital: true },
    { name: "Covered", lng: -2, lat: 0, population: 5000, capital: false },
    { name: "Outside", lng: 120, lat: 0, population: 100000, capital: true },
  ];
  const towns = rankTowns(cities);
  const visible = paint({ towns });
  const names = visible.labels.filter(({ label }) => cities.some((c) => c.name === label));
  assert.deepEqual(names.map(({ label }) => label), ["Renamed"]);
  assert.equal(cities[0].name, "Local");
  assert.ok(!paint({ towns: [] }).labels.some(({ label }) => label === "Renamed"));
});

test("assault fronts join only their own destinations, below branches, with perpendicular caps", () => {
  const group = (assault, x, y) => ({ ...first, assault, way: [[x, y]] });
  const orders = movementOrders([], [
    group("a", 1, 0), group("b", 0, 0), group("a", 1, 1),
    group("b", -1, 0), group("b", -1, 0), group("single", 2, 1), second,
  ]);
  const model = { orders, events: [{ lng: 1, lat: 0, id: "displaced badge" }] };
  const visible = paint(model);
  const objective = ({ color }) => color === "#ffb644";
  const [a, capA, b, capB, extra] = visible.strokes.filter(objective);
  assert.equal(extra, undefined);
  assert.ok(a.dash.length && b.dash.length && !capA.dash.length && !capB.dash.length);
  assert.deepEqual(a.path, [[500, 300], [500, 200]]);
  assert.deepEqual(b.path, [[400, 300], [300, 300]]);
  assert.deepEqual(capA.path, [[487, 300], [513, 300], [513, 200], [487, 200]]);
  assert.deepEqual(capB.path, [[400, 313], [400, 287], [300, 287], [300, 313]]);
  const counts = visible.labels.filter(({ label, color }) => color === "#101d20" && label.startsWith("×"));
  assert.deepEqual(counts.map(({ label }) => label), ["×2", "×3", "×1"]);
  assert.deepEqual(visible.numbers, ["7"]);
  assert.ok(visible.strokes.indexOf(capB) < visible.strokes.findIndex(({ color }) => color === "#ffd66f"));
  assert.ok(!paint({ ...model, showOrders: false }).strokes.some(objective));
  assert.ok(!paint({ orders: orders.map((o) => ({ ...o, draft: false })) }).strokes.some(objective));
});

test("sixteen assault orders keep sixteen fixed ends and one group label beyond the shared centre", () => {
  const orders = movementOrders([], Array.from({ length: 16 }, (_, i) => ({
    ...first, assault: "front", way: [[-1.5 + 0.2 * i, -1]],
  })));
  const view = paint({ orders }, {}, new Map(), 3440, 1440);
  assert.deepEqual(view.labels.filter(({ color }) => color === "#101d20"),
    [{ label: "×16", x: 400, y: 437.5, color: "#101d20" }]);
  assert.equal(view.arrows.length, 16);
  for (let i = 0; i < 16; i++) {
    assert.ok(view.arcs.some(({ x, y, radius }) => Math.abs(x - (250 + 20 * i)) < 0.001 && y === 400 && radius === 5));
  }
});

const enemy = { ...member(0, 2), owner: "B", side: 1, friendly: false, own: false };
const battle = {
  lng: 0, lat: 0, id: "east", day: 2, ours: "attacker", advanced: true,
  attacker: { units: [{ index: 0, owner: "A" }] },
  defender: { units: [{ index: 0, owner: "B" }] },
};
const review = {
  rows: [member(0), member(1, 3), enemy], events: [battle], reviewDay: 2,
  reviewPlaying: true, reviewDuration: 600, focusedBattle: battle.id,
};
const frame = (model, motion, now) => paint(model, motion, new Map(), 800, 600, now);
const thread = ({ color }) => color === "#8edce5" || color === "#ff9077";

test("quiet review days are empty, historical reports never use present-day positions", () => {
  const past = { ...battle, day: 1, id: "past" };
  const events = [past, battle];
  assert.deepEqual(reportsForMap(events, 0), []);
  assert.deepEqual(reportsForMap(events, 1), [past]);
  assert.deepEqual(reportsForMap(events, 3), []);
  assert.deepEqual(reportsForMap(events, null), [battle]);
  const motion = {};
  const plan = paint({ ...review, reviewDay: null }, motion);
  assert.equal(plan.battles[0].event, battle);
  assert.deepEqual(plan.arrows, []);
  assert.ok(!plan.strokes.some(thread));
  assert.equal(motion.animating, false);
});

test("force samples steer the contact arrow, leaving reserves, wrong owners and missing tracks out", () => {
  const view = paint(review);
  assert.deepEqual(view.arrows, [{ x: 400, y: 300, angle: 0 }]);
  const lines = view.strokes.filter((s) => thread(s) && s.path.length);
  assert.equal(lines.length, 2);
  const tabs = (frame) => frame.fills.filter(({ color, path }) => color === "#ffd572" && path.length);
  assert.deepEqual(tabs(view).map(({ path }) => path.length).sort(), [3, 4]);
  assert.deepEqual(lines.find(({ dash }) => !dash.length).path, [[200, 300], [400, 300]]);
  assert.deepEqual(lines.find(({ dash }) => dash.length).path, [[600, 300], [400, 300]]);
  const stalled = { ...battle, advanced: false, ours: "defender", attacker: battle.defender, defender: battle.attacker };
  const west = paint({ ...review, events: [stalled] });
  assert.equal(west.arrows[0].angle, Math.PI);
  assert.deepEqual(west.strokes.find((s) => thread(s) && s.path.length && !s.dash.length).path, [[600, 300], [400, 300]]);
  assert.ok(west.lines.some(([x, y]) => x === 8 && y === 7));
  for (const rows of [[member(0)], [member(0), { ...enemy, owner: "C" }], [member(0), { ...enemy, at: [-2, 0] }]]) {
    assert.deepEqual(paint({ ...review, rows }).arrows, []);
  }
  const surround = { ...battle, attacker: { units: [...battle.attacker.units, { index: 1, owner: "A" }] } };
  assert.deepEqual(paint({ ...review, events: [surround] }).arrows, []);
  const unfocused = paint({ ...review, focusedBattle: "another" });
  assert.deepEqual(tabs(unfocused), []);
  assert.ok(!unfocused.strokes.some((s) => thread(s) && s.path.length));
  assert.deepEqual(unfocused.battles, view.battles);
});

test("the impact expands once at the real contact, without moving or enlarging either hit target", () => {
  const model = { ...review, events: [battle, { ...battle, id: "other" }] };
  const motion = {};
  const early = frame(model, motion, 100);
  assert.equal(motion.animating, true);
  const mid = frame(model, motion, 400);
  assert.deepEqual(mid.battles, early.battles);
  const rings = (view) => view.arcs.filter(({ x, y, radius }) => x === 400 && y === 300 && radius >= 18);
  assert.ok(rings(early).length > 0 && rings(mid)[0].radius > rings(early)[0].radius);
  const end = frame(model, motion, 700);
  assert.equal(motion.animating, false);
  assert.deepEqual(rings(end), []);
  assert.deepEqual(end.battles, early.battles);
  publishWarLayout(map, "front", mid.counters, mid.battles);
  for (const pin of early.battles) {
    assert.notEqual(pin.x, pin.origin.x);
    assert.equal(warBattleAt(map, "front", pin.x, pin.y), pin.event.id);
  }
  assert.equal(warBattleAt(map, "front", 400, 330), null);
  assert.deepEqual(rings(frame({ ...model, reviewDuration: 900 }, motion, 710)), []);
});

test("pause, reduced motion, press, hidden pins and empty days stop the impulse immediately", () => {
  for (const patch of [{ reviewPlaying: false }, { reduced: true }, { held: true }, { showBattles: false }, { events: [] }]) {
    const motion = {};
    frame(review, motion, 5);
    assert.equal(motion.animating, true);
    const paused = frame({ ...review, ...patch }, motion, 20);
    assert.equal(motion.animating, false);
    if (patch.showBattles === false || patch.events) assert.deepEqual(paused.battles, []);
    else assert.deepEqual(paused.arrows, [{ x: 400, y: 300, angle: 0 }]);
    frame(review, motion, 25);
    assert.equal(motion.animating, false);
    frame({ ...review, reviewDay: 3, events: [{ ...battle, day: 3 }] }, motion, 30);
    assert.equal(motion.animating, true);
  }
});

test("only recorded participants exchange pulses, with static tabs when replay is paused", () => {
  const model = { ...review, focusedBattle: "" };
  const motion = {};
  const pulses = v => v.strokes.filter(row => ["#9deaff", "#ff9b72"].includes(row.color));
  const tabs = v => v.fills.filter(row => ["#9deaff", "#ff9b72"].includes(row.color));
  const first = frame(model, motion, 0);
  assert.equal(tabs(first).length, 2);
  assert.equal(pulses(first).length, 0);
  const mid = frame(model, motion, 350);
  assert.deepEqual(pulses(mid).map(x => x.color).sort(), ["#9deaff", "#ff9b72"]);
  assert.deepEqual(mid.battles, first.battles);
  const paused = frame({ ...model, reviewPlaying: false }, motion, 380);
  assert.equal(tabs(paused).length, 2);
  assert.equal(pulses(paused).length, 0);
  assert.equal(tabs(paint({ ...model, reviewDay: null })).length, 0);
  assert.equal(tabs(paint({ ...model, events: [] })).length, 0);
});
