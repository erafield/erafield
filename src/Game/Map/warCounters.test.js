/*! erafield - War Room map regressions. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { PAINT_OWN_A, PAINT_OWN_B, PAINT_WALL, PAINT_TICKS_PER_DAY } from "../../runtime/fronts/codec.js";
import { contactLines, paintWarRoom } from "./warRoomInk.js";
import { counterHit } from "./warRoomInput.js";
import { clearWarLayout, counterLayout, movementOrders, projectMovement, publishWarLayout, warBattleAt, warCounterHits, warFormations } from "./warCounters.js";

const point = (x, y) => [x, y];
const project = ([x, y]) => ({ x, y });
const unit = (owner, x = 225) => ({ x, y: 200, owner, strength: 90, state: 0, kind: 1 });
const view = {
  named: [{ s: 0, i: 0, name: "Guard" }],
  sides: [["A", "B"], ["C"]],
  commands: [[0, 0, 0, 1], [1]],
  troops: [[unit(0), unit(0, 227), unit(1), unit(0)], [unit(0)]],
  replay: { tracks: [[[{ ...unit(0, 100), day: 0 }, { ...unit(0, 200), day: 2 }],
    [{ ...unit(0, 240), day: 2 }]], []] },
};

test("a review shows day zero, interpolated positions and no future reinforcements", () => {
  const opening = warFormations(view, 0, "A", 0, point);
  assert.equal(opening.length, 1);
  assert.equal(opening[0].label, "Guard");
  assert.deepEqual(opening[0].at, [100, 200]);
  assert.deepEqual(warFormations(view, 0, "A", 1, point)[0].at, [150, 200]);
  assert.equal(warFormations(view, 0, "A", 2, point).length, 2);
  assert.equal(warFormations(view, 0, "A", null, point).length, 5);
});

test("overlapping forces never share a counter across armies, sides or countries", () => {
  const rows = warFormations(view, 0, "a", null, point).map((u) => ({ ...u, ...project(u.at) }));
  const battles = [{ x: 225, y: 200, radius: 16, event: { id: "a" } }];
  const counters = counterLayout({ rows, width: 900, height: 600, zoom: 5, selected: new Set([1]), battles });
  assert.equal(counters.length, 4);
  assert.equal(counters.at(-1).picked, 1);
  assert.deepEqual(counters.at(-1).indices, [0, 1]);
  assert.equal(counters.filter((c) => c.own).length, 2);
  assert.equal(counters.find((c) => c.owner === "B").friendly, true);
  assert.equal(counters.find((c) => c.owner === "C").friendly, false);
  assert.ok(counters.every((c) => Math.abs(c.x - 225) > c.width / 2 + 16 || Math.abs(c.y - 200) > c.height / 2 + 16));
  const map = {};
  publishWarLayout(map, "Front", counters, battles);
  assert.equal(warCounterHits(map, "Front"), counters);
  assert.deepEqual(warCounterHits(map, "Other"), []);
  assert.equal(warBattleAt(map, "Front", 230, 202), "a");
  assert.equal(warBattleAt(map, "Other", 230, 202), null);
  clearWarLayout(map);
  assert.deepEqual(warCounterHits(map, "Front"), []);
  assert.equal(warBattleAt(map, "Front", 230, 202), null);
});

test("custom army insignia stay on the current player's live counters at both scales", () => {
  const rows = warFormations(view, 0, "A", null, point).slice(0, 2);
  const map = { getCenter: () => ({ lng: 180 }), getZoom: () => 7, project };
  const badge = { colour: "#64ddce", insignia: "◆" };
  for (const classicCounters of [false,true]) for (const mode of ["live","review","foreign"]) {
    const labels = [];
    const ctx = new Proxy({ fillText(label) { labels.push(label); } }, { get:(obj,key)=>obj[key]??(()=>{}) });
    const model = { rows:rows.map(r=>({...r,own:mode!=="foreign"})),selected:new Set(),orders:[],lines:[],events:[],
      classicCounters, reviewDay:mode==="review"?0:null, armyStyles:[[badge],[]] };
    const { counters } = paintWarRoom(ctx,map,model,1440,900,new Map());
    assert.equal(labels.includes(badge.insignia),mode==="live");
    assert.equal(counters[0].badge?.colour,mode==="live"?badge.colour:undefined);
  }
});

test("the slim strip keeps the flag, type, partial count and true strength, and classic can be restored in place", () => {
  const rows = warFormations(view, 0, "A", null, point).slice(0, 2);
  const flag = {};
  const map = { getCenter: () => ({ lng: 180 }), getZoom: () => 7, project };
  for (const [width, height] of [[1440, 900], [3440, 1440]]) {
    const motion = {};
    const render = (classicCounters) => {
      const labels = [], fills = [], images = [], symbols = [];
      const ctx = new Proxy({
        fillText(label) { labels.push(label); },
        fillRect(...p) { fills.push(p); },
        drawImage(image) { images.push(image); },
        strokeRect(...p) { symbols.push(p); },
      }, { get: (obj, key) => obj[key] ?? (() => {}) });
      const model = { rows, selected: new Set([0]), orders: [], lines: [], events: [], classicCounters };
      const { counters } = paintWarRoom(ctx, map, model, width, height, new Map([["A", flag]]), motion);
      assert.equal(counters.length, 1);
      const [hit] = counters;
      assert.deepEqual(counterHit(counters, [hit.x, hit.y]).indices, [0, 1]);
      assert.equal(hit.strength, 90);
      assert.equal(hit.picked, 1);
      assert.deepEqual(images, [flag]);
      assert.ok(labels.includes("1/2"));
      assert.ok(symbols.some(([, , w, h]) => w === 19 && h === 12));
      assert.equal(labels.includes("90%"), classicCounters);
      if (!classicCounters) assert.ok(fills.some(([, , w, h]) => w === 42.3 && h === 2));
      return hit;
    };
    const slim = render(false);
    const classic = render(true);
    assert.deepEqual([slim.width, slim.height], width === 3440 ? [60, 22] : [54, 20]);
    assert.ok(slim.width * slim.height < classic.width * classic.height * 0.55);
    assert.deepEqual(render(false), slim);
  }
});

test("a fast split changes ink more quickly, then stops painting without moving the hit targets", () => {
  for (const [elapsed, complete] of [[10, true], [500, false]]) {
    const motion = {};
    let zoom = 7;
    const rows = warFormations(view, 0, "A", null, point).slice(0, 2);
    const ctx = new Proxy({}, { get: (obj, key) => obj[key] ?? (() => {}) });
    const map = { getCenter: () => ({ lng: 180 }), getZoom: () => zoom, project: ([x]) => ({ x: 550 + (x - 225) * 20 * 2 ** (zoom - 7), y: 310 }) };
    const model = { rows, selected: new Set(), orders: [], lines: [], events: [], classicCounters: false };
    const draw = now => paintWarRoom(ctx, map, model, 1440, 900, new Map(), motion, now).counters;
    assert.equal(draw(0).length, 1);
    zoom = 7.26;
    const split = draw(elapsed);
    assert.equal(split.length, 2);
    assert.ok(motion.animating);
    const geometry = boxes => boxes.map(({ x, y, width, height, indices }) => [x, y, width, height, indices]);
    assert.deepEqual(geometry(draw(elapsed + 40)), geometry(split));
    assert.equal(!motion.animating, complete);
    const end = draw(elapsed + 100);
    assert.deepEqual(geometry(end), geometry(split));
    assert.ok(end.every(box => (box.reveal ?? 1) === 1));
    assert.equal(motion.animating, false);
  }
});

test("all assigned formations branch from their actual positions in draft and issued routes", () => {
  const positions = new Map([[0, { x: 4, y: 31 }], [1, { x: 7, y: 42 }], [3, { x: 6, y: 22 }]]);
  const troops = [0, 1, 3];
  const way = [[7, 42], [350, 240]];
  const plan = { id: "issued", kind: "route", ways: [way], picked: troops };
  const draft = { troops, way, direct: true };
  const orders = movementOrders([plan], [draft], "issued");
  assert.ok(orders[0].pointed && !orders[0].draft && orders[1].draft);
  for (const order of orders) {
    assert.deepEqual(order.way, [[350, 240]]);
    const route = projectMovement(order, positions, project);
    assert.deepEqual(route.branches, [...positions.values()]);
    assert.deepEqual(route.way.at(-1), { x: 350, y: 240 });
    assert.ok(route.way[0].x > 7);
  }
  const [drawn] = movementOrders([], [{ ...draft, direct: false }]);
  assert.deepEqual(drawn.way, way);
  assert.ok(!("assault" in drawn));
  const [objective] = movementOrders([], [{ ...draft, assault: "left" }]);
  assert.equal(projectMovement(objective, positions, project).assault, "left");
  assert.deepEqual(movementOrders([{ ...plan, done: true }], []), []);
});

test("a contact seam uses adjacent opposing cells, tracks changes and never rims the sea", () => {
  const paint = {
    began: Uint8Array.from([PAINT_OWN_A, PAINT_OWN_B, PAINT_WALL, PAINT_OWN_A, PAINT_OWN_B, PAINT_WALL]),
    ticks: [PAINT_TICKS_PER_DAY], cells: [0], states: [PAINT_OWN_B],
  };
  const battle = { ...view, frame: { cols: 3, rows: 2 }, replay: { paint, end: 1 } };
  assert.deepEqual(contactLines(battle, 0, 0, point), [[[1, 0], [1, 1], [1, 2]]]);
  assert.deepEqual(contactLines(battle, 1, 0, point), [[[1, 2], [1, 1], [1, 0]]]);
  assert.deepEqual(contactLines(battle, 0, null, point), [[[0, 1], [1, 1], [1, 2]]]);
  assert.deepEqual(contactLines({ ...battle, status: "standing" }, 0, 1, point), []);
});

test("a dense 800-formation front retains every troop in readable national stacks", () => {
  const rows = Array.from({ length: 800 }, (_, i) => ({
    x: 460 + Math.cos(i * 0.05) * 80 + (i % 2 * 2 - 1) * (24 + (17 * i) % 67),
    y: 120 + (i * 37) % 600, own: i % 2 === 0, side: i % 2, index: i,
    command: Math.floor(5 * ((i * 37) % 600) / 600), owner: i % 2 ? "A" : "B", strength: 76,
  }));
  const counters = counterLayout({ rows, width: 1400, height: 840, zoom: 5, selected: new Set() });
  assert.equal(new Set(counters.flatMap((c) => c.indices)).size, rows.length);
  for (const box of counters) {
    assert.ok(counters.every((p) => p === box || Math.abs(box.x - p.x) >= box.width || Math.abs(box.y - p.y) >= box.height));
  }
});

test("along a concave front every leader stays on its own bank through Shift selection", () => {
  const front = (x) => 320 + 42 * Math.sin(x * 0.021) + 35 * Math.cos(x * 0.041);
  const edges = Array.from({ length: 220 }, (_, i) => ({
    a: { x: i * 10, y: front(i * 10) }, b: { x: i * 10 + 10, y: front(i * 10 + 10) },
  }));
  const rows = Array.from({ length: 96 }, (_, i) => {
    const x = 310 + (i * 37) % 1400;
    return {
      x, y: front(x) + (i % 2 * 2 - 1) * (24 + (17 * i) % 67), own: i % 2 === 0, side: i % 2, index: i,
      command: Math.floor(5 * ((i * 37) % 1400) / 1400), owner: i % 2 ? "A" : "B", strength: 76,
    };
  });
  const layout = (selected) => counterLayout({ rows, width: 2100, height: 840, zoom: 6.5, selected, edges });
  const boxes = layout(new Set());
  const locations = (counters) => counters.map((c) => [c.indices[0], c.x, c.y]).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(locations(layout(new Set([0, 4, 8, 24]))), locations(boxes));
  assert.equal(new Set(boxes.flatMap((c) => c.indices)).size, rows.length);
  for (const box of boxes) {
    assert.ok(boxes.every((p) => p === box || Math.abs(box.x - p.x) >= box.width || Math.abs(box.y - p.y) >= box.height));
    for (const member of box.members) {
      for (let i = 0; i <= 20; i += 1) {
        const x = member.x + (box.x - member.x) * i / 20;
        const y = member.y + (box.y - member.y) * i / 20;
        const { a, b } = edges[Math.floor(x / 10)];
        const edgeY = a.y + (b.y - a.y) * (x - a.x) / 10;
        assert.ok(box.side === 0 ? y < edgeY : y > edgeY);
      }
    }
  }
});

test("contact pins reflect reported advances, stalls and holds for both roles", () => {
  const map = { getCenter: () => ({ lng: 0 }), getZoom: () => 6, project };
  for (const [ours, advanced, color] of [
    ["attacker", true, "#285f49"], ["attacker", false, "#8f2619"],
    ["defender", true, "#8f2619"], ["defender", false, "#285f49"],
  ]) {
    const fills = [];
    const ctx = new Proxy({ fill() { fills.push(this.fillStyle); } }, { get: (obj, key) => obj[key] ?? (() => {}) });
    const model = { rows: [], selected: new Set(), orders: [], lines: [], events: [{ lng: 90, lat: 60, ours, advanced }] };
    paintWarRoom(ctx, map, model, 800, 600, new Map());
    assert.equal(fills.at(-1), color);
  }
});

test("the projected hit boxes and pins follow the visible world copy at desktop and wide sizes", () => {
  const model = {
    rows: warFormations(view, 0, "A", null, point), selected: new Set([0]),
    orders: [{ troops: [0, 1], draft: true, way: [[181, 30]] }], lines: [],
    events: [{ lng: 182, lat: 20, ours: "defender", id: "report" }],
  };
  const map = { getCenter: () => ({ lng: -170 }), getZoom: () => 6, project: ([x, y]) => ({ x: x + 550, y: y + 100 }) };
  const ctx = new Proxy({}, { get: (obj, key) => obj[key] ?? (() => {}) });
  for (const [width, height] of [[1440, 900], [3440, 1440]]) {
    const { counters, battles } = paintWarRoom(ctx, map, model, width, height, new Map());
    assert.equal(battles[0].x, 372);
    assert.equal(counters.at(-1).picked, 1);
    assert.deepEqual([counters.at(-1).width, counters.at(-1).height], width === 3440 ? [70, 36] : [64, 34]);
    assert.ok(counters.every((box) => box.x < 800));
  }
});
