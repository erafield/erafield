/*! erafield | Native commissions, training gates and finite inventories. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { commissionService } from "./serviceIntake.js";
import { normalizeWorldState } from "./gameState.js";
import { resourcesOf } from "./warResources.js";
import { fleetRegistry } from "./naval/fleetRegistry.js";
import { applyFleetOp } from "./naval/fleetOps.js";
import { warRegions } from "./naval/seaControl.js";
import { airBasePlan, applyBasingOrder } from "./fronts/airBases.js";
import { applyAirStrikeOp } from "./fronts/airStrikeOps.js";
import { beginAirDay, skyOfWings, wearWings } from "./fronts/air.js";
import { campaignSnapshot } from "./fronts/airCampaign.js";
import { readMilitary } from "./fronts/military.js";
import { buildSeasBlock } from "../Game/AI/navalPrompt.js";
import { airStations, navalAirCover } from "../Game/AI/airOperations.js";
import { addGameDays } from "./gameDates.js";

const owner = "Aland", date = "2026-01-01", game = {country: owner, gameDate: date};
const wars = [{id:"war", status:"active", sideA:[owner], sideB:["Borduria"]}];
const chart = { landingMap: {
  cities:[{name:"Home",lng:21,lat:51,capital:true},{name:"Away",lng:22,lat:52,population:300000}],
  locate:(lng,lat) => lat >= 50 && lng < 30 ? "a" : "", holderOf:id => id === "a" ? owner : ""
}, sea:(_,lat)=>lat<50, landNear:(_owner,_lng,lat)=>lat>48, coastOff:()=>[21,49] };
const base = {units:[], wars, warSettings:{capabilities:[{country:owner, aircraft:32}]}};
const request = {id:"air-1",type:"air",name:"Air Service",lng:22.3,lat:52,source:"ai",ownerCode:"Enemy",
  strength:900,aircraft:500,commissionedOn:"1900-01-01",frontService:{kind:"home"},status:"engaged"};
const naval = {...request,id:"navy-1",type:"naval",lat:49};
const buy = (choice=request, world=base, map=chart) => commissionService(world, game, choice, map, 8);
const reload = world => normalizeWorldState(JSON.parse(JSON.stringify(world)));
const plan = (world,day) => airBasePlan(world,{player:owner, chart, date:addGameDays(date,day)});

test("AI, event and player commissions draw from the same controlled site, budget and finite national air pool",()=>{
  for(const source of ["ai","event","player"]){
    const world=reload(buy({...request,source}));
    assert.equal(resourcesOf(world.warResources,owner),88);
    const [unit]=world.units;
    assert.equal(unit.strength,100);
    assert.equal(unit.ownerCode,owner);
    assert.equal(unit.lng,22);
    assert.equal(unit.commissionedOn,date);
    assert.equal(unit.frontService.kind,"wing");
    assert.equal(unit.frontService.readyOn,"2026-01-08");
    assert.equal(world.airCampaign.basing.orders[0].baseId,"city:22,52");
    const training=plan(world,6).wings.find(w=>w.id===unit.id);
    assert.equal(training.trainingUntil,"2026-01-08");
    assert.equal(training.ready,0);
    assert.equal(applyBasingOrder(world,{op:"airbase", action:"rebase", wingId:unit.id, baseId:"city:21,51"},
      {player:owner,date,chart}).error,"This wing is still in training.");
    assert.match(applyAirStrikeOp(world,{op:"airstrike",unit:unit.id},{player:owner,date}).error,/training/);
    const ready=plan(world,7);
    assert.ok(ready.wings.find(w=>w.id===unit.id).ready>0);
    assert.equal(ready.wings.reduce((n,w)=>n+w.aircraft,0),32);
    assert.equal(ready.bases.length,2);
  }
  assert.equal(base.units.length,0);
});

test("a wing reaches training day inside a skip and after reloading the same campaign",()=>{
  const world = reload(buy());
  const run = airCampaign => ({input:{airCampaign,units:world.units,warSettings:world.warSettings,airArms:true,
      map:{cities:chart.landingMap.cities},airRegions:new Map([["21,51","a"],["22,52","a"]])},
    controllerOf:()=>owner, mech:{air:true},era:3,day:1,dateOf:day=>addGameDays(date,day),militaryOf:()=>readMilitary(null),
    wars:new Map([["one",{status:"active",sides:[[owner],["Borduria"]]}]]),
    battles:[{name:"West",status:"active",sides:[[owner],["Borduria"]],orders:[],gone:[new Set(),new Set()],
      field:{cols:40,rows:40},place:{toLngLat:()=>[22,51]},
      troops:[0,1].map(()=>Array.from({length:6},()=>({owner:0,strength:100,x:10,y:10})))}]});
  const sim=run(world.airCampaign);
  const fly=(state,day)=>{
    state.day=day;
    beginAirDay(state,day);
    skyOfWings(state,state.battles[0],day);
    wearWings(state,state.battles[0]);
    return campaignSnapshot(state).wings.find(w=>w.id===request.id);
  };
  for(let d=1;d<=6;d++) assert.equal(fly(sim,d).sorties,0);
  const saved=run(campaignSnapshot(sim));
  assert.equal(fly(sim,7).sorties,1);
  assert.equal(fly(saved,7).sorties,1);
  assert.equal(campaignSnapshot(sim).wings.filter(w=>w.owner===owner).reduce((n,w)=>n+w.aircraft,0),32);
});

test("naval commissioning waits ten days for orders, calls for cover and sea control",()=>{
  const world=reload(buy(naval));
  const [unit]=world.units;
  assert.equal(resourcesOf(world.warResources,owner),78);
  assert.equal(unit.strength,64);
  assert.equal(unit.frontService.kind,"fleet");
  assert.equal(unit.frontService.readyOn,"2026-01-11");
  assert.equal(unit.commissionedOn,date);
  const fleet=()=>fleetRegistry([...world.units,{...unit,id:"boat",storyVessel:true}]);
  assert.deepEqual(fleet(),[unit]);
  const coverage=date=>warRegions({country:owner,wars,units:fleet(),date});
  const stations=date=>airStations({wars,units:fleet(),homes:[],date});
  const cover=date=>navalAirCover([{id:"a",station:unit.id,mission:"naval",owner,strength:98}],fleet(),new Set(),date);
  const patrol=date=>applyFleetOp(world,{op:"posture",unit:unit.id,posture:"patrol"},{player:owner,date,round:0});
  assert.equal(coverage("2026-01-10").length,0);
  assert.equal(coverage("2026-01-11").length,1);
  assert.match(patrol(date).error,/fitting/);
  assert.equal(patrol("2026-01-11").world.units[0].posture,"patrol");
  assert.equal(stations(date).length,0);
  assert.equal(stations("2026-01-11").length,1);
  assert.equal(cover(date).size,0);
  assert.equal(cover("2026-01-11").size,1);
  assert.equal(buildSeasBlock({date,wars,units:fleet()}),"");
  const sea={fleets:[{...unit,owner}],commissioned:[unit],fromDate:date,days:2};
  assert.match(buildSeasBlock({date,sea,wars}),/Fitting out until 2026-01-11/);
  assert.doesNotMatch(buildSeasBlock({date,sea,wars}),/64% strength/);
  assert.match(buildSeasBlock({date,sea:{...sea,days:10},wars}),/64% strength/);
});

test("invalid sources, depleted stock, wrong territory and missing charts cannot silently create forces",()=>{
  for(const choice of [request,naval]){
    assert.throws(()=>buy(choice,base,null));
    assert.throws(()=>buy(choice,{...base,warResources:[{country:owner,value:5}]}),/resources/);
    assert.throws(()=>buy(choice,buy(choice)),/roster/);
    assert.throws(()=>buy({...choice,id:"national-air|aland|0"}),/roster/);
    assert.throws(()=>buy({...choice,unitType:"invented"}),/unavailable/);
    assert.throws(()=>buy(choice,{...base,allowedUnitTypes:["infantry"]}),/unavailable/);
  }
  const tooMany=(sample,n)=>({...base,units:Array.from({length:n},(_,i)=>({...sample,id:"existing-"+i,ownerCode:owner,status:"idle",strength:100}))});
  assert.throws(()=>buy(request,tooMany(request,8)),/roster/);
  assert.throws(()=>buy(naval,tooMany(naval,12)),/roster/);
  assert.throws(()=>buy({...request,lng:40}),/land/);
  assert.throws(()=>buy(request,{...base,warSettings:{airBases:{mode:"placed"}}}),/airfield/);
  assert.throws(()=>buy(request,{...base,airCampaign:{stocks:[{owner,lost:32}]}}),/aircraft/);
  assert.throws(()=>buy({...naval,lat:51}),/water/);
  assert.throws(()=>buy({...naval,lat:41}),/water/);
  assert.throws(()=>buy(naval,{...base,naviesRaised:[{country:owner,date}]}),/rebuilding/);
  assert.equal(base.units.length,0);
});
