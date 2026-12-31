/*! erafield | Pending deployment through native service intake. AGPL-3.0-or-later. */
import test from "node:test";
import { setActiveFeatures } from "../gameFeatures.js";

// The pending/confirm flow exists only in scenarios with War Fronts off.
// See formationIntake.test.js for native commissioning and migration.
test.before(() => setActiveFeatures({fronts:{battlefields:false}},null));
test.after(() => setActiveFeatures(null,null));
import assert from "node:assert/strict";
import { filterAdvisorDeployments } from "../../Game/GameUI/advisorBlocks.js";
import { normalizeWorldState, normalizeUnitEntry, confirmResolvedDeployments } from "../gameState.js";
import { airBasePlan, applyBasingOrder } from "../fronts/airBases.js";
import { beginAirDay, skyOfWings, wearWings } from "../fronts/air.js";
import { campaignSnapshot } from "../fronts/airCampaign.js";
import { readMilitary } from "../fronts/military.js";
import { fleetRegistry } from "./fleetRegistry.js";
import { applyFleetOp, fleetsOf } from "./fleetOps.js";
import { runNaval } from "./engine.js";
import { warRegions } from "./seaControl.js";

const player="Aland",date="2026-01-01";
const wars=[{id:"war",status:"active",sideA:[player],sideB:["Borduria"]}];
function proposal(type){
  const [item]=filterAdvisorDeployments([{type,name:"Northern command",strength:100,lng:22,lat:51,composition:"First group"}]);
  return normalizeUnitEntry({...item,id:"advisor-1",ownerCode:player,status:"pending",source:"player"});
}
const save=world=>normalizeWorldState(JSON.parse(JSON.stringify(world)));
const confirm=world=>confirmResolvedDeployments(world,[{kind:"action",source:"order",status:"planned",text:"Deploy request: Northern command",
  unitRevert:{unitId:"advisor-1",remove:true}}]);

test("adviser fleet appears immediately and only joins control, battle and orders on confirmation",()=>{
  const pending=save({units:[proposal("naval")]});
  const view=world=>fleetsOf(world,player);
  const fight=world=>runNaval({fromDate:date,days:1,wars,units:world.units});
  const control=world=>warRegions({country:player,wars,units:world.units});
  const patrol=world=>applyFleetOp(world,{op:"posture",unit:"advisor-1",posture:"patrol"},{player,date,round:0});
  assert.equal(view(pending)[0].pending,true);
  assert.equal(fight(pending).fleets.length,0);
  assert.deepEqual(control(pending),[]);
  assert.ok(patrol(pending).error);
  const ready=confirm(pending);
  assert.equal(view(ready)[0].pending,false);
  const restored=save(patrol(ready).world);
  assert.equal(view(restored)[0].order.kind,"patrol");
  const twice={...restored,units:[...restored.units,...restored.units]};
  assert.deepEqual(fight(twice).fleets.map(f=>f.id),["advisor-1"]);
  assert.equal(control(twice)[0].friendly,100);
  assert.equal(view(twice).length,1);
  assert.equal(fleetRegistry([{...ready.units[0],status:"defeated"}]).length,0);
});
test("a requested wing holds no airfield, inventory, order or sortie until confirmed",()=>{
  const pending=save({units:[proposal("air")],warSettings:{capabilities:[{country:player,aircraft:30}]}});
  const chart={cities:[{lng:21,lat:51,name:"City",capital:true}],controllerOf:()=>player};
  const plan=world=>airBasePlan(world,{player,date,chart});
  const move=world=>applyBasingOrder(world,{op:"airbase",action:"rebase",wingId:"advisor-1",baseId:"city:21,51"},{player,date,chart});
  const fly=world=>{
    const run={input:{airCampaign:{},airArms:true,units:world.units,warSettings:world.warSettings},
      mech:{air:true},era:3,day:1,dateOf:()=>date,militaryOf:()=>readMilitary(null),
      wars:new Map([["one",{status:"active",sides:[[player],["Borduria"]]}]]),
      battles:[{name:"West",status:"active",sides:[[player],["Borduria"]],orders:[],gone:[new Set(),new Set()],
        field:{cols:40,rows:40},place:{toLngLat:()=>[22,51]},
        troops:[0,1].map(()=>Array.from({length:6},()=>({owner:0,strength:100,x:10,y:10})))}]};
    beginAirDay(run,1);
    skyOfWings(run,run.battles[0],1);
    wearWings(run,run.battles[0]);
    return campaignSnapshot(run).wings.filter(w=>w.owner===player);
  };
  const draft=plan(pending),waiting=draft.wings.find(w=>w.id==="advisor-1");
  assert.equal(waiting.pending,true);
  assert.equal(waiting.baseId,"");
  assert.equal(waiting.aircraft,0);
  assert.equal(draft.bases.length,1);
  assert.equal(draft.wings.reduce((n,w)=>n+w.ready,0),30);
  assert.ok(move(pending).error);
  assert.equal(fly(pending).find(w=>w.id===waiting.id).sorties,0);
  const active=save(confirm(pending));
  assert.equal(plan(active).wings.length,1);
  assert.equal(plan(active).wings[0].ready,30);
  assert.equal(plan(active).bases.length,2);
  assert.equal(fly(active).find(w=>w.id===waiting.id).sorties,1);
  const moved=save(move(active).world);
  assert.equal(plan(moved).wings[0].baseId,"city:21,51");
  assert.equal(plan(moved).wings[0].ready,30);
});
