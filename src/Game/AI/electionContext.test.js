/*! erafield - public election request boundaries. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { planPoliticalElections } from "../../runtime/politicalElectionCalendar.js";
import { electionContext } from "./electionContext.js";

const originDate = "2014-04-05", targetDate = "2014-04-06";
const polityKey = "East";
function fixture() {
  const actor = {
    polityKey, politicalSystem:{type:"parliamentary", privateGoal:"REDACT"},
    government:{nextElection:targetDate, legislatureSeats:386, legislature:"Assembly",
      electionRules:{system:"pr", thresholdPercent:0, districtCount:2, hiddenField:"REDACT"},
      headOfState:{id:"a-1", name:"A", history:"REDACT"}, headOfGovernment:"B"},
    parties:[{id:"blue-1", name:"Union", leader:{id:"c", name:"C", plan:"REDACT"}, privateGoal:"REDACT"},
      {id:"blue-2", name:"Union", leader:{id:"d", name:"REDACT", secret:true}}],
  };
  const world = {customRegions:true, ownerCodes:[polityKey], polityOverrides:{East:{name:"East",code:"East",status:"active"}},
    politicalActors:{byPolity:{East:actor}}};
  const [row] = planPoliticalElections(world,{originDate,targetDate});
  assert.ok(row);
  return {actor,world,row};
}

test("a planned ballot has exact identities, public leaders, rules and capacity, without exposing extra fields", () => {
  const {world,row} = fixture();
  const before = structuredClone(world);
  const context = electionContext(world,row);
  assert.equal(context.polityKey,polityKey);
  assert.equal(context.electionId,row.id);
  assert.equal(context.electionKind,"unspecified");
  assert.equal(context.system,"parliamentary");
  assert.equal(context.outgoingLegislatureSeats,386);
  assert.equal(context.incomingLegislatureSeats,undefined);
  assert.deepEqual(context.rules,{system:"pr", thresholdPercent:0});
  assert.deepEqual(context.incumbents,{headOfState:{id:"a-1",name:"A"},headOfGovernment:{name:"B"}});
  assert.deepEqual(context.parties.map(p => p.id),["blue-1","blue-2"]);
  assert.deepEqual(context.parties[0].leader,{id:"c",name:"C"});
  assert.equal(context.parties[1].leader,undefined);
  assert.doesNotMatch(JSON.stringify(context),/REDACT/);
  assert.deepEqual(world,before);
});

test("only the latest confirmed public campaign facts for this polity and ballot through the cutoff are included", () => {
  const {world,row} = fixture();
  const record = {kind:"campaign", status:"confirmed", polityKey, date:originDate,
    result:{electionId:row.id, summary:"REDACT"}};
  world.politicalRecords = [
    {...record,date:"2014-04-07"}, {...record,polityKey:"West"}, {...record,kind:"decision"},
    {...record,status:"pending"}, {...record,audience:["East"]}, {...record,historyEvidenceExcluded:true},
    {...record,result:{...record.result,electionId:row.id+"other"}},
    {...record,result:{...record.result,private:true}}, {...record,stale:true},
    {...record,result:{...record.result,date:"2014-04-03"}},
    {...record,result:{...record.result,polityKey:"West"}},
    ...[1,6,2,4,5].map(day => ({...record, date:"2014-04-0"+day,
      result:{...record.result, summary:"Public "+day, strategy:"REDACT"}})),
  ];
  const context = electionContext(world,row,{asOf:"2014-04-10"});
  assert.deepEqual(context.publicCampaign.map(item => item.summary),["Public 6","Public 5","Public 4"]);
  assert.doesNotMatch(JSON.stringify(context),/REDACT/);
  assert.equal(electionContext(world,row,{asOf:originDate}).publicCampaign[0].summary,"Public 5");
});

test("hidden, malformed and oversized rosters cannot become ambiguous or clipped candidate lists", () => {
  const {world,actor,row} = fixture();
  assert.equal(electionContext(world,{...row,scope:"local"}),null);
  assert.equal(electionContext(world,{...row,private:true}),null);
  assert.equal(electionContext(world,{...row,polityKey:"missing"}),null);
  for (const bad of [{private:true,id:"bad"},{id:"blue-1"},{id:"x".repeat(181)}]) {
    actor.parties[1] = bad;
    assert.equal(electionContext(world,row),null);
  }
  actor.parties = Array.from({length:97},(_,i) => ({id:"party-"+i}));
  assert.equal(electionContext(world,row),null);
});

test("pre-ballot conditions use the public roster without narratives, support, private settings or unavailable candidates",()=>{
  const {world,row,actor}=fixture();
  actor.government.rulingPartyIds=["blue-1"];
  actor.government.electionSettings=[{electionId:row.id,reference:{winnerId:"REDACT"}}];
  actor.parties[0].support={percent:82,source:"REDACT",private:true};
  world.politicalRecords=[{kind:"campaign",status:"confirmed",date:originDate,polityKey,
    result:{electionId:row.id,summary:"REDACT"}}];
  actor.parties.push({id:"other",name:"REDACT",residual:true},{id:"banned",role:"banned",name:"REDACT"});
  const context=electionContext(world,row,{assessmentKind:"legislative"});
  assert.deepEqual(context.parties.map(({id,governs})=>[id,governs]),[["blue-1",true],["blue-2",false]]);
  assert.equal(context.electionKind,"legislative");
  assert.doesNotMatch(JSON.stringify(context),/REDACT|support|publicCampaign|electionSettings/);
  assert.equal(electionContext(world,{...row,kind:"head-of-state"},{assessmentKind:"legislative"}),null);
  assert.equal(electionContext(world,row,{assessmentKind:"head-of-state"}),null);
  actor.parties[1].leader={id:"d",name:"D",date:"2014-04-07"};
  assert.equal(electionContext(world,row,{assessmentKind:"head-of-state"}),null);
});

test("only advisory questions see public starting figures, never a campaign-derived or stale reading",()=>{
  const {world,row,actor}=fixture();
  const options={assessmentKind:"legislative"};
  actor.government.approval=48;
  actor.parties[0].seats=120;
  actor.parties[0].support={basis:"authored",percent:42,date:originDate,source:"REDACT"};
  actor.parties[1].support=0;
  const context=electionContext(world,row,options);
  actor.parties[0].leader.stale=true;
  actor.government.headOfState.stale=true;
  const stale=electionContext(world,row,options);
  assert.equal(stale.incumbents.headOfState,undefined);
  assert.equal(stale.parties[0].leader,undefined);
  assert.doesNotMatch(JSON.stringify(stale),/REDACT/);
  assert.equal(context.governmentApproval,48);
  assert.equal(context.parties[0].seatsHeld,120);
  assert.deepEqual(context.parties.map(p=>p.supportPercent),[42,0]);
  assert.doesNotMatch(JSON.stringify(context),/REDACT/);
  assert.doesNotMatch(JSON.stringify(electionContext(world,row)),/supportPercent|seatsHeld|governmentApproval/);
  actor.government.approval=103;
  actor.parties[0].seats=-1;
  for (const patch of [{date:"2014-04-07"},{private:true},{hidden:true},{stale:true},{percent:109},
    {date:"invalid"},{basis:"campaign-derived"}]) {
    actor.parties[0].support={percent:55,...patch};
    const current=electionContext(world,row,options);
    assert.equal(current.governmentApproval,undefined);
    assert.equal(current.parties[0].seatsHeld,undefined);
    assert.equal(current.parties[0].supportPercent,undefined);
  }
});

test("public context describes the chamber being elected separately from held seats and uses only this contest's law",()=>{
  const {world,actor,row}=fixture();
  const law={system:"mixed",method:"dhondt",districtCount:33,thresholdPercent:5,mixedMode:"parallel"};
  const ballot={...row,kind:"legislative",rules:{...law,other:"REDACT",electorCount:88}};
  actor.government.legislatureIndependentSeats=1;
  actor.government.legislatureVacancies=2;
  actor.government.electionSettings=[
    {electionId:"other",legislatureSeats:999},
    {electionId:row.id,legislatureSeats:78,mode:"dynamic",reference:{winnerId:"REDACT"}},
  ];
  actor.parties[0].seats=117;
  const before=structuredClone(world);
  const ask=electionContext(world,ballot,{assessmentKind:"legislative"});
  assert.equal(ask.outgoingLegislatureSeats,386);
  assert.equal(ask.incomingLegislatureSeats,78);
  assert.equal(ask.contestedPartySeats,75);
  assert.equal(ask.parties[0].seatsHeld,117);
  assert.deepEqual(ask.rules,law);
  assert.doesNotMatch(JSON.stringify(ask),/REDACT|999|electorCount|electionSettings|reference/);
  assert.deepEqual(world,before);
  const missing=electionContext(world,{...ballot,rules:undefined},{assessmentKind:"legislative"});
  assert.deepEqual(missing.rules,{});
  assert.equal(missing.incomingLegislatureSeats,78);
  actor.government.electionSettings.pop();
  assert.equal(electionContext(world,ballot).incomingLegislatureSeats,386);
});

test("hidden, future and conflicting election settings cannot masquerade as an unchanged chamber",()=>{
  const {world,actor,row}=fixture();
  const ballot={...row,kind:"legislative"};
  for (const mask of [{private:true},{draft:true},{date:"2014-04-07"}]) {
    assert.equal(electionContext(world,{...ballot,rules:{...row.rules,...mask}}),null);
    actor.government.electionSettings=[{electionId:row.id,legislatureSeats:78,...mask}];
    assert.equal(electionContext(world,ballot),null);
    delete actor.government.electionSettings;
  }
  actor.government.electionSettings=[73,89].map(legislatureSeats=>({electionId:row.id,legislatureSeats}));
  assert.equal(electionContext(world,ballot),null);
});

test("executive questions have no incoming chamber, and finalist IDs cannot leak nonpublic leaders",()=>{
  const {world,actor,row}=fixture();
  const ballot={...row,kind:"head-of-state",rules:{system:"runoff",finalists:["c","d"]}};
  assert.equal(electionContext(world,ballot),null);
  actor.parties[1].leader={id:"d",name:"D"};
  const ask=electionContext(world,ballot,{assessmentKind:"head-of-state"});
  assert.deepEqual(ask.rules,ballot.rules);
  assert.equal(ask.incomingLegislatureSeats,undefined);
  assert.equal(ask.contestedPartySeats,undefined);
  assert.deepEqual(ask.verifiedFactors,[]);
  const indirect=electionContext(world,{...ballot,rules:{system:"indirect",method:"majority",electorCount:24,districtCount:12}});
  assert.deepEqual(indirect.rules,{system:"indirect",method:"majority",electorCount:24});
});
