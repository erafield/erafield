/*! erafield - election mode and electoral reform invariants. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { electionSettingsError, electionSettingsFor, nationalElectionWindows } from "./electionSettings.js";

const date = "2014-04-06";
const schedule = {status:"scheduled",kind:"legislative",earliestDate:date,latestDate:date};
function fixture(kind="legislative", rules) {
  const government = {nextElection:{...schedule,kind},legislatureSeats:9,electionRules:rules};
  const actor = {government,parties:[{id:"a",leader:{id:"ida",name:"One"}},{id:"b",leader:"Two"}]};
  const [row] = nationalElectionWindows(government);
  const settings = {electionId:row.id,mode:"dynamic"};
  government.electionSettings = [settings];
  return {actor,row,settings};
}
const returns = (a,b) => [{partyId:"a",votes:a},{partyId:"b",votes:b}];

test("a setting only applies to its scheduled national ballot, including simultaneous named windows", () => {
  const {actor,row,settings} = fixture();
  const g = actor.government;
  g.electionCalendar = [{...schedule,contestId:"Senate"},{...schedule,scope:"regional",contestId:"Region"}];
  const windows = nationalElectionWindows(g);
  assert.equal(windows.length,2);
  assert.equal(electionSettingsFor(actor,windows[1]),null);
  assert.deepEqual(electionSettingsFor(actor,row),settings);
  for (const mode of ["dynamic","simulated"]) {
    settings.mode = mode;
    assert.equal(electionSettingsError(actor),"");
  }
  g.electionSettings.push({...settings});
  assert.ok(electionSettingsError(actor));
  assert.equal(electionSettingsFor(actor,row),null);
  g.electionSettings.pop();
  g.nextElection.latestDate = "2014-04-07";
  assert.match(electionSettingsError(actor),/window changed/);
  assert.equal(electionSettingsFor(actor,nationalElectionWindows(g)[0]),null);
});

test("old outcome data cannot decide a ballot or override active options",()=>{
  for (const mode of ["historical","simulated","dynamic",undefined]) {
    const {actor,row,settings} = fixture();
    Object.assign(settings,{mode,legislatureSeats:12,reference:{source:"Old notes",winnerId:"outside",
      results:[{partyId:"a",votes:100,seats:12}]}});
    const before = structuredClone(actor);
    assert.equal(electionSettingsError(actor),"");
    assert.deepEqual(electionSettingsFor(actor,row),{
      mode:mode==="simulated" ? mode : "dynamic",electionId:row.id,legislatureSeats:12,
    });
    assert.deepEqual(actor,before);
  }
  const {actor,settings} = fixture("head-of-state");
  actor.government.nextElection.latestDate = "2014-04-07";
  Object.assign(settings,{mode:"historical",reference:{winnerId:"unknown"}});
  assert.equal(electionSettingsError(actor),"");
  assert.equal(electionSettingsFor(actor,nationalElectionWindows(actor.government)[0]),null);
});

test("unknown fields, invalid chamber sizes and non-district systems cannot accept supplied counts",()=>{
  for (const patch of [{mode:"automatic"},{mode:"simulated",providerText:"untrusted"},
    {legislatureSeats:0},{legislatureSeats:100001},{districts:[]},{winnerId:"x"},{results:[]}]) {
    const {actor,row,settings} = fixture();
    Object.assign(settings,patch);
    assert.ok(electionSettingsError(actor));
    assert.equal(electionSettingsFor(actor,row),null);
  }
});

test("district inputs are optional, but each supplied set must reconcile to its exact electoral law",()=>{
  for (const system of ["fptp","mixed"]) {
    const {actor,row,settings} = fixture("legislative",{system,districtCount:2});
    settings.legislatureSeats = system==="mixed" ? 5 : 2;
    assert.equal(electionSettingsError(actor),"");
    const a = {id:"West",totalVotes:40,results:returns(34,6)};
    const b = {id:"East",totalVotes:60,results:returns(21,39)};
    settings.districts=[a,b];
    assert.equal(electionSettingsError(actor),"");
    assert.deepEqual(electionSettingsFor(actor,row),settings);
    for (const bad of [[a],[a,a],[a,{...b,totalVotes:61}],[a,{...b,extra:"x"}],
      [a,{...b,results:[{partyId:"c",votes:60}]}],[a,{...b,results:returns(80,-20)}]]) {
      settings.districts=bad;
      assert.ok(electionSettingsError(actor));
      assert.equal(electionSettingsFor(actor,row),null);
    }
  }
});

test("simulation still respects the identity, chamber size and district law of the configured election",()=>{
  const {actor,row,settings} = fixture("legislative",{system:"fptp",districtCount:4});
  settings.mode = "simulated";
  settings.legislatureSeats = 5;
  assert.equal(electionSettingsFor(actor,row),null);
  actor.government.legislatureIndependentSeats = 1;
  assert.deepEqual(electionSettingsFor(actor,row),settings);
  assert.equal(electionSettingsFor(actor,{...row,scope:"local"}),null);
  assert.equal(electionSettingsFor(actor,{...row,id:"successor"}),null);
  assert.equal(electionSettingsFor(actor,{...row,rules:{system:"mixed",districtCount:4}}),null);
});

test("A district runoff needs a later date, exclusive data sources and one valid destination per transfer",()=>{
  const {actor,row,settings}=fixture("legislative",{system:"district-runoff"});
  assert.ok(electionSettingsError(actor));
  Object.assign(settings,{estimateDistricts:true,runoffDate:"2014-04-20"});
  const transfer={from:"a",to:"b",percent:50};
  settings.runoffTransfers=[transfer];
  assert.equal(electionSettingsError(actor),"");
  for(const patch of [{districts:[]},{runoffDate:date},{runoffDate:"2014-04-31"},{useRunoffAllies:1},
    {runoffTransfers:[transfer,transfer]},...[
      {from:"b"},{to:"missing"},{percent:0},{percent:101},{percent:5.5},{other:0}
    ].map(fields=>({runoffTransfers:[{...transfer,...fields}]}))]){
    actor.government.electionSettings=[{...settings,...patch}];
    assert.ok(electionSettingsError(actor));
    assert.equal(electionSettingsFor(actor,row),null);
  }
  actor.government.electionSettings=[settings];
  actor.government.electionRules={system:"fptp"};
  assert.ok(electionSettingsError(actor));
});
