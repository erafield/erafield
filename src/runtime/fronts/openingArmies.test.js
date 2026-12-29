/*! erafield | Existing land units and active front handoff. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { absorbHomeFormations, raiseHomeDivision, runFronts } from "./engine.js";
import { frontInput, syntheticMap } from "./syntheticMap.js";
import { decodeTroops } from "./codec.js";
import { formationPlan, serviceCosts } from "./recruitment.js";
import { applyFrontUnitChanges } from "../../Game/AI/frontTurn.js";

const sheet = syntheticMap({ layout:Array(6).fill("AAAABBBB"),legend:{A:"Aland",B:"Borduria"},
  west:20,north:53,step:1,stepLat:.5,cities:[{name:"Port",lng:23.6,lat:51.4,population:600000}],key:"mounted" });
const home = extra=>frontInput(sheet,{days:0,wars:[],players:["Aland"],peopleOf:()=>1e6,
  mechanics:{marching:true},landSeed:"home",...extra});
const unit = (id,extra={})=>({id,ownerCode:"Aland",name:id,lng:23.8,lat:51.5,type:"infantry",strength:76,status:"idle",...extra});
const take = options=>absorbHomeFormations(home(options),"Aland");

test("legacy scenario counters join before automatic fill, even above the incidental unit limit",()=>{
  const units=Array.from({length:68},(_,i)=>unit("placed-"+i,{source:"scenario"}));
  const result=runFronts(home({units,wars:frontInput(sheet).wars,authored:[{
    name:"Front",war:true,sides:[["Aland"],["Borduria"]],troops:[70,5]
  }]}));
  const field=result.battlefields[0];
  assert.equal(field.named.length,68);
  assert.equal(decodeTroops(field.troops[0]).length,70);
  assert.equal(new Set(result.unitChanges.map(c=>c.unitId)).size,68);
});

test("admit eligible units once, including garrisons, and leave all other forces alone",()=>{
  const units = [unit("guard",{type:"garrison"}),unit("guns",{type:"artillery"}),unit("tank",{type:"armor"}),
    unit("sailing",{type:"naval"}),unit("wing",{type:"air"}),unit("secret",{covert:true}),unit("model",{source:"ai"}),
    unit("east",{ownerCode:"Borduria"}),unit("in enemy territory",{lng:24.2}),
    unit("pending",{status:"pending"}),unit("waiting"),unit("designed"),unit("defeated",{status:"defeated"}),
    unit("moving",{status:"moving"}),unit("invalid",{strength:0}),unit("ambiguous"),unit("ambiguous")];
  const options = {units,pendingUnitOrders:[{unitId:"waiting"}],scenarioFronts:[{deployment:[{ids:["designed"]},null]}]};
  const result = take(options);
  assert.deepEqual(result.unitChanges.map(c=>c.unitId),["guard","guns","tank"]);
  assert.ok(result.battlefields[0].home);
  assert.deepEqual(decodeTroops(result.battlefields[0].troops[0]).map(t=>t.kind),[0,2,1]);
  const again = take({...options,battlefields:result.battlefields,units:applyFrontUnitChanges(units,result.unitChanges)});
  assert.equal(again.battlefields,result.battlefields);
  assert.deepEqual(again.unitChanges,[]);
  assert.equal(take({...options,battlefields:result.battlefields}).unitChanges.length,0);
});

test("an authored reserve is accessible at home without joining its active front on reload",()=>{
  const units = [unit("reserve")];
  const wars = frontInput(sheet).wars;
  const opening = runFronts(home({ wars, units, authored:[{
    name:"Front", war:true, sides:[["Aland"],["Borduria"]], troops:[2,2],
    deployment:[{mode:"placed",ids:[]}, null]
  }] }));
  assert.ok(opening.battlefields[0].brief.carry.mapReserves.includes("reserve"));
  const homeWorld = take({ units, battlefields:opening.battlefields });
  const field = homeWorld.battlefields.find(b=>b.home);
  assert.equal(field.named[0].unitId,"reserve");
  const restored = runFronts(home({ days:1, wars, units:applyFrontUnitChanges(units,homeWorld.unitChanges),
    battlefields:JSON.parse(JSON.stringify(homeWorld.battlefields)) }));
  assert.equal(restored.battlefields.find(b=>b.home).named[0].unitId,"reserve");
  assert.equal(restored.battlefields.find(b=>!b.home).named.some(t=>t.unitId==="reserve"),false);
});

test("transfer a named garrison to a newly opened war and keep its identity after restore and another turn",()=>{
  const units = [unit("watch",{type:"garrison"})];
  const added=take({units});
  const ready=applyFrontUnitChanges(units,added.unitChanges);
  const fields=JSON.parse(JSON.stringify(added.battlefields));
  fields[0].brief.carry.armies=[["Sea Guard"],[]];
  const wars=frontInput(sheet).wars;
  const war=runFronts(home({battlefields:fields,units:ready,wars}));
  const front=war.battlefields.find(b=>b.status==="active");
  assert.deepEqual(war.unitChanges.filter(c=>c.unitId==="watch"),[{unitId:"watch",committedTo:front.name}]);
  assert.equal(war.battlefields.flatMap(b=>b.named).length,1);
  assert.equal(front.named[0].unitId,"watch");
  assert.equal(front.brief.carry.armies[0][front.brief.carry.command[0][front.named[0].i]],"Sea Guard");
  const next=runFronts(home({days:1,wars,units:applyFrontUnitChanges(ready,war.unitChanges),battlefields:JSON.parse(JSON.stringify(war.battlefields))}));
  assert.equal(next.battlefields.flatMap(b=>b.named).filter(row=>row.unitId==="watch").length,1);
  assert.equal(next.unitChanges.filter(c=>c.unitId==="watch").length,0);
});

test("existing paid training and manpower survive adding idle legacy units and artillery",()=>{
  const choice={base:"artillery",specialty:"line",support:"none"};
  const garrison = { ...choice, base:"garrison" };
  assert.deepEqual(formationPlan(garrison),formationPlan({ ...choice, base:"infantry" }));
  const guard = raiseHomeDivision(home({}),"Aland",garrison).battlefields[0];
  assert.equal(guard.brief.carry.recruits[0][0].base,"garrison");
  assert.equal(decodeTroops(guard.troops[0])[0].kind,0);
  const result=raiseHomeDivision(home({}),"Aland",choice);
  const before=result.battlefields[0];
  const after=take({units:[unit("guard")],battlefields:result.battlefields}).battlefields[0];
  assert.equal(after.named[0].unitId,"guard");
  assert.equal(after.brief.carry.recruits[0][0].base,"artillery");
  assert.equal(decodeTroops(after.troops[0])[0].kind,2);
  assert.deepEqual(after.brief.carry.recruitment,before.brief.carry.recruitment);
  const plan=formationPlan(choice);
  assert.equal(plan.attackRating,120);
  assert.equal(plan.defenceRating,80);
  assert.equal(serviceCosts([after]).get("aland").monthly,plan.monthly);
});
