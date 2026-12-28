/*! erafield | Reorganising standing armies. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { frontInput, syntheticMap } from "./syntheticMap.js";
import { raiseHomeDivision, runFronts } from "./engine.js";
import { decodeTroops, encodeTroops } from "./codec.js";
import { commandOfTroops, generalsOf } from "./command.js";
import { reserveOf } from "./armyRoster.js";
import { applyWarRoomOp, cleanWarRoomOp } from "./warRoomOps.js";

const sheet = syntheticMap({ layout: Array(6).fill("AAAABBBB"), legend: { A: "Aland", B: "Borduria" },
  west: 20, north: 53, step: 1, stepLat: 0.5, cities: [{ name: "Port", lng: 23.6, lat: 51.4, population: 600_000 }], key: "army-roster" });
const input = extra => frontInput(sheet, { days:0, wars:[], players:["Aland"], peopleOf:()=>12_000_000,
  mechanics:{marching:true},landSeed:"home",...extra });
const recruit = { base:"infantry",specialty:"line",support:"none",name:"Rifle Brigade" };
const op = (record, fields) => ({ op:"armyRoster",battlefield:record.name,command:0,...fields });
function edit(record,fields,player="Aland") {
  const clean = cleanWarRoomOp(op(record,fields),{local:true});
  assert.ok(clean);
  return applyWarRoomOp([record],clean,{player,date:record.asOf});
}
function change(record,fields) {
  const result = edit(record,fields);
  assert.ok(!result.error,result.error);
  return result.record;
}
const size = record => generalsOf(record,0).map(g=>g.n);
const turn = record => runFronts(input({battlefields:JSON.parse(JSON.stringify([record])),fromDate:record.asOf,days:1})).battlefields[0];
function start() {
  const [all] = raiseHomeDivision(input(),"Aland",{...recruit,count:22}).battlefields;
  const first = change(all,{kind:"rename",army:"Western Rifles",general:"Adler"});
  const split = change(first,{kind:"create",troops:Array.from({length:12},(_,i)=>i+10),army:"Eastern Guard",general:"Dove"});
  assert.deepEqual(size(split),[10,12]);
  return split;
}
test("army transfers 10 + 12 to 14 + 8 without duplicating personnel, replacing personal orders or losing names", () => {
  const startRecord = start();
  const issued = applyWarRoomOp([startRecord],{op:"route",battlefield:startRecord.name,troops:[10],way:[[23.6,51.4],[22,51.4]]},{player:"Aland",date:startRecord.asOf});
  assert.ok(!issued.error,issued.error);
  const old = issued.record;
  const next = change(old,{kind:"transfer",troops:[10,11,12,13,13]});
  assert.deepEqual(size(old),[10,12]);
  assert.deepEqual(size(next),[14,8]);
  assert.deepEqual(next.troops,old.troops);
  assert.deepEqual(next.brief.carry.recruits,old.brief.carry.recruits);
  assert.deepEqual(next.orders[next.brief.carry.under[0][10]],old.orders[old.brief.carry.under[0][10]]);
  const restored = turn(next);
  assert.deepEqual(size(restored),[14,8]);
  assert.deepEqual(generalsOf(restored,0).map(g=>[g.name,g.army]),[["Adler","Western Rifles"],["Dove","Eastern Guard"]]);
  const [expanded] = raiseHomeDivision(input({battlefields:[restored],fromDate:restored.asOf}),"Aland",{...recruit,count:2,command:1}).battlefields;
  assert.deepEqual(size(expanded),[14,10]);
});
test("reserve holds and transfers survive a turn, then release the empty command and its label", () => {
  const home = start();
  const reserve = change(home,{kind:"reserve",troops:[1,2]});
  assert.equal(reserveOf(reserve,0),2);
  assert.equal(reserve.orders[reserve.brief.carry.under[0][1]].mark,"reserve:2");
  const restored = turn(reserve);
  assert.equal(reserveOf(restored,0),2);
  const more = change(restored,{kind:"reserve",troops:[3]});
  assert.deepEqual(size(more),[7,12,3]);
  const back = change(more,{kind:"transfer",troops:[1,2,3],command:1});
  assert.equal(reserveOf(back,0),-1);
  assert.deepEqual(size(back),[7,15]);
  assert.ok(!back.orders.some(order=>order.mark==="reserve:2"));
  const merged = change(back,{kind:"transfer",troops:generalsOf(back,0)[1].troops});
  assert.deepEqual(size(merged),[22]);
  const reuse = change(merged,{kind:"create",troops:[9],army:"Eastern Guard",general:"Dove"});
  assert.deepEqual(size(reuse),[21,1]);
});
test("invalid, foreign, duplicate, stale and non-local roster edits are refused without partial transfers", () => {
  const home = start();
  const old = JSON.stringify(home);
  assert.equal(cleanWarRoomOp(op(home,{kind:"transfer",troops:[10]})),null);
  for (const troops of [[10,-1],[10,999999],[10,0.2],[10,null],[10,"0"],"10",Array(5000).fill(10)]) {
    assert.equal(cleanWarRoomOp(op(home,{kind:"transfer",troops}),{local:true}),null);
  }
  for (const fields of [
    {kind:"transfer",troops:[0]}, {kind:"transfer",command:5,troops:[10]},
    {kind:"transfer",troops:[10,99]}, {kind:"create",troops:[]},
    {kind:"rename",army:"Eastern Guard"}, {kind:"rename",general:"Dove"},
    {kind:"rename",command:3,army:"North Guard"}, {kind:"invalid",troops:[10]}
  ]) assert.ok(edit(home,fields).error,JSON.stringify(fields));
  assert.ok(edit(home,{kind:"transfer",troops:[10]},"Borduria").error);
  assert.ok(edit({...home,status:"closed"},{kind:"transfer",troops:[10]}).error);
  const coalition = JSON.parse(old);
  coalition.sides[0].push("Eastland");
  const units = decodeTroops(coalition.troops[0]);
  units[11].owner = 1;
  coalition.troops[0] = encodeTroops(units);
  assert.ok(edit(coalition,{kind:"transfer",troops:[10,11]}).error);
  assert.ok(edit(coalition,{kind:"rename",command:1,army:"Home Army"}).error);
  assert.equal(JSON.stringify(home),old);
  assert.equal(commandOfTroops(home,0)[10],1);
});

test("recruits assigned to an army wait for training and then follow its standing line", () => {
  const home = start();
  const order = cleanWarRoomOp(op(home,{op:"armyPlan",kind:"fallback",command:1,way:[[22,51.3],[22,52]]}),{local:true});
  const assigned = applyWarRoomOp([home],order,{player:"Aland",date:home.asOf});
  assert.ok(!assigned.error,assigned.error);
  const [next] = raiseHomeDivision(input({battlefields:[assigned.record]}),"Aland",{...recruit,command:1}).battlefields;
  const slot = 22;
  const early = turn(next);
  const orderOf = record => record.orders[record.brief.carry.under?.[0]?.[slot]];
  assert.ok(!orderOf(early)?.mark?.startsWith("army:"));
  const [ready] = runFronts(input({battlefields:[early],fromDate:early.asOf,days:7})).battlefields;
  assert.ok(orderOf(ready)?.mark?.startsWith("army:"));
});
