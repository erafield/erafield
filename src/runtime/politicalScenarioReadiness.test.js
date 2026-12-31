/*! erafield - scenario preparation, AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import {preparePoliticalScenario} from "./politicalScenarioReadiness.js";
import {politicalResponseProfileTargets} from "./politicalWorldGeneration.js";
import {normalizePoliticalActors} from "./politicalActors.js";
const party=(id,percent)=>({id,name:id,support:{percent}});
const date="1930-01-01";
function fixture() {
  return {other:{untouched:true},politicalActors:{byPolity:{A:{
    polityKey:"A",politicalSystem:{type:"parliamentary_republic",representation:"electoral"},
    parties:[party("g",40),party("o",30),{...party("engaged",15),politicalResponse:{issues:{custom:{position:80}}}},
      {...party("b",5),role:"banned"},party("none",0),{...party("rest",10),residual:true}],
    government:{rulingPartyIds:["g"]},
  }}}};
}

test("preparation only fills eligible gaps, survives normalization and stays available for actual stance enrichment",()=>{
  const raw=fixture(), before=structuredClone(raw);
  const {world,profiles,parties}=preparePoliticalScenario(raw,date);
  assert.deepEqual([profiles,parties],[1,2]);
  assert.deepEqual(before,raw);
  const out=world.politicalActors.byPolity.A;
  assert.deepEqual(out.parties.slice(2),before.politicalActors.byPolity.A.parties.slice(2));
  assert.equal(preparePoliticalScenario(world,date).world,world);
  const normalized=normalizePoliticalActors(JSON.parse(JSON.stringify(world.politicalActors))).byPolity.A;
  assert.deepEqual(normalized.parties[0].politicalResponse,{accountability:50});
  assert.ok(politicalResponseProfileTargets(normalized).some(x=>x.id==="g"));
  assert.equal(world.other,raw.other);
});

test("a missing, duplicate or unquantified governing party is not repaired by guesswork",()=>{
  for(const field of [{id:"o"},{id:""},{support:{}},{support:{percent:42,basis:"campaign-derived"}}]){
    const raw=fixture();
    Object.assign(raw.politicalActors.byPolity.A.parties[0],field);
    assert.equal(preparePoliticalScenario(raw,date).world,raw);
  }
});
