/*! erafield (election calendar regressions) - AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState } from "./gameState.js";
import { advanceElectionCalendar, normalizeElectionCalendar, planPoliticalElections, competingChamberBallot } from "./politicalElectionCalendar.js";

const window = (kind,date) => ({kind,status:"scheduled",earliestDate:date,latestDate:date});
const period = {originDate:"2028-01-01",targetDate:"2028-03-01"};
const campaign = schedules => ({
  customRegions:true, ownerCodes:Object.keys(schedules),
  polityOverrides:Object.fromEntries(Object.keys(schedules).map(name => [name,{name,code:name,status:"active"}])),
  politicalActors:{byPolity:Object.fromEntries(Object.entries(schedules).map(([polityKey,nextElection]) =>
    [polityKey,{polityKey,government:{nextElection}}]))},
});
const operation = (row,outcome,reason,nextElection) => ({
  op:"set-government",polityKey:row.polityKey,
  argsJson:JSON.stringify({patch:{nextElection},electionResolution:{id:row.id,kind:row.kind,reason,outcome}}),
});

test("Every active polity survives the prompt limit, including leap months and long overdue windows", () => {
  const world = campaign({
    ...Object.fromEntries(Array.from({length:40},(_,i) => ["State "+i,"2028-02"])),
    Old:"2001",Future:"2029",Unknown:"after the war",Inactive:"2025",
    None:{status:"none",kind:"legislative",reason:"No chamber."},
  });
  world.polityOverrides.Inactive.status = "dissolved";
  const before = structuredClone(world);
  const plan = planPoliticalElections(world,period);
  assert.equal(plan.length,41);
  assert.equal(plan[0].status,"overdue");
  assert.equal(plan[1].latestDate,"2028-02-29");
  assert.equal(plan[1].kind,"unspecified");
  assert.equal(planPoliticalElections(world,{...period,targetDate:"2028-02-05"})[1].status,"open-window");
  const calendar = advanceElectionCalendar(world,[],period).politicalElectionCalendar;
  assert.equal(calendar.pending.length,42);
  assert.deepEqual(normalizeElectionCalendar(JSON.parse(JSON.stringify(calendar))),calendar);
  assert.deepEqual(world,before);
});

test("Simultaneous national and local obligations have stable scoped identities and survive retries", () => {
  const world = campaign({A:window("legislative","2028-02-10")});
  const executive = window("head-of-state","2028-02-10");
  world.politicalActors.byPolity.A.government.electionCalendar = [
    executive,{...executive,scope:"local",contestId:"east"},{...executive,scope:"local",contestId:"west"},
  ];
  const plan = planPoliticalElections(world,period);
  assert.equal(new Set(plan.map(row => row.id)).size,4);
  const row = plan.find(item => item.kind === "head-of-state" && item.scope === "national");
  const result = {...row,status:"partial",winnerId:"candidate",date:"2028-02-10"};
  const event = {date:result.date,politicalOutcomes:[{kind:"election",status:"partial",result}]};
  const first = advanceElectionCalendar(world,[event],period);
  const replay = advanceElectionCalendar(first,[event],period);
  assert.deepEqual(first,replay);
  assert.equal(replay.politicalElectionCalendar.records.length,1);
  assert.equal(planPoliticalElections(replay,period).find(item => item.id === row.id).partial.winnerId,"candidate");
  const confirmed = {...result,status:"confirmed",outcome:"held",reason:"Certified.",
    nextElection:{kind:row.kind,status:"unknown",reason:"No successor date."}};
  const final = advanceElectionCalendar(replay,[{date:result.date,politicalOutcomes:[
    {kind:"election",status:"confirmed",result:confirmed},
  ]}],period);
  assert.equal(planPoliticalElections(final,period).length,3);
  assert.equal(final.politicalElectionCalendar.records[0].status,"confirmed");
  assert.deepEqual(advanceElectionCalendar(final,[event],period),final);
});

test("Only committed schedule operations advance a primary obligation through snap and deferral", () => {
  const originWorld = campaign({A:window("legislative","2028-10-10")});
  const full = {...period,targetDate:"2028-12-31",originWorld};
  const snap = window("legislative","2028-03-01");
  const delayed = {...window("legislative","2028-04-04"),reason:"Flood."};
  const world = campaign({A:delayed});
  const first = planPoliticalElections(originWorld,full)[0];
  const second = planPoliticalElections(campaign({A:snap}),full)[0];
  const events = [
    {date:"2028-02-01",impacts:{politicalActorOps:[operation(first,"superseded","Dissolution.",{...snap,reason:"Dissolution."})]}},
    {date:"2028-02-15",impacts:{politicalActorOps:[operation(second,"deferred","Flood.",delayed)]}},
  ];
  const fullCalendar = advanceElectionCalendar(world,events,full).politicalElectionCalendar;
  assert.deepEqual(fullCalendar.records.map(row => row.outcome),["superseded","deferred"]);
  assert.equal(fullCalendar.pending[0].earliestDate,delayed.earliestDate);
  const prefix = advanceElectionCalendar(campaign({A:snap}),events,{...full,targetDate:"2028-02-02"});
  assert.equal(prefix.politicalElectionCalendar.records.length,1);
  assert.equal(prefix.politicalElectionCalendar.pending[0].id,second.id);
  const rejected = advanceElectionCalendar(originWorld,[{date:"2028-02-01",impacts:{
    politicalActorOps:[operation(first,"deferred","Flood.",delayed)]}}],full);
  assert.equal(rejected.politicalElectionCalendar.records.length,0);
  assert.equal(rejected.politicalElectionCalendar.pending[0].id,first.id);
});

test("Malformed or reversed dates, duplicate imports and forged primary summaries fail closed", () => {
  const world = campaign({A:window("head-of-state","2028-02-01")});
  const row = planPoliticalElections(world,period)[0];
  const malformed = {...row,latestDate:"2028-02-31"};
  assert.equal(normalizeElectionCalendar({pending:[malformed,row,row,{...row,id:"stale"}]}).pending.length,1);
  assert.equal(planPoliticalElections(world,{...period,targetDate:"2027-01-01"}).length,0);
  const result = {...row,status:"confirmed",date:"2028-02-01",reason:"Vote",outcome:"held",
    nextElection:{status:"unknown",kind:row.kind,reason:"Date unknown."}};
  const interrupted = advanceElectionCalendar(world,[{
    date:result.date,politicalOutcomes:[{kind:"election",status:"confirmed",result}],
  }],period);
  assert.deepEqual(interrupted.politicalElectionCalendar.records,[]);
  assert.equal(interrupted.politicalElectionCalendar.pending[0].id,row.id);
});

test("An operation refused at native application cannot close the still-current primary window", () => {
  const world = campaign({A:window("legislative","2028-02-01")});
  const row = planPoliticalElections(world,period)[0];
  const op = operation(row,"held","Claimed.",{status:"unknown",kind:row.kind,reason:"Unknown date."});
  const updated = advanceElectionCalendar(world,[{date:"2028-02-01",impacts:{politicalActorOps:[op]}}],period);
  assert.deepEqual(updated.politicalElectionCalendar.records,[]);
  assert.equal(planPoliticalElections(updated,period)[0].id,row.id);
});

test("Save normalization preserves electoral rules, supplemental windows and certified partial returns", () => {
  const vote = window("legislative","2028-02-01");
  const world = campaign({A:vote});
  const government = world.politicalActors.byPolity.A.government;
  government.electionRules = {system:"pr",method:"dhondt",thresholdPercent:3};
  government.electionCalendar = [{
    ...vote,kind:"head-of-state",rules:{system:"indirect",method:"majority",electorCount:100},
  }];
  world.politicalElectionCalendar = {pending:[{
    ...vote,scope:"local",polityKey:"A",contestId:"D",rules:{system:"plurality"},
  }]};
  const {id} = planPoliticalElections(world,period).find(row => row.kind === "head-of-state");
  const result = {id,polityKey:"A",date:"2028-02-01",kind:"head-of-state",status:"partial",winnerId:"c"};
  const event = {date:result.date,politicalOutcomes:[{kind:"election",status:"partial",result}]};
  const committed = advanceElectionCalendar(world,[event],period);
  const loaded = normalizeWorldState(JSON.parse(JSON.stringify(committed)));
  assert.equal(loaded.politicalElectionCalendar.pending.length,3);
  assert.equal(loaded.politicalElectionCalendar.records[0].winnerId,"c");
  assert.deepEqual(planPoliticalElections(loaded,period),planPoliticalElections(committed,period));
});

test("supplemental return cannot change its scheduled scope or identify a different polity", () => {
  const world = campaign({A:"2030",B:"2030"});
  world.politicalActors.byPolity.A.government.electionCalendar = [{...window("head-of-state","2028-02-01"),scope:"local"}];
  const row = planPoliticalElections(world,period)[0];
  const result = {...row,status:"confirmed",date:"2028-02-01",reason:"Vote",outcome:"held",
    nextElection:{status:"unknown",kind:row.kind,reason:"Date unknown."}};
  for (const [polityKey,scope] of [["A","national"],["B","local"]]) {
    const event = {date:result.date,politicalOutcomes:[{polityKey,kind:"election",status:"confirmed",result:{...result,scope}}]};
    assert.deepEqual(advanceElectionCalendar(world,[event],period).politicalElectionCalendar.records,[]);
  }
});

test("One chamber accepts a simultaneous executive contest but cannot be allocated twice", () => {
  const day = "2028-02-10";
  const world = campaign({A:window("legislative",day)});
  const gov = world.politicalActors.byPolity.A.government;
  gov.electionCalendar = [window("head-of-state",day),{...window("legislative",day),scope:"local",contestId:"town"}];
  const windows = planPoliticalElections(world,period);
  const primary = windows.find(row => row.primary);
  assert.equal(competingChamberBallot(world,windows,primary,day),false);
  gov.electionCalendar.push({...window("legislative",day),contestId:"other"});
  const all = planPoliticalElections(world,period);
  assert.equal(competingChamberBallot(world,all,primary,day),true);
  const other = all.find(row => row.contestId === "other");
  world.politicalElectionCalendar = {records:[{...other,status:"confirmed",outcome:"held",heldDate:day,date:period.targetDate}]};
  assert.equal(competingChamberBallot(world,windows,primary,day),true);
  assert.equal(competingChamberBallot(world,windows,primary,"2028-02-11"),false);
});
