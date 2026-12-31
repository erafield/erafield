/*! erafield (campaign and parliamentary regressions) - AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { campaignBrief, politicalCampaignView, resolveCampaignProposal } from "./politicalCampaign.js";
import { normalizeWorldState, normalizeEvents, applyEventImpactsToWorld } from "./gameState.js";
import { settlePoliticalTurnEvent, bindPoliticalProof, advancePoliticalTurn } from "../Game/AI/politicalTurn.js";

const date = "1923-04-15";
const actor = () => ({
  polityKey:"North",politicalSystem:{type:"parliamentary_republic",representation:"electoral"},
  parties:[
    {id:"workers",name:"Workers",seats:4,support:{percent:19}},
    {id:"farmers",name:"Farmers",seats:2,support:{percent:21}},
    {id:"liberal",name:"Liberal Party",seats:3,support:{percent:60}},
  ],
  government:{
    headOfGovernment:{name:"Premier"},rulingPartyIds:["workers"],coalitionPartyIds:["farmers"],
    legislatureSeats:11,legislatureIndependentSeats:1,legislatureVacancies:1,
    confidenceRules:{method:"absolute",quorum:6},nextElection:"1923-05",nextElectionKind:"legislative",
    electionRules:{system:"pr",method:"dhondt",thresholdPercent:5},
  },
});
const world = () => ({
  ownerCodes:["North"],customRegions:true,polityOverrides:{North:{name:"North",status:"active"}},
  politicalActors:{byPolity:{North:actor()}},politicalRecords:[],
});
const view = (w,at = date) => politicalCampaignView(w,"North",at);
const ask = (w,p,event = {}) => resolveCampaignProposal(w,{polityKey:"North",...p},{
  date,event:{date,id:"event",...event},
});
const record = (w,kind,result,when = date) => {
  w.politicalRecords.push({kind,id:"record-"+w.politicalRecords.length,polityKey:"North",status:"confirmed",date:when,result});
};
const vote = {kind:"legislative",scope:"national",outcome:"held",id:"prior",
  results:[{partyId:"farmers",votes:22,seats:2}]};
const formation = {kind:"formation",act:"talks",electionId:"prior",partyIds:["farmers","Liberal Party"],summary:"Talks on agricultural tariffs."};
const division = {
  kind:"confidence",act:"no-confidence",votes:[
    {partyId:"workers",yes:0,no:3,abstain:1,absent:0},
    {partyId:"farmers",yes:2,no:0,abstain:0,absent:0},
    {partyId:"liberal",yes:3,no:0,abstain:0,absent:0},
  ],independents:{yes:0,no:0,abstain:0,absent:1},
};

test("Approaching, open, due and overdue are date projections. Partial and certified results survive save reload", () => {
  const w = world();
  assert.equal(view(w,"1922-01-01").contests[0].status,"scheduled");
  assert.equal(view(w).contests[0].status,"approaching");
  assert.equal(view(w,"1923-05-01").contests[0].status,"open-window");
  assert.equal(view(w,"1923-05-31").contests[0].status,"deadline");
  assert.equal(view(w,"1923-06-01").contests[0].status,"overdue");
  const government = w.politicalActors.byPolity.North.government;
  government.nextElectionKind = "head-of-state";
  const {id} = view(w).contests[0];
  const partial = {polityKey:"North",id,status:"partial",kind:"head-of-state",date:"1923-05-02"};
  w.politicalElectionCalendar = {pending:[],records:[partial]};
  assert.equal(view(w,"1923-06-01").nextStep,"count");
  partial.winnerId = "candidate";
  const loaded = normalizeWorldState(JSON.parse(JSON.stringify(w)));
  assert.equal(view(loaded,"1923-06-01").nextStep,"accession");
  assert.equal(view(loaded,"1923-06-01").contests[0].status,"certified");
  assert.equal(view(loaded).contests[0].status,"approaching");
});

test("Campaign facts are public, dated, scoped and separate from support, spending and party policy", () => {
  const w = world();
  const proposal = {kind:"campaign",act:"debate",partyIds:["workers","Farmers"],summary:"The parties debate land reform.",electionId:view(w).contests[0].id};
  const before = structuredClone(w);
  for (const act of ["debate","endorsement","promise","attack","development"]) {
    const answer = ask(w,{...proposal,act});
    assert.equal(answer.status,"confirmed",answer.reason);
    assert.deepEqual(answer.operations,[]);
    assert.deepEqual(answer.result.partyIds,["workers","farmers"]);
  }
  for (const patch of [{support:99},{scope:"regional"},{electionId:"stale"},{partyIds:["workers","Workers"]},{partyIds:["unknown"]}]) {
    assert.equal(ask(w,{...proposal,...patch}).status,"pending");
  }
  for (const patch of [{status:"proposed"},{audience:"private"},{hidden:true},{private:true},{accepted:false},{audience:["North"]}]) {
    assert.equal(ask(w,proposal,patch).status,"pending");
  }
  assert.deepEqual(w,before);
  record(w,"campaign",ask(w,proposal).result);
  record(w,"campaign",{summary:"Future."},"1923-04-16");
  assert.deepEqual(view(w).activity.map(item => item.summary),[proposal.summary]);
});

test("Talks need a current national return. Minority negotiations and their failure do not replace the incumbent", () => {
  const w = world();
  assert.equal(ask(w,formation).status,"pending");
  record(w,"election",{...vote,scope:"local"});
  assert.equal(ask(w,formation).status,"pending");
  record(w,"election",vote);
  assert.equal(view(w).formation.status,"open");
  assert.equal(ask(w,{...formation,act:"failed"}).status,"pending");
  const answer = ask(w,formation);
  assert.equal(answer.status,"confirmed",answer.reason);
  assert.equal(answer.result.seats,5);
  assert.equal(answer.result.standing,"minority");
  assert.deepEqual(answer.operations,[]);
  record(w,"formation",answer.result);
  const failed = ask(w,{...formation,act:"failed"});
  record(w,"formation",failed.result);
  assert.equal(view(w).formation.status,"failed");
  assert.equal(view(w).nextStep,"formation");
  assert.equal(view(w).chamber.standing,"majority");
  assert.equal(view(w).chamber.governmentSeats,6);
  assert.equal(view(w).lastElection.results[0].votes,22);
  record(w,"election",{...vote,id:"new"});
  assert.equal(ask(w,formation).status,"pending");
});

test("Caretaker and minority officeholders require an explicit government record", () => {
  const w = world();
  const gov = w.politicalActors.byPolity.North.government;
  gov.status = "caretaker";
  assert.equal(view(w).chamber.standing,"caretaker");
  delete gov.status;
  record(w,"election",vote);
  record(w,"government",{act:"caretaker",electionId:"prior"});
  gov.rulingPartyIds = [];
  gov.coalitionPartyIds = [];
  assert.equal(view(w).chamber.standing,"caretaker");
  assert.equal(view(w).formation.status,"caretaker");
  const agreement = ask(w,{...formation,act:"agreement"});
  record(w,"formation",agreement.result);
  assert.equal(view(w).formation.status,"agreement");
  assert.equal(view(w).chamber.standing,"caretaker");
  record(w,"government",{act:"appointment",electionId:"prior"});
  gov.rulingPartyIds = ["farmers"];
  gov.coalitionPartyIds = ["liberal"];
  assert.equal(view(w).chamber.standing,"minority");
  assert.equal(view(w).formation.status,"formed");
  assert.equal(ask(w,formation).status,"pending");
});

test("Absolute and simple majorities diverge, and loss of confidence creates follow-up without automatic transfer", () => {
  const w = world();
  const gov = w.politicalActors.byPolity.North.government;
  const absolute = ask(w,division);
  assert.equal(absolute.status,"confirmed",absolute.reason);
  assert.equal(absolute.result.threshold,6);
  assert.equal(absolute.result.passed,false);
  gov.confidenceRules.method = "simple";
  const simple = ask(w,division);
  assert.equal(simple.result.passed,true);
  assert.equal(simple.result.threshold,5);
  assert.deepEqual(simple.operations,[]);
  record(w,"confidence",simple.result);
  assert.equal(view(w).nextStep,"confidence");
  assert.equal(gov.headOfGovernment.name,"Premier");
  record(w,"government",{act:"appointment"});
  assert.notEqual(view(w).nextStep,"confidence");
  gov.confidenceRules.quorum = 10;
  const missed = ask(w,division);
  assert.equal(missed.result.quorate,false);
  assert.equal(missed.result.passed,null);
});

test("Unknown law, incomplete rosters, invented votes and non-parliamentary authority fail closed", () => {
  const w = world();
  const a = w.politicalActors.byPolity.North;
  const tests = [{votes:division.votes.slice(0,2)}, {votes:[...division.votes,division.votes[0]]},
    {independents:null},{yes:100},{independents:{yes:0.5,no:0.5,abstain:0,absent:0}},{scope:"local"}];
  for (const patch of tests) assert.equal(ask(w,{...division,...patch}).status,"pending");
  delete a.government.confidenceRules;
  assert.equal(ask(w,division).status,"pending");
  a.government.confidenceRules = {method:"simple"};
  delete a.parties[1].seats;
  assert.equal(view(w).chamber.governmentSeats,null);
  assert.equal(ask(w,division).status,"pending");
  a.politicalSystem.type = "absolute_monarchy";
  assert.equal(view(w).parliamentary,false);
  assert.equal(ask(w,division).status,"pending");
});

test("Many countries have bounded, rotating public campaign context without hidden or future decisions", () => {
  const w = world();
  for (let i=0;i<60;i++) {
    const key = "Country "+i;
    w.ownerCodes.push(key);
    w.polityOverrides[key] = {name:key,status:"active"};
    w.politicalActors.byPolity[key] = {...actor(),polityKey:key};
  }
  record(w,"decision",{name:"April reform"});
  record(w,"decision",{name:"Future decision"},"1923-04-20");
  const brief = originDate => campaignBrief(w,{originDate,targetDate:"1923-04-30",focus:["North"]});
  const first = brief(date);
  assert.match(first,/April reform/);
  assert.doesNotMatch(first,/Future decision/);
  assert.notEqual(first,brief("1923-04-16"));
  assert.ok(first.length < 3400);
  assert.equal(first,brief(date));
});

test("The brief keeps a pending accession attached to the right contest during simultaneous returns", () => {
  const w = world();
  const g = w.politicalActors.byPolity.North.government;
  g.electionCalendar = [{kind:"head-of-state",earliestDate:"1923-06-01",latestDate:"1923-06-01"}];
  const id = view(w).contests.find(row => row.kind === "head-of-state").id;
  w.politicalElectionCalendar = {pending:[],records:[
    {polityKey:"North",id,status:"partial",kind:"head-of-state",date:"1923-06-01",winnerId:"candidate"},
  ]};
  const brief = campaignBrief(w,{originDate:"1923-06-02",targetDate:"1923-06-10"});
  const [detail] = JSON.parse(brief.split("\n")[1]);
  assert.equal(detail.nextStep,"accession");
  assert.equal(detail.electionId,id);
});

function settle(opening,id,when,...proposals) {
  const event = {id,date:when,title:"Public division",description:"The chamber reports the division.",
    concerns:["North"],impacts:{},politicalProposals:JSON.stringify(proposals.map(p => ({polityKey:"North",...p})))};
  const settled = settlePoliticalTurnEvent(opening,event);
  event.impacts.politicalActorOps = settled.operations;
  return {event,...settled};
}

function retain(opening,events,targetDate) {
  const retained = normalizeEvents(structuredClone(events));
  bindPoliticalProof(retained,[],{country:"North"},opening);
  const merged = applyEventImpactsToWorld({world:opening,events:retained,requirePoliticalActorOps:true});
  const result = advancePoliticalTurn(merged.world,retained,{originWorld:opening,originDate:"1923-04-14",targetDate});
  return normalizeWorldState(JSON.parse(JSON.stringify(result)));
}

test("Public debate, result, talks and division replay through native proposal admission and save normalization", () => {
  const opening = normalizeWorldState(world());
  const electionId = view(opening).contests[0].id;
  const campaign = settle(opening,"debate",date,{kind:"campaign",act:"debate",partyIds:["workers","farmers"],
    summary:"Debate on farming tariffs.",electionId});
  assert.deepEqual(campaign.refused,[]);
  const returns = settle(campaign.world,"count","1923-05-15",{...formation,electionId},
    {kind:"election",electionId,electionKind:"legislative",complete:true,totalVotes:1000,legislatureIndependentSeats:1,
      legislatureVacancies:1,results:[{partyId:"workers",votes:410,seats:4},{partyId:"farmers",votes:230,seats:2},{partyId:"liberal",votes:360,seats:3}]});
  assert.deepEqual(returns.refused,[]);
  const motion = settle(returns.world,"motion","1923-05-16",division);
  assert.deepEqual(motion.refused,[]);
  const events = [campaign.event,returns.event,motion.event];
  const saved = retain(opening,events,"1923-05-16");
  const after = view(saved,"1923-05-16");
  assert.equal(after.confidence.passed,false);
  assert.equal(after.formation.status,"talks");
  assert.equal(after.activity[0].act,"debate");
  assert.equal(saved.politicalElectionCalendar.pending.length,0);
  assert.equal(saved.politicalElectionCalendar.records[0].status,"confirmed");
  assert.deepEqual(saved.politicalActors.byPolity.North.government.headOfGovernment,
    opening.politicalActors.byPolity.North.government.headOfGovernment);
  const prefix = retain(opening,[campaign.event],date);
  assert.equal(view(prefix).formation,null);
  assert.equal(view(prefix).confidence,null);
  assert.equal(view(prefix).contests.length,1);
  const replay = retain(saved,[motion.event],"1923-05-16");
  assert.deepEqual(replay.politicalRecords,saved.politicalRecords);
});

test("Curation cannot keep negotiations whose ballot was removed", () => {
  const opening = normalizeWorldState(world());
  const electionId = view(opening).contests[0].id;
  const returns = settle(opening,"returns","1923-05-15",{kind:"election",electionId,electionKind:"legislative",complete:true,totalVotes:1000,
    legislatureIndependentSeats:1,legislatureVacancies:1,
    results:[{partyId:"workers",votes:410,seats:4},{partyId:"farmers",votes:230,seats:2},{partyId:"liberal",votes:360,seats:3}]});
  const talks = settle(returns.world,"talks","1923-05-16",{...formation,electionId});
  assert.deepEqual(talks.refused,[]);
  const cut = retain(opening,[talks.event],"1923-05-16");
  assert.equal(cut.politicalRecords.find(row => row.kind === "formation").status,"pending");
  assert.equal(view(cut,"1923-05-16").formation,null);
});

test("Missing votes on a linked investiture do not install a government", () => {
  const opening = normalizeWorldState(world());
  const government = {kind:"government",act:"investiture",scope:"national",
    headOfGovernment:"New premier",rulingPartyIds:["liberal"],coalitionPartyIds:[]};
  const result = settle(opening,"failed-investiture",date,government,
    {...division,act:"investiture",votes:division.votes.slice(0,2)});
  assert.equal(result.event.politicalOutcomes.find(row => row.kind === "confidence").status,"pending");
  assert.equal(result.event.politicalOutcomes.find(row => row.kind === "government").status,"pending");
  assert.deepEqual(result.operations,[]);
});

test("The new chamber is counted before same-day confidence, even when the division is listed first", () => {
  const opening = normalizeWorldState(world());
  const electionId = view(opening).contests[0].id;
  const result = settle(opening,"first-session","1923-05-15",division,{
    kind:"election",electionId,electionKind:"legislative",complete:true,totalVotes:1000,legislatureIndependentSeats:1,
    legislatureVacancies:1,results:[{partyId:"workers",votes:360,seats:3},{partyId:"farmers",votes:230,seats:2},{partyId:"liberal",votes:410,seats:4}],
  });
  const saved = retain(opening,[result.event],"1923-05-15");
  assert.equal(saved.politicalRecords.find(row => row.kind === "election").status,"confirmed");
  assert.equal(saved.politicalRecords.find(row => row.kind === "confidence").status,"pending");
  assert.deepEqual(saved.politicalActors.byPolity.North.parties.map(p => p.seats),[3,2,4]);
  assert.equal(view(saved,"1923-05-15").chamber.standing,"minority");
  assert.equal(view(saved,"1923-05-15").confidence,null);
});

test("An explicit appointment can follow a passed investiture but not a failed division or absent quorum", () => {
  const opening = normalizeWorldState(world());
  const government = {kind:"government",act:"investiture",scope:"national",
    headOfGovernment:"New premier",rulingPartyIds:["liberal"],coalitionPartyIds:[]};
  const ballot = {...division,act:"investiture"};
  const failed = settle(opening,"failed",date,government,ballot);
  assert.equal(failed.event.politicalOutcomes.find(row => row.kind === "government").status,"pending");
  const rule = opening.politicalActors.byPolity.North.government.confidenceRules;
  rule.method = "simple";
  rule.quorum = 10;
  const noQuorum = settle(opening,"inquorate",date,government,ballot);
  assert.equal(noQuorum.event.politicalOutcomes.find(row => row.kind === "government").status,"pending");
  rule.quorum = 6;
  const passed = settle(opening,"passed",date,government,ballot);
  assert.deepEqual(passed.refused,[]);
  const saved = retain(opening,[passed.event],date);
  assert.deepEqual(saved.politicalActors.byPolity.North.government.rulingPartyIds,["liberal"]);
  assert.equal(view(saved).chamber.standing,"minority");
});

test("A claimed successful investiture alone cannot bypass a declared confidence law", () => {
  const opening = normalizeWorldState(world());
  const proposal = {kind:"government",act:"investiture",scope:"national",successful:true,
    headOfGovernment:"New premier",rulingPartyIds:["liberal"],coalitionPartyIds:[]};
  const claims = [
    proposal,
    {kind:"leadership",act:"investiture",scope:"national",office:"headOfGovernment",leader:{name:"New premier"}},
    {kind:"coalition",act:"investiture",scope:"national",rulingPartyIds:["liberal"],coalitionPartyIds:[]},
  ];
  for (const claim of claims) {
    const report = settle(opening,claim.kind+"-vote",date,claim);
    assert.equal(report.event.politicalOutcomes[0].status,"pending",claim.kind);
    assert.deepEqual(report.operations,[]);
  }
});

test("An interrupted political projection cannot retain a division after its stop date", () => {
  const opening = normalizeWorldState(world());
  const early = settle(opening,"first",date,division);
  const later = settle(early.world,"second","1923-04-16",{...division,act:"confidence"});
  const retained = advancePoliticalTurn(opening,[early.event,later.event],{
    originWorld:opening,originDate:"1923-04-14",targetDate:date,
  });
  assert.deepEqual(retained.politicalRecords.map(row => row.eventId),["first"]);
});

test("a certified executive ballot remains available for a later inauguration after leaving the calendar",()=>{
  const w = world();
  const brief = (at = date) => JSON.parse(campaignBrief(w,{originDate:at,targetDate:"1923-05-04"}).split("\n")[1])[0];
  const certified = {kind:"head-of-state",scope:"national",outcome:"held",id:"executive",winnerId:"candidate"};
  record(w,"election",certified);
  record(w,"election",vote);
  assert.equal(view(w).lastElection.id,"prior");
  assert.equal(brief().nextStep,"accession");
  assert.equal(brief().electionId,"executive");
  assert.equal(brief().office,"headOfState");
  assert.equal(brief().winnerId,"candidate");
  assert.equal(brief().status,"certified");
  assert.equal(brief("1923-04-14").winnerId,undefined);
  record(w,"leadership",{act:"inauguration",electionId:"executive",headOfState:{id:"candidate"}},"1923-04-17");
  assert.equal(brief("1923-04-16").winnerId,"candidate");
  assert.equal(brief("1923-04-17").winnerId,undefined);
  assert.equal(view(w,"1923-04-17").inauguration,undefined);
  record(w,"election",{...certified,id:"newer",winnerId:"next"},"1923-04-18");
  assert.equal(brief("1923-04-18").electionId,"newer");
  record(w,"succession",{act:"accession",headOfState:{name:"Other"}},"1923-04-19");
  assert.equal(brief("1923-04-19").winnerId,undefined);
});

test("public campaign context distinguishes simulated shares from counted voters and electors", () => {
  const w = world();
  record(w,"election",{...vote,simulated:true,voteScale:10000,totalVotes:10000,
    results:[{partyId:"farmers",votes:4907,seats:4},{partyId:"workers",votes:5093,seats:5}]});
  const result = view(w).lastElection;
  assert.equal(result.simulated,true);
  assert.equal(result.totalVotes,undefined);
  assert.deepEqual(result.results.map(r=>[r.voteShare,r.votes]),[[49.07,undefined],[50.93,undefined]]);
  const counted = world();
  record(counted,"election",{...vote,totalVotes:22});
  assert.equal(view(counted).lastElection.totalVotes,22);
  assert.equal(view(counted).lastElection.results[0].votes,22);
});

test("partial breakdowns can prove control without authorizing votes or inventing opposition seats",()=>{
  const w = world();
  const a = w.politicalActors.byPolity.North;
  delete a.parties[2].seats;
  assert.equal(view(w).chamber.standing,"majority");
  assert.equal(view(w).chamber.oppositionSeats,null);
  assert.equal(view(w).chamber.vacancies,null);
  assert.equal(ask(w,division).status,"pending");
  a.parties[0].seats = 3;
  assert.equal(view(w).chamber.standing,"unknown");
  a.parties[0].seats = 1;
  a.parties[2].seats = 5;
  assert.equal(view(w).chamber.standing,"unknown");
  a.parties[0].seats = 0;
  a.parties[2].seats = 6;
  assert.equal(view(w).chamber.standing,"minority");
  a.parties[2].seats = 9;
  assert.equal(view(w).chamber.standing,"unknown");
});

test("campaign briefs never publish a later poll or hidden roster",()=>{
  const w=world();
  const options={originDate:date,targetDate:"1923-05-21"};
  const a=w.politicalActors.byPolity.North;
  a.parties[0].support={percent:17.2,date:"1923-04-16"};
  assert.match(campaignBrief(w,options),/workers/);
  assert.doesNotMatch(campaignBrief(w,options),/17\.2/);
  a.parties[0].hidden=true;
  assert.doesNotMatch(campaignBrief(w,options),/workers|governmentSeats/);
});
