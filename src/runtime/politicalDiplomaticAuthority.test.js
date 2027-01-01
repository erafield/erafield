/*! erafield - public diplomatic powers and authority on the action date. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { emptyAuthority, seedOffices, officeKey } from "./politicalAuthority.js";
import { politicalDiplomaticAuthority as view, missingDiplomaticMandate } from "./politicalDiplomaticAuthority.js";

const key = "Union", day = "1733-01-05", next = "1733-01-06";
const worldWith = (powers, more = {}) => ({ politicalActors:{byPolity:{[key]:{polityKey:key,government:{
  headOfState:{id:"a",name:"Speaker"},officeDefinitions:{headOfState:{powers}}, ...more
}}}} });
function seed(world) {
  world.politicalAuthority = emptyAuthority();
  seedOffices(world.politicalAuthority, world, key, day);
  return world.politicalAuthority;
}
test("a missing profile or placeholder never creates a veto, a scenario speech-only office matters from opening",()=>{
  assert.equal(view({}, key, day),null);
  const sparse={politicalActors:{byPolity:{Union:{government:{}}}}};
  seed(sparse);
  assert.equal(view(sparse,key,day),null);
  const world = worldWith(["speech","orders","command"]);
  assert.equal(view(world,key,day).canCommit,false);
  assert.equal(world.politicalAuthority,undefined);
  assert.equal(view(worldWith(["bargain"]),key,day).canNegotiate,true);
  assert.equal(view(worldWith(["bargain"]),key,day).canCommit,false);
  assert.equal(missingDiplomaticMandate(worldWith(["diplomacy"]),[key],day),false);
  assert.equal(view(worldWith(["speech"],{headOfGovernment:{name:"Premier"}}),key,day).canCommit,true);
});
test("temporary and territorial powers, competing claims and vacancies are read at the action date",()=>{
  const world = worldWith(["speech","diplomacy"]), book = seed(world);
  const holder = book.tenures[0];
  const initial = view(world,key,day);
  assert.equal(initial.canCommit,true);
  book.people.a.absences=[{kind:"detention",from:next}];
  book.people.b={name:"Deputy",id:"b"};
  const interim={...holder,id:"term",from:next,until:"1733-01-08",personId:"b",capacity:"acting",powers:["speech"]};
  book.tenures.push(interim);
  assert.deepEqual(view(world,key,day),initial);
  assert.equal(view(world,key,next).canCommit,false);
  interim.powers=["diplomacy"];
  assert.equal(view(world,key,next).canCommit,true);
  interim.territory="Harbour";
  assert.equal(view(world,key,next).canCommit,false);
  delete interim.territory;
  for (const capacity of ["control","claimant","recognition"]) {
    interim.capacity=capacity;
    assert.equal(view(world,key,next).canCommit,false);
  }
  interim.capacity="acting";
  assert.equal(view(world,key,"1733-01-08").canCommit,false);
  holder.end=next;
  assert.equal(view(world,key,"1733-01-09").offices[0].status,"vacant");
  assert.equal(view(world,key,"1733-01-09").canCommit,false);
});
test("no party delegate, undisclosed successor or inactive foreign seat can grant a mandate",()=>{
  const world=worldWith(["speech"]);
  world.politicalActors.byPolity.Union.parties=[{id:"p",name:"Assembly",leader:{id:"c",name:"Delegate"}}];
  const book=seed(world);
  book.people.a.hidden=true;
  const roster=view(world,key,next);
  assert.equal(roster.canCommit,false);
  assert.doesNotMatch(JSON.stringify(roster),/Speaker|Delegate|party:|officeRules|obligations/);
  assert.equal(view(world,"Other",day),null);
});
test("a collective office acts at government level, two conflicting individual tenures do not",()=>{
  const world=worldWith(["diplomacy"]),book=seed(world);
  book.people.b={id:"b",name:"Second"};
  book.tenures.push({...book.tenures[0],id:"second",personId:"b"});
  assert.equal(view(world,key,day).canCommit,false);
  book.offices[officeKey(key,"headOfState")].collective=true;
  assert.equal(view(world,key,day).canCommit,true);
  assert.equal(view(world,key,day).offices[0].collective,true);
});
