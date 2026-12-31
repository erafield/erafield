/*! erafield (election arithmetic regressions) - AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { advanceElectionCalendar, planPoliticalElections } from "./politicalElectionCalendar.js";
import { resolveElectionResult } from "./politicalElectionResult.js";
import { applyPoliticalActorOperation } from "./politicalActorOps.js";

const date = "2028-02-01";
const period = {originDate:"2028-01-01",targetDate:date};
const parties = ["p","q","r"];
const election = (rules,kind = "legislative",seats = 10) => ({
  customRegions:true,ownerCodes:["A"],polityOverrides:{A:{name:"A",code:"A",status:"active"}},
  politicalActors:{byPolity:{A:{
    polityKey:"A",politicalSystem:{type:"presidential_republic",representation:"electoral"},parties:parties.map(id => ({id,name:"Party "+id,seats:id === "p" ? seats : 0})),
    government:{
      form:"Presidential republic",headOfState:{id:"inc",name:"Incumbent"},
      legislatureSeats:seats,electionRules:rules,rulingPartyIds:["p"],
      nextElection:{status:"scheduled",kind,earliestDate:date,latestDate:date},
    },
  }}},
});
const resolve = (world,input,at = date) => {
  const [contest] = planPoliticalElections(world,period);
  return resolveElectionResult(world,{
    kind:"election",polityKey:"A",electionId:contest?.id,electionKind:contest?.kind,...input,
  },{date:at});
};
const ballot = (...counts) => ({
  results:counts.map((votes,i) => ({partyId:parties[i],votes})),
  totalVotes:counts.reduce((sum,n) => sum+n,0),complete:true,
});
const seats = (...counts) => ({results:counts.map((n,i) => ({partyId:parties[i],seats:n}))});
const candidates = (...counts) => ({
  ...ballot(...counts),results:counts.map((votes,i) => ({candidateId:parties[i],votes})),
});
const awards = decision => decision.result?.results.map(row => row.seats);
const pr = {system:"pr",method:"largest-remainder",thresholdPercent:5};
const district = (id,...votes) => ({id,...ballot(...votes)});
const districts = [district("North",25,20,5),district("South",5,40,5)];

test("Complete seat returns apply natively without redistributing support or forming a government", () => {
  const world = election();
  const before = structuredClone(world);
  const decision = resolve(world,seats(4,6,0));
  assert.equal(decision.status,"confirmed",decision.reason);
  assert.deepEqual(world,before);
  assert.deepEqual(decision.operations.map(entry => entry.op),["update-party","update-party","update-party","set-government"]);
  for (const {op,polityKey,argsJson} of decision.operations) {
    const applied = applyPoliticalActorOperation(world,{op,polityKey,...JSON.parse(argsJson)},{strictElectionTransitions:true,eventDate:date});
    assert.equal(applied.applied,true,applied.error);
  }
  const actor = world.politicalActors.byPolity.A;
  assert.deepEqual(actor.parties.map(party => party.seats),[4,6,0]);
  assert.deepEqual(actor.government.rulingPartyIds,["p"]);
  assert.equal(actor.government.nextElection.status,"unknown");
  const committed = advanceElectionCalendar(world,[{
    date,impacts:{politicalActorOps:decision.operations},politicalOutcomes:[{kind:"election",...decision}],
  }],{...period,originWorld:before});
  assert.equal(committed.politicalElectionCalendar.pending.length,0);
  assert.deepEqual(committed.politicalElectionCalendar.records[0].results,decision.result.results);
});

test("Seats include explicitly tracked vacancies and independents and never assume missing parties have zero", () => {
  const world = election();
  world.politicalActors.byPolity.A.government.legislatureVacancies = 0;
  assert.equal(resolve(world,seats(4,6,0)).status,"partial");
  const extra = {legislatureVacancies:1,legislatureIndependentSeats:2};
  for (const invalid of [seats(4,3),seats(4,4,0),seats(3,3,0),seats(-1,4,4),seats(3.5,3.5,0)]) {
    assert.deepEqual(resolve(world,{...invalid,...extra}).operations,[]);
  }
  assert.equal(resolve(world,{...seats(4,3,0),...extra}).status,"confirmed");
});

test("PR applies the established threshold and refuses boundary ties or contradictory reported counts", () => {
  const world = election(pr);
  assert.deepEqual(awards(resolve(world,ballot(57,39,4))),[6,4,0]);
  assert.deepEqual(awards(resolve(election(pr,"legislative",20),ballot(55,40,5))),[11,8,1]);
  assert.equal(resolve(world,ballot(55,45,0)).status,"partial");
  for (const method of ["dhondt","sainte-lague"]) {
    assert.deepEqual(awards(resolve(election({...pr,method}),ballot(61,35,4))),[6,4,0]);
  }
  const incorrect = ballot(57,39,4);
  incorrect.results[0].seats = 7;
  assert.equal(resolve(world,incorrect).status,"pending");
  assert.equal(resolve(world,{...ballot(57,39,4),thresholdPercent:1}).status,"pending");
});

test("FPTP needs all districts with unique ids, decisive counts and matching national totals", () => {
  const world = election({system:"fptp"},"legislative",2);
  assert.deepEqual(awards(resolve(world,{...ballot(30,60,10),districts})),[1,1,0]);
  for (const rows of [[districts[0]], [districts[0],districts[0]], [district("East",21,21,8),districts[1]]]) {
    assert.deepEqual(resolve(world,{...ballot(30,60,10),districts:rows}).operations,[]);
  }
  assert.equal(resolve(world,{...ballot(31,59,10),districts}).status,"partial");
});

test("Mixed parallel and compensatory rules allocate separately and leave overhang undecided", () => {
  const rules = {...pr,system:"mixed",districtCount:2};
  const parallel = election({...rules,mixedMode:"parallel"});
  const proportional = election({...rules,mixedMode:"compensatory"});
  assert.deepEqual(awards(resolve(parallel,{...ballot(80,20,0),districts})),[7,3,0]);
  assert.deepEqual(awards(resolve(proportional,{...ballot(80,20,0),districts})),[8,2,0]);
  assert.equal(resolve(proportional,{...ballot(96,4,0),districts}).status,"partial");
});

test("Unknown rules, polls, incomplete returns, unsafe numbers and stale ids never produce operations", () => {
  const world = election(pr);
  assert.equal(resolve(election(),ballot(60,40,0)).status,"partial");
  const invalid = [
    {source:"poll"}, {complete:false}, {totalVotes:102}, {electionId:"stale"}, {scope:"local"},
    {electionKind:"head-of-state"}, {results:[{partyId:"p",votes:10},{partyId:"p",votes:90}]},
    {results:[{partyId:"p",support:70}]},ballot(Number.MAX_SAFE_INTEGER+1,0,0),
  ];
  for (const item of invalid) assert.deepEqual(resolve(world,{...ballot(60,40,0),...item}).operations,[]);
});

test("An overdue report binds the actual election date and non-held outcomes keep native validation", () => {
  const world = election();
  const late = "2028-02-12";
  assert.equal(resolve(world,seats(6,4,0),late).status,"pending");
  assert.equal(resolve(world,{...seats(6,4,0),heldDate:date},late).status,"confirmed");
  const reason = "Flood.";
  const nextElection = {status:"scheduled",kind:"legislative",earliestDate:late,latestDate:late,reason};
  assert.equal(resolve(world,{nextElection,outcome:"deferred",reason}).status,"confirmed");
  assert.equal(resolve(world,{nextElection,outcome:"deferred",reason:"Other."}).status,"pending");
  assert.equal(resolve(world,{nextElection:{kind:"legislative",status:"suspended",reason},outcome:"suspended",reason}).status,"confirmed");
  const early = "2028-01-03";
  assert.equal(resolve(world,{nextElection,outcome:"superseded",reason},early).status,"confirmed");
});

test("A first-round minority needs a runoff, and certification alone cannot inaugurate a president", () => {
  const world = election({system:"runoff"},"head-of-state");
  const first = resolve(world,{...candidates(45,34,21),round:1});
  assert.equal(first.status,"partial");
  assert.deepEqual(first.result.finalists,["p","q"]);
  const updated = advanceElectionCalendar(world,[{date,politicalOutcomes:[{kind:"election",...first}]}],period);
  assert.equal(resolve(updated,{...candidates(63,18,19),round:1,winnerId:"p"}).status,"pending");
  assert.equal(resolve(updated,{results:[]}).status,"pending");
  const final = resolve(updated,{...candidates(48,52),round:2,winnerId:"q"});
  assert.equal(final.result.winnerId,"q");
  assert.equal(final.status,"confirmed");
  assert.deepEqual(final.operations.map(row => Object.keys(JSON.parse(row.argsJson).patch)),[["nextElection"]]);
  const wrong = candidates(40,60);
  wrong.results[1].candidateId = "r";
  assert.equal(resolve(updated,{...wrong,round:2,winnerId:"r"}).result.winnerId,undefined);
});

test("Local, early and non-electoral contests cannot install a national executive", () => {
  const rules = {system:"plurality"};
  const world = election(rules,"head-of-state");
  const proposal = {...candidates(61,39),winnerId:"p",leader:{id:"p",name:"New President"},assumesOffice:true};
  assert.equal(resolve(world,proposal,"2028-01-31").status,"pending");
  assert.equal(resolve(election({system:"succession"},"head-of-state"),proposal).status,"pending");
  const government = world.politicalActors.byPolity.A.government;
  government.electionCalendar = [{...government.nextElection,scope:"local",contestId:"district",rules}];
  delete government.nextElection;
  const local = resolve(world,{...proposal,scope:"local"});
  assert.equal(local.status,"confirmed",local.reason);
  assert.deepEqual(local.operations,[]);
});

test("Indirect majority certifies the ballot without appointing the incoming leader", () => {
  const world = election({system:"indirect",method:"majority",electorCount:100},"head-of-state");
  const proposal = {winnerId:"p",leader:{id:"p",name:"New President"},assumesOffice:true};
  assert.deepEqual(resolve(world,{...candidates(51,48),...proposal}).operations,[]);
  assert.deepEqual(resolve(world,{...candidates(51,49),...proposal,winnerId:"q"}).operations,[]);
  const unknown = structuredClone(world);
  delete unknown.politicalActors.byPolity.A.politicalSystem;
  assert.deepEqual(resolve(unknown,{...candidates(51,49),...proposal}).operations.map(op =>
    Object.keys(JSON.parse(op.argsJson).patch)),[["nextElection"]]);
  const decision = resolve(world,{...candidates(51,49),...proposal});
  assert.equal(decision.status,"confirmed",decision.reason);
  assert.equal(decision.result.office,undefined);
  assert.ok(decision.operations.some(op => JSON.parse(op.argsJson).electionResolution));
});

test("Older partial winners can be rechecked but never installed by a ballot retry", () => {
  const world = election({system:"plurality"},"head-of-state");
  const winner = resolve(world,{...candidates(45,34,21),winnerId:"p"});
  const earlier = resolve(world,{...candidates(30,10,5),complete:false});
  const old = {...winner,status:"partial",result:{...winner.result,status:"partial"}};
  const events = [old,earlier].map(item => ({date,politicalOutcomes:[{kind:"election",...item}]}));
  const pending = advanceElectionCalendar(world,events,period);
  assert.equal(pending.politicalElectionCalendar.records[0].winnerId,"p");
  const accession = {assumesOffice:true,winnerId:"p",leader:{id:"p",name:"New President"}};
  const later = resolve(pending,accession,"2028-03-05");
  assert.equal(later.status,"confirmed",later.reason);
  assert.equal(later.result.heldDate,date);
  assert.deepEqual(later.result.results,winner.result.results);
  assert.deepEqual(later.operations.map(op => Object.keys(JSON.parse(op.argsJson).patch)),[["nextElection"]]);
  assert.equal(resolve(pending,{...accession,winnerId:"q"},"2028-03-05").status,"pending");
});

test("Legacy presidential ballots without rules require a certified direct two-candidate final", () => {
  const world = election(undefined,"head-of-state");
  const ballot = {...candidates(61,39),winnerId:"p",source:"certified",direct:true,final:true};
  const confirmed = resolve(world,ballot);
  assert.equal(confirmed.status,"confirmed",confirmed.reason);
  assert.equal(confirmed.result.system,undefined);
  assert.equal(confirmed.result.source,"certified");
  assert.deepEqual(confirmed.operations.map(op => Object.keys(JSON.parse(op.argsJson).patch)),[["nextElection"]]);
  for (const change of [{source:"official"},{direct:false},{final:false},{winnerId:"q"},{complete:false},
    {totalVotes:200},candidates(50,50),candidates(65,30,5)]) {
    assert.deepEqual(resolve(world,{...ballot,...change}).operations,[]);
  }
  assert.deepEqual(resolve(election(undefined,"unspecified"),{...ballot,electionKind:"head-of-state"}).operations,[]);
  world.politicalActors.byPolity.A.politicalSystem.type = "parliamentary_republic";
  assert.deepEqual(resolve(world,ballot).operations,[]);
});

test("The scenario's non-elective law rules out national ballots even with reconciled returns", () => {
  const legislature = election();
  legislature.politicalActors.byPolity.A.government.constitution = {legislature:"appointed"};
  assert.equal(resolve(legislature,seats(6,4,0)).status,"pending");
  const throne = election({system:"plurality"},"head-of-state");
  throne.politicalActors.byPolity.A.government.constitution = {office:"headOfState",succession:"hereditary"};
  assert.equal(resolve(throne,{...candidates(75,25),winnerId:"p"}).status,"pending");
});

test("Authored rules cannot be bypassed by sending only seats or changing the scheduled district identity", () => {
  for (const rules of [pr,{system:"fptp"},{...pr,system:"mixed",mixedMode:"parallel",districtCount:2}]) {
    const decision = resolve(election(rules),seats(4,6,0));
    assert.equal(decision.status,"partial");
    assert.deepEqual(decision.operations,[]);
  }
  const world = election({system:"fptp"},"legislative",2);
  const [contest] = planPoliticalElections(world,period);
  const baseline = districts.map(({id,results,totalVotes}) => ({id,results,totalVotes}));
  world.politicalActors.byPolity.A.government.electionSettings = [{mode:"simulated",electionId:contest.id,districts:baseline}];
  const returnRows = ballot(30,60,10);
  assert.equal(resolve(world,{...returnRows,districts}).status,"confirmed");
  assert.equal(resolve(world,{...returnRows,districts:[{...districts[0],id:"elsewhere"},districts[1]]}).status,"pending");
});

test("Certification applies reform and seat changes together, leaving the incumbent chamber intact on failure", () => {
  const world = election(pr);
  const [contest] = planPoliticalElections(world,period);
  const government = world.politicalActors.byPolity.A.government;
  government.electionSettings = [{mode:"simulated",electionId:contest.id,legislatureSeats:20}];
  const before = structuredClone(world);
  assert.equal(resolve(world,{...ballot(55,40,5),legislatureSeats:10}).status,"pending");
  assert.deepEqual(resolve(world,{...ballot(55,40,5),complete:false}).operations,[]);
  const decision = resolve(world,ballot(55,40,5));
  assert.deepEqual(world,before);
  assert.deepEqual(awards(decision),[11,8,1]);
  assert.equal(decision.result.legislatureSeats,20);
  for (const {op,polityKey,argsJson} of decision.operations) {
    const applied = applyPoliticalActorOperation(world,{op,polityKey,...JSON.parse(argsJson)},{strictElectionTransitions:true,eventDate:date});
    assert.ok(applied.applied,applied.error);
  }
  assert.equal(world.politicalActors.byPolity.A.government.legislatureSeats,20);
});

test("two-round districts reject nonparticipants, premature certification and seats claimed before runoffs",()=>{
  const world=election({system:"district-runoff"},"legislative",2);
  const [contest]=planPoliticalElections(world,period);
  const districts=[
    {id:"North",totalVotes:100,results:ballot(60,40).results},
    {id:"South",totalVotes:100,results:ballot(40,35,25).results},
  ];
  world.politicalActors.byPolity.A.government.electionSettings=[{
    electionId:contest.id,mode:"dynamic",runoffDate:"2028-02-15",districts,
  }];
  const first={...ballot(100,75,25),legislatureSeats:2,districts,round:1};
  const valid=resolve(world,first);
  assert.equal(valid.status,"partial",valid.reason);
  assert.equal(valid.result.runoffCount,1);
  assert.deepEqual(valid.operations,[]);
  const wrong=resolve(world,{...first,...ballot(90,75,35),districts:[district("North",50,40,10),districts[1]]});
  assert.equal(wrong.status,"pending");
  assert.match(wrong.reason,/did not contest/);
  const seats=first.results.map((r,i)=>({...r,seats:i===0 ? 2 : 0}));
  for(const row of [{...first,results:seats},{...first,districts:undefined,round:2}]){
    const rejected=resolve(world,row);
    assert.equal(rejected.status,"pending",rejected.reason);
    assert.deepEqual(rejected.operations,[]);
  }
});
