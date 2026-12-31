/*! erafield | Service planning on the scenario map, regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { buildWorldGrid } from "../../runtime/fronts/worldGrid.js";
import { syntheticMap } from "../../runtime/fronts/syntheticMap.js";
import { runNaval } from "../../runtime/naval/engine.js";
import { fleetsOf } from "../../runtime/naval/fleetOps.js";
import { editAircraft, editAirRule } from "./designerAir.js";
import { airDrop, fleetDrop, fleetRoster, serviceChart, servicePlan, serviceMarkers } from "./editorServices.js";

const owner = "Albion", countries = [owner, "Teutonia"].map(code => ({ code }));
const date = "2026-01-01";
const shape = (id, x, owner) => ({
  type: "Feature", properties: { id, owner },
  geometry: { type: "Polygon", coordinates: [[[x,50],[x+3,50],[x+3,54],[x,54],[x,50]]] }
});
const world = { customRegions: true, units: [], unitTypes: [
  { id: "destroyers", name: "Destroyers", base: "naval", attack: 1.4, toughness: 1.2, owners: [owner] }
]};
const regions = { features: [shape("west",0,owner),shape("east",7,"Teutonia"),shape("neutral",11,"")] };
const chart = serviceChart(world, regions, {features:[]}, date);
const fields = { name:"North Fleet", strength:80, unitType:"destroyers", posture:"holding", composition:"4 destroyers" };
function drop(extra){
  let index=1;
  return fleetDrop({ world, owner, countries, chart, fields, count:2, coords:[4,52], makeId:()=>"unit_"+index++, ...extra });
}
test("a fleet batch uses native identity and strength and no generated duplicate on opening day",()=>{
  const units=drop().units;
  const game=normalizeWorldState(JSON.parse(JSON.stringify({...world,units})));
  assert.deepEqual(fleetsOf(game,owner).map(u=>[u.name,u.strength,u.posture,u.composition]),[
    ["North Fleet 1",80,"holding","4 destroyers"],["North Fleet 2",80,"holding","4 destroyers"]
  ]);
  assert.equal(fleetRoster(game,owner)[1].unitType,"destroyers");
  const map=syntheticMap({layout:Array(4).fill("AAA~~~~BBB"),legend:{A:owner,B:"Teutonia","~":null},west:0,north:54,step:1});
  const sea=runNaval({fromDate:date,days:0,wars:[{id:"war",status:"active",sideA:[owner],sideB:["Teutonia"]}],
    units:game.units,unitTypes:game.unitTypes,controllerOf:map.controllerOf,grid:buildWorldGrid(map.regions,{step:.5})});
  assert.deepEqual(sea.commissioned.map(u=>u.ownerCode),["Teutonia"]);
  assert.deepEqual(sea.fleets.filter(f=>f.owner===owner).map(u=>u.id),["unit_1","unit_2"]);
  const moved=drop({world:game,moveId:"unit_2",coords:[6,52]}).units;
  assert.equal(moved[0],game.units[0]);
  assert.deepEqual(moved[1],{...game.units[1],lng:6});
});
test("reject a whole fleet batch on land, bad identities or illegal fleet types",()=>{
  for(const options of [{coords:[1,52]},{coords:[12,52]},{coords:[370,97]},{owner:"Teutonia"},
    {count:0},{count:1.5},{count:13},{makeId:()=>"repeated"},{fields:{...fields,posture:"battle"}}]){
    assert.ok(drop(options).error,JSON.stringify(options));
    assert.equal(drop(options).units,undefined);
  }
  assert.equal(world.units.length,0);
});
test("the editor uses saved inventory and runway condition across Air and the War Room",()=>{
  const first={...world,warSettings:editAircraft(editAirRule(null,owner,{mode:"placed",wings:[{}]}),owner,date,50)};
  const open=world=>servicePlan(world,owner,date,chart);
  const position=(coords,extra)=>airDrop({world:first,owner,chart,coords,action:"add",plan:open(first),id:"site:stone",name:"Stone",...extra});
  assert.ok(position([5,51]).error);
  assert.ok(position([8,52]).error);
  const next=normalizeWorldState({...first,warSettings:position([2,52]).warSettings});
  assert.equal(open(next).wings[0].aircraft,50);
  const plan=open(next),[wing]=plan.wings;
  assert.ok(position([2,52],{world:next,plan}).error);
  const patrol=position([4,51],{world:next,action:"patrol",plan,wing,wings:plan.wings});
  const saved=normalizeWorldState({...next,warSettings:patrol.warSettings});
  const [marker]=serviceMarkers(saved,owner,date,chart);
  assert.equal(marker.name,"Stone");
  assert.equal(marker.type,"airfield");
  assert.equal(marker.reach,900);
  assert.equal(marker.patrol.lng,4);
  assert.equal(open(saved).wings[0].ready,50);
  assert.equal(saved.units.length,0);
});
