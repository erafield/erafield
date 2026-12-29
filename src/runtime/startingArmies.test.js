/*! erafield | Scenario army openings and the design preview. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { previewStartingArmies } from "./startingArmiesPreview.js";
import { validateStartingArmies } from "./startingArmies.js";
import { normalizeScenarioFronts } from "./fronts/scenarioFronts.js";
import { normalizeWorldState } from "./gameState.js";
import { createFrontRun } from "./fronts/engine.js";
import { syntheticMap } from "./fronts/syntheticMap.js";
import { runTurnFronts } from "../Game/AI/frontTurn.js";
import { buildScenarioFronts } from "../Game/AI/frontScenario.js";
import { generalsOf } from "./fronts/command.js";
import { armyPlansOf } from "./fronts/armyPlans.js";

const date = "2024-01-01";
const map = syntheticMap({ layout:Array(6).fill("AAAABBBB"), legend:{ A:"Aland", B:"Borduria" },
  west:20,north:53,step:1,stepLat:.5,cities:[],key:"opening" });
const regions = {type:"FeatureCollection",features:map.regions.map(({geometry,id,name})=>({
  type:"Feature",geometry,properties:{id,name,owner:map.controllerOf(id)}
}))};
const sheet = () => ({
  map:{key:"the map",cities:[],flat:false},baseOwners:new Map(map.regions.map(r=>[r.id,map.controllerOf(r.id)])),
  regionIds:map.regions.map(r=>r.id),arenas:new Map(),loadRegions:async()=>map.regions,seed:"editor|1|"+date
});
const unit = (id,ownerCode,lng,lat) => ({id,ownerCode,lng,lat,type:"infantry",name:"Guard "+id,strength:84,status:"idle",source:"scenario"});
function worldOf(war=true,count=3) {
  const units = Array.from({length:count},(_,i)=>unit("u"+i,"Aland",23.9,50.2+2.6*(i+.5)/count));
  const ids = units.map(u=>u.id);
  const front = { name:"Front",sides:[["Aland"],["Borduria"]],troops:[count,1],war,
    deployment:[{mode:"placed",ids},{mode:"placed",ids:["v"]}],
    armies:[[
      {id:"north",name:"Shields",general:"Ellen",ids:ids.slice(1),line:[[24,51.3],[24,52.8]],attack:[[24.25,52.1]],execute:war},
      {id:"south",name:"Oak",general:"James",ids:[ids[0]],kind:"fallback",line:[[23.95,50.2],[23.95,51.2]]}
    ],[{id:"east",name:"Watch",general:"Tom",ids:["v"],line:[[24,51.5]]}]]
  };
  return {
    customRegions:true,regionOwnershipOverrides:Object.fromEntries(sheet().baseOwners),
    countryStats:{Aland:{population:{total:1e6}},Borduria:{population:{total:1e6}}},
    units:[...units,unit("v","Borduria",24.1,51.6)],scenarioFronts:[front],wars:[],battlefields:[]
  };
}

test("designer preview matches a real day one, with named commands on both sides and independent plans after reload",async()=>{
  const world = normalizeWorldState(JSON.parse(JSON.stringify(worldOf())));
  const [front] = world.scenarioFronts;
  assert.equal(validateStartingArmies(front,world.units),"");
  const input = JSON.stringify(world);
  const preview = await previewStartingArmies({world,regions,date,front});
  assert.equal(JSON.stringify(world),input);
  assert.deepEqual(preview.issues,[]);
  const opening = await buildScenarioFronts({world,game:{gameDate:date},createFrontRun,...sheet()});
  const battle = opening.battlefields[0];
  assert.deepEqual(preview.battlefields.map(b=>b.troops),[battle.troops]);
  assert.deepEqual(preview.fronts[0].units.map(t=>[t.id,t.army,t.general]),[
    ["u0","Oak","James"],["u1","Shields","Ellen"],["u2","Shields","Ellen"],["v","Watch","Tom"]
  ]);
  assert.equal(battle.brief.carry.armyPlans[0][0].executing,true);
  assert.equal(battle.brief.carry.armyPlans[0][1].kind,"fallback");
  assert.ok(battle.orders.some(o=>o.mark==="army:0:offensive"));
  const units = world.units.map(u=>({...u,committedTo:battle.name}));
  const next = await runTurnFronts({createFrontRun,world:JSON.parse(JSON.stringify({...world,units,wars:opening.wars,battlefields:[battle],scenarioFronts:[]})),
    events:[],frontOrders:[],warStages:[opening.wars],fromDate:date,toDate:"2024-01-02",...sheet()});
  const restored = next.battlefields[0];
  assert.deepEqual(generalsOf(restored,0).map(g=>g.army),["Shields","Oak"]);
  assert.equal(armyPlansOf(restored,0,"Aland")[0].executing,true);
});

test("fortified borders keep an offensive proposal without crossing the line",async()=>{
  const world=worldOf(false);
  const preview=await previewStartingArmies({world,regions,date});
  assert.deepEqual(preview.issues,[]);
  assert.equal(preview.fronts[0].status,"standing");
  const [plan] = preview.fronts[0].plans[0];
  assert.equal(plan.executing,false);
  assert.equal(plan.attack.kind,"offensive");
  assert.deepEqual(preview.wars,[]);
});

test("large designer rosters do not hit the old proximity limit",async()=>{
  const world=worldOf(true,90);
  const preview=await previewStartingArmies({world,regions,date});
  assert.deepEqual(preview.issues,[]);
  assert.equal(preview.fronts[0].units.length,91);
  assert.equal(preview.battlefields[0].named.length,91);
});

test("unsafe assignments fail closed and editor warns about a friendly offensive objective",async()=>{
  const world=worldOf(false);
  const [front]=world.scenarioFronts;
  const [army]=front.armies[0];
  army.execute=true;
  assert.match(validateStartingArmies(front,world.units),/active war/);
  assert.ok(!normalizeScenarioFronts([front])[0].armies[0][0].execute);
  army.execute=false;
  army.attack=[[23.9,52]];
  const preview=await previewStartingArmies({world,regions,date});
  assert.ok(preview.issues.some(e=>/objective/.test(e)));
  assert.ok(!preview.fronts[0].plans[0][0].attack);
  army.ids.push("u0");
  assert.match(validateStartingArmies(front,world.units),/only one/);
  army.ids.pop();
  army.line=[[NaN,1]];
  assert.match(validateStartingArmies(front,world.units),/points/);
  assert.ok(!normalizeScenarioFronts([front])[0].armies[0][0].attack);
});
