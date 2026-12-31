/*! erafield (monthly party response provenance) - AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import {normalizePoliticalActors, normalizePoliticalParty} from "./politicalActors.js";
import {applyPoliticalActorOperation} from "./politicalActorOps.js";

const start = "2030-01-01", tick = "2030-02-01", later = "2030-03-01";
const basis = "generated-estimate";
const initial = {percent:45,basis};
function fixture(support=initial) {
  return {politicalActors:normalizePoliticalActors({byPolity:{A:{
    polityKey:"A",government:{legislatureSeats:100},
    generationProvenance:{byPath:{government:{source:"generated",scenarioDate:start}}},
    parties:[{id:"a",name:"One",seats:55,support},{id:"b",name:"Two",seats:45}],
  }}})};
}
const party = (world,id="a") => world.politicalActors.byPolity.A.parties.find(p=>p.id===id);
const apply = (world,operation,options) => {
  const x = applyPoliticalActorOperation(world,{polityKey:"A",...operation},options);
  assert.ok(x.applied,x.error);
};
const update = (world,date) => apply(world,{op:"set-party-support",partyId:"a",percent:44},
  {responseDate:date});

test("monthly updates retain a generated baseline through edits, saves and reloads, polling clears it",()=>{
  const world = fixture();
  update(world,tick);
  assert.deepEqual(party(world).support,{percent:44,basis,date:tick,openingPercent:45});
  apply(world,{op:"update-party",partyId:"a",patch:{name:"New name"}});
  const saved = {politicalActors:normalizePoliticalActors(JSON.parse(JSON.stringify(world.politicalActors)))};
  update(saved,later);
  assert.deepEqual(party(saved).support,{percent:44,basis,date:later,openingPercent:45});
  apply(saved,{op:"set-party-support",partyId:"a",percent:62,openingPercent:99,responseDate:later});
  assert.deepEqual(party(saved).support,{percent:62,basis:"campaign-derived"});
});

test("earlier saves and restricted or authored readings cannot supply invented baseline data",()=>{
  for (const support of [{...initial,date:tick},{...initial,date:"2031-02-01",openingPercent:88},
    {...initial,private:true},{percent:45,basis:"authored",openingPercent:20,date:start}]) {
    const world = fixture(support);
    update(world,later);
    assert.equal(party(world).support.openingPercent,undefined);
  }
  const world = fixture();
  world.politicalActors.byPolity.A.generationProvenance.byPath.government.hidden = true;
  update(world,tick);
  assert.equal(party(world).support.openingPercent,undefined);
  for (const openingPercent of [-1,101,"99",NaN]) {
    const p = normalizePoliticalParty({id:"a",name:"One",support:{...initial,date:tick,openingPercent}});
    assert.equal(p.support.openingPercent,undefined);
  }
});

test("event patches, new parties and transfers cannot supply an opening estimate",()=>{
  const world = fixture();
  update(world,tick);
  const fake = {percent:44,basis,date:tick,openingPercent:99};
  apply(world,{op:"update-party",partyId:"a",patch:{support:fake}});
  assert.equal(party(world).support.openingPercent,45);
  apply(world,{op:"update-party",partyId:"a",patch:{support:{...fake,percent:37}}});
  apply(world,{op:"create-party",party:{id:"c",name:"Three",support:fake,seats:0}});
  apply(world,{op:"transfer-party-seats",newParties:[{id:"d",name:"Four",support:fake}],
    transfers:[{fromPartyId:"b",toPartyId:"d",seats:1}]});
  for (const id of ["a","c","d"]) {
    assert.equal(party(world,id).support.openingPercent,undefined);
    assert.equal(party(world,id).support.basis,"campaign-derived");
  }
});
