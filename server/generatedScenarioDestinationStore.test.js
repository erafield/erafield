import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createFreshScenarioFromGeneratedMap} from "../src/Editor/generatedScenarioDestination.js";
import {assertGeneratedWorldScenarioSaveAllowed} from "../src/Editor/scenarioWorldReplacement.js";
test("generated-map destination is empty, source untouched, normal scenario still authored", async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"oh-generated-destination-"));
  process.env.OH_DATA_DIR=dir;
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const store=await import("./libraryStore.js");
  const source=store.getScenarioDetails("default");
  assert.throws(()=>assertGeneratedWorldScenarioSaveAllowed(source.data.world,true),/established independent canon/);
  const oldLibrary=store.getLibraryCatalog();
  for(const payload of [{freshGeneratedWorld:true,setActive:true},{freshGeneratedWorld:true,setActive:false,seedScenarioId:"default"},{freshGeneratedWorld:"true",setActive:false}]) assert.throws(()=>store.createScenario({name:"Refused",...payload}),/unseeded and unselected/);
  assert.deepEqual(store.getLibraryCatalog(),oldLibrary);
  const seed={generatedWorldReplacement:true,regions:{type:"FeatureCollection",features:[{type:"Feature",id:"r1",geometry:{type:"Polygon",coordinates:[[[0,0],[1,0],[1,1],[0,0]]]},properties:{id:"r1",owner:"A"}}]},world:{polityOverrides:{A:{name:"A"}},regionOwnershipOverrides:{r1:"A"}}};
  const steps=[];
  const result=await createFreshScenarioFromGeneratedMap({seed,name:"Generated QA",createScenario:store.createScenario,
    saveMap:async(id,offered)=>{
      const fresh=store.getScenarioDetails(id);
      assert.deepEqual(fresh.data.world,{ownerSchema:4,customRegions:true,customCities:true,ownerCodes:[],polityOverrides:{},regionOwnershipOverrides:{}});
      assert.deepEqual(fresh.data.events,[]);
      assert.deepEqual(fresh.data.game,{});
      assert.equal(fresh.assetStatus.stats,false);
      assert.doesNotThrow(()=>assertGeneratedWorldScenarioSaveAllowed(fresh.data.world,offered.generatedWorldReplacement));
      steps.push("guard");
      return store.updateScenario(id,{world:{...fresh.data.world,...offered.world,ownerCodes:["A"]},game:{country:"A",startDate:"2026-01-01",gameDate:"2026-01-01",round:1}});
    },settleSource:async()=>steps.push("settle"),openScenarioEditor:async()=>steps.push("open")});
  assert.deepEqual(steps,["guard","settle","open"]);
  assert.deepEqual(store.getScenarioDetails(result.scenarioId).data.world.polityOverrides,{A:{name:"A"}});
  assert.deepEqual(store.getScenarioDetails("default").data,source.data);
  const ordinary=store.createScenario({name:"Ordinary QA",setActive:false});
  assert.deepEqual(ordinary.data.world,source.data.world);
});
