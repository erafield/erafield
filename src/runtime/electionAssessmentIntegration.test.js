/*! erafield - incomplete political profiles and model evidence. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import {resolveElectionResult} from "./politicalElectionResult.js";
import {simulateElection} from "./nativeElectionSimulation.js";
import {planPoliticalElections} from "./politicalElectionCalendar.js";

const start="2020-01-01", day="2020-02-01";
function fixture(date=day) {
  const actor={polityKey:"Example",politicalSystem:{type:"parliamentary_republic",representation:"electoral"},
    generationProvenance:{byPath:{government:{source:"generated",scenarioDate:start}}},
    government:{nextElection:date,nextElectionKind:"legislative",legislatureSeats:100},
    parties:["a","b","c"].map((id,i)=>({
      id,name:id,seats:[70,20,10][i],support:{percent:[45,35,20][i],basis:"generated-estimate"},
    }))};
  const world={customRegions:true,ownerCodes:["Example"],polityOverrides:{Example:{status:"active",code:"EX",name:"Example"}},
    politicalActors:{byPolity:{Example:actor}},politicalRecords:[]};
  const run=()=>{
    const [row]=planPoliticalElections(world,{originDate:start,targetDate:date});
    return simulateElection(world,row,{targetDate:date,seed:start});
  };
  return {actor,world,run};
}

test("a recently generated opening chamber affects the seat estimate but never adds votes or rewrites law",()=>{
  const {actor,run}=fixture();
  const original=structuredClone(actor);
  const x=run(), first=x.proposal.results[0];
  assert.equal(first.votes,4500);
  // A fractional change may round to the same seat total in a small chamber.
  assert(first.seats>45 && first.seats<=70);
  assert(x.explanation.openingChamber.percent>0 && x.explanation.openingChamber.percent<100);
  assert.equal(x.proposal.results.reduce((n,r)=>n+r.seats,0),100);
  assert.equal(x.explanation.openingChamber.seats,100);
  assert.deepEqual(actor,original);
  actor.parties.reverse();
  assert.deepEqual(run(),x);
  const second=fixture("2020-03-01").run();
  assert(second.proposal.results[0].seats>45 && second.proposal.results[0].seats<first.seats);
  assert(second.explanation.openingChamber.percent<x.explanation.openingChamber.percent);
  const later=fixture("2020-09-10").run();
  assert(later.proposal.results[0].seats<second.proposal.results[0].seats);
  const expired=fixture("2021-01-01").run();
  assert.equal(expired.proposal.results[0].seats,45);
  assert.equal(expired.explanation.openingChamber,undefined);
});

test("authored support, explicit laws, a previous ballot and nonpublic provenance take priority",()=>{
  for (const change of [
    ({actor})=>actor.parties.forEach(p=>delete p.support.basis),
    ({actor})=>{actor.government.electionRules={system:"pr",method:"dhondt",thresholdPercent:0};},
    ({actor})=>{actor.generationProvenance.byPath.government.secret=true;},
    ({actor})=>{actor.generationProvenance.byPath.government.scenarioDate="2023-02-01";},
    ({actor})=>{actor.parties[0].seats=170;},
    ({world})=>{world.politicalRecords.push({polityKey:"Example",date:"2020-01-05",kind:"election",status:"confirmed",
      result:{id:"old",scope:"national",kind:"legislative",outcome:"held"}});},
  ]) {
    const x=fixture();change(x);const result=x.run();
    assert.equal(result.explanation.openingChamber,undefined);
    const resolved=resolveElectionResult(x.world,result.proposal,{date:day});
    assert.equal(resolved.status,"confirmed");
    assert.deepEqual(resolved.result.results.map(p=>p.seats),[45,35,20]);
  }
});

test("confirmed party polling fixes the measured share while remaining seats use unpolled evidence",()=>{
  const {world,actor,run}=fixture();
  actor.parties[0].support={percent:25,basis:"campaign-derived"};
  world.politicalRecords.push({polityKey:"Example",kind:"support",eventId:"poll",date:day,status:"confirmed",
    result:{act:"poll",partyId:"a",polityKey:"Example",date:day,percent:25}});
  const r=run();assert.equal(r.explanation.assessment.basis,"polls");
  assert.equal(r.proposal.results[0].votes,2500);
  assert.equal(r.proposal.results[0].seats,25);
  assert.ok(r.explanation.openingChamber);
  assert.equal(r.proposal.results[1].seats+r.proposal.results[2].seats,75);
});
