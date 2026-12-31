/*! erafield - optional national election settings and legacy round trips. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { simulateElection } from "../../runtime/nativeElectionSimulation.js";
import { planPoliticalElections } from "../../runtime/politicalElectionCalendar.js";
import { nationalElectionWindows, electionSettingsFor } from "../../runtime/electionSettings.js";
import { applyPoliticalEditorStateToWorld, electionEditorActor,
  politicalEditorStateFromWorld } from "./countryEditorPolitical.js";

const key = "Realm", date = "1923-01-05";
function setup(kind) {
  const world = normalizeWorldState({
    customRegions:true, ownerCodes:[key], polityOverrides:{Realm:{name:key,status:"active"}},
    politicalActors:{byPolity:{Realm:{
      polityKey:key,politicalSystem:{type:"presidential_republic",representation:"electoral"},
      parties:[{id:"a",name:"One",leader:{id:"ana",name:"Ana"},support:{percent:42},seats:8},
        {id:"b",name:"Two",leader:"Bea",support:{percent:58},seats:2}],
      government:{approval:51,rulingPartyIds:["a"],legislatureSeats:10,nextElection:{status:"scheduled",kind,earliestDate:date,latestDate:date}},
    }}},
  });
  const draft = politicalEditorStateFromWorld(world,key);
  const actor = electionEditorActor(draft);
  const [row] = nationalElectionWindows(actor.government);
  const settings = {electionId:row.id,mode:"dynamic"};
  draft.electionSettings = [settings];
  return {world,draft,settings};
}

test("a previous scenario keeps its stored data without exposing an outcome in the editor or the simulation",()=>{
  const {world,settings} = setup("legislative");
  const reference = {source:"Previous scenario",heldDate:date,results:[{partyId:"a",seats:12},{partyId:"b",seats:0}]};
  world.politicalActors.byPolity.Realm.government.electionSettings = [{...settings,mode:"historical",legislatureSeats:12,reference}];
  const loaded = normalizeWorldState(JSON.parse(JSON.stringify(world)));
  const edit = politicalEditorStateFromWorld(loaded,key);
  assert.deepEqual(edit.electionSettings,[{...settings,legislatureSeats:12}]);
  assert.doesNotMatch(JSON.stringify(edit),/Previous scenario/);
  edit.parties[0].leader="New leader";
  const saved = applyPoliticalEditorStateToWorld(loaded,key,edit);
  assert.deepEqual(saved.government.electionSettings[0].reference,reference);
  edit.electionSettings[0].mode="simulated";
  const updated = applyPoliticalEditorStateToWorld(loaded,key,edit);
  assert.deepEqual(updated.government.electionSettings[0].reference,reference);
  const [row] = nationalElectionWindows(updated.government);
  assert.deepEqual(electionSettingsFor(updated,row),edit.electionSettings[0]);
  edit.electionSettings=[];
  const reset = applyPoliticalEditorStateToWorld(loaded,key,edit);
  assert.deepEqual(reset.government.electionSettings[0].reference,reference);
  assert.deepEqual(politicalEditorStateFromWorld(loaded,key).electionSettings,[]);
  assert.deepEqual(electionSettingsFor(reset,row),settings);
});

test("the editor cannot write a result through the retired fields",()=>{
  const {world,draft,settings} = setup("head-of-state");
  const original = structuredClone(world);
  for (const patch of [{mode:"historical"},{reference:{winnerId:"ana"}},{winnerId:"ana"}]) {
    assert.throws(()=>applyPoliticalEditorStateToWorld(world,key,{...draft,electionSettings:[{...settings,...patch}]}));
    assert.deepEqual(world,original);
  }
});

test("incoming seat reform and a named secondary election reopen separately from the current legislature",()=>{
  const {world,draft,settings} = setup("legislative");
  settings.legislatureSeats = 12;
  draft.electionCalendar = [{kind:"legislative",contestId:"Senate",earliestDate:date,latestDate:date}];
  const windows = nationalElectionWindows(electionEditorActor(draft).government);
  draft.electionSettings.push({mode:"simulated",electionId:windows[1].id});
  const saved = applyPoliticalEditorStateToWorld(world,key,draft);
  assert.equal(saved.government.legislatureSeats,10);
  assert.deepEqual(saved.parties.map(p=>p.seats),[8,2]);
  const edit = politicalEditorStateFromWorld(normalizeWorldState(JSON.parse(JSON.stringify(world))),key);
  assert.deepEqual(edit.electionSettings,draft.electionSettings);
  const before = structuredClone(world);
  edit.nextElectionSchedule.latestDate = "1923-01-06";
  assert.throws(()=>applyPoliticalEditorStateToWorld(world,key,edit),/window changed/);
  assert.deepEqual(world,before);
  edit.electionSettings = [];
  assert.equal(applyPoliticalEditorStateToWorld(world,key,edit).government.electionSettings,undefined);
});

test("the shared rules editor excludes detached reviews and uses the national window controls",()=>{
  const source = file=>readFileSync(new URL(file,import.meta.url),"utf8");
  assert.match(source("./PoliticalRulesEditor.jsx"),/!draft\._reviewLocked && <ElectionOptionsEditor/);
  const form = source("./ElectionOptionsEditor.jsx");
  assert.doesNotMatch(form,/historical|reference|winnerId|candidateId/i);
  assert.match(form,/Use AI context when available/);
  assert.match(form,/dynamic.*simulated/);
  assert.match(form,/nationalElectionWindows/);
  assert.match(form,/Incoming chamber seats/);
  assert.match(form,/District data/);
});

test("reopened optional district data passes through native simulation on the new chamber only",()=>{
  const {world,draft,settings} = setup("legislative");
  draft.electionRules = {system:"fptp",districtCount:2};
  settings.mode = "simulated";
  settings.legislatureSeats = 2;
  const results = (a,b)=>[{partyId:"a",votes:a},{partyId:"b",votes:b}];
  settings.districts = [{id:"A",results:results(25,15),totalVotes:40},{id:"B",results:results(21,39),totalVotes:60}];
  applyPoliticalEditorStateToWorld(world,key,draft);
  const loaded = normalizeWorldState(JSON.parse(JSON.stringify(world)));
  const [row] = planPoliticalElections(loaded,{originDate:"1923-01-01",targetDate:date});
  const result = simulateElection(loaded,row);
  assert.ok(result.proposal,result.reason);
  assert.deepEqual(result.proposal.districts.map(d=>d.id),settings.districts.map(d=>d.id));
  assert.equal(result.proposal.legislatureSeats,2);
  assert.equal(result.explanation.mode,"simulated");
  assert.equal(loaded.politicalActors.byPolity.Realm.government.legislatureSeats,10);
  assert.deepEqual(politicalEditorStateFromWorld(loaded,key).electionSettings,[settings]);
});

test("Scenario draft and JSON round trip keep the runoff law, date, transfers and estimated district opt-in",()=>{
  const {world,draft,settings}=setup("legislative");
  draft.electionRules={system:"district-runoff"};
  Object.assign(settings,{runoffDate:"1923-01-19",estimateDistricts:true,useRunoffAllies:false,
    runoffTransfers:[{from:"a",to:"b",percent:75}]});
  applyPoliticalEditorStateToWorld(world,key,draft);
  const restored=politicalEditorStateFromWorld(normalizeWorldState(JSON.parse(JSON.stringify(world))),key);
  assert.deepEqual(restored.electionRules,draft.electionRules);
  assert.deepEqual(restored.electionSettings,[settings]);
  const unchanged=structuredClone(world);
  restored.electionSettings[0].runoffDate=date;
  assert.throws(()=>applyPoliticalEditorStateToWorld(world,key,restored),/runoff date/);
  assert.deepEqual(world,unchanged);
});
