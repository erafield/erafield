/*! erafield - political control across optional election assessments. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { sameElectionControl } from "./electionContinuity.js";

const chamber = (...counts) => ({
  kind:"legislative", status:"confirmed", legislatureSeats:counts.reduce((a,b)=>a+b,0),
  results:counts.map((seats,i)=>({partyId:"p"+i,seats})),
});

test("An interpretation may change seat estimates but cannot move the lead, representation or a voting threshold", () => {
  const initial = chamber(48,30,20,2);
  const revised = chamber(49,31,19,1);
  revised.results.reverse();
  assert.ok(sameElectionControl(initial,revised,{}));
  for (const other of [chamber(50,29,19,2),chamber(51,29,18,2),chamber(48,31,21,0),
    chamber(33,45,20,2),chamber(39,39,20,2),chamber(49,30,20,2)]) {
    assert.equal(sameElectionControl(initial,other,{}),false);
  }
  assert.equal(sameElectionControl(chamber(132,67),chamber(133,66),{}),false);
  assert.equal(sameElectionControl(chamber(66,33),chamber(65,34),{}),false);
});

test("The governing bloc has a separate threshold even when every party stays in the same band", () => {
  const g = {rulingPartyIds:["p1"],coalitionPartyIds:["p1","p2"]};
  const split = chamber(42,30,20,8);
  const majority = chamber(42,30,21,7);
  assert.ok(sameElectionControl(split,majority,{}));
  assert.equal(sameElectionControl(split,majority,g),false);
  assert.equal(sameElectionControl(chamber(40,25,24,11),majority,g),false);
  assert.equal(sameElectionControl(chamber(31,35,31,3),chamber(30,35,32,3),g),false);
});

test("A recount cannot replace an executive winner, change runoff membership or advance a partial return", () => {
  const open = {kind:"head-of-state",status:"partial",finalists:["b","a"]};
  const result = {kind:open.kind,status:"confirmed",winnerId:"a"};
  assert.ok(sameElectionControl(open,{...open,finalists:["a","b"]},{}));
  assert.equal(sameElectionControl(open,{...open,finalists:["a","c"]},{}),false);
  assert.equal(sameElectionControl(open,result,{}),false);
  assert.equal(sameElectionControl(result,{...result,winnerId:"b"},{}),false);
  assert.equal(sameElectionControl(result,{...result,kind:"head-of-government"},{}),false);
});
