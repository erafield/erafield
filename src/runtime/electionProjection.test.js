/*! erafield - opening seat projection regressions. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import {openingChamber} from "./electionProjection.js";
import {weights} from "./electionWeights.js";
import {planPoliticalElections} from "./politicalElectionCalendar.js";
import {simulateElection} from "./nativeElectionSimulation.js";
import {applyPoliticalActorOperation} from "./politicalActorOps.js";
import {normalizePoliticalActorRecord} from "./politicalActors.js";

const start="2024-01-01", date="2024-02-01";
function fixture() {
  const actor={polityKey:"West",politicalSystem:{type:"parliamentary_republic",representation:"electoral"},
    generationProvenance:{byPath:{government:{source:"generated",scenarioDate:start}}},
    government:{nextElection:date,nextElectionKind:"legislative",legislatureSeats:200,approval:50,rulingPartyIds:["a"]},
    parties:["a","b","c","d"].map((id,i)=>({
      id,name:id,...(i<2 && {seats:[135,55][i]}),support:{percent:[45,35,15,5][i],basis:"generated-estimate"},
    }))};
  const world={customRegions:true,ownerCodes:["West"],polityOverrides:{West:{status:"active",code:"WE",name:"West"}},
    politicalActors:{byPolity:{West:actor}},politicalRecords:[]};
  const [row]=planPoliticalElections(world,{originDate:start,targetDate:date});
  const project=()=>openingChamber(world,actor,row,actor.parties,weights(row,actor.parties,actor.government));
  const run=()=>simulateElection(world,row,{targetDate:date,seed:start});
  return {actor,row,world,project,run};
}

test("unreported parties share the residual seats once, without changing their popular vote",()=>{
  const {actor,row,project,run}=fixture();
  const x=project();
  const [a,,c,d]=x.weights.map(r=>r.weight);
  assert.ok(a>65 && a<67.5);
  assert.ok(c+d>5 && c+d<6);
  assert.ok(Math.abs(c/d-3)<1e-10);
  assert.equal(x.details.unreported,10);
  assert.ok(Math.abs(x.weights.reduce((n,x)=>n+x.weight,0)-100)<1e-9);
  actor.government.electionSettings=[{electionId:row.id,mode:"dynamic",legislatureSeats:107}];
  const {proposal}=run();
  assert.deepEqual(proposal.results.map(p=>p.votes),[4500,3500,1500,500]);
  assert.equal(proposal.results.reduce((n,p)=>n+p.seats,0),107);
  assert.ok(proposal.results[0].seats>69);
  actor.parties.reverse();
  assert.deepEqual(run().proposal,proposal);
});

test("explicit zero seats are distinct from an unknown allocation and zero votes stay zero",()=>{
  const {actor,run}=fixture();
  actor.parties[2].seats=0;
  let result=run().proposal.results;
  assert.ok(result[2].seats<result[3].seats);
  actor.parties[2].support.percent=0;
  result=run().proposal.results;
  assert.deepEqual(result[2],{partyId:"c",votes:0,seats:0});
  assert.equal(result.reduce((n,p)=>n+p.seats,0),200);
});

test("a tiny native response cannot switch the projection off, and sustained movement survives reload",()=>{
  const {world,run}=fixture();
  const seats=()=>run().proposal.results[0].seats;
  const before=seats();
  function response(percent,when) {
    const out=applyPoliticalActorOperation(world,{op:"set-party-support",polityKey:"West",partyId:"a",percent},{responseDate:when});
    assert.ok(out.applied,out.error);
    const saved=JSON.parse(JSON.stringify(world.politicalActors.byPolity.West));
    world.politicalActors.byPolity.West=normalizePoliticalActorRecord(saved,"West");
    assert.equal(world.politicalActors.byPolity.West.parties.find(p=>p.id==="a").support.openingPercent,45);
    assert.ok(run().explanation.openingChamber);
  }
  response(45.1,"2024-01-10");
  assert.ok(Math.abs(seats()-before)<=1);
  response(35,"2024-01-28");
  assert.ok(seats()<before-5);
});

test("a dated legacy reading without the opening field still uses public seat evidence",()=>{
  const {actor,run}=fixture();
  actor.parties[0].support.date="2024-01-31";
  assert.ok(run().explanation.openingChamber);
  const count=approval=>{
    actor.government.approval=approval;
    return run().proposal.results[0].seats;
  };
  assert.ok(count(85)-count(12)>10);
  actor.government.status="caretaker";
  assert.equal(count(85),count(12));
});

test("a small party poll fixes that share without erasing everyone else's seat evidence",()=>{
  const {actor,world,run}=fixture();
  const before=run().proposal.results[0].seats;
  actor.parties[3].support={percent:5,basis:"campaign-derived",date};
  world.politicalRecords.push({kind:"support",polityKey:"West",status:"confirmed",date,eventId:"poll",
    result:{act:"poll",partyId:"d",polityKey:"West",percent:5,date}});
  const r=run();
  assert.equal(r.proposal.results[3].votes,500);
  assert.equal(r.proposal.results[3].seats,10);
  assert.equal(r.explanation.assessment.basis,"polls");
  assert.ok(r.explanation.openingChamber);
  assert.ok(Math.abs(r.proposal.results[0].seats-before)<10);
});

test("incomplete or conflicting opening evidence never overrides law, vacancy deductions or independent seats",()=>{
  const {actor,run}=fixture();
  Object.assign(actor.government,{legislatureIndependentSeats:4,legislatureVacancies:2});
  const before=run();
  assert.equal(before.explanation.openingChamber.capacity,194);
  assert.equal(before.proposal.results.reduce((n,p)=>n+p.seats,0),194);
  actor.parties[2].seats=10;
  assert.equal(run().explanation?.openingChamber,undefined);
  delete actor.parties[2].seats;
  actor.government.electionRules={system:"pr",method:"dhondt",thresholdPercent:0};
  const pr=run();
  assert.equal(pr.explanation.method,"proportional ballot");
  assert.equal(pr.explanation.openingChamber,undefined);
});

test("small changes in tiny support readings never multiply prior seats",()=>{
  const {actor,run}=fixture();
  actor.government.legislatureSeats=100;
  const [a,b,c]=actor.parties;
  actor.parties=[a,b,c];
  a.seats=50;b.seats=49;c.seats=1;
  for (const [party,start] of [[a,50],[b,49.9],[c,0.1]]) {
    Object.assign(party.support,{openingPercent:start,percent:start,date:"2024-01-31"});
  }
  assert.equal(run().proposal.results[2].seats,1);
  b.support.percent=48.9;c.support.percent=1.1;
  assert.equal(run().proposal.results[2].seats,2);
  b.support.percent=45;c.support.percent=5;
  const result=run().proposal.results;
  assert.equal(result[2].seats,6);
  assert.equal(result.reduce((n,p)=>n+p.seats,0),100);
});

test("an emerging party can gain support beyond the initial unassigned seats",()=>{
  const {actor,run}=fixture();
  const [a,,c]=actor.parties;
  const baseline=run().proposal.results[2].seats;
  for(const [party,change] of [[a,-10],[c,10]]) {
    const openingPercent=party.support.percent;
    Object.assign(party.support,{openingPercent,percent:openingPercent+change,date:"2024-01-31"});
  }
  const seats=run().proposal.results[2].seats;
  assert.ok(seats>=baseline+19 && seats<=baseline+21);
});
