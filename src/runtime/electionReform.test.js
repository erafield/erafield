/*! erafield (contest-scoped chamber reform) - AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { contestedChamber, electionChamberSize } from "./electionReform.js";

const row = {scope:"national",kind:"legislative",id:"election:legislative:2030-10-04..2030-10-04",
  earliestDate:"2030-10-04",latestDate:"2030-10-04",polityKey:"A"};
const actor = {polityKey:"A",government:{legislatureSeats:150,legislatureVacancies:2,legislatureIndependentSeats:3,
  electionSettings:[{electionId:row.id,mode:"simulated",legislatureSeats:100}]}};

test("A scheduled chamber capacity is scoped to the exact legislative ballot without changing incumbent seats", () => {
  assert.deepEqual(contestedChamber(actor,row),{seats:95,fields:{
    legislatureSeats:100,legislatureVacancies:2,legislatureIndependentSeats:3,
  }});
  for (const other of [{id:row.id+"-replacement"},{scope:"regional"},{kind:"head-of-state"}]) {
    assert.equal(electionChamberSize(actor,{...row,...other}),150);
  }
  assert.equal(actor.government.legislatureSeats,150);
});

test("Invalid extras cannot be projected as free seats", () => {
  for (const value of [-1,0.5,null,150]) {
    const changed = {government:{...actor.government,legislatureIndependentSeats:value}};
    assert.ok(contestedChamber(changed,row).reason);
  }
});
