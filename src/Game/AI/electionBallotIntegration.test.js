/*! erafield - scheduled ballots at actual turn and reload boundaries. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { runElectionResolutionPass } from "./electionResolutionPass.js";
import { createJumpBudget, SKIP_SPENDERS } from "./requestBudget.js";
import { advancePoliticalTurn, bindPoliticalProof, verifyPoliticalProof } from "./politicalTurn.js";
import { normalizeWorldState, normalizeEvents, applyEventImpactsToWorld } from "../../runtime/gameState.js";
import { allocateCanonicalTurnEventIds } from "../../runtime/eventIdentity.js";
import { electionObligationOf } from "../../runtime/electionSchedule.js";

const start = "2030-04-03", vote = "2030-04-04", runoff = "2030-04-20";
const copy = value => JSON.parse(JSON.stringify(value));
function fixture() {
  const byPolity = {};
  for (const key of ["East","West"]) {
    const direct = key==="East";
    const government = {
      form:"Republic",headOfState:{id:"inc",name:"Incumbent"},legislatureSeats:9,
      nextElection:vote,nextElectionKind:direct ? "head-of-state" : "legislative",
      ...(direct && {electionRules:{system:"runoff"}}),
    };
    const options = direct ? {runoffDate:runoff, nominees:[
      {id:"ana",name:"Ana Vale",weight:40},{id:"bea",name:"Bea Reed",weight:35},{id:"cam",name:"Cam Lane",weight:25},
    ]} : {unopposedSeats:9};
    government.electionSettings = [{electionId:electionObligationOf(government).id,mode:"dynamic",...options}];
    byPolity[key] = {polityKey:key,government,parties:[{id:"p",name:"One"},{id:"q",name:"Two"}],
      politicalSystem:{type:direct ? "presidential_republic" : "parliamentary_republic",representation:"electoral"}};
  }
  const world = normalizeWorldState({customRegions:true,ownerCodes:["East","West"],
    polityOverrides:{East:{name:"East",status:"active"},West:{name:"West",status:"active"}},politicalActors:{byPolity}});
  return {world,originDate:start,round:0,priorEvents:[]};
}

async function advance({world,originDate,round,priorEvents},targetDate) {
  let calls = 0;
  const result = await runElectionResolutionPass({world,originDate,targetDate,round:round+1,priorEvents,
    budget:createJumpBudget({cap:4,only:SKIP_SPENDERS}),execute:async()=>{ calls++; return {contests:[]}; }});
  assert.equal(calls,0);
  assert.deepEqual(result.unresolved,[]);
  const events = allocateCanonicalTurnEventIds({existingEvents:priorEvents,newEvents:normalizeEvents(result.events),round:round+1}).events;
  bindPoliticalProof(events,[],{country:"East"},world);
  const merged = applyEventImpactsToWorld({world,events,requirePoliticalActorOps:true});
  verifyPoliticalProof(events,copy(events));
  const next = advancePoliticalTurn(merged.world,events,{originDate,targetDate,originWorld:world});
  return {world:normalizeWorldState(copy(next)),priorEvents:copy([...priorEvents,...events]),round:round+1,originDate:targetDate};
}
const outcomes = (s,key) => s.priorEvents.flatMap(e=>e.politicalOutcomes).filter(x=>x.polityKey===key);

test("An authored runoff and an unopposed renewal agree across one jump and stops with reloads",async()=>{
  const base = fixture();
  const first = await advance(base,vote);
  const before = await advance(first,"2030-04-19");
  const [partial] = outcomes(first,"East");
  assert.equal(partial.status,"partial");
  assert.deepEqual(partial.result.finalists,["ana","bea"]);
  assert.equal(partial.result.winnerId,undefined);
  assert.equal(before.priorEvents.length,2);
  const split = await advance(before,runoff);
  const jump = await advance(base,runoff);
  for (const s of [split,jump]) {
    const east = outcomes(s,"East"), west = outcomes(s,"West");
    assert.deepEqual(east.map(x=>[x.status,x.date]),[["partial",vote],["confirmed",runoff]]);
    assert.equal(east[1].result.winnerId,"ana");
    assert.equal(east[1].result.round,2);
    assert.deepEqual(east[1].result.results.map(x=>x.candidateId).sort(),["ana","bea"]);
    assert.equal(west.length,1);
    assert.equal(west[0].status,"confirmed");
    assert.equal(west[0].result.unopposed,true);
    assert.equal(west[0].result.legislatureSeats,9);
    assert.deepEqual(west[0].result.results,[]);
    assert.equal(west[0].result.totalVotes,undefined);
    assert.equal(s.world.politicalElectionCalendar.records.filter(x=>x.status==="confirmed").length,2);
    assert.equal(s.world.politicalElectionCalendar.pending.length,0);
    const actors = s.world.politicalActors.byPolity;
    assert.equal(actors.East.government.headOfState.id,"inc");
    assert.ok(actors.West.parties.every(p=>p.seats==null));
    const next = await advance(s,"2030-04-21");
    assert.equal(next.priorEvents.length,3);
  }
  assert.deepEqual(outcomes(split,"East")[1].result.results,outcomes(jump,"East")[1].result.results);
});

test("An outright majority closes the first round and cancels the contingent second vote",async()=>{
  const initial = fixture();
  initial.world.politicalActors.byPolity.East.government.electionSettings[0].nominees[0].weight = 90;
  const after = await advance(initial,runoff);
  const east = outcomes(after,"East");
  assert.equal(east.length,1);
  assert.equal(east[0].status,"confirmed");
  assert.equal(east[0].date,vote);
  assert.equal(east[0].result.winnerId,"ana");
  assert.equal(after.world.politicalActors.byPolity.East.government.headOfState.id,"inc");
});

function constituencies() {
  const initial=fixture();
  const west=initial.world.politicalActors.byPolity.West;
  west.parties=["p","q","r"].map((id,i)=>({id,name:"Party "+id,seats:[4,3,2][i],support:{percent:[50,32.5,17.5][i]}}));
  const g=west.government;
  g.electionRules={system:"district-runoff"};
  g.electionSettings=[{mode:"dynamic",electionId:electionObligationOf(g).id,legislatureSeats:2,
    runoffDate:runoff,runoffTransfers:[{from:"r",to:"q",percent:80}],
    districts:[[60,30,10],[40,35,25]].map((votes,i)=>({id:"district-"+i,totalVotes:100,
      results:west.parties.map(({id},j)=>({partyId:id,votes:votes[j]}))}))}];
  return initial;
}

test("District runoffs retain first-round shares through reload and commit a reformed chamber only at the final",async()=>{
  const base=constituencies();
  const first=await advance(base,vote);
  const old=first.world.politicalActors.byPolity.West;
  assert.equal(old.government.legislatureSeats,9);
  assert.deepEqual(old.parties.map(p=>p.seats),[4,3,2]);
  const [partial]=outcomes(first,"West");
  assert.equal(partial.status,"partial");
  assert.equal(partial.result.runoffCount,1);
  assert.equal(partial.result.reversals,undefined);
  assert.ok(partial.result.results.every(row=>row.seats===undefined));
  const eve=await advance(first,"2030-04-19");
  assert.equal(outcomes(eve,"West").length,1);
  // A later swing cannot rewrite the first-round returns or its qualifiers.
  eve.world.politicalActors.byPolity.West.parties[0].support={percent:90};
  const split=await advance(eve,runoff);
  const jump=await advance(base,runoff);
  for(const s of [split,jump]){
    const [opening,final]=outcomes(s,"West");
    assert.equal(final.status,"confirmed");
    assert.equal(final.date,runoff);
    assert.equal(final.result.firstRoundDate,vote);
    assert.equal(final.result.round,2);
    assert.equal(final.result.reversals,1);
    assert.equal(final.result.districtVotes,undefined);
    assert.deepEqual(final.result.results.map(r=>r.votes),opening.result.results.map(r=>r.votes));
    assert.deepEqual(final.result.results.map(r=>r.seats),[1,1,0]);
    const chamber=s.world.politicalActors.byPolity.West;
    assert.equal(chamber.government.legislatureSeats,2);
    assert.deepEqual(chamber.parties.map(p=>p.seats),[1,1,0]);
    assert.equal(chamber.government.headOfState.id,"inc");
    assert.equal(s.world.politicalElectionCalendar.pending.length,0);
    assert.equal(s.world.politicalElectionCalendar.records.filter(x=>x.polityKey==="West").length,1);
    assert.equal(outcomes(await advance(s,"2030-04-21"),"West").length,2);
  }
  assert.deepEqual(outcomes(jump,"West")[1].result,outcomes(split,"West")[1].result);
});

test("If every district has a majority the second date produces no extra election",async()=>{
  const initial=constituencies(),west=initial.world.politicalActors.byPolity.West;
  const settings=west.government.electionSettings[0];
  settings.districts[1].results[0].votes=60;
  settings.districts[1].results[1].votes=15;
  west.parties.forEach((p,i)=>{p.support.percent=[60,22.5,17.5][i];});
  const result=await advance(initial,runoff);
  const votes=outcomes(result,"West");
  assert.equal(votes.length,1);
  assert.equal(votes[0].status,"confirmed");
  assert.equal(votes[0].date,vote);
  assert.equal(votes[0].result.runoffCount,0);
  assert.deepEqual(votes[0].result.results.map(x=>x.seats),[2,0,0]);
});

test("A changed calendar, ledger, transfer rule or disputed first round cannot install a chamber",async()=>{
  const first=await advance(constituencies(),vote);
  for(const change of [
    (record)=>{record.districtVotes[0][1]++;},
    (record)=>{record.disputed=true;},
    (record)=>{record.runoffDate="2030-04-21";},
    (_,west)=>{west.government.electionSettings[0].runoffTransfers[0].percent=1;},
    (_,west)=>{west.government.electionRules={system:"fptp"};},
    (_,west,w)=>{w.politicalRecords.find(r=>r.polityKey==="West" && r.kind==="election").result.districtVotes[0][1]++;},
  ]){
    const world=copy(first.world);
    const west=world.politicalActors.byPolity.West;
    change(world.politicalElectionCalendar.records.find(x=>x.polityKey==="West"),west,world);
    const pass=await runElectionResolutionPass({world,originDate:vote,targetDate:runoff,priorEvents:first.priorEvents});
    assert.ok(pass.events.every(e=>!e.concerns.includes("West")));
    assert.equal(west.government.legislatureSeats,9);
  }
});

test("Large native district counts survive event and ledger limits without any model calls",async()=>{
  const initial=constituencies(),west=initial.world.politicalActors.byPolity.West;
  const settings=west.government.electionSettings[0];
  settings.legislatureSeats=500;
  settings.estimateDistricts=true;
  delete settings.districts;
  for(let i=0;i<4;i++)west.parties.push({id:"party-extra-"+i,name:"Extra "+i,support:{percent:5},seats:0});
  const first=await advance(initial,vote);
  assert.equal(outcomes(first,"West")[0].result.districtVotes.length,500);
  const final=await advance(first,runoff);
  const rows=outcomes(final,"West");
  assert.equal(rows.at(-1).status,"confirmed");
  assert.equal(rows.at(-1).result.results.reduce((n,r)=>n+r.seats,0),500);
});
