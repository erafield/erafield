/*! Open Historia — the fronts a scenario begins with: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/frontScenario.test.js
//
// Needs node_modules: frontTurn.js reaches gameState.js, which reaches assets.js.

import test from "node:test";
import assert from "node:assert/strict";

import { decodeTroops } from "../../runtime/fronts/codec.js";
import { generalsOf } from "../../runtime/fronts/command.js";
import { TROOP_STATES } from "../../runtime/fronts/constants.js";
import { createFrontRun } from "../../runtime/fronts/engine.js";
import {
  MAX_SCENARIO_FRONTS,
  authoredName,
  authoredTroops,
  blankScenarioFront,
  normalizeScenarioFronts,
  scenarioFrontOrders,
  scenarioFrontWars,
} from "../../runtime/fronts/scenarioFronts.js";
import { enlarge, syntheticMap } from "../../runtime/fronts/syntheticMap.js";
import { buildScenarioFronts, scenarioFrontsPending } from "./frontScenario.js";
import { applyWarUpdates } from "./nativeWarLedger.js";
import { runTurnFronts } from "./frontTurn.js";

// Aland in the west, Borduria in the east and Syldavia beyond it, the sea to the south.
const legend = { A: "Aland", B: "Borduria", S: "Syldavia", "~": null };
const cities = [{ name: "Alba", lng: 20.6, lat: 51.4, capital: true }, { name: "Brod", lng: 22.3, lat: 51.2, capital: true }];
const sheet = () => syntheticMap({ layout: enlarge(["AAABBBBSSS", "AAABBBBSSS", "AAABBBBSSS", "AAABBBBSSS", "~~~~~~~~~~"], 2), legend, west: 20, north: 52, step: 0.25, cities });
const worldOn = (map, extra = {}) => ({
  customRegions: true,
  regionOwnershipOverrides: Object.fromEntries(map.regions.map((region) => [region.id, map.controllerOf(region.id)])),
  countryStats: { Aland: { population: { total: 2.25e6 } }, Borduria: { population: { total: 1e6 } }, Syldavia: { population: { total: 1.5e6 } } },
  wars: [],
  battlefields: [],
  units: [],
  ...extra,
});
const game = { country: "Aland", gameDate: "1916-07-01", round: 1 };
const mapOf = (map) => ({
  map: { key: "the sheet", cities: map.map.cities, flat: false },
  baseOwners: new Map(map.regions.map((region) => [region.id, map.controllerOf(region.id)])),
  regionIds: map.regions.map((region) => region.id),
  arenas: new Map(),
  loadRegions: async () => map.regions,
  seed: "campaign|1|1916-07-01",
});
const front = (extra = {}) => ({ ...blankScenarioFront(), name: "The Alba Front", sides: [["Aland"], ["Borduria"]], ...extra });
const living = (record, side) => decodeTroops(record.troops[side]).filter((troop) => troop.strength > 0);

test("a scenario's fronts are read as their author wrote them, and held to what a front can be", () => {
  const read = normalizeScenarioFronts([
    front({ troops: [40.4, -3], stance: ["Dig In", "nonsense"], generals: [["  Gen.  Haig ", ""], []] }),
    // A country cannot be on both sides; a border at peace has one a side and nobody attacks across it.
    front({ name: "Quiet", war: false, sides: [["Borduria", "Aland"], ["Aland", "Syldavia"]], stance: ["advance", "dig in"] }),
    { name: "Nobody", sides: [[], ["Borduria"]] },
    "nonsense",
  ]);
  assert.deepEqual(read, [
    { name: "The Alba Front", sides: [["Aland"], ["Borduria"]], war: true, troops: [40, 0], stance: ["dig in", "hold"], generals: [["Gen. Haig", ""], []] },
    { name: "Quiet", sides: [["Borduria"], ["Syldavia"]], war: false, troops: [0, 0], stance: ["hold", "dig in"], generals: [[], []] },
  ]);
  // While it is being written a row with a side still empty is kept.
  assert.equal(normalizeScenarioFronts([{ name: "Nobody", sides: [[], ["Borduria"]] }], { draft: true }).length, 1);
  assert.equal(normalizeScenarioFronts(Array.from({ length: MAX_SCENARIO_FRONTS + 4 }, () => front())).length, MAX_SCENARIO_FRONTS);
  assert.deepEqual(normalizeScenarioFronts(null), []);
  assert.equal(scenarioFrontsPending({ scenarioFronts: [front()] }), true);
  assert.equal(scenarioFrontsPending({ scenarioFronts: [] }), false);
  assert.equal(scenarioFrontsPending({}), false);
});

test("a front at war has its war in the ledger, and every side its first order", () => {
  const fronts = normalizeScenarioFronts([front({ stance: ["advance", "dig in"] }), front({ name: "Quiet", war: false, sides: [["Borduria"], ["Syldavia"]], stance: ["hold", "dig in"] })]);
  const wars = scenarioFrontWars(fronts, [], "1916-07-01");
  assert.deepEqual(wars.map((war) => [war.id, war.title, war.status, war.sideA, war.sideB, war.startedDate]), [["war-scenario-front-1", "The Alba Front", "active", ["Aland"], ["Borduria"], "1916-07-01"]]);
  // A war already under way between them is the war: none is added. One that has ended is not.
  assert.deepEqual(scenarioFrontWars(fronts, [{ id: "w", status: "active", sideA: ["Borduria", "X"], sideB: ["Aland"] }], "1916-07-01"), []);
  assert.equal(scenarioFrontWars(fronts, [{ id: "w", status: "ended", sideA: ["Borduria"], sideB: ["Aland"] }], "1916-07-01").length, 1);
  assert.deepEqual(scenarioFrontOrders(fronts).map((order) => [order.battlefield, order.side, order.order]), [
    ["border: Aland / Borduria", "Aland", "advance"],
    ["border: Aland / Borduria", "Borduria", "dig in"],
    ["border: Borduria / Syldavia", "Borduria", "hold"],
    ["border: Borduria / Syldavia", "Syldavia", "dig in"],
  ]);
  assert.deepEqual(authoredTroops(normalizeScenarioFronts([front({ troops: [40, 12] })]), [["Borduria"], ["Aland"]]), [12, 40], "in the battle's own order of sides");
  assert.equal(authoredTroops(fronts, [["Syldavia"], ["Aland"]]), null);
  assert.equal(authoredName(fronts, [["Borduria"], ["Aland"]]), "The Alba Front");
  assert.equal(authoredName(fronts, [["Borduria"], ["Syldavia"]]), "", "a border at peace keeps the name the engine knows it by");
});

test("the engine builds a scenario's fronts on the first day: named, manned as said, and under their first orders", async () => {
  const map = sheet();
  const world = worldOn(map, {
    scenarioFronts: [
      front({ troops: [40, 0], stance: ["hold", "dig in"], generals: [["Gen. Haig", "Gen. Rawlinson"], ["Gen. von Below"]] }),
      front({ name: "The Quiet Border", war: false, sides: [["Borduria"], ["Syldavia"]], stance: ["hold", "dig in"] }),
    ],
  });
  const built = await buildScenarioFronts({ world, game, createFrontRun, ...mapOf(map) });
  assert.deepEqual(built.notes, []);
  assert.deepEqual(built.wars.map((war) => [war.title, war.sideA, war.sideB]), [["The Alba Front", ["Aland"], ["Borduria"]]]);
  assert.deepEqual(built.battlefields.map((record) => [record.name, record.status, record.sides]), [
    ["The Alba Front", "active", [["Aland"], ["Borduria"]]],
    ["Borduria / Syldavia border", "standing", [["Borduria"], ["Syldavia"]]],
  ]);
  const [war, border] = built.battlefields;
  assert.equal(war.openedDate, "1916-07-01");
  assert.equal(living(war, 0).length, 40, "as many as the author said");
  assert.ok(living(war, 1).length >= 6, "and the other side as many as its size gives");
  // Borduria is told to dig in from the first day and Aland to hold: each is what the author made
  // the front, and is marked as his, so that it stands until an event changes it.
  assert.deepEqual(war.orders.map((order) => [order.s, order.order, order.sector, order.mark]), [[0, "hold", "all", "scenario"], [1, "dig in", "all", "scenario"]]);
  // Forty troops are three generals' commands: the two the author named, in
  // the order of their commands, and one he did not.
  assert.deepEqual(generalsOf(war, 0).map((general) => general.name), ["Gen. Haig", "Gen. Rawlinson", ""]);
  assert.equal(generalsOf(war, 1)[0].name, "Gen. von Below");
  // The border at peace: each side that was told to be there is.
  assert.ok(living(border, 0).length > 0 && living(border, 1).length > 0);
  assert.deepEqual(border.orders.map((order) => [order.s, order.order]).sort(), [[0, "hold"], [1, "dig in"]]);

  // The next turn finds them as they were built: a day of it digs Borduria in.
  const next = await runTurnFronts({
    createFrontRun,
    world: { ...world, wars: built.wars, battlefields: built.battlefields, scenarioFronts: [] },
    events: [],
    frontOrders: [],
    warStages: [built.wars],
    fromDate: "1916-07-01",
    toDate: "1916-07-04",
    ...mapOf(map),
  });
  const after = next.battlefields.find((record) => record.name === "The Alba Front");
  assert.ok(decodeTroops(after.troops[1]).some((troop) => troop.state === TROOP_STATES.indexOf("dug in")), "dug in");
  assert.equal(living(after, 0).length, 40);
  assert.equal(next.battlefields.length, 2, "and no second battlefield has opened beside either");
});

test("a scenario without fronts builds nothing, and one whose map cannot be read writes nothing", async () => {
  const map = sheet();
  assert.equal(await buildScenarioFronts({ world: worldOn(map), game, createFrontRun, ...mapOf(map) }), null);
  const unread = await buildScenarioFronts({ world: worldOn(map, { scenarioFronts: [front()] }), game, createFrontRun, ...mapOf(map), loadRegions: async () => null });
  assert.equal(unread.battlefields, null);
});

test("authored map units count once, hold reserves across reload and keep placements", async () => {
  const map = sheet();
  const unit = (id, ownerCode, lng) => ({ id, ownerCode, lng, lat: 51.2, name: id, type: "infantry", strength: 73, source: "scenario" });
  const units = [unit("guard", "Aland", 21.3), unit("reserve", "Aland", 21.42), unit("line", "Borduria", 21.6), unit("east", "Borduria", 23.45)];
  const world = worldOn(map, { units, scenarioFronts: [
    front({ troops: [8, 6], deployment: [{ mode: "placed", ids: ["guard"] }, { mode: "fill", ids: ["line"] }] }),
    front({ name: "Eastern border", war: false, sides: [["Borduria"], ["Syldavia"]], troops: [5, 6], deployment: [{mode:"fill",ids:["east"]},null] }),
  ] });
  const built = await buildScenarioFronts({ world, game, createFrontRun, ...mapOf(map) });
  const [war, border] = built.battlefields;
  assert.deepEqual(war.named.map(t => t.unitId), ["guard","line"]);
  assert.deepEqual(border.named.map(t => t.unitId), ["east"]);
  assert.equal(living(war,0).length, 1);
  assert.equal(Math.round(living(war,0)[0].strength), 73);
  assert.equal(living(war,1).length, 6);
  assert.equal(living(border,0).length, 5);
  assert.ok(war.brief.carry.mapReserves.includes("reserve"));
  assert.equal(built.unitChanges.some(change=>change.unitId==="reserve"),false);
  const next = await runTurnFronts({
    createFrontRun,
    world: JSON.parse(JSON.stringify({ ...world, units: units.map(u=>({...u, committedTo:built.unitChanges.find(c=>c.unitId===u.id)?.committedTo})), wars: built.wars, battlefields: built.battlefields, scenarioFronts: [] })),
    events: [], frontOrders: [], warStages: [built.wars],
    fromDate: "1916-07-01", toDate: "1916-07-02", ...mapOf(map),
  });
  assert.deepEqual(next.battlefields[0].named.map(t=>t.unitId),["guard","line"]);
  assert.ok(next.battlefields[0].brief.carry.mapReserves.includes("reserve"));
});

test("twelve assigned out of thirteen stay twelve at campaign start with a normalized editor export", async()=>{
  const {normalizeWorldState}=await import("../../runtime/gameState.js");
  const map=sheet(),units=Array.from({length:13},(_,i)=>({
    id:"regiment-"+i,ownerCode:"Aland",lng:21.35,lat:50.5+i*.1,name:"Guard "+i,
    type:"armor",unitType:"guards",strength:100,status:"idle",source:"scenario"
  }));
  const ids=units.slice(0,12).map(u=>u.id);
  const source=worldOn(map,{
    units,unitTypes:[{id:"guards",base:"armor",name:"Guards",icon:"G",owners:["Aland"]}],
    scenarioFronts:[front({troops:[12,12],deployment:[{mode:"fill",ids},null]})],
    warSettings:{capabilities:[{country:"Aland",preset:"precision",aircraft:8}]}
  });
  const world=normalizeWorldState(JSON.parse(JSON.stringify(source)));
  assert.equal(world.units.length,13);
  assert.equal(world.unitTypes[0].icon,"G");
  assert.equal(world.warSettings.capabilities[0].aircraft,8);
  assert.deepEqual(world.scenarioFronts[0].deployment[0].ids,ids);
  const built=await buildScenarioFronts({world,game,createFrontRun,...mapOf(map)});
  const [war]=built.battlefields;
  assert.equal(living(war,0).length,12);
  assert.deepEqual(war.named.map(t=>t.unitId),ids);
  assert.deepEqual(war.brief.carry.mapReserves,["regiment-12"]);
});

const triangle = () => syntheticMap({
  layout:enlarge(["AAAABBBB","AAAABBBB","AAAABBBB","SSSSSSSS","SSSSSSSS"],2),
  legend,west:20,north:52,step:.15,cities,
});
const three = (changes={}) => front({
  name:"Succession",sides:[["Aland"],["Borduria"],["Syldavia"]],
  troops:[9,7,5],stance:["hold","dig in","advance"],generals:[["General A"],["General B"],["General S"]],
  ...changes,
});
function totals(battlefields) {
  const sums = {};
  for (const field of battlefields) for (const [i,side] of field.sides.entries()) {
    sums[side[0]] = (sums[side[0]] ?? 0) + living(field,i).length;
  }
  return sums;
}

test("an opening armistice keeps all three sides deployed after a long skip and only resumes one pair",async()=>{
  const map = triangle();
  const world = worldOn(map,{scenarioFronts:[{...three(),armistice:true}]});
  const built = await buildScenarioFronts({world,game,createFrontRun,...mapOf(map)});
  assert.equal(built.wars.filter(w=>w.status==="ceasefire").length,3);
  assert.equal(built.battlefields.filter(b=>b.status==="frozen").length,3);
  assert.deepEqual(totals(built.battlefields),{Aland:9,Borduria:7,Syldavia:5});
  for (const battle of built.battlefields) assert.ok(!battle.orders.some(o=>o.order==="advance"));
  const saved = JSON.parse(JSON.stringify({...world,...built,scenarioFronts:[]}));
  const held = await runTurnFronts({createFrontRun,world:saved,events:[],frontOrders:[],
    warStages:[saved.wars],fromDate:game.gameDate,toDate:"1916-08-15",...mapOf(map)});
  assert.equal(held.battlefields.filter(b=>b.status==="frozen").length,3);
  assert.deepEqual(totals(held.battlefields),totals(built.battlefields));
  assert.deepEqual(held.flips,[]);
  const id = built.wars[1].id;
  const resumed = applyWarUpdates({world:saved,updates:[{op:"resume",id}],round:3,stopDate:"1916-08-16"});
  const next = await runTurnFronts({createFrontRun,world:{...saved,battlefields:held.battlefields},events:[],frontOrders:[],
    warStages:[saved.wars,resumed.wars],fromDate:"1916-08-15",toDate:"1916-08-19",...mapOf(map)});
  assert.deepEqual(next.battlefields.filter(b=>b.status==="active").map(b=>b.warId),[id]);
  assert.equal(next.battlefields.filter(b=>b.status==="frozen").length,2);
});

test("a three-sided war opens three distinct battles, survives restore and supports a separate peace",async()=>{
  const map = triangle();
  const world = worldOn(map,{scenarioFronts:[three()]});
  const built = await buildScenarioFronts({world,game,createFrontRun,...mapOf(map)});
  assert.equal(built.wars.length,3);
  assert.equal(new Set(built.wars.map(w=>w.conflict.id)).size,1);
  assert.deepEqual(built.wars.map(w=>w.conflict.pair),[[0,1],[0,2],[1,2]]);
  assert.equal(new Set(built.battlefields.map(b=>b.warId)).size,3);
  assert.deepEqual(totals(built.battlefields),{Aland:9,Borduria:7,Syldavia:5});
  for (const b of built.battlefields) {
    for (const [side,[member]] of b.sides.entries()) {
      const expected = {Aland:"hold",Borduria:"dig in",Syldavia:"advance"}[member];
      assert.ok(b.orders.some(o=>o.mark==="scenario" && o.s===side && o.order===expected));
      assert.equal(generalsOf(b,side)[0].name,"General "+member[0]);
    }
  }
  const saved = JSON.parse(JSON.stringify({...world,...built,scenarioFronts:[]}));
  const id = built.wars[0].id;
  const peace = applyWarUpdates({world:saved,updates:[{op:"end",id,note:"Separate peace"}],round:2,stopDate:"1916-07-02"});
  assert.deepEqual(peace.appliedIds,[id]);
  assert.equal(peace.wars.filter(w=>w.status==="active" && w.conflict?.id===built.wars[0].conflict.id).length,2);
  const next = await runTurnFronts({createFrontRun,world:saved,events:[],frontOrders:[],
    warStages:[saved.wars,peace.wars],fromDate:game.gameDate,toDate:"1916-07-03",...mapOf(map)});
  assert.deepEqual(next.battlefields.filter(b=>b.status==="active").map(b=>b.warId).sort(),
    built.wars.slice(1).map(w=>w.id).sort());
  assert.equal(next.battlefields.find(b=>b.warId===id)?.status,"closed");
});

test("prehistory keeps its ceasefire and ID while an authored breakaway faction fights separately",async()=>{
  const map=triangle();
  const prior={id:"war-old",sideA:["Borduria","Syldavia","Partner"],sideB:["Aland"],status:"ceasefire",startedDate:"1916-05-01"};
  const world=worldOn(map,{wars:[prior],scenarioFronts:[three()]});
  const built=await buildScenarioFronts({world,game,createFrontRun,...mapOf(map)});
  assert.equal(built.wars.length,3);
  assert.deepEqual(built.wars[0],{...prior,sideA:["Borduria","Partner"],conflict:{...built.wars[1].conflict,pair:[1,0]}});
  assert.equal(built.wars.filter(w=>w.status==="active" && [...w.sideA,...w.sideB].includes("Syldavia")).length,2);
  assert.equal(prior.sideA.length,3);
});

test("three independent sides keep reserves and named army assignments unique",async()=>{
  const map = triangle();
  const units = [20.45,21.95,21.2].map((lng,i)=>({
    id:"guard-"+i,ownerCode:"Syldavia",lng,lat:50.95,type:"infantry",name:"Guard "+i,strength:83,source:"scenario",
  }));
  const ids = units.slice(0,2).map(u=>u.id);
  const world = worldOn(map,{units,scenarioFronts:[three({
    troops:[9,7,2],deployment:[null,null,{mode:"placed",ids}],
    armies:[[],[],[{id:"delta",name:"Delta Command",general:"Samuel Ford",ids}]],
  })]});
  const built = await buildScenarioFronts({world,game,createFrontRun,...mapOf(map)});
  const fields = built.battlefields.filter(b=>b.sides[1].includes("Syldavia"));
  assert.equal(fields.length,2);
  assert.deepEqual(fields.flatMap(b=>b.named.map(t=>t.unitId)).sort(),ids);
  assert.deepEqual(totals(built.battlefields),{Aland:9,Borduria:7,Syldavia:2});
  for (const b of fields) {
    assert.equal(b.brief.carry.armies[1][0],"Delta Command");
    assert.equal(b.brief.carry.generals[1][0],"Samuel Ford");
    assert.ok(b.brief.carry.mapReserves.includes("guard-2"));
  }
});

test("six rival coalitions have fifteen pairings, a truce and renewal affect one pairing only",()=>{
  const sides = ["A","B","C","D","E","F"].map(c=>[c,c+" Ally"]);
  const wars = scenarioFrontWars(normalizeScenarioFronts([three({sides})]),[],game.gameDate);
  assert.equal(wars.length,15);
  assert.equal(new Set(wars.map(w=>w.id)).size,15);
  assert.deepEqual(wars[14].sideB,sides[5]);
  const id = wars[0].id;
  const change = (input,op,extra={})=>applyWarUpdates({world:{wars:input},updates:[{op,id,...extra}],round:2,stopDate:"1916-07-02"});
  assert.deepEqual(change(wars,"join-a",{actors:["C Ally"]}).appliedIds,[]);
  const truce = change(wars,"ceasefire").wars;
  assert.equal(truce.filter(w=>w.status==="active").length,14);
  assert.equal(truce.find(w=>w.id===id).status,"ceasefire");
  const ended = change(truce,"end").wars;
  const renewed = change(ended,"resume").wars;
  assert.equal(renewed.length,16);
  assert.deepEqual(renewed.find(w=>w.renews===id).conflict,wars[0].conflict);
});

test("one pair with two distant land borders shares the same opening budget",async()=>{
  const map = syntheticMap({layout:[
    "AAABBBBBBBBBBBBBBBBBBBB",
    "AAABBBBBBBBBBBBBBBBBBBB",
    "~~~BBBBBBBBBBBBBBBBBBBB",
    "~~~BBBBBBBBBBBBBBBBBBBB",
    "~~~~~~~~~~~~~~~~~~AAAAA",
    "~~~~~~~~~~~~~~~~~~AAAAA",
    "~~~~~~~~~~~~~~~~~~~~~~~",
    "SSSSS~~~~~~~~~~~~~~~~~~",
  ],legend,west:20,north:46,step:1});
  const world = worldOn(map,{scenarioFronts:[three()]});
  const built = await buildScenarioFronts({world,game,createFrontRun,...mapOf(map)});
  assert.equal(built.battlefields.length,2);
  assert.deepEqual(totals(built.battlefields),{Aland:9,Borduria:7});
});

test("non-adjacent rivals remain hostile without absorbing troops allocated to a land border",async()=>{
  const map = sheet();
  const world = worldOn(map,{scenarioFronts:[three()]});
  const built = await buildScenarioFronts({world,game,createFrontRun,...mapOf(map)});
  assert.equal(built.wars.length,3);
  assert.equal(built.battlefields.length,2);
  assert.deepEqual(totals(built.battlefields),{Aland:9,Borduria:7,Syldavia:5});
});

test("scenario limits above eight and twelve survive a campaign reload, reduced limits preserve open fronts",async()=>{
  const names = "ABCDEFGHIJKLMNOP";
  const borders = [...names].map((c,i)=>i && front({name:"Border "+i, sides:[[names[i-1]],[c]],troops:[2,2]})).filter(Boolean);
  const map = syntheticMap({layout:enlarge(Array(4).fill(names),2),
    legend:Object.fromEntries([...names].map(c=>[c,c])),west:20,north:52,step:.2});
  const world = worldOn(map,{scenarioFronts:borders,warSettings:{frontLimit:15}});
  const built = await buildScenarioFronts({world,game,createFrontRun,...mapOf(map)});
  assert.equal(built.wars.length,15);
  assert.equal(built.battlefields.length,15);
  const loaded = JSON.parse(JSON.stringify({...world,...built,scenarioFronts:[],warSettings:{frontLimit:4}}));
  const next = await runTurnFronts({createFrontRun,world:loaded,events:[],frontOrders:[],
    warStages:[loaded.wars],fromDate:game.gameDate,toDate:"1916-07-02",...mapOf(map)});
  assert.equal(next.battlefields.length,15);
  const lower = await buildScenarioFronts({world:{...world,scenarioFronts:borders,warSettings:{frontLimit:9}},game,createFrontRun,...mapOf(map)});
  assert.equal(lower.battlefields.length,9);
});
