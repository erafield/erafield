/*! erafield | Movement order map checks. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { movementOrders, projectMovement } from "./warCounters.js";
import { compactMovements, inspectedMovements } from "./warOrderInk.js";
import { paintWarRoom } from "./warRoomInk.js";
import { planFeatures } from "./warRoomGeometry.js";
import { listenRouteDetail } from "./warRouteKeys.js";

const rows = Array.from({ length: 48 }, (_, index) => ({
  index, at: [index / 12 - 2, 0.1], owner: "A", own: true, friendly: true, side: 0,
  command: Math.floor(index / 16), kind: "infantry", state: "holding", strength: 90,
}));
const troops = rows.map(r => r.index), end = [0.2, -1.6];
const drafts = [{ troops, way: [end], direct: true }];
const plans = rows.map(r => ({ kind: "route", id: "p" + r.index, picked: [r.index], ways: [[r.at, end]] }));
const render = (orders, zoom, patch) => {
  const starts = [], heads = [], widths = [], labels = [];
  const ctx = new Proxy({
    fillText(label) { labels.push(label); },
    moveTo(x, y) { starts.push([x, y]); },
    rotate(angle) { heads.push(angle); },
    stroke() { widths.push(this.lineWidth); },
    measureText(label) { return { width: label.length * 8 }; },
  }, { get: (obj, key) => obj[key] ?? (() => {}) });
  const map = {
    getCenter: () => ({ lng: 0, lat: 0 }), getZoom: () => zoom,
    project: ([x, y]) => ({ x: 900 + x * 140, y: 440 - y * 140 }),
  };
  const model = { rows, selected: new Set(), orders, lines: [], events: [], showMarkers: false, ...patch };
  const layout = paintWarRoom(ctx, map, model, 2100, 1100, new Map());
  return { ...layout, starts, heads, labels, widths };
};

test("48 to a point share a counted arrow, Alt reveals every actual origin at all scales", () => {
  for (const orders of [movementOrders([], drafts), movementOrders(plans, []),
    movementOrders([{ ...plans[0], picked: troops }], [])]) {
    const snapshot = structuredClone(orders);
    const near = render(orders, 8);
    assert.equal(near.heads.length, 1);
    assert.ok(near.labels.includes("×48"));
    assert.equal(render(orders, 6).heads.length, 1);
    for (const zoom of [3, 5, 6, 8]) {
      const peek = render(orders, zoom, { individualRoutes: true, focus: true });
      assert.equal(peek.heads.length, 48);
      assert.equal(peek.summaries.length, 0);
      for (const { at: [lng] } of rows) assert.ok(peek.starts.some(([x,y]) => x === 900 + lng * 140 && y === 426));
      assert.equal(render(orders, zoom, { individualRoutes: true, showOrders: false }).heads.length, 0);
    }
    assert.deepEqual(orders, snapshot);
  }
});

test("shared destination with distinct approaches preserves both tracks and individual inspection", () => {
  const orders = movementOrders([], [0, 24].map((n, i) => ({ troops: troops.slice(n,n+24), way: [[i, 1], end] })));
  const positions = new Map(rows.map(({index}) => [index, { x:index, y:50,index }]));
  const projected = orders.map(o=>projectMovement(o,positions,([x,y])=>({x,y})));
  assert.deepEqual(compactMovements(projected).map(o=>o.count), [24,24]);
  assert.deepEqual(inspectedMovements(projected,new Set([5]))[0].branches, [positions.get(5)]);
  assert.deepEqual(inspectedMovements(projected,new Set(),[35])[0].branches, [positions.get(35)]);
  assert.equal(render(orders, 8).heads.length, 2);
  assert.equal(render(orders, 8, { traced:[35] }).heads.length, 3);
  assert.equal(render(orders, 8, { selected:new Set(troops) }).heads.length, 2);
});

test("advance, encirclement, diversion, project and intelligence use screen-size arrows without duplicating map heads", () => {
  const way = [[0,0], [1,1], end];
  const staff = ["order","diversion","project"].map((kind,i)=>({kind,id:"s"+i,ways:[way],name:"Push"}));
  staff.push({ kind:"order", ways:[way, [[1,0], [1,2], end]] });
  const known = [{kind:"route", ways:[way], picked:[0]}];
  const orders = movementOrders(staff, [], "", known);
  assert.equal(orders.length,6);
  assert.equal(orders.at(-1).tone, "known");
  assert.ok(orders.every(o => o.origin && !o.troops));
  assert.equal(render(orders, 8).heads.length,6);
  assert.equal(render(orders, 8, { showOrders:false }).heads.length,0);
  assert.equal(movementOrders([{ ...staff[0], begun:true }], [], "").length,0);
  assert.equal(movementOrders([{ ...staff[0], begun:true }], [], "s0").length,1);
  const plans = [...staff,{ kind:"deploy",ways:[way] }];
  const geo = planFeatures({plans, known, labelOf:p=>p.kind==="project"?p.name:"", labelsAndDeploymentsOnly:true});
  assert.deepEqual(geo.features.map(f=>f.properties.what), ["name","way"]);
});

test("Alt never sticks across blur, tab changes or unmount and leaves typing alone", () => {
  const win = new EventTarget(), events = [];
  win.document = new EventTarget();
  const key = type => Object.assign(new Event(type), { key:"Alt" });
  const remove = listenRouteDetail(win, value=>events.push(value));
  win.closest = () => true;
  win.dispatchEvent(key("keydown"));
  delete win.closest;
  assert.deepEqual(events,[]);
  for (const action of ["keyup","blur","visibilitychange","remove"]) {
    win.dispatchEvent(key("keydown"));
    win.dispatchEvent(key("keydown"));
    if (action==="remove") remove();
    else if(action==="visibilitychange") win.document.dispatchEvent(new Event(action));
    else win.dispatchEvent(key(action));
  }
  win.dispatchEvent(key("keydown"));
  assert.deepEqual(events, [true,false,true,false,true,false,true,false]);
});
