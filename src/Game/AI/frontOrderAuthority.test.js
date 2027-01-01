/*! erafield - human front order authority. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { authorizeFrontOrders } from "./frontOrderAuthority.js";
import { bindFrontOrdersToEvents } from "./nativeFrontLedger.js";
import { readGivenOrders } from "./frontOrderFunction.js";
import { admitSovereignUpdates } from "./sovereignAdmission.js";
import { runTurnFronts } from "./frontTurn.js";
import { createFrontRun } from "../../runtime/fronts/engine.js";
import { syntheticMap } from "../../runtime/fronts/syntheticMap.js";

const game = { country:"Borduria", gameDate:"2024-03-01" };
const countries = ["Aland","Borduria","Cisland"];
const world = {
  ownerCodes:countries,
  polityOverrides:Object.fromEntries(countries.map(name => [name,{ name, code:name, status:"active" }])),
  wars:[], battlefields:[], units:[], transports:[],
};
const action = { id:"p", ownerCode:game.country, kind:"action", status:"planned", participants:["Aland"] };
const other = { ...action, participants:["Cisland"], text:"Open trade talks with Cisland." };
const events = [
  { id:"refused", date:"2024-03-04", impacts:{} },
  { id:"battle", date:"2024-03-05", warId:"new", impacts:{} },
  { id:"current", date:"2024-03-06", impacts:{ actionIds:["p"] } },
];
const field = "border: Aland / Borduria";
const [attack] = bindFrontOrdersToEvents(field+"~Borduria~advance~all~3~~~major",events);
const check = (order, extra = {}) => authorizeFrontOrders([order],{ game, world, actions:[action], events, ...extra }).kept;
const accepted = (order, extra) => check(order,extra).length === 1;

test("the current order must belong to this player and name the actual counterparty", () => {
  assert.ok(accepted(attack));
  for (const change of [other, { kind:"chat" }, { unitRevert:{} }, { ownerCode:"Cisland" }, { status:"done" },
    { resolvedRound:0 }, { participants:["Aland","Cisland"] }])
    assert.deepEqual(check(attack,{ actions:[{ ...action,...change }] }),[],JSON.stringify(change));
  assert.deepEqual(check(attack,{ actions:[action,action] }),[]);
  assert.deepEqual(check(attack,{ events:events.concat(events[2]) }),[]);
  assert.deepEqual(check(attack,{ events:[{ ...events[2], politicalOutcomes:[{ kind:"decision",actionId:action.id }] }] }),[]);
  assert.ok(accepted(attack,{ actions:[{ ...action, participants:[], rawInput:"Advance across the border with Aland." }] }));
});

test("curation cannot revive the order through a surviving unrelated event or a stale index", () => {
  const mixed = { ...attack,eventIds:["refused","current"] };
  assert.deepEqual(check(mixed)[0].eventIds,["current"]);
  assert.deepEqual(check(mixed,{ events:events.slice(0,2) }),[]);
  assert.deepEqual(check({ ...attack, eventIds:[] }),[]);
  const result = check({ ...attack,result:"repulsed" },{ actions:[] })[0];
  assert.deepEqual([result.result,result.order,result.effort],["repulsed","",""]);
  const foreign = { ...attack,side:"Aland",eventIds:[] };
  assert.deepEqual(check(foreign,{ actions:[] }),[foreign]);
  const strike = { ...attack,order:"strike" };
  assert.deepEqual(check(strike,{ actions:[] }),[strike]);
});

test("saved fronts, standing borders and transport destinations use their own targets", () => {
  const saved = { ...world,battlefields:[{ name:"Northern line",status:"standing",sides:[["Borduria"],["Aland"]] }],
    wars:[{ id:"war-existing",status:"active",sideA:["Aland"],sideB:["Borduria"] }] };
  for (const battlefield of ["Northern line","war-existing","border: Borduria / Aland"]) {
    assert.ok(accepted({ ...attack,battlefield },{ world:saved }));
    assert.ok(!accepted({ ...attack,battlefield },{ world:saved,actions:[other] }));
  }
  assert.ok(!accepted({ ...attack,objective:"country: Cisland" }));
  assert.ok(!accepted({ ...attack,battlefield:"unknown",objective:"city: unknown" }));
  assert.ok(accepted({ ...attack,order:"ship",objective:"country: Aland" }));
  assert.ok(!accepted({ ...attack,order:"ship",objective:"country: Cisland" }));
  assert.ok(accepted({ ...attack,order:"hold",battlefield:"home: Borduria" }));
  assert.ok(!accepted({ ...attack,order:"hold",battlefield:"home: Borduria" },{ actions:[] }));
});

test("a forecast has no events and must bind a unique current action, then keep checking its identity", () => {
  const [given] = readGivenOrders(field+"~Borduria~advance~all~2024-03-03~~~major",
    { players:[game.country],fromDate:game.gameDate,days:20 }).given;
  const before = { given:true,events:[] };
  const [bound] = check(given,before);
  assert.equal(bound.actionId,action.id);
  assert.equal(bound.now,true);
  assert.ok(accepted(bound,{ given:true }));
  assert.deepEqual(check(given,{ ...before,actions:[other] }),[]);
  assert.deepEqual(check(given,{ ...before,actions:[action,{ ...action,id:"second" }] }),[]);
  assert.deepEqual(check(bound,{ given:true,actions:[{ ...action,id:"replacement" }] }),[]);
  assert.deepEqual(check(bound,{ given:true,actions:[other] }),[]);
});

test("refusing a declaration prevents its consequences while an independently ordered attack still opens a war", async () => {
  const map = syntheticMap({ layout:["AAABBB","AAABBB","~~~~~~","~~~~~~","~CCCC~"],
    legend:{ A:"Aland",B:"Borduria",C:"Cisland","~":null },west:20,north:52.5,step:1,key:"mandate" });
  const baseOwners = new Map(map.regions.map(r => [r.id,map.controllerOf(r.id)]));
  const state = { ...world, customRegions:true,regionOwnershipOverrides:Object.fromEntries(baseOwners),
    countryStats:Object.fromEntries(countries.map(name => [name,{ population:{ total:1e6 } }])) };
  const warUpdates = [{ id:"new",op:"start",actors:[game.country],opponents:["Aland"],eventIds:["refused"] }];
  for (const [order,actions,attacker] of [
    [attack,[other],""], [{ ...attack,side:"Aland",eventIds:["battle"] },[],""],
    [attack,[action],"Borduria"], [{ ...attack,side:"Aland",eventIds:[] },[],"Aland"],
  ]) {
    const { payload } = admitSovereignUpdates({ events,warUpdates,frontOrders:[order] },{ game,world:state,actions,events });
    assert.deepEqual(payload.warUpdates,[]);
    const { kept } = authorizeFrontOrders(payload.frontOrders,{ game,world:state,actions,events:payload.events });
    const run = await runTurnFronts({ createFrontRun,world:state,events:payload.events,frontOrders:kept,warStages:[[]],
      map:{ key:"mandate",cities:[],flat:false },baseOwners,regionIds:[...baseOwners.keys()],arenas:new Map(),
      loadRegions:async () => map.regions,players:[game.country],fromDate:game.gameDate,toDate:"2024-03-21",seed:"mandate" });
    assert.deepEqual(run.starts.map(s => s.attacker),attacker ? [attacker] : []);
    if (!attacker) assert.deepEqual([kept,run.flips,run.battlefields],[[],[],null]);
  }
});
