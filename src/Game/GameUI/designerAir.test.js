/*! erafield | Air scenario editor and campaign contract checks. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { mapKm, worldMeasureOf } from "../../../server/mapDistance.js";
import { warCapabilitiesOf } from "../../runtime/warSettings.js";
import { airBasePlan, indexAirCities } from "../../runtime/fronts/airBases.js";
import { compactWarSettings, withWarMechanic } from "./scenarioWarSettings.js";
import { airDesignerChart, editAircraft, editAirRule, editAirfield, editWing, removeAirfield, wingDraft } from "./designerAir.js";
import { previewRanges, previewRing } from "./designerAirGeometry.js";

const player = "West", date = "2026-01-01";
const shape = (id, x, typeId = "land") => ({
  type: "Feature", properties: { id, owner: "East", typeId },
  geometry: { type: "Polygon", coordinates: [[[x,0],[x+10,0],[x+10,10],[x,10],[x,0]]] }
});
const world = { regionOwnershipOverrides: { west: player }, customRegions: true };
const cities = [{ name: "Hilltop", lng: 4, lat: 4, capital: true }, { name: "Harbor", lng: 12, lat: 4, capital: true }];
const chart = airDesignerChart(world, { features: [shape("west",0),shape("east",10)] }, cities);
const plan = warSettings => airBasePlan({ ...world, warSettings }, { player, date, chart: indexAirCities(chart)(player), designer: true });
const airfield = { id:"site:xx", owner: player, name: "Grove", lng: 5, lat: 5, capacity: 40, condition: 50 };

test("air-only scenario settings survive the shared scenario draft and stay sparse when reset", () => {
  const draft = editAirRule(null, "", { mode: "placed" });
  assert.equal(compactWarSettings(JSON.parse(JSON.stringify(draft))).airBases.mode, "placed");
  assert.equal(editAirRule(draft, "", { mode: undefined }), null);
  const local = editAirRule(null, player, { support: 0, readiness: 0, interception: 1.2 });
  const result = plan(local);
  assert.equal(result.rule.support, 0);
  assert.equal(result.rule.readiness, 0);
  assert.equal(result.rule.interception, 1.2);
  assert.deepEqual(withWarMechanic(local, "air", false).airBases, local.airBases);
  assert.equal(compactWarSettings(null), null);
});

test("stock editing retains other equipment, world defaults, later rules and other countries", () => {
  const seed = { capabilities: [
    { country: "", year: null, aircraft: 42, missiles: 1 },
    { country: player, year: 2020, aircraft: 16, drones: 55 },
    { country: player, year: 2030, aircraft: 30 },
    { country: "East", year: null, aircraft: 12 }
  ] };
  const draft = editAircraft(seed,player,date,0);
  assert.equal(warCapabilitiesOf({warSettings:draft},date,player).aircraft,0);
  assert.equal(warCapabilitiesOf({warSettings:draft},date,player).drones,55);
  assert.equal(warCapabilitiesOf({warSettings:draft},"2030-10-10",player).aircraft,30);
  assert.equal(warCapabilitiesOf({warSettings:draft},date,"East").aircraft,12);
  assert.equal(warCapabilitiesOf({warSettings:editAircraft(draft,player,date,undefined)},date,player).aircraft,42);
  assert.equal(seed.capabilities[1].aircraft,16);
});

test("preview respects ownership and overrides, aircraft split, base condition and starting patrol", () => {
  assert.equal(chart.holds(player,4,4),true);
  assert.equal(chart.holds(player,12,4),false);
  assert.equal(chart.holds(player,4,13),false);
  let draft = editAircraft(null,player,date,48);
  draft = editAirRule(draft,"",{ mode:"placed", reach:650 });
  assert.equal(plan(draft).bases.length,0);
  draft = editAirfield(draft,airfield);
  draft = editAirRule(draft,player,{wings:wingDraft({},[],2)});
  const first = plan(draft);
  assert.equal(first.bases.length,1);
  assert.equal(first.bases[0].available,20);
  assert.equal(first.wings.length,2);
  draft = editWing(draft,player,first.wings,0,{ name:"Storm Wing", role:"fighter", baseId:airfield.id, readiness:50, patrol:{lng:5,lat:6,radius:20} });
  const second = plan(compactWarSettings(JSON.parse(JSON.stringify(draft))));
  const wing=second.wings[0];
  assert.equal(wing.name,"Storm Wing");
  assert.equal(wing.baseId,airfield.id);
  assert.equal(wing.role,"fighter");
  assert.equal(wing.ready,12);
  assert.equal(wing.patrol.radius,20);
  assert.equal(second.wings[1].ready,8);
  assert.equal(second.bases[0].used,20);
  assert.deepEqual(previewRanges(second,wing),[{base:second.bases[0],reach:650,selected:true}]);
  const removed = removeAirfield(draft,player,airfield.id,"delete");
  assert.equal(plan(removed).bases.length,0);
  assert.equal(removed.airBases.countries[0].wings[0].baseId,undefined);
  assert.equal(removed.airBases.countries[0].wings[0].patrol,undefined);
});

test("generated sites can be overridden, reset, excluded and restored without changing cities", () => {
  const stock=editAircraft(null,player,date,15);
  const original=plan(stock);
  assert.deepEqual(original.bases.map(b=>b.name),["Hilltop"]);
  const site=original.bases[0];
  const custom=editAirfield(stock,{...site,condition:0,name:"Offline"});
  assert.equal(plan(custom).bases[0].name,"Offline");
  assert.deepEqual(previewRanges(plan(custom)),[]);
  const reset=removeAirfield(custom,player,site.id,"reset");
  assert.equal(plan(reset).bases[0].name,"Hilltop");
  const excluded=removeAirfield(reset,player,site.id,"exclude");
  assert.equal(plan(excluded).bases.length,0);
  assert.equal(plan(editAirRule(excluded,player,{excluded:[]})).bases[0].id,site.id);
  assert.equal(cities[0].name,"Hilltop");
});

test("coverage follows metric radius across the date line and stays closed near a pole", () => {
  const measure=worldMeasureOf({});
  const ring=previewRing(measure,{lng:179,lat:50},900);
  assert.deepEqual(ring[0],ring.at(-1));
  assert.ok(ring.some(([x])=>x>180));
  for (const [x,y] of ring) assert.ok(Math.abs(mapKm(measure,179,50,x,y)-900)<.01);
  const polar=previewRing(measure,{lng:5,lat:84},1300);
  assert.deepEqual(polar[0],polar.at(-1));
  assert.ok(polar.every(([x,y])=>Number.isFinite(x)&&Math.abs(y)<86));
});

test("custom maps can center without cities and water is excluded only for siting", () => {
  const sheet={projection:{type:"freeform"},regionTypes:[{id:"sea",water:true}]};
  const local=airDesignerChart(sheet,{features:[shape("sea",20,"sea"),shape("land",10)]},[]);
  assert.equal(local.holds("East",25,5),false);
  assert.equal(local.holds("East",15,5),true);
  assert.deepEqual(local.anchor("East"),{lng:10,lat:0});
  const measure=worldMeasureOf(sheet);
  const path=previewRing(measure,{lng:15,lat:5},700);
  assert.ok(path.some(([x])=>x>20));
  assert.ok(path.every(([x,y])=>Math.abs(mapKm(measure,15,5,x,y)-700)<.001));
});

test("map air units retain their separate slots when the second gets a custom role", () => {
  const units=["a","b"].map((id,i)=>({id,type:"air",ownerCode:player,lng:2+i,lat:3}));
  const before=airBasePlan({...world,units},{player,date,chart,designer:true});
  assert.equal(before.wings.length,2);
  const one=editWing(null,player,before.wings,0,{role:"fighter"});
  const two=editWing(one,player,before.wings,1,{role:"support"});
  const after=airBasePlan({...world,units,warSettings:two},{player,date,chart,designer:true});
  assert.deepEqual(after.wings.map(w=>[w.id,w.role]),[["a","fighter"],["b","support"]]);
});
