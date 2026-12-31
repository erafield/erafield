/*! erafield (native election simulation regressions) - AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { simulateElection } from "./nativeElectionSimulation.js";
import { planPoliticalElections } from "./politicalElectionCalendar.js";
import { resolveElectionResult } from "./politicalElectionResult.js";
import { applyPoliticalActorOperation } from "./politicalActorOps.js";

const date = "2030-02-01";
const later = "2030-02-18";
const actor = world => world.politicalActors.byPolity.A;
const government = world => actor(world).government;
function fixture(kind = "unspecified",rules) {
  const presidential = kind === "head-of-state";
  const shares = presidential ? [30,31,17,11,6] : [44,25,18,6,2,null,null,null];
  return {customRegions:true,ownerCodes:["A"],polityOverrides:{A:{name:"A",code:"A",status:"active"}},
    politicalActors:{byPolity:{A:{
      polityKey:"A",politicalSystem:{type:presidential ? "presidential_republic" : "parliamentary_republic",representation:"electoral"},
      parties:shares.map((share,i) => ({
        id:"p"+i,name:"Party "+i,...(share == null ? {} : {support:{percent:share}}),
        leader:i ? {name:"Leader "+i} : {id:"inc",name:"Leader 0"},
      })),
      government:{legislatureSeats:386,rulingPartyIds:["p0"],approval:55,headOfState:{id:"inc",name:"Leader 0"},
        nextElection:{status:"scheduled",kind,earliestDate:date,latestDate:date},electionRules:rules},
    }}}};
}
function publicPoll(world,index,percent) {
  const party = actor(world).parties[index];
  const result = {act:"poll",polityKey:"A",partyId:party.id,percent,date};
  party.support = {percent,basis:"campaign-derived",date};
  world.politicalRecords ??= [];
  world.politicalRecords.push({polityKey:"A",kind:"support",status:"confirmed",date,eventId:"poll-"+party.id,result});
}
const row = world => planPoliticalElections(world,{originDate:date,targetDate:date})[0];
const simulate = (world,options) => simulateElection(world,row(world),{targetDate:date,...options});
const total = (results,field) => results.reduce((sum,item) => sum+item[field],0);
function confirmed(world,options) {
  const {proposal,reason,basis} = simulate(world,options);
  assert.ok(proposal,reason);
  assert.match(basis,/Simulated/);
  assert.equal(proposal.reason,basis);
  const decision = resolveElectionResult(world,proposal,{date:options?.targetDate ?? date});
  assert.equal(decision.status,"confirmed",decision.reason);
  return decision;
}

test("A single untyped parliamentary ballot reconciles incomplete public shares without changing the cabinet", () => {
  const world = fixture();
  const before = structuredClone(world);
  const {operations,result} = confirmed(world);
  assert.deepEqual(world,before);
  assert.equal(result.kind,"legislative");
  assert.equal(result.results.length,8);
  assert.equal(total(result.results,"seats"),386);
  assert.equal(total(result.results,"votes"),10000);
  assert.ok(result.results.slice(-3).every(item => item.seats > 0));
  for (const {op,polityKey,argsJson} of operations) {
    const applied = applyPoliticalActorOperation(world,{op,polityKey,...JSON.parse(argsJson)},{strictElectionTransitions:true,eventDate:date});
    assert.ok(applied.applied,applied.error);
  }
  assert.equal(total(actor(world).parties,"seats"),386);
  assert.deepEqual(government(world).rulingPartyIds,["p0"]);
  assert.deepEqual(government(world).headOfState,government(before).headOfState);
  assert.equal(government(world).nextElection.status,"unknown");
  assert.equal(government(world).electionRules,undefined);
});

test("Typed presidential final uses two existing leaders, relative units and a separate transfer of office", () => {
  const world = fixture("head-of-state");
  const {result,operations} = confirmed(world);
  assert.equal(result.results.length,2);
  assert.deepEqual(result.results.map(item => item.candidateId).sort(),["Leader 1","inc"]);
  assert.equal(total(result.results,"votes"),10000);
  assert.equal(result.winnerId,result.results.find(item => item.votes > 5000).candidateId);
  assert.equal(result.direct,true);
  assert.equal(result.final,true);
  assert.deepEqual(operations.map(op => Object.keys(JSON.parse(op.argsJson).patch)),[["nextElection"]]);
});

test("Dynamic returns remain stable across seed, retry, delivery date and roster order", () => {
  const world = fixture();
  const first = simulate(world,{seed:"a"});
  actor(world).parties.reverse();
  world.round = 9;
  assert.deepEqual(simulate(world,{targetDate:later,seed:"a"}),first);
  assert.deepEqual(simulate(world,{seed:"b"}),first);
  assert.equal(first.explanation.randomSwing,false);
  assert.ok(first.explanation.parties.every(item => item.swing === 0));
  assert.doesNotMatch(first.basis,/swing/);
  assert.equal(simulate(world,{targetDate:"2030-01-31"}).proposal,undefined);
});

test("Seeded variation is reserved for explicit simulation mode", () => {
  const world = fixture("legislative");
  government(world).electionSettings = [{mode:"simulated",electionId:row(world).id}];
  const first = simulate(world,{seed:"a"});
  assert.equal(first.explanation.randomSwing,true);
  assert.match(first.basis,/bounded swing/);
  const assessment = context(world,"legislative","p0");
  assert.deepEqual(simulate(world,{targetDate:later,seed:"a",assessment}),first);
  const second = simulate(world,{seed:"b"});
  assert.notDeepEqual(first.proposal.results,second.proposal.results);
  assert.ok(first.proposal.results.every((item,i) => Math.abs(item.votes-second.proposal.results[i].votes) < 500));
  assert.equal(simulate(world,{targetDate:"2030-01-31"}).proposal,undefined);
});

test("Explicit zeros, independents and vacancies survive. Prior seats are usable without polls", () => {
  const world = fixture("legislative");
  Object.assign(government(world),{legislatureIndependentSeats:3,legislatureVacancies:2});
  const parties = actor(world).parties;
  for (const party of parties) delete party.support;
  assert.equal(simulate(world).proposal,undefined);
  parties[0].seats = 200;
  parties[1].seats = 179;
  parties[2].seats = 2;
  parties[2].support = {percent:0};
  const {result} = confirmed(world);
  assert.equal(total(result.results,"seats"),381);
  assert.equal(result.legislatureIndependentSeats,3);
  assert.equal(result.legislatureVacancies,2);
  assert.equal(result.results[2].seats,0);
  government(world).legislatureVacancies = 390;
  assert.equal(simulate(world).proposal,undefined);
});

test("Campaign mentions alone do not reward participants. Public support and cabinet approval do count", () => {
  const world = fixture();
  const base = simulate(world);
  const record = {kind:"campaign",polityKey:"A",status:"confirmed",date,
    result:{act:"promise",partyIds:["p0"],electionId:row(world).id}};
  world.politicalRecords = [{...record,secret:true},{...record,date:later},{...record,status:"pending"},
    {...record,result:{...record.result,electionId:"other"}},{...record,result:{...record.result,hidden:true}}];
  assert.deepEqual(simulate(world,{targetDate:later}),base);
  for (const act of ["promise","endorsement","attack","debate","development"]) {
    world.politicalRecords.push({...record,result:{...record.result,act,partyIds:["p0","p1"]}});
  }
  assert.deepEqual(simulate(world),base);
  government(world).approval = 0;
  assert.ok(simulate(world).proposal.results[0].votes < base.proposal.results[0].votes);
  publicPoll(world,0,62);
  assert.ok(simulate(world).proposal.results[0].votes > base.proposal.results[0].votes);
});

test("A campaign poll requires matching public evidence and contributes its share exactly once", () => {
  const world = fixture("legislative");
  const party = actor(world).parties[0];
  delete party.support;
  const noPoll = simulate(world);
  publicPoll(world,0,62);
  const [record] = world.politicalRecords;
  for (const receipt of [[],[{...record,private:true}],[{...record,status:"pending"}],
    [{...record,result:{...record.result,percent:61}}],[{...record,result:{...record.result,hidden:true}}]]) {
    world.politicalRecords = receipt;
    assert.deepEqual(simulate(world),noPoll);
  }
  world.politicalRecords = [record];
  const polled = simulate(world);
  assert.equal(polled.explanation.parties[0].support,62);
  assert.equal(polled.explanation.assessment.basis,"polls");
  assert.deepEqual(simulate(world,{assessment:context(world,"legislative","p1")}),polled);
  world.politicalRecords.push(structuredClone(record));
  assert.deepEqual(simulate(world).proposal,polled.proposal);
  world.politicalRecords.push({...record,eventId:"conflicting",result:{...record.result,percent:61}});
  assert.deepEqual(simulate(world),noPoll);
  assert.equal(polled.proposal.results[0].votes,6200);
  // A measured poll locks its share. An authored estimate competes
  // with the other estimates for the unmeasured vote.
  party.support = {percent:62};
  const estimated=simulate(world);
  assert.ok(estimated.proposal.results[0].votes<6200);
  assert.equal(total(estimated.proposal.results,"votes"),10000);
});

test("later polls and candidate appointments cannot be used to reconstruct earlier elections", () => {
  const world = fixture(), parties = actor(world).parties;
  parties[0].support = {percent:99,date:later};
  const dated = simulate(world,{targetDate:later});
  delete parties[0].support;
  assert.deepEqual(dated,simulate(world));
  const laterRoster = fixture("head-of-state");
  actor(laterRoster).parties.forEach(p => {p.leader.date = later;});
  assert.equal(simulate(laterRoster,{targetDate:later}).proposal,undefined);
});

test("Existing counts, disputed elections, non-electoral representation and conflicting authority block simulation", () => {
  for (const patch of [
    (w,id) => {w.politicalElectionCalendar = {records:[{date,id,polityKey:"A",status:"partial",results:[]}]};},
    (w,id) => {w.politicalRecords = [{kind:"election",polityKey:"A",status:"disputed",result:{id}}];},
    w => {actor(w).politicalSystem.representation = "party_state";},
    w => {government(w).constitution = {legislature:"appointed"};},
    w => {actor(w).parties[1].id = "p0";},
    w => {government(w).electionCalendar = [{kind:"head-of-state",earliestDate:date,latestDate:date}];},
  ]) {
    const world = fixture();
    const planned = row(world);
    patch(world,planned.id);
    assert.equal(simulateElection(world,planned,{targetDate:date}).proposal,undefined);
  }
  const world = fixture("head-of-state");
  government(world).constitution = {office:"headOfState",succession:"appointment"};
  assert.equal(simulate(world).proposal,undefined);
  assert.equal(simulateElection(world,{...row(world),scope:"local"}).proposal,undefined);
});

test("Clarification cannot supply counts, select the winner, alter known offices or manufacture candidates", () => {
  const world = fixture("head-of-state");
  for (const clarification of [{electionKind:"legislative"},{winnerId:"inc"},{results:[]},{finalistPartyIds:["p2","p3"]}]) {
    assert.equal(simulate(world,{clarification}).proposal,undefined);
  }
  actor(world).parties[1].leader = "Leader 0";
  assert.equal(simulate(world).proposal,undefined);
  government(world).nextElection.kind = "unspecified";
  assert.equal(simulate(world).needsClarification,"kind");
  assert.equal(confirmed(world,{clarification:{electionKind:"legislative"}}).result.kind,"legislative");
  assert.equal(simulate(world,{clarification:{electionKind:"head-of-state"}}).proposal,undefined);
});

test("Authored systems use native thresholds, elector counts and runoff procedures", () => {
  const world = fixture("legislative",{system:"pr",method:"dhondt",thresholdPercent:10});
  assert.ok(simulate(world).proposal.results.every(item => item.seats === undefined));
  const {result} = confirmed(world);
  assert.equal(total(result.results,"seats"),386);
  assert.equal(result.results[3].seats,0);
  for (const system of ["fptp","mixed","none","unknown"]) {
    government(world).electionRules = {system};
    assert.equal(simulate(world).proposal,undefined);
  }
  const indirect = fixture("head-of-state",{system:"indirect",method:"plurality",electorCount:1000});
  assert.equal(confirmed(indirect).result.totalVotes,1000);
  const runoff = fixture("head-of-state",{system:"runoff"});
  const {proposal} = simulate(runoff);
  assert.equal(proposal.round,1);
  assert.equal(proposal.winnerId,undefined);
  const decision = resolveElectionResult(runoff,proposal,{date});
  assert.equal(decision.reason,"Runoff required.");
  assert.equal(decision.result.finalists.length,2);
  runoff.politicalElectionCalendar = {records:[decision.result]};
  assert.equal(simulate(runoff).proposal,undefined);
});

test("candidate omissions require evidence of inactivity and cannot be decided by the provider", () => {
  for (const rules of [undefined,{system:"plurality"},{system:"runoff"}]) {
    const world=fixture("head-of-state",rules);
    const p=actor(world).parties[3];
    delete p.leader;
    assert.equal(simulate(world).reason,"The public candidate roster needs clarification.");
    for (const candidatePartyIds of [["p0","p1"],["p0","p1","p2","p4"]]) {
      assert.equal(simulate(world,{clarification:{candidatePartyIds}}).proposal,undefined);
    }
    delete p.support;
    assert.equal(simulate(world).proposal,undefined);
    p.support={percent:0};
    assert.ok(simulate(world).proposal);
    p.seats=1;
    assert.equal(simulate(world).proposal,undefined);
    p.seats=0;
    world.politicalRecords=[{kind:"campaign",polityKey:"A",date,status:"confirmed",
      result:{electionId:row(world).id,partyIds:[p.id]}}];
    assert.equal(simulate(world).proposal,undefined);
    world.politicalRecords[0].result.polityKey="B";
    assert.ok(simulate(world).proposal);
    world.politicalRecords[0].result.polityKey="A";
    world.politicalRecords[0].private=true;
    assert.ok(simulate(world).proposal);
    government(world).coalitionPartyIds=[p.id];
    assert.equal(simulate(world).proposal,undefined);
  }
});

test("Only an empty request for returns can be retried, respecting its prior office", () => {
  const world = fixture();
  actor(world).politicalSystem.type = "presidential_republic";
  const {id} = row(world);
  const request = {date,id,polityKey:"A",kind:"legislative",status:"partial",reason:"Awaiting counted returns."};
  world.politicalElectionCalendar = {records:[request]};
  world.politicalRecords = [{polityKey:"A",kind:"election",status:"partial",result:request}];
  assert.equal(confirmed(world).result.kind,"legislative");
  for (const evidence of [{heldDate:date},{totalVotes:1},{results:[{votes:1}]},{finalists:["a","b"]},{winnerId:"a"},
    {disputed:true},{reason:"Counting is incomplete."}]) {
    world.politicalElectionCalendar.records = [{...request,...evidence}];
    assert.equal(simulate(world).proposal,undefined);
  }
});

test("Banned parties cannot win seats or the presidency", () => {
  for (const kind of ["legislative","head-of-state"]) {
    const world = fixture(kind);
    actor(world).parties[0].role = "banned";
    const {result} = confirmed(world);
    if (kind === "legislative") assert.equal(result.results[0].seats,0);
    else assert.ok(!result.results.some(item => item.candidateId === "inc"));
  }
});

const district = (id,a,b) => ({id,totalVotes:a+b,results:[{partyId:"p0",votes:a},{partyId:"p1",votes:b}]});
const districtWorld = (system,mixedMode) => {
  const rules = {system,districtCount:2,...(mixedMode && {mixedMode,method:"dhondt",thresholdPercent:5})};
  const world = fixture("legislative",rules);
  government(world).electionSettings = [{mode:"simulated",electionId:row(world).id,
    legislatureSeats:system === "mixed" ? 20 : 2,districts:[district("North",90,10),district("South",5,95)]}];
  return world;
};

test("FPTP simulates only authored districts, reconciling local ballots with the national aggregate", () => {
  const world = districtWorld("fptp");
  const original = structuredClone(world);
  const {proposal,explanation} = simulate(world);
  assert.equal(explanation.mode,"simulated");
  assert.equal(explanation.districtCount,2);
  assert.equal(explanation.parties[0].support,44);
  assert.ok(Math.abs(explanation.parties[0].swing) <= 4);
  assert.equal(proposal.totalVotes,20000);
  assert.deepEqual(proposal.districts.map(item => item.id),["North","South"]);
  for (const {partyId,votes} of proposal.results) {
    const returns = proposal.districts.flatMap(item => item.results.filter(p => p.partyId === partyId));
    assert.equal(total(returns,"votes"),votes);
  }
  assert.deepEqual(confirmed(world).result.results.map(item => item.seats),[1,1,0,0,0,0,0,0]);
  assert.deepEqual(world,original);
  government(world).electionSettings[0].districts.pop();
  assert.equal(simulate(world).proposal,undefined);
});

test("Mixed systems use separate list and district ballots and the incoming capacity", () => {
  for (const mode of ["parallel","compensatory"]) {
    const world = districtWorld("mixed",mode);
    const {proposal} = simulate(world);
    assert.equal(proposal.totalVotes,10000);
    assert.equal(total(proposal.districts,"totalVotes"),20000);
    assert.equal(proposal.legislatureSeats,20);
    const {result} = confirmed(world);
    assert.equal(total(result.results,"seats"),20);
    assert.equal(result.districtCount,2);
    assert.equal(government(world).legislatureSeats,386);
    government(world).electionSettings[0].districts[1].results[0].partyId = "unknown";
    assert.equal(simulate(world).proposal,undefined);
  }
});

test("A reformed PR or mixed chamber survives generated admission, proof binding and saved-turn replay", async () => {
  const {runElectionResolutionPass} = await import("../Game/AI/electionResolutionPass.js");
  const {bindPoliticalProof,advancePoliticalTurn} = await import("../Game/AI/politicalTurn.js");
  const {normalizeWorldState,normalizeEvents,applyEventImpactsToWorld} = await import("./gameState.js");
  const {allocateCanonicalTurnEventIds} = await import("./eventIdentity.js");
  const {verifyElectionResolutionSources} = await import("./electionObligations.js");
  const period = {originDate:"2030-01-31",targetDate:date};
  for (const system of ["pr","mixed"]) {
    const source = districtWorld("mixed","parallel");
    if (system === "pr") {
      government(source).electionRules = {system,method:"dhondt",thresholdPercent:5};
      delete government(source).electionSettings[0].districts;
    }
    actor(source).parties.forEach((party,index) => {party.seats = index ? 0 : 386;});
    const world = normalizeWorldState(source);
    const pass = await runElectionResolutionPass({world,...period,payload:{events:[]}});
    assert.equal(pass.events.length,1,JSON.stringify(pass.unresolved));
    const retained = allocateCanonicalTurnEventIds({existingEvents:[],newEvents:normalizeEvents(pass.events),round:3}).events;
    bindPoliticalProof(retained,[],{country:"A"},world);
    const persisted = JSON.parse(JSON.stringify(retained));
    verifyElectionResolutionSources(retained,persisted);
    const next = applyEventImpactsToWorld({world,events:persisted,requirePoliticalActorOps:true});
    const saved = normalizeWorldState(advancePoliticalTurn(next.world,persisted,{originWorld:world,...period}));
    assert.equal(government(world).legislatureSeats,386);
    assert.equal(government(saved).legislatureSeats,20);
    assert.equal(total(actor(saved).parties,"seats"),20);
    assert.equal(saved.politicalElectionCalendar.pending.length,0);
    const [record] = saved.politicalElectionCalendar.records;
    assert.equal(record.system,system);
    assert.equal(record.status,"confirmed");
    assert.equal(record.legislatureSeats,20);
    assert.equal(total(record.results,"seats"),20);
  }
});

test("A legacy result cannot dictate the allocation, turnout or date of a mixed ballot", () => {
  const world = districtWorld("mixed","parallel");
  const [settings] = government(world).electionSettings;
  settings.mode = "dynamic";
  const first = simulate(world);
  assert.ok(first.proposal,first.reason);
  const results = actor(world).parties.map(({id},index) => ({partyId:id,
    votes:[600,400][index] ?? 0,seats:[12,8][index] ?? 0}));
  settings.reference = {source:"Archived district returns",heldDate:date,results};
  assert.deepEqual(simulate(world),first);
  settings.mode = "historical";
  assert.deepEqual(simulate(world),first);
  assert.equal(first.proposal.totalVotes,10000);
  assert.equal(first.proposal.legislatureSeats,20);
  assert.equal(total(first.proposal.districts,"totalVotes"),20000);
  publicPoll(world,1,45);
  const changed = simulate(world);
  assert.notDeepEqual(changed.proposal.districts,first.proposal.districts);
  assert.deepEqual(simulate(world,{targetDate:later}),changed);
});

function context(world,electionKind,partyId) {
  return {polityKey:"A",electionId:row(world).id,electionKind,
    context:{asOf:date,basis:"scenario",confidence:"high",factors:[{partyId,condition:"established-advantage"}]}};
}

test("Context has no authority to set votes, winners or laws, and weak assessments cannot displace native inputs", () => {
  const world = fixture("head-of-state");
  const initial = simulate(world);
  const suggestion = context(world,"head-of-state","p0");
  for (const assessment of [
    {...suggestion,winnerId:"inc"},{...suggestion,results:[{candidateId:"inc",votes:9999}]},
    {...suggestion,electionId:"out-of-scope"},{...suggestion,context:{...suggestion.context,confidence:"low"}},
    {...suggestion,context:{...suggestion.context,asOf:later}},context(world,"head-of-state","unknown"),
  ]) assert.deepEqual(simulate(world,{assessment}),initial);
  // A speculative 3% weight boost would reverse this close final.
  assert.equal(initial.proposal.winnerId,"Leader 1");
  assert.deepEqual(simulate(world,{assessment:suggestion}),initial);
  actor(world).parties[1].support.percent = 35;
  const wider = simulate(world);
  const assessed = simulate(world,{assessment:suggestion});
  assert.equal(assessed.proposal.winnerId,wider.proposal.winnerId);
  assert.ok(assessed.explanation.assessment);
  assert.notDeepEqual(assessed.proposal.results,wider.proposal.results);
  assert.equal(assessed.proposal.totalVotes,10000);
  assert.equal(assessed.proposal.leader,undefined);
  assert.equal(assessed.proposal.system,undefined);
  actor(world).parties[1].support.percent = 70;
  assert.equal(confirmed(world,{assessment:suggestion}).result.winnerId,"Leader 1");
  government(world).constitution = {office:"headOfState",succession:"appointment"};
  assert.equal(simulate(world,{assessment:suggestion}).proposal,undefined);
});

test("An exact tie cannot pick a president by party ID, but two tied leaders can advance to an authored runoff", () => {
  const world = fixture("head-of-state");
  government(world).approval = 50;
  const parties = actor(world).parties;
  parties[0].support.percent = parties[1].support.percent;
  assert.equal(simulate(world).proposal,undefined);
  government(world).electionRules = {system:"indirect",method:"plurality",electorCount:101};
  assert.equal(simulate(world).proposal,undefined);
  government(world).electionRules = {system:"runoff"};
  const {proposal} = simulate(world);
  assert.equal(proposal.round,1);
  assert.equal(proposal.winnerId,undefined);
  const {result} = resolveElectionResult(world,proposal,{date});
  assert.deepEqual(result.finalists,["inc","Leader 1"]);
  parties[2].support.percent = parties[1].support.percent;
  assert.equal(simulate(world).proposal,undefined);
});

test("Legislative seats and unsupported penalties cannot displace known executive support at zero approval", () => {
  const world = fixture("head-of-state");
  actor(world).parties = actor(world).parties.slice(0,2);
  const [a,b] = actor(world).parties;
  a.support.percent = 60;
  b.support.percent = 40;
  government(world).approval = 0;
  const assessment = context(world,"head-of-state","p1");
  assessment.context.factors.push({partyId:"p1",condition:"strong-candidate"},
    {partyId:"p0",condition:"weak-candidate"},{partyId:"p0",condition:"incumbent-fatigue"});
  const withoutSeats = simulate(world,{assessment});
  a.seats = 0;
  b.seats = 386;
  const withSeats = simulate(world,{assessment});
  assert.deepEqual(withSeats,withoutSeats);
  assert.deepEqual(withSeats.explanation.assessment.changes.map(item => [item.partyId,item.percent]),[["p1",3]]);
  assert.ok(withSeats.explanation.parties.every(item => item.seats === null));
  assert.doesNotMatch(withSeats.basis,/prior seats/);
  assert.equal(confirmed(world,{assessment}).result.winnerId,"inc");
});

test("Executive ballots still use prior representation to distribute only the missing share", () => {
  const world = fixture("head-of-state",{system:"plurality"});
  actor(world).parties = actor(world).parties.slice(0,3);
  const [a,b,c] = actor(world).parties;
  government(world).approval = 50;
  a.support.percent = 60;
  a.seats = 286;
  delete b.support;
  delete c.support;
  b.seats = 75;
  c.seats = 25;
  const {proposal,explanation} = simulate(world);
  assert.deepEqual(proposal.results.map(item => item.votes),[6000,3000,1000]);
  assert.deepEqual(explanation.parties.map(item => item.seats),[null,75,25]);
  assert.match(explanation.signals,/prior seats/);
});
