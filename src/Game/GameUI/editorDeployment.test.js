/*! erafield | Cross-service starting force and campaign handoff tests. */
import test from "node:test";
import assert from "node:assert/strict";
import {blankScenarioFront} from "../../runtime/fronts/scenarioFronts.js";
import {normalizeUnitTypes} from "../../runtime/unitTypes.js";
import {normalizeWorldState,enforceUnitVolume} from "../../runtime/gameState.js";
import {editAircraft} from "./designerAir.js";
import {attachArmy,availableLandUnits,detachUnits,makeUnits,planRoomSave,readDeployment,relocate} from "./editorDeployment.js";
import {commissionFleet} from "../../runtime/naval/commission.js";
import {FLEET_RESERVE} from "../../runtime/naval/fleetRegistry.js";
import {applyFleetOp,fleetsOf} from "../../runtime/naval/fleetOps.js";
import {warRegions} from "../../runtime/naval/seaControl.js";
import {runNaval} from "../../runtime/naval/engine.js";
import {resourcesOf} from "../../runtime/warResources.js";
const ownerCode="Aland",date="2026-01-01";
const front={...blankScenarioFront(),name:"Border",sides:[[ownerCode],["Borduria"]],troops:[5,5]};
const world={ownerCodes:[ownerCode,"Borduria"],polityOverrides:{Aland:{name:ownerCode},Borduria:{name:"Borduria"}},units:[],scenarioFronts:[front]};
const army={id:"west",name:"West Guard",general:"Dawn",ids:["u1","u2"],line:[[22,51],[22,52]]};
const types=normalizeUnitTypes([{id:"guard",name:"Guard",base:"infantry",icon:"G",owners:[ownerCode]}]);
function makeDraft(){
 let seq=0;
 const build=(fields,points)=>makeUnits({...world,unitTypes:types},{ownerCode,strength:84,...fields},points,()=>"u"+(++seq));
 const land=build({name:"Guard",type:"infantry",unitType:"guard"},army.line);
 const [ship]=build({name:"Marine",type:"naval"},[[22,54]]);
 return {...readDeployment(world),unitTypes:types,units:[...land,{...ship,posture:"holding"}],
  scenarioFronts:[attachArmy(front,0,army)],warSettings:editAircraft(undefined,ownerCode,date,160)};
}
test("authored personnel survives map placement, review and world normalization",()=>{
 const spec={type:"infantry",name:"Security detachment",ownerCode,strength:88,personnel:250};
 const units=makeUnits(world,spec,[[22,51]],()=>"security");
 assert.equal(units[0].personnel,250);
 const saved=planRoomSave(world,world,{...readDeployment(world),units});
 assert.equal(saved.error,undefined);
 const after=JSON.parse(JSON.stringify({...world,...saved.worldPatch}));
 assert.equal(after.units[0].personnel,250);
 assert.equal(normalizeWorldState(after).units[0].personnel,250);
 for(const personnel of [0,-5,2.4,1000001]){
  const edited=planRoomSave(after,after,{...readDeployment(after),units:[{...units[0],personnel}]});
  assert.ok(edited.error);
 }
 const changed=planRoomSave(after,after,{...readDeployment(after),units:[{...units[0],personnel:300}]});
 assert.equal(changed.worldPatch.units[0].personnel,300);
 const cleared=planRoomSave(after,after,{...readDeployment(after),units:[{...units[0],personnel:undefined}]});
 assert.equal(Object.hasOwn(cleared.worldPatch.units[0],"personnel"),false);
});

test("army, custom type, air inventory and fleet posture survive a single scenario patch",()=>{
 const draft=makeDraft();
 const saved=planRoomSave(world,world,draft);
 assert.equal(saved.error,undefined);
 const after=JSON.parse(JSON.stringify({...world,...saved.worldPatch}));
 assert.equal(after.units[0].name,"1. Guard");
 assert.equal(after.units[1].unitType,"guard");
 assert.equal(after.unitTypes[0].icon,"G");
 assert.equal(after.units[2].posture,"holding");
 assert.equal(after.warSettings.capabilities[0].aircraft,160);
 assert.deepEqual(after.scenarioFronts[0].armies[0][0].ids,army.ids);
 assert.deepEqual(planRoomSave(after,after,readDeployment(after)),{worldPatch:{}});
 assert.match(planRoomSave({...world,units:after.units},world,draft).error,/changed/);
 assert.equal(world.units.length,0);
 assert.ok(planRoomSave(world,world,{...draft,units:draft.units.slice(1)}).error);
});
test("a third side keeps its army and reserves through War Room edits and save",()=>{
 const tri={...front,sides:[["Borduria"],["C"],[ownerCode]],troops:[5,5,5],stance:["hold","hold","hold"],generals:[[],[],[]]};
 const context={...world,ownerCodes:[...world.ownerCodes,"C"],polityOverrides:{...world.polityOverrides,C:{name:"C"}},scenarioFronts:[tri]};
 const assigned=attachArmy(tri,2,army);
 const draft={...makeDraft(),scenarioFronts:[assigned]};
 assert.deepEqual(assigned.armies,[[],[],[army]]);
 assert.deepEqual(assigned.deployment,[null,null,{mode:"fill",ids:army.ids}]);
 assert.deepEqual(availableLandUnits(draft,0,0,ownerCode),[]);
 assert.deepEqual(availableLandUnits(draft,0,2,ownerCode).map(u=>u.id),army.ids);
 const saved=planRoomSave(context,context,draft);
 assert.equal(saved.error,undefined);
 assert.deepEqual(saved.worldPatch.scenarioFronts,[assigned]);
 const detached=detachUnits(assigned,2,army.ids);
 assert.deepEqual(detached.deployment,[null,null,{mode:"fill",ids:[]}]);
 assert.equal(detached.armies,undefined);
 assert.deepEqual(assigned.armies[2],[army]);
});
test("transfers retain IDs, changing the last assignment keeps an explicit reserve",()=>{
 const draft=makeDraft(), first=draft.scenarioFronts[0];
 assert.equal(availableLandUnits(draft,2,0,ownerCode).length,0);
 const moved=relocate(draft.units,army.ids,[[23,51],[23,52]]);
 assert.equal(moved[1].lng,23);assert.equal(draft.units[1].lng,22);
 const second=attachArmy(first,0,{...army,id:"east",ids:["u2"],name:"East Guard"});
 assert.deepEqual(second.armies[0].map(a=>a.ids),[["u1"],["u2"]]);
 const reserve=detachUnits(second,0,army.ids);
 assert.deepEqual(reserve.deployment[0],{mode:"fill",ids:[]});
 assert.ok(!reserve.armies);
 assert.equal(planRoomSave(world,world,{...draft,units:moved,scenarioFronts:[reserve]}).error,undefined);
});
const chart={sea:()=>true,landNear:()=>true,coastOff:()=>[22,54]};
const choice={id:"navy",name:"Horizon",lng:22,lat:54,strength:100};
const launch=(w=world,map=chart)=>commissionFleet(w,{country:ownerCode,gameDate:date},choice,map,4);
test("one paid local fleet survives reload and cannot fight, control or take orders while fitting out",()=>{
 const w=normalizeWorldState(JSON.parse(JSON.stringify(launch())));
 const wars=[{id:"war",sideA:[ownerCode],sideB:["Borduria"]}];
 const orders=when=>applyFleetOp(w,{op:"posture",unit:"navy",posture:"patrol"},{player:ownerCode,date:when,round:0});
 const regions=when=>warRegions({country:ownerCode,wars,units:w.units,date:when});
 const ready="2026-01-11";
 assert.equal(w.units.length,1);assert.equal(w.units[0].strength,52);
 assert.equal(resourcesOf(w.warResources,ownerCode),100-FLEET_RESERVE);
 assert.equal(fleetsOf(w,ownerCode,date)[0].fittingUntil,ready);
 assert.ok(orders(date).error);assert.ok(orders(ready).world);
 assert.equal(regions(date).length,0);assert.equal(regions(ready)[0].friendly,52);
 const atSea=runNaval({fromDate:date,days:10,wars,units:[...w.units,{...w.units[0],id:"enemy",ownerCode:"Borduria",posture:"assaulting"}]});
 assert.equal(atSea.battles.length,0);
 assert.throws(()=>launch(w),/Refresh/);
 assert.throws(()=>launch({...world,warResources:[{country:ownerCode,value:1}]}),/Insufficient/);
 assert.throws(()=>launch({...world,naviesRaised:[{country:ownerCode,date}]}),/rebuilding/);
 for(const key of ["sea","landNear","coastOff"])assert.throws(()=>launch(world,{...chart,[key]:()=>false}),/own coast/);
});
test("large designer rosters are not discarded by campaign population caps",()=>{
 const units=Array.from({length:200},(_,i)=>({id:"guard-"+i,ownerCode,source:"scenario",type:"infantry",strength:100,lng:22,lat:51}));
 assert.equal(enforceUnitVolume({...world,units}).units.length,units.length);
});
