/*! erafield | Standing army plan regressions. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { raiseHomeDivision, runFronts } from "./engine.js";
import { decodeTroops } from "./codec.js";
import { battlefieldForViewer } from "./view.js";
import { frontInput, syntheticMap } from "./syntheticMap.js";
import { battlefieldOn } from "./testKit.js";
import { applyWarRoomOp, cleanWarRoomOp } from "./warRoomOps.js";
import { generalsOf } from "./command.js";
import { armyPlansOf, armyPlanArea, previewArmyPlan } from "./armyPlans.js";
import { routeArea } from "./routeAccess.js";
import { projectorOf } from "./frame.js";

const sheet = () => syntheticMap({ layout:Array(6).fill("AAAABBBB"), legend:{ A:"Aland", B:"Borduria" },
  west:20, north:53, step:1, stepLat:.5, cities:[{name:"Port",lng:23.1,lat:51.4,population:600000}], key:"armyPlan" });
const peace = extra => frontInput(sheet(),{ arenas:new Map(), troops:1, days:0, strengthOf:() => 4, wars:[],
  gameBegan:"2024-01-01", mechanics:{marching:true}, players:["Aland"], ...extra });
const home = () => runFronts(peace({ moments:[{ day:0, type:"order", battlefield:"home: Aland", side:"Aland", order:"reinforce",sector:"all",given:true,ref:1 }] })).battlefields.find(r => r.home);
function field() {
  const world = sheet();
  const row = lng => Array.from({length:27},(_,i) => ({lng,lat:50.1+(i+.5)*.1}));
  return runFronts(frontInput(world,{battlefields:[battlefieldOn(world,{troops:[row(23.7),row(24.3)]})], days:0})).battlefields[0];
}
const as = { player:"Aland", date:"2024-03-01" };
const op = (r,kind,way) => ({op:"armyPlan",battlefield:r.name,command:generalsOf(r,0)[0].command,kind,way});
const apply = (r,kind,way) => applyWarRoomOp([r],op(r,kind,way),as);
function issue(r,kind,way) {
  const result = apply(r,kind,way);
  assert.ifError(result.error);
  return result.record;
}
const plan = r => armyPlansOf(r,0,"Aland")[0];
const orders = r => r.orders.filter(o => o.mark?.startsWith("army:"));
const anchor = [[24,51]];

test("home border snap, automatic stations, dormant objective and daily movement keep the peace", () => {
  const r = home();
  assert.ok(r.brief.carry.armyBorders?.length);
  const front = issue(r,"front",anchor);
  assert.equal(plan(front).neighbor,"Borduria");
  assert.ok(plan(front).full);
  assert.ok(orders(front).length > 1);
  assert.ok(orders(front).every(order => !order.way || routeArea(front,0)(order.way)));
  const sector = issue(r,"front",[[24,51],[24,51.5]]);
  const span = r => Math.abs(plan(r).way.at(-1)[1]-plan(r).way[0][1]);
  assert.ok(span(sector) < span(front));
  const ready = issue(front,"offensive",[[24.6,51.4]]);
  assert.ok(apply(ready,"execute").error);
  assert.equal(plan(ready).executing,false);
  assert.ok(apply(front,"fallback",[[23,51],[24.2,51]]).error);
  assert.ok(apply(front,"spearhead",[[23,51]]).error);
  const march = runFronts(peace({battlefields:[JSON.parse(JSON.stringify(ready))],days:4}));
  const next = march.battlefields.find(b => b.home);
  assert.equal(next.status,"standing");
  assert.equal(plan(next).attack.kind,"offensive");
  const x = r => decodeTroops(r.troops[0]).map(t => projectorOf(r.frame).toLngLat(t.x,t.y)[0]);
  assert.ok(x(next).some((lng,i) => lng > x(ready)[i]));
  assert.ok(x(next).every(lng => lng < 24));
});

test("active army, hand overrides, offensive distribution, spearhead concentration, pause and AI handover", () => {
  const r = field();
  const personal = generalsOf(r,0)[0].troops[0];
  const manual = applyWarRoomOp([r],{op:"order",battlefield:r.name,troops:[personal],order:"hold"},as).record;
  const front = issue(manual,"front",anchor);
  assert.equal(orders(front).length,generalsOf(r,0)[0].troops.length-1);
  const target = [[24.6,51.1],[24.6,51.9]];
  const ready = issue(front,"offensive",target);
  assert.ok(applyWarRoomOp([ready],op(ready,"execute"),{...as,wars:[]}).error);
  const attack = issue(ready,"execute");
  assert.ok(plan(attack).executing);
  assert.ok(new Set(orders(attack).map(o => o.way?.at(-1)?.[1])).size > 1);
  const thrust = issue(issue(ready,"spearhead",target),"execute");
  assert.equal(new Set(orders(thrust).map(o => o.way?.at(-1)?.[1])).size,1);
  const pause = issue(thrust,"pause");
  assert.ok(orders(pause).every(o => o.mark.endsWith("front")));
  const delegate = (b,mode) => applyWarRoomOp([b],{op:"delegate",battlefield:b.name,mode},as).record;
  assert.equal(orders(delegate(pause,"hybrid")).length,orders(pause).length);
  const ai = delegate(pause,"generals");
  assert.equal(orders(ai).length,0);
  assert.ok(plan(ai).suspended);
  assert.ok(orders(issue(ai,"resume")).length);
  assert.equal(orders(issue(pause,"clear")).length,0);
  assert.equal(cleanWarRoomOp(op(r,"front",anchor)),null);
  assert.equal(cleanWarRoomOp(op(r,"front",anchor),{local:true}).kind,"front");
});

test("adjoining borders cannot run into the next country or its objectives", () => {
  const map = syntheticMap({ layout:["AAAABBBB","AAAABBBB","AAAABBBB","AAAACCCC","AAAACCCC","AAAACCCC"],
    legend:{A:"Aland",B:"Borduria",C:"Cyrenia"}, west:20,north:53,step:1,stepLat:.5,
    cities:[{name:"Port",lng:23.1,lat:51.4,population:600000}], key:"two-neighbors" });
  const result = runFronts(frontInput(map,{arenas:new Map(), troops:1, days:0, strengthOf:() => 4, wars:[],
    mechanics:{marching:true},players:["Aland"], gameBegan:"2024-01-01",
    moments:[{ day:0, type:"order", battlefield:"home: Aland", side:"Aland", order:"reinforce",sector:"all",given:true,ref:1 }] }));
  const r = result.battlefields.find(b => b.home);
  const north = issue(r,"front",[[24,52]]);
  const tripoint = issue(r,"front",[[24,51.42],[24,52.8]]);
  assert.equal(plan(tripoint).neighbor,"Borduria");
  const opposite = issue(r,"front",[[24,52.8],[24,51.42]]);
  assert.deepEqual(plan(tripoint).way, plan(opposite).way.slice().reverse());
  const outlines = armyPlanArea(r,0,"offensive");
  assert.ok(outlines.length >= 2 && outlines.every(ring => ring.length > 3 && ring[0] === ring.at(-1)));
  assert.ok(armyPlanArea(r,0,"front").every(row => row.length > 1));
  const split = previewArmyPlan(r,0,"Aland",op(r,"spearhead",[[24.3,50.9],[24.3,52]]));
  assert.match(split.error,/one neighbouring country/);
  assert.equal(split.invalid.length,2);
  assert.ok(split.invalid.every(p => Math.abs(p[1]-51.5) < .15));
  assert.equal(plan(north).neighbor,"Borduria");
  assert.ok(plan(north).way.every(p => p[1] > 51.4));
  const south = issue(r,"offensive",[[24.3,50.9]]);
  assert.equal(plan(south).neighbor,"Cyrenia");
  assert.ok(plan(south).way.every(p => p[1] < 51.6));
  assert.ok(apply(south,"offensive",[[24.3,50.9],[24.3,52]]).error);
});

test("training defers a station and an independent declaration carries the proposal, never an attack", () => {
  const input = extra => frontInput(sheet(),{days:0,wars:[],players:["Aland"],peopleOf:()=>1000000,
    mechanics:{marching:true},landSeed:"home",...extra});
  const r = raiseHomeDivision(input({}),"Aland",{base:"infantry",specialty:"line",support:"none"}).battlefields[0];
  const order = applyWarRoomOp([r],op(r,"spearhead",[[24.35,51.4]]),{...as,date:r.asOf});
  assert.ifError(order.error);
  assert.equal(orders(order.record).length,0);
  const result = runFronts(input({battlefields:[order.record],days:25}));
  assert.equal(result.starts.length,0);
  const ready = result.battlefields.find(b => b.home);
  assert.ok(orders(ready).length);
  const war = runFronts(input({fromDate:ready.asOf,battlefields:[ready],wars:frontInput(sheet()).wars,days:1}));
  const active = war.battlefields.find(b => b.status === "active");
  assert.ok(active);
  assert.equal(plan(active)?.attack?.kind,"spearhead");
  assert.equal(plan(active).executing,false);
});

test("deep home proposal crosses the original frame, stays dormant and is checked afresh at declaration", () => {
  const shape = syntheticMap({ layout:Array(8).fill("AAAABBBBBBBBBBBBBBBB"),legend:{A:"Aland",B:"Borduria"},
    west:24,north:59,step:1,stepLat:.5,cities:[{name:"Port",lng:27.5,lat:57,population:600000}],key:"wide" });
  const input = extra => frontInput(shape,{days:0,wars:[],players:["Aland"],peopleOf:()=>1000000,
    mechanics:{marching:true},landSeed:"home",...extra});
  const r = raiseHomeDivision(input({}),"Aland",{base:"infantry",specialty:"line",support:"none"}).battlefields[0];
  const way = [[29.42,57.04],[30.76,57.26],[34.87,57.88]];
  const city = [[37.62,55.75]];
  assert.ok(projectorOf(r.frame).toCell(...way.at(-1))[0] > r.frame.cols);
  assert.ok(JSON.stringify(r.brief.carry.armyReach).length < 10000);
  assert.equal(battlefieldForViewer(r,"Borduria").brief.carry.armyReach,undefined);
  const old = JSON.parse(JSON.stringify(r));
  delete old.brief.carry.armyReach;
  assert.ok(previewArmyPlan(old,0,"Aland",op(old,"offensive",way)).error);
  const migrated = runFronts(input({battlefields:[old],days:1})).battlefields.find(b => b.home);
  assert.ok(previewArmyPlan(migrated,0,"Aland",op(migrated,"offensive",way)).plan);
  assert.ok(previewArmyPlan(r,0,"Aland",op(r,"spearhead",city)).plan);
  const invalid = previewArmyPlan(r,0,"Aland",op(r,"spearhead",[[60,57]]));
  assert.match(invalid.error,/outside/);
  assert.deepEqual(invalid.invalid,[[60,57]]);
  const prepared = issue(r,"offensive",way);
  assert.ok(apply(prepared,"execute").error);
  const result = runFronts(input({battlefields:[JSON.parse(JSON.stringify(prepared))],days:25}));
  assert.equal(result.starts.length,0);
  const ready = result.battlefields.find(b => b.home);
  assert.deepEqual(plan(ready).attack.way,way);
  const war = runFronts(input({fromDate:ready.asOf,battlefields:[ready],wars:frontInput(shape).wars,days:1}));
  const active = war.battlefields.find(b => b.status === "active");
  assert.deepEqual(plan(active)?.attack?.way,way);
  assert.equal(plan(active).executing,false);
  assert.ok(routeArea(active,1)(way));
  const executed = applyWarRoomOp([active],{op:"armyPlan",battlefield:active.name,command:plan(active).command,kind:"execute"},as);
  assert.ifError(executed.error);
  assert.ok(orders(executed.record).some(o => o.mark.endsWith("offensive") && o.way && routeArea(active)(o.way)));
  // A changed diplomatic map must not validate an old drawing merely
  // because its original proposal went through in peace.
  shape.controller.set(shape.regionAt(...way.at(-1)),"Neutralia");
  const changed = runFronts(input({fromDate:ready.asOf,battlefields:[ready],wars:frontInput(shape).wars,days:1}));
  const current = changed.battlefields.find(b => b.status === "active");
  assert.ok(plan(current));
  assert.equal(plan(current).attack,undefined);
});

test("interior water and neutral cells invalidate a deep stroke even when both ends are eligible", () => {
  const shape = syntheticMap({layout:["AAAABBBBBBBBBBBBBB","AAAABBBBBBBBBBBBBB","AAAABBBBB~BBBBBBBB",
    "AAAABBBBBNBBBBBBBB","AAAABBBBBBBBBBBBBB","AAAABBBBBBBBBBBBBB"],
    legend:{A:"Aland",B:"Borduria",N:"Neutralia","~":null},west:24,north:59,step:1,stepLat:.5,
    cities:[{name:"Port",lng:27.5,lat:57,population:600000}],key:"holes"});
  const input = frontInput(shape,{days:0,wars:[],players:["Aland"],peopleOf:()=>1000000,mechanics:{marching:true}});
  const r = raiseHomeDivision(input,"Aland",{base:"infantry",specialty:"line",support:"none"}).battlefields[0];
  for (const lat of [57.75,57.25]) {
    const way = [[29,lat],[36,lat]];
    for (const point of way) assert.ok(previewArmyPlan(r,0,"Aland",op(r,"spearhead",[point])).plan);
    const invalid = previewArmyPlan(r,0,"Aland",op(r,"offensive",way));
    assert.match(invalid.error,/water/);
    assert.ok(invalid.invalid.every(p => p[0] >= 32.8 && p[0] < 34.2));
  }
});

test("an attack without a drawn line stages only on its army's sector, explicit assignments win",()=>{
  const world = sheet();
  const row = lng => Array.from({length:6},(_,i) => ({lng,lat:50.4+i*.1}));
  const r = runFronts(frontInput(world,{battlefields:[battlefieldOn(world,{troops:[row(23.7),row(24.3)]})], days:0})).battlefields[0];
  const whole = issue(r,"front",anchor);
  const sector = issue(r,"front",[[24,51.4],[24,51.9]]);
  for (const kind of ["offensive","spearhead"]) {
    const target=[[24.4,50.7]];
    const auto=issue(r,kind,target);
    const span = order => Math.abs(plan(order).way.at(-1)[1]-plan(order).way[0][1]);
    assert.ok(span(auto)>0 && span(auto)<span(whole));
    assert.ok(plan(auto).way.every(([,lat])=>lat<51.2));
    assert.equal(plan(auto).full,false);
    assert.equal(plan(auto).executing,false);
    assert.deepEqual(plan(auto).way,previewArmyPlan(r,0,"Aland",op(r,kind,target)).plan.way);
    for(const assigned of [whole,sector]){
      const chosen=plan(issue(assigned,kind,target));
      assert.deepEqual(chosen.way,plan(assigned).way);
      assert.equal(chosen.full,plan(assigned).full);
    }
  }
});
