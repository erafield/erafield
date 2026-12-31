/*! erafield - accountability and cadence checks, AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import {advancePoliticalResponseForActor} from "./politicalResponse.js";
import {advancePoliticalBackgroundSimulation} from "./politicalBackground.js";
import {advancePoliticalBackgroundKernel} from "./politicalBackgroundKernel.js";
import {addGameDays} from "./gameDates.js";
import {normalizePoliticalActors} from "./politicalActors.js";

const start="1900-01-01";
const party=(id,percent)=>({id,name:"Party "+id,support:{percent,basis:"generated-estimate"}});
function fixture() {
  return {polityKey:"A",politicalSystem:{type:"parliamentary_republic",representation:"electoral"},
    parties:[party("g",50),party("o",25),party("q",15)],
    government:{rulingPartyIds:["g"],status:"active"},
    politicalPressures:{updatedAt:start,issues:{economic_stress:{strain:100}}}};
}
const changes=actor=>advancePoliticalResponseForActor(actor,{updatedAt:start}).changes;
const values=actor=>Object.fromEntries(changes(actor).map(c=>[c.id,c.delta]));

test("one electorate budget, stable remainders, no issue duplication or independent voter invention",()=>{
  const a=fixture();
  const base=values(a);
  assert.equal(base.g,-0.6);
  assert.equal(Math.round((base.o+base.q)*10),6);
  a.politicalPressures.issues.cost_of_living={strain:90};
  a.parties.reverse();
  assert.deepEqual(values(a),base);
  a.government.coalitionPartyIds=["q"];
  const coalition=values(a);
  assert.ok(coalition.q<0 && coalition.o>0);
  assert.ok(coalition.o<=0.6);
  a.politicalPressures.issues={economic_stress:{lean:-80,salience:80}};
  assert.ok(values(a).g>0);
  a.politicalPressures.issues={immigration:{lean:80,salience:80,strain:100}};
  assert.deepEqual(values(a),{});
});

test("do not manufacture competitors, override measured support, or qualify a hidden or unconfirmed government",()=>{
  for (const edit of [
    a=>{a.government.status="caretaker";},a=>{a.government.rulingPartyIds=[];},
    a=>{a.government.rulingPartyIds=["g","unknown"];},a=>{a.parties[0].support.basis="campaign-derived";},
    a=>{a.parties[0].support.date="1901-01-01";},a=>{a.parties[0].support.percent=0;},
    a=>{a.parties[0].private=true;},a=>{a.parties[0].politicalResponse={accountability:0};},
    a=>{a.parties[0].politicalResponse={issues:{economic_stress:{sensitivity:0}}};},
    a=>{a.parties[1].role="banned";a.parties[2].residual=true;},
    a=>{a.politicalSystem.representation="party_state";},
  ]) {
    const a=fixture();edit(a);
    assert.deepEqual(values(a),{},String(edit));
  }
});

const world=()=>{
  const a=fixture();
  delete a.politicalPressures;
  a.government.approval=50;
  return {politicalActors:normalizePoliticalActors({byPolity:{A:a}}),
    countryStats:{A:{economy:{inflation:24,unemployment:20,gdpGrowth:-7}}}};
};
const step=async(w,previousWorld,offset,n)=>{
  const result=await advancePoliticalBackgroundSimulation({world:w,previousWorld,round:offset+1,
    fromDate:addGameDays(start,offset),toDate:addGameDays(start,offset+n),backgroundAdvance:advancePoliticalBackgroundKernel});
  assert.equal(result.skipped,false,result.reason);
  return JSON.parse(JSON.stringify(result.world));
};

test("a closing shock is not backdated across a year and cabinet changes cannot inherit earlier ticks",async()=>{
  const pre=world();
  pre.countryStats.A.economy={inflation:2,unemployment:3,gdpGrowth:2};
  const shock=(await step(world(),pre,0,366)).politicalActors.byPolity.A;
  assert.ok(shock.government.approval>=48.5 && shock.government.approval<50);
  assert.ok(shock.parties[0].support.percent>=49.4);
  const post=world();
  post.politicalActors.byPolity.A.government.rulingPartyIds=["q"];
  const changed=(await step(post,pre,0,366)).politicalActors.byPolity.A;
  assert.deepEqual(changed.parties.map(p=>p.support.percent),[50,25,15]);
  assert.equal(changed.government.approval,50);
});

test("sustained strain gives the same approval, support and month remainder across save boundaries",async()=>{
  let expected;
  for (const size of [366,93,31,7,1]) {
    let w=world();
    for(let i=0;i<366;i+=size) w=await step(w,w,i,Math.min(size,366-i));
    const a=w.politicalActors.byPolity.A;
    assert.ok(a.parties[0].support.percent<48);
    assert.ok(a.government.approval<40);
    const values=[a.government.approval,...a.parties.map(p=>p.support.percent),w.politicalSimulation.responseRemainderMonths];
    expected ??= values;
    assert.deepEqual(values,expected);
  }
});
