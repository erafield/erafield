import test from "node:test";
import assert from "node:assert/strict";
import {blankScenarioFront,normalizeScenarioFronts,scenarioFrontWars,scenarioFrontOrders} from "../../runtime/fronts/scenarioFronts.js";
import {normalizeUnitTypes} from "../../runtime/unitTypes.js";
import {deploymentMapIntent,startingUnitStrength,startingUnitMovePatch,startingUnitTypePatch,startingUnitEdit} from "../../runtime/startingUnitAuthoring.js";
import {renamePolityInWorld,reconcileMapPolityAuthoringOps} from "../../../server/polityRename.js";
import {patchRowStep} from "../../Editor/documentUndo.js";
import {addFrontSide,removeFrontSide,startingFrontUsage,startingMilitaryCountries,startingFrontsDraft,planStartingFrontSave,peaceTransition,planDeploymentSave,deploymentDraft,applyDeploymentPlacement,planDeploymentDraftSave} from "./designerStartingMilitary.js";

const front={...blankScenarioFront(),name:"Border",sides:[["A"],["B","C"]],troops:[42,0],stance:["advance","hold"],generals:[["First","Second"],["Third"]],forms:["front","swarm"]};
const types=normalizeUnitTypes([{id:"guards",name:"Guards",base:"infantry",owners:["A"]}]);
const unit={id:"placed-1",name:"Guard",ownerCode:"A",type:"infantry",unitType:"guards",strength:100,lng:12,lat:50,composition:"One formation",note:"Hold",source:"scenario",retained:{data:true}};
const other={...unit,id:"placed-2",name:"Other",ownerCode:"B",unitType:undefined};
const world={ownerCodes:["A","B","C"],polityOverrides:{A:{name:"A"},B:{name:"B"},C:{name:"C"},Landless:{name:"Landless"},Inactive:{name:"Inactive",status:"inactive"}},scenarioFronts:[front],unitTypes:types,units:[unit,other],relations:[{a:"A",b:"B",score:5}]};

test("front authoring validates active territorial participants and native allocation",()=>{
 assert.deepEqual(startingMilitaryCountries(world,true).map(p=>p.code),["A","B","C"]);
 const draft=startingFrontsDraft(world.scenarioFronts);
 assert.deepEqual(planStartingFrontSave(world,world.scenarioFronts,draft).worldPatch,{scenarioFronts:[front]});
 const next={...front,troops:[0,400],generals:[["Second","First"],["Third"]]};
 const patch=planStartingFrontSave(world,world.scenarioFronts,[next]).worldPatch;
 assert.deepEqual(patch.scenarioFronts,normalizeScenarioFronts([next]));
 assert.equal(patch.scenarioFronts[0].troops[0],0);
 assert.equal(scenarioFrontWars(patch.scenarioFronts,[],"2026-01-01").length,1);
 assert.equal(scenarioFrontOrders(patch.scenarioFronts).length,2);
 for(const invalid of [{...front,sides:[["A"],[]]},{...front,sides:[["A"],["A"]]},{...front,sides:[["Landless"],["B"]]},{...front,troops:[401,1]},{...front,war:false}]){
  assert.ok(planStartingFrontSave(world,world.scenarioFronts,[invalid]).error);
 }
 assert.ok(planStartingFrontSave(world,world.scenarioFronts,Array(13).fill(front)).error);
 assert.ok(planStartingFrontSave({...world,scenarioFronts:[]},world.scenarioFronts,[front]).error);
 assert.deepEqual(planStartingFrontSave(world,world.scenarioFronts,[]).worldPatch,{scenarioFronts:[]});
 assert.deepEqual(planStartingFrontSave({},[],[]).worldPatch,{scenarioFronts:[]});
});
test("front capacity counts every opposing pair and honours the scenario setting",()=>{
 const codes=Array.from({length:34},(_,i)=>"Nation "+(i+1));
 const setup={ownerCodes:codes,polityOverrides:Object.fromEntries(codes.map(name=>[name,{name}]))};
 const rows=codes.slice(1).map(code=>({...blankScenarioFront(),sides:[[codes[0]],[code]]}));
 const save=(n,frontLimit)=>planStartingFrontSave({...setup,warSettings:{frontLimit}},[],rows.slice(0,n));
 assert.equal(save(9).worldPatch.scenarioFronts.length,9);
 assert.equal(save(12).worldPatch.scenarioFronts.length,12);
 assert.match(save(13).error,/front limit/);
 assert.equal(save(32,32).worldPatch.scenarioFronts.length,32);
 assert.match(save(33,32).error,/front limit/);
 const tri={...addFrontSide(rows[0]),sides:[[codes[0]],[codes[1]],[codes[2]]]};
 const mixed=[tri,rows[2]];
 assert.equal(startingFrontUsage(mixed),4);
 assert.match(planStartingFrontSave({...setup,warSettings:{frontLimit:3}},[],mixed).error,/front limit/);
 assert.equal(planStartingFrontSave({...setup,warSettings:{frontLimit:4}},[],mixed).worldPatch.scenarioFronts.length,2);
});
test("multi-sided wars keep every side's orders, assignments and commands together",()=>{
 const third={...other,ownerCode:"C",id:"placed-3"};
 const context={...world,units:[...world.units,third]};
 const troops=[42,0,2],generals=[...front.generals,["Dawn"]],stance=["advance","hold","dig in"];
 const deployment=[null,null,{mode:"fill",ids:[third.id]}];
 const armies=[[],[],[{id:"east",name:"East",general:"Dawn",ids:[third.id]}]];
 const tri={...addFrontSide(front),sides:[["A"],["B"],["C"]],troops,generals,stance,deployment,armies};
 const save=(...rows)=>planStartingFrontSave(context,[front],rows);
 const saved=save(tri);
 assert.equal(saved.error,undefined);
 assert.deepEqual(startingFrontsDraft(JSON.parse(JSON.stringify(saved.worldPatch.scenarioFronts))),[tri]);
 assert.match(peaceTransition(tri,true).error,/extra sides/);
 assert.match(save(tri,{...blankScenarioFront(),sides:[["C"],["B"]]}).error,/duplicate pairing/);
 for(const invalid of [{war:false},{sides:[["A"],["B"],[]]},{sides:[["A"],["B"],["A"]]},
  {troops:[42,0]}, {troops:[42,0,1]}, {stance:front.stance},{forms:front.forms},{generals:front.generals},
  {deployment:[null,null,{mode:"placed",ids:[third.id]}]}, {deployment:[null,null,{mode:"fill",ids:[unit.id]}]}]){
  assert.ok(save({...tri,...invalid}).error);
 }
 assert.match(save({...tri,troops:[42,0,1],deployment:[null,null,{mode:"placed",ids:[third.id]}]}).error,/Fill to total/);
 const four=addFrontSide(tri);
 assert.deepEqual(removeFrontSide(four,3),tri);
 const pair=removeFrontSide(tri,1);
 for(const field of ["sides","troops","generals","stance","forms","deployment","armies"]){
  assert.deepEqual(pair[field],[tri[field][0],tri[field][2]]);
 }
 assert.equal(save(pair).error,undefined);
 assert.equal(removeFrontSide(pair,0),pair);
 const six=addFrontSide(addFrontSide(four));
 assert.equal(startingFrontUsage([six]),15);
 assert.equal(addFrontSide(six),six);
 const peace={...pair,war:false};
 assert.equal(addFrontSide(peace),peace);
});
test("peace transition never silently truncates allies or changes offensive orders",()=>{
 assert.ok(peaceTransition(front).error);
 const single={...front,sides:[["A"],["B"]]};
 assert.deepEqual(peaceTransition(single),{confirmation:true});
 assert.deepEqual(peaceTransition(single,true).front.stance,["hold","hold"]);
 assert.deepEqual(peaceTransition(single,true).front.sides,single.sides);
 assert.equal(peaceTransition(single,true).front.war,false);
});
test("returning a reduced conflict to peace suspends opening attacks but preserves the army",()=>{
 const army={id:"west",name:"Guard",general:"Dawn",ids:[unit.id],line:[[12,50],[12,51]],attack:[[13,51]],execute:true};
 const tri={...addFrontSide(front),sides:[["A"],["C"],["B"]],stance:["hold","hold","hold"],
  deployment:[{mode:"fill",ids:army.ids},null,null],armies:[[army],[],[]]};
 const pair=removeFrontSide(tri,1);
 assert.deepEqual(peaceTransition(pair),{confirmation:true});
 const border=peaceTransition(pair,true).front;
 assert.equal(army.execute,true);
 assert.deepEqual(border.armies,[[{...army,execute:false}],[]]);
 const saved=planStartingFrontSave(world,[front],[border]).worldPatch.scenarioFronts[0];
 assert.equal(saved.war,false);
 assert.equal(saved.armies[0][0].execute,undefined);
 assert.deepEqual(saved.armies[0][0].attack,army.attack);
});
test("canonical polity rename follows starting-front participants; removal is fail closed",()=>{
 const next=renamePolityInWorld(world,"A","New A").world;
 assert.deepEqual(next.scenarioFronts[0],{...front,sides:[["New A"],["B","C"]]});
 assert.throws(()=>reconcileMapPolityAuthoringOps(world,[{op:"remove",key:"A"}]),/starting fronts/);
 assert.doesNotThrow(()=>reconcileMapPolityAuthoringOps(world,[{op:"remove",key:"Landless"}]));
});
test("deployment patch preserves position, stable identity, untouched fields and other units",()=>{
 const edited={...unit,name:"Guard renamed",strength:67,note:"Training"};
 const result=planDeploymentSave(world,world.units,[edited,other]);
 assert.deepEqual(result.worldPatch,{units:[edited,other]});
 assert.equal(result.worldPatch.units[1],other);
 assert.deepEqual(world.units[0],unit);
 assert.ok(planDeploymentSave(world,world.units,[{...edited,lng:99},other]).error);
 assert.ok(planDeploymentSave(world,world.units,[{...edited,id:"new"},other]).error);
 assert.ok(planDeploymentSave({...world,units:[other]},world.units,[edited]).error);
 assert.ok(planDeploymentSave(world,world.units,[{...unit,strength:0},other]).error);
 assert.ok(planDeploymentSave(world,world.units,[{...unit,name:" "},other]).error);
 assert.deepEqual(planDeploymentSave(world,world.units,[other]).worldPatch,{units:[other]});
 assert.deepEqual(planDeploymentSave({},[],[]).worldPatch,{units:[]});
});
test("shared unit authoring enforces custom-type owner and base integrity",()=>{
 const countries=startingMilitaryCountries(world);
 assert.deepEqual(startingUnitTypePatch("own:guards",types,"A"),{type:"infantry",unitType:"guards"});
 assert.equal(startingUnitTypePatch("own:guards",types,"B"),null);
 assert.ok(startingUnitEdit(unit,{ownerCode:"B"},types,countries).error);
 assert.ok(startingUnitEdit(unit,{type:"naval"},types,countries).error);
 assert.ok(startingUnitEdit(unit,{ownerCode:"Missing"},types,countries).error);
 const patch=startingUnitTypePatch("naval",types,"A");
 const converted=startingUnitEdit(unit,patch,types,countries).unit;
 assert.equal(converted.type,"naval");assert.equal("unitType" in converted,false);
 assert.equal(startingUnitEdit(converted,{ownerCode:"B"},types,countries).unit.ownerCode,"B");
 assert.deepEqual(planDeploymentSave(world,world.units,[converted,other]).worldPatch.units[0],converted);
 for(const raw of ["",0,101,"not a number"])assert.equal(startingUnitStrength(raw),null);
 assert.equal(startingUnitStrength("75"),75);
});
test("one-shot map intent and relocation preserve the selected formation and undo",()=>{
 assert.deepEqual(deploymentMapIntent({mode:"place"},world.units),{mode:"place"});
 assert.deepEqual(deploymentMapIntent({mode:"locate",id:unit.id},world.units),{mode:"locate",id:unit.id});
 assert.deepEqual(deploymentMapIntent({mode:"move",id:unit.id},world.units),{mode:"move",id:unit.id});
 assert.equal(deploymentMapIntent({mode:"move",id:"missing"},world.units),null);
 assert.equal(startingUnitMovePatch(0,0),null);
 assert.equal(startingUnitMovePatch(.000001,0),null);
 let list=world.units;
 const setList=fn=>{list=fn(list);};
 const step=patchRowStep(list,setList,unit.id,startingUnitMovePatch(12.123456,49));
 assert.deepEqual(list[0],{...unit,lng:12.12346,lat:49});
 assert.equal(list[1],other);
 step.undo();assert.deepEqual(list,world.units);
 step.redo();assert.equal(list[0].lng,12.12346);
});

test("mini-map creation and relocation are explicit scoped draft operations",()=>{
 const initial=deploymentDraft(world.units);
 const fields={name:" New guards ",ownerCode:"A",type:"infantry",unitType:"guards",strength:76,composition:"Company",note:"Hold"};
 const made=applyDeploymentPlacement(initial,{mode:"place",id:"new-formation",fields,point:{lng:24.123456,lat:56}},world);
 assert.ok(made.draft,made.error);
 assert.equal(made.draft.rows.length,3);
 assert.deepEqual(initial.rows,world.units);
 const plan=planDeploymentDraftSave(world,world.units,made.draft);
 assert.deepEqual(plan.worldPatch.units.slice(0,2),world.units);
 assert.deepEqual(plan.worldPatch.units[2],{id:"new-formation",...fields,name:"New guards",lng:24.12346,lat:56,status:"idle",source:"scenario"});
 assert.ok(planDeploymentSave(world,world.units,made.draft.rows).error);
 assert.ok(planDeploymentSave(world,world.units,made.draft.rows,[null]).error);
 const moved=applyDeploymentPlacement(made.draft,{mode:"move",id:unit.id,point:{lng:25,lat:57}},world);
 assert.deepEqual(planDeploymentDraftSave(world,world.units,moved.draft).worldPatch.units[0],{...unit,lng:25,lat:57});
 assert.ok(planDeploymentDraftSave(world,world.units,{...moved.draft,rows:moved.draft.rows.map(u=>u.id===unit.id?{...u,lng:26}:u)}).error);
 assert.ok(planDeploymentDraftSave({...world,units:[other]},world.units,moved.draft).error);
 const reMove=applyDeploymentPlacement(moved.draft,{mode:"move",id:"new-formation",point:{lng:26,lat:58}},world);
 assert.equal(planDeploymentDraftSave(world,world.units,reMove.draft).worldPatch.units[2].lng,26);
 for(const point of [{lng:0,lat:0},{lng:181,lat:45},{lng:10,lat:91},{lng:NaN,lat:20}])assert.ok(applyDeploymentPlacement(initial,{mode:"place",id:"invalid",fields,point},world).error);
 assert.ok(applyDeploymentPlacement(initial,{mode:"place",id:"invalid",fields:{...fields,ownerCode:"B"},point:{lng:24,lat:56}},world).error);
 assert.ok(applyDeploymentPlacement(initial,{mode:"place",id:unit.id,fields,point:{lng:24,lat:56}},world).error);
 const prior={...world,units:[{...unit,regionId:"old-region"},other]};
 const relocated=applyDeploymentPlacement(deploymentDraft(prior.units),{mode:"move",id:unit.id,point:{lng:24,lat:56}},prior);
 assert.deepEqual(planDeploymentDraftSave(prior,prior.units,relocated.draft).worldPatch.units[0],{...unit,regionId:"",lng:24,lat:56});

});

test("map assignments are unique, land-only, owner-checked and protected on deployment save",()=>{
 const placed={mode:"placed",ids:[unit.id]};
 const fill={mode:"fill",ids:[other.id]};
 const row={...front,troops:[1,5],deployment:[placed,fill]};
 const scenario={...world,scenarioFronts:[row]};
 assert.deepEqual(planStartingFrontSave(world,[front],[row]).worldPatch.scenarioFronts,[row]);
 assert.deepEqual(startingFrontsDraft(JSON.parse(JSON.stringify([row]))),[row]);
 assert.ok(planStartingFrontSave(world,[front],[row,row]).error);
 for(const deployment of [[placed,placed],[{mode:"placed",ids:[]},fill],[fill,placed],[{mode:"placed",ids:["missing"]},fill]]){
  assert.ok(planStartingFrontSave(world,[front],[{...row,deployment}]).error);
 }
 assert.ok(planStartingFrontSave(world,[front],[{...row,troops:[1,0]}]).error);
 assert.ok(planDeploymentSave(scenario,world.units,[other]).error);
 assert.ok(planDeploymentSave(scenario,world.units,[unit,{...other,type:"air"}]).error);
 assert.ok(planDeploymentSave(scenario,world.units,[unit,{...other,ownerCode:"A"}]).error);
 assert.equal(planDeploymentSave(scenario,world.units,[unit,{...other,name:"East"}]).worldPatch.units[1].name,"East");
});

test("polity rename keeps assignments, aid, air losses and dated capability rules linked",()=>{
 const wing={owner:"A",arm:true,strength:80};
 const source={...world,warSettings:{era:2,capabilities:[{country:"A",year:2022,drones:8},{country:"",preset:"date"}]},
 militaryAid:[{id:"help",donor:"A",recipient:"B"},{id:"two",donor:"B",recipient:"A"}],
 airCampaign:{stocks:[{owner:"A",lost:2}],wings:[{...wing,id:"national-air|a|2"},{...wing,id:"delivered-air|a"},{...wing,id:"plane-1",arm:false}],priorities:[{owner:"A",priority:"auto"}]}};
 const renamed=renamePolityInWorld(source,"A","New A").world;
 assert.deepEqual(renamed.warSettings,{era:2,capabilities:[{country:"New A",year:2022,drones:8},{country:"",preset:"date"}]});
 assert.deepEqual(renamed.militaryAid,[{id:"help",donor:"New A",recipient:"B"},{id:"two",donor:"B",recipient:"New A"}]);
 assert.deepEqual(renamed.airCampaign.stocks,[{owner:"New A",lost:2}]);
 assert.deepEqual(renamed.airCampaign.wings.map(w=>w.id),["national-air|new a|2","delivered-air|new a","plane-1"]);
 assert.ok(renamed.airCampaign.wings.every(w=>w.owner==="New A"));
 assert.equal(renamed.airCampaign.priorities[0].owner,"New A");
 assert.equal(source.airCampaign.stocks[0].owner,"A");
});
