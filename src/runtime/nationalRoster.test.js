/*! erafield | Standing force conservation. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { seedRosters, normalizeRosters, availableSlots, slotId, callUp } from "./nationalRoster.js";
import { frontWorldReaders } from "../Game/AI/frontTurn.js";
import { withFrontUnits } from "../Game/AI/frontApply.js";
import { warSettingsOf } from "./warSettings.js";
import { compactWarSettings } from "../Game/GameUI/scenarioWarSettings.js";
import { normalizeWorldState } from "./gameState.js";
import { availableReserveMen, runFronts } from "./fronts/engine.js";
import { enlarge, frontInput, syntheticMap } from "./fronts/syntheticMap.js";
import { activateStanding } from "./foreignForces.js";

const date="2024-03-01";
const country=(readiness=70,land=60,population=25000000)=>({population,military:{land,spending:60,readiness}});
const world=(overrides={})=>({rosterPending:true,units:[],polityOverrides:{Aland:country()},...overrides});
const seed=w=>seedRosters(w,date,frontWorldReaders(w),warSettingsOf(w),()=>10000);
const reload=w=>normalizeWorldState(JSON.parse(JSON.stringify(w)));
const scenario=(count,automatic=true)=>compactWarSettings({standingForces:{automatic,overrides:[{country:"Aland",count}]}});
test("Only a new scenario seeds once, preserving the original, authored units, explicit zero and active wars",()=>{
  const legacy=world({rosterPending:undefined});
  assert.equal(seed(legacy),legacy);
  const original=world({units:[{ownerCode:"Aland",type:"infantry"}],polityOverrides:{Aland:country(),B:country(),C:country(),D:country(99,0),E:country(80,60,0)},
    wars:[{sideA:["B"],sideB:["C"],status:"active"}]});
  const result=seed(original);
  assert.equal(result.nationalRosters.length,1);
  assert.equal(result.nationalRosters[0].count,9);
  assert.equal(seed(result),result);
  assert.equal(original.nationalRosters,undefined);
  assert.deepEqual(seed(world({warSettings:scenario(0)})).nationalRosters,[]);
  assert.equal(seed(world({warSettings:scenario(3,false)})).nationalRosters[0].count,3);
  assert.deepEqual(seed(world({warSettings:{standingForces:{automatic:false}}})).nationalRosters,[]);
  assert.deepEqual(seed(world({rosterPending:true,nationalRosters:[]})).nationalRosters,[]);
});
test("Readiness changes timing, technology does not inflate headcount, small countries field a smaller unit",()=>{
  const a=seed(world({polityOverrides:{Aland:country(0),B:country(100),C:country(50,22,1845000),D:country(40,20,900)}}));
  const [unready,ready,small]=a.nationalRosters;
  assert.equal(a.nationalRosters.length,3);
  assert.equal(unready.count,ready.count);
  assert.equal(availableSlots(unready,date),0);
  assert.equal(availableSlots(ready,date),10);
  assert.equal(availableSlots(unready,unready.readyOn),10);
  assert.equal(small.count,1);
  assert.ok(small.personnel>500 && small.personnel<3000);
  assert.deepEqual(normalizeRosters([{...ready,used:-1},{...ready,used:11},ready,ready]),[ready]);
});
test("Release onto controlled land is idempotent on reload and keeps one manpower debit after call-up",()=>{
  const start=seed(world()),row=start.nationalRosters[0];
  const chart={landingMap:{locate:()=>"a",holderOf:()=>"Aland",cities:[{lng:21,lat:50}]}};
  const activate=w=>activateStanding(w,{country:"Aland",gameDate:date},chart,slotId(row));
  const left=w=>availableReserveMen({...w,fromDate:date,peopleOf:()=>25000000,menEach:10000},"Aland");
  const next=reload(activate(start));
  assert.equal(next.units.length,1);
  assert.equal(left(start),left(next));
  assert.equal(left({...start,nationalRosters:[]})-left(start),100000);
  assert.throws(()=>activate(next),/changed/);
  assert.equal(callUp({...next,units:[]},"Aland",date,slotId(row),20,50),null);
  assert.equal(next.nationalRosters[0].used,1);
  assert.equal(seed(next),next);
});
test("A standing division entering combat is named once, survives reload and cannot be reissued on a second front",()=>{
  const map=syntheticMap({layout:enlarge(["AAABBB","AAABBB","AAABBB","AAABBB","~~~~~~"],2),
    legend:{A:"Aland",B:"Borduria","~":null},west:20,north:52,step:.25});
  const input=seed(world({polityOverrides:{Aland:country(100)},warSettings:scenario(2)}));
  const fight=(w,fromDate)=>runFronts(frontInput(map,{days:1,fromDate,battlefields:w.battlefields??[],units:w.units,
    nationalRosters:w.nationalRosters,peopleOf:()=>25000000,menEach:10000}));
  const first=fight(input,date);
  const issued=first.unitChanges.filter(c=>c.standing);
  assert.equal(issued.length,2);
  assert.equal(new Set(issued.map(c=>c.unitId)).size,2);
  const saved=reload(withFrontUnits({...input,battlefields:first.battlefields},first));
  assert.equal(saved.nationalRosters[0].used,2);
  assert.equal(saved.units.length,2);
  assert.ok(saved.units.every(u=>saved.battlefields.some(b=>b.name===u.committedTo && b.named.some(n=>n.unitId===u.id))));
  const second=fight(saved,"2024-03-02");
  assert.ok(!second.unitChanges.some(c=>c.standing));
  assert.equal(second.battlefields.flatMap(b=>b.named).length,2);
  assert.equal(fight({...saved,battlefields:[],units:[]},"2024-03-03").unitChanges.filter(c=>c.standing).length,0);
});

test("Two concurrent wars draw the same country's ready formations only once",()=>{
  const map=syntheticMap({layout:enlarge(["BBAACC","BBAACC","BBAACC","BBAACC","~~~~~~"],2),
    legend:{A:"Aland",B:"Borduria",C:"Cyrenia","~":null},west:20,north:52,step:.25});
  const input=seed(world({polityOverrides:{Aland:country(100)},warSettings:scenario(3)}));
  const result=runFronts(frontInput(map,{days:1,fromDate:date,units:[],nationalRosters:input.nationalRosters,
    wars:["Borduria","Cyrenia"].map((enemy,i)=>({id:"war-"+i,title:"War "+i,status:"active",sideA:["Aland"],sideB:[enemy]})),
    peopleOf:()=>25000000,menEach:10000}));
  assert.equal(result.battlefields.length,2);
  const names=result.battlefields.flatMap(b=>b.named.map(n=>n.unitId));
  assert.equal(names.length,3);
  assert.equal(new Set(names).size,3);
  const updated=withFrontUnits({...input,battlefields:result.battlefields},result);
  assert.equal(updated.units.length,3);
  assert.equal(updated.nationalRosters[0].used,3);
});
