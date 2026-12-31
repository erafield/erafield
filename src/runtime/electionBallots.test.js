/*! erafield - authored candidate strengths and unopposed ballots. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { candidateModel } from "./electionBallots.js";
import { electionSettingError, nationalElectionWindows } from "./electionSettings.js";

const date = "2030-04-04";
const people = () => [{id:"a",name:"Ana Vale",weight:40},{id:"b",name:"Bea Reed",weight:60}];
const ballot = () => {
  const government = {nextElection:date,nextElectionKind:"head-of-state",electionRules:{system:"runoff"}};
  const [row] = nationalElectionWindows(government);
  const settings = {electionId:row.id,mode:"dynamic",nominees:people(),runoffDate:"2030-04-20"};
  return {actor:{government,parties:[]},row,settings};
};

test("Candidate approval starts from the authored reading and belongs only to the visible incumbent in that office", () => {
  const {row,settings} = ballot();
  settings.openingApproval = 0;
  const holder = {id:"a",name:"Ana Vale"};
  const model = patch => candidateModel(settings,row,{headOfState:holder,approval:20,...patch}).weighted.map(x=>x.weight);
  assert.deepEqual(model({}),[44,60]);
  assert.deepEqual(model({approval:0}),[40,60]);
  assert.deepEqual(model({headOfState:null,headOfGovernment:holder}),[40,60]);
  assert.deepEqual(model({status:"caretaker"}),[40,60]);
  for (const extra of [{private:true},{stale:true},{date:"2030-04-05"}]) {
    assert.deepEqual(model({headOfState:{...holder,...extra}}),[40,60]);
  }
  assert.deepEqual(settings.nominees,people());
});

test("A weighted ballot rejects ambiguous names, mixed sponsorship, invalid strengths and early runoffs", () => {
  const {actor,row,settings} = ballot();
  const check = patch => electionSettingError(actor,row,{...settings,...patch});
  const [a,b] = people();
  assert.equal(check({}),"");
  assert.equal(check({nominees:[a,{...b,weight:0}]}),"");
  for (const patch of [{mode:"simulated"},{runoffDate:date},{openingApproval:101},
    {nominees:[a,{...b,name:a.name}]},{nominees:[a,{...b,id:a.id}]},{nominees:[a,{...b,partyId:"p"}]},
    {nominees:[a,{...b,weight:-1}]},{nominees:[a,{...b,weight:Infinity}]},
    {nominees:[{...a,weight:0},{...b,weight:0}]}]) assert.ok(check(patch));
});

test("Unopposed renewal requires the entire unallocated chamber and cannot override other rules", () => {
  const government = {nextElection:date,nextElectionKind:"legislative",legislatureSeats:9};
  const [row] = nationalElectionWindows(government);
  const settings = {electionId:row.id,mode:"dynamic",unopposedSeats:9};
  const check = (g={},patch={},parties=[]) => electionSettingError({government:{...government,...g},parties},row,{...settings,...patch});
  assert.equal(check(),"");
  assert.ok(check({legislatureVacancies:1}));
  assert.ok(check({legislatureIndependentSeats:1}));
  assert.ok(check({},{unopposedSeats:8}));
  assert.ok(check({},{mode:"simulated"}));
  assert.ok(check({},{openingApproval:0}));
  assert.ok(check({},{},[{id:"p",seats:0}]));
});
