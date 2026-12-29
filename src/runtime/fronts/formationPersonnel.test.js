/*! erafield | Campaign service records, ground adoption and staffing. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { personnelOfFormation, readyForLandDuty } from "./formationPersonnel.js";
import { absorbHomeFormations, availableReserveMen, runFronts } from "./engine.js";
import { frontInput, syntheticMap } from "./syntheticMap.js";
import { frontPersonnel } from "./casualties.js";
import { battlefieldForViewer } from "./view.js";
import { decodeTroops } from "./codec.js";
import { beginReplacements, deliverReplacements, replacementsOf } from "./replacement.js";
import { manpowerReport } from "./manpower.js";
import { battlefieldOn } from "./testKit.js";
import { frontEngagements } from "./frontEngagement.js";

const sheet = syntheticMap({ layout:Array(6).fill("AAAABBBB"),legend:{A:"Aland",B:"Borduria"},
  west:20,north:53,step:1,stepLat:.5,cities:[{name:"Port",lng:23.6,lat:51.4,population:600000}],key:"paid" });
const setup = extra=>frontInput(sheet,{days:0,players:["Aland"],peopleOf:()=>1000000,menEach:10000,
  mechanics:{marching:true},landSeed:"paid",...extra});
const unit = (id,extra={})=>({id,ownerCode:"Aland",name:id,lng:23.8,lat:51.5,type:"infantry",strength:100,status:"idle",...extra});
const recruit={kind:"recruit",personnel:250,readyOn:"2024-03-08"};
const authored = [{name:"A front",war:true,sides:[["Aland"],["Borduria"]],troops:[2,2]}];

test("old scenario text has narrow, source-aware parsing and explicit numbers have priority",()=>{
  const text = "Combined arms: 5,249 servicemen [NATO led]";
  for (const source of ["admin","scenario"]) {
    assert.equal(personnelOfFormation({source,composition:text}),5249);
    assert.equal(personnelOfFormation({source,composition:text,personnel:2000}),2000);
    for(const composition of ["4000 guns","10+30 personnel","Combined arms: 1000001 servicemen","Stand down 100 troops"]) {
      assert.equal(personnelOfFormation({source,composition}),undefined);
    }
  }
  assert.equal(personnelOfFormation({source:"ai",composition:text,personnel:800}),undefined);
  assert.equal(personnelOfFormation({source:"ai",composition:text,personnel:800,frontService:recruit}),250);
  assert.equal(readyForLandDuty({source:"ai",frontService:{kind:"recruit"}},"2024-03-08"),false);
  assert.equal(readyForLandDuty({source:"ai",frontService:{...recruit,readyOn:"bad"}},"2024-03-08"),false);
});

test("only funded AI troops can join a command, on their actual training date",()=>{
  const units = [unit("paid",{source:"ai",frontService:recruit}),unit("free",{source:"ai"}),
    unit("in transit",{source:"ai",frontService:{kind:"home"},status:"moving"}),
    unit("held",{source:"scenario",frontService:{kind:"home"}})];
  const pendingUnitOrders = [{unitId:"held"}];
  const base = {units,pendingUnitOrders};
  const home = fromDate=>absorbHomeFormations(setup({...base,wars:[],fromDate}),"Aland");
  assert.deepEqual(home("2024-03-07").unitChanges,[]);
  assert.deepEqual(home("2024-03-08").unitChanges.map(row=>row.unitId),["paid"]);
  const moments=[{type:"reinforce",day:1,owner:"Aland",lng:23.8,lat:51.5,unitId:"paid",strength:100}];
  const before=runFronts(setup({...base,days:6,moments}));
  assert.deepEqual(before.unitChanges,[]);
  const long=runFronts(setup({...base,days:7,moments}));
  const lastDay=runFronts(setup({...base,days:1,fromDate:"2024-03-07",battlefields:before.battlefields}));
  for (const result of [long,lastDay]) {
    const field=result.battlefields.find(b=>b.status==="active");
    assert.deepEqual(field.named.map(row=>row.unitId),["paid"]);
    assert.equal(field.named[0].personnel,250);
    assert.equal(result.unitChanges.filter(row=>row.unitId==="paid").length,1);
  }
});

test("foreign deployments only support a belligerent on friendly ground and nearby",()=>{
  const posted = (id,ownerCode,lng)=>unit(id,{ownerCode,lng,source:"scenario",frontService:{kind:"expedition",personnel:300}});
  const units=[posted("ally","Coland",23.8),posted("hostile","Coland",24.2),posted("distant","Coland",18.1),
    unit("fixed",{ownerCode:"Coland",lng:23.8,type:"garrison",frontService:{kind:"garrison",personnel:300}}),
    posted("neutral","Neutral",23.8),unit("unregistered",{source:"scenario",lng:24.2}),
    unit("duplicate",{source:"scenario"}),unit("duplicate",{source:"scenario"})];
  const wars=[{...frontInput(sheet).wars[0],sideA:["Aland","Coland"]}];
  const result=runFronts(setup({units,wars}));
  assert.deepEqual(result.unitChanges.map(c=>c.unitId),["ally"]);
});

test("headcount follows the ID through home, transfer, save and reload and consumes one reserve allocation",()=>{
  const units = [unit("security",{source:"scenario",composition:"Combined arms: 250 servicemen",frontService:{kind:"home"}})];
  const home=absorbHomeFormations(setup({units,wars:[]}),"Aland");
  const ready=[{...units[0],committedTo:home.battlefields[0].name}];
  assert.equal(availableReserveMen(setup({units:ready,battlefields:home.battlefields}),"Aland"),119750);
  const deployed=runFronts(setup({units:ready,battlefields:home.battlefields,authored}));
  const first=deployed.battlefields.find(b=>b.status==="active");
  assert.equal(first.named[0].personnel,250);
  assert.equal(battlefieldForViewer(first,"Aland").named[0].personnel,250);
  assert.equal(battlefieldForViewer(first,"Borduria").named[0].personnel,undefined);
  assert.equal(battlefieldForViewer(first,"Other").named[0].personnel,undefined);
  assert.equal(decodeTroops(first.troops[0]).length,2);
  assert.equal(frontPersonnel(first)[0].current,10250);
  const battlefields=JSON.parse(JSON.stringify(deployed.battlefields));
  const committed=[{...ready[0],committedTo:first.name}];
  assert.equal(availableReserveMen(setup({units:committed,battlefields}),"Aland"),109750);
  const reloaded=runFronts(setup({units:committed,battlefields})).battlefields.find(b=>b.status==="active");
  assert.equal(reloaded.named[0].personnel,250);
  assert.equal(frontPersonnel(reloaded)[0].current,10250);
});

test("casualties and engagement reports count the actual complement even without a backing unit",()=>{
  const map=syntheticMap({layout:["AABB","AABB"],legend:{A:"Aland",B:"Borduria"},west:10,north:50});
  const troops=[[{lng:11.92,lat:49,named:true}],[{lng:12.08,lat:49}]];
  const orders=["advance","hold"].map((order,s)=>({s,sector:"all",order,since:"2024-02-25"}));
  const record=battlefieldOn(map,{troops,orders,pool:[0,0],named:[{unitId:"guard",s:0,i:0,name:"Guard",personnel:250}]});
  record.openedDate="2024-03-01";
  const field=runFronts(frontInput(map,{battlefields:[record],landSeed:6,days:1,steering:{even:true,wander:0}})).battlefields[0];
  const totals=frontPersonnel(field)[0];
  assert.equal(totals.committed,250);
  assert.ok(totals.casualties>0 && totals.casualties<=250);
  assert.equal(frontEngagements(field,"Aland")[0].attacker.casualties,totals.casualties);
});

for (const sustainedCombat of [false,true]) test("replacements debit people once on a 250-person posting, sustained "+sustainedCombat,()=>{
  const run={input:{peopleOf:()=>1000000},day:0,menEach:10000,manpowerShare:1,battles:[],manpower:new Map()};
  const troop={owner:0,personnel:250,counterWeight:.025,strength:60};
  const field={sides:[["Aland"],["Borduria"]],named:[{i:0,s:0,unitId:'unit'}],troops:[[troop],[]],pool:[1,0],mendedBy:[[],[]],sustainedCombat};
  run.battles.push(field);
  for(;run.day<(sustainedCombat?10:1);run.day++) {
    beginReplacements(field,run);
    deliverReplacements(field,0,troop,40);
  }
  assert.equal(troop.strength,100);
  assert.equal(replacementsOf(field)[0].delivered,100);
  assert.equal(manpowerReport(run)[0].drawn,100);
  assert.equal(field.pool[0],0);
});
