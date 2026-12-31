/*! erafield - generated political reports at admission and after a reload. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { normalizeEvents, normalizeWorldState, applyEventImpactsToWorld } from "../../runtime/gameState.js";
import { normalizePoliticalProposalField } from "./politicalOutcomeWire.js";
import { prepareJumpAnswer } from "./jumpAnswerPipeline.js";
import { normalizeGameplayPayload } from "./gameplaySchemas.js";
import { preparePoliticalClaimContext, politicalImpactCompletenessIssues } from "./politicalImpactCompleteness.js";
import { settlePoliticalTurnEvent, bindPoliticalProof, finalizePoliticalReports } from "./politicalTurn.js";
import { recoverGeneratedStrategy, duplicatesCountryStat } from "./strategyRecovery.js";
import { politicalReaderEvents, politicalHistoryForDisplay } from "./politicalReportStatus.js";
import { runElectionResolutionPass } from "./electionResolutionPass.js";
import { buildPoliticalDashboard } from "../GameUI/politicalWorldDashboard.js";

const key = "East", date = "2014-04-06", originDate = "2014-04-05";
const makeWorld = () => normalizeWorldState({
  customRegions:true,ownerCodes:[key],polityOverrides:{East:{name:key,status:"active"}},
  countryStats:{East:{customStats:{internalSecurity:72}}},
  politicalActors:{byPolity:{East:{polityKey:key,goals:["Stay neutral"],
    politicalSystem:{type:"parliamentary_republic",representation:"electoral"},
    parties:[{id:"a",name:"One",seats:6},{id:"b",name:"Two",seats:4}],
    government:{form:"Republic",legislatureSeats:10,nextElection:date},
  }}},
});
const pack = args => ({op:"set-strategy",polityKey:key,argsJson:JSON.stringify(args)});
const update = () => ({operation:"update",code:key,stats:{customStats:{internalSecurity:62}}});
const report = () => ({
  id:"segment-1-event-1",date,title:"Security services warn of unrest",description:"The cabinet received a report.",
  concerns:[key],politicalClaims:"",politicalProposals:"",impacts:{
    politicalActorOps:[pack({patch:{internalSecurity:62}})],polityChanges:[update()],
    reports:[{op:"create",reportId:"assessment",title:"Assessment",body:"Private details",visibleTo:[key]}],
    politicalPressureSignals:[{polityKey:key,issue:"authoritarianism",direction:"positive",intensity:"moderate",contentious:false}],
  },
});

test("identical country indicator in the wrong slot is audited once with the report intact",()=>{
  const world = makeWorld(), before = structuredClone(world);
  const candidate = normalizeGameplayPayload("jumpForward",{events:[report()]});
  const [event] = candidate.events;
  const claimContext = preparePoliticalClaimContext(candidate,{partial:true});
  const settled = settlePoliticalTurnEvent(world,event,{claimContext,nativeScheduledElections:true});
  assert.deepEqual(settled.operations,[]);
  assert.deepEqual(settled.refused,[]);
  assert.deepEqual(settled.adjusted,[{op:"set-strategy",polityKey:key,duplicateStat:true}]);
  assert.deepEqual(world,before);
  const issues = politicalImpactCompletenessIssues(candidate,{world,claimContext});
  assert.deepEqual(issues,[]);
  finalizePoliticalReports(candidate,issues,claimContext);
  const retained = normalizeEvents([event]);
  bindPoliticalProof(retained,[],{country:key},world);
  assert.equal(retained[0].title,report().title);
  assert.equal(retained[0].description,report().description);
  assert.equal(retained[0].impacts.reports.length,1);
  assert.equal(retained[0].impacts.politicalActorOps.length,0);
  assert.equal(Boolean(retained[0].politicalOutcomeIncomplete),false);
  const {world:after} = applyEventImpactsToWorld({world,events:retained,requirePoliticalActorOps:true});
  assert.equal(after.countryStats.East.customStats.internalSecurity,62);
  assert.deepEqual(after.politicalActors.byPolity.East.goals,world.politicalActors.byPolity.East.goals);
});

test("a conflicting, foreign, ambiguous or unknown statistic cannot disappear into the duplicate exception",()=>{
  for(const change of [
    (e,op)=>{op.argsJson='{"patch":{"internalSecurity":41}}';},
    (e,op)=>{op.argsJson='{"patch":{"internalSecurity":99,"internalSecurity":62}}';},
    (e,op)=>{op.argsJson='{"patch":{"internalSecurity":62,"goals":["extra"]}}';},
    (e,op)=>{op.argsJson='{"patch":{"unrelated":62}}';e.impacts.polityChanges[0].stats.customStats.unrelated=62;},
    e=>{e.impacts.polityChanges[0].code="West";}, e=>{e.impacts.polityChanges[0].operation="create";},
    e=>{e.impacts.polityChanges.push(update());},e=>{e.impacts.polityChanges=[];},
    e=>{e.impacts.polityChanges[0].stats.indices={internalSecurity:72};},
    e=>{e.scriptedBeat="authored";},e=>{e.politicalClaims="East~strategy";},
  ]){
    const e=report(),[op]=e.impacts.politicalActorOps;
    change(e,op);
    assert.equal(duplicatesCountryStat(op,e),false);
    assert.ok(recoverGeneratedStrategy(op).error);
    const settled=settlePoliticalTurnEvent(makeWorld(),e);
    assert.equal(settled.operations.length,0);
    assert.ok(settled.refused.length);
  }
});

test("a generated strategy list uses the native writer and does not infer a goal from the news",()=>{
  const world=makeWorld(),e=report();
  e.impacts.politicalActorOps=[pack({strategy:{goals:["Open the harbour"]}})];
  const result=settlePoliticalTurnEvent(world,e);
  assert.equal(result.refused.length,0);
  assert.deepEqual(result.world.politicalActors.byPolity.East.goals,["Open the harbour"]);
  assert.deepEqual(JSON.parse(result.operations[0].argsJson),{patch:{goals:["Open the harbour"]}});
  const scripted=report();
  scripted.scriptedBeat="scenario";
  scripted.impacts.politicalActorOps=[pack({goals:["Ignore the scenario"]})];
  assert.equal(settlePoliticalTurnEvent(world,scripted).operations.length,0);
});

test("jump and auto keep validated declarations bound through transport, sort and shallow cloning", () => {
  for (const task of ["jumpForward","autoJumpForward"]) {
    const world = makeWorld();
    const make = (id,day,politicalClaims) => ({
      id,date:day,concerns:[key],title:"Election victory denied",description:"The election was postponed?",
      politicalClaims,impacts:{politicalActorOps:[]},
    });
    const answer = {summary:"News",stopDate:date,events:[
      make("declared",date,"East~legislative-election-result"),
      make("campaign",originDate,""),
    ]};
    const candidate = prepareJumpAnswer(task,answer).payload;
    const claimContext = preparePoliticalClaimContext(candidate,{partial:true});
    assert.equal(claimContext.error,"");
    const [campaign,declared] = candidate.events.reverse().map(event => ({...event}));
    const settle = event => settlePoliticalTurnEvent(world,event,{claimContext,nativeScheduledElections:true});
    assert.deepEqual(settle(campaign).refused,[]);
    assert.equal(campaign.title,"Election victory denied");
    assert.equal(settle(declared).refused[0].op,"election");
    assert.equal(declared.politicalOutcomes[0].polityKey,key);
    assert.equal(declared.politicalOutcomes[0].status,"pending");
    assert.equal(campaign.politicalOutcomes,undefined);
    assert.deepEqual(world.politicalActors.byPolity.East.parties.map(p=>p.seats),[6,4]);
  }
});

test("missing and malformed declarations cannot sneak offices or a seat allocation past native admission",()=>{
  for (const claims of ["","1~East~not-a-real-effect","1~West~head-of-state","1~East~strategy"]) {
    const world = makeWorld(), actor = world.politicalActors.byPolity.East;
    actor.government.nextElection = "2030-01-01";
    actor.government.headOfState = "Current";
    const op = (op,args) => ({op,polityKey:key,argsJson:JSON.stringify(args)});
    const poll=op("set-party-support",{partyId:"a",percent:56});
    const event = {id:"legacy",date,title:"News",description:"News.",concerns:[key],
      impacts:{politicalActorOps:[
        op("replace-leader",{office:"headOfState",leader:"New"}),
        op("set-government",{patch:{headOfState:"New"}}),
        op("update-party",{partyId:"a",patch:{seats:8}}),
        op("update-party",{partyId:"b",patch:{seats:2}}),
        poll,
      ]}};
    const candidate = {events:[event],politicalClaims:claims};
    const claimContext = preparePoliticalClaimContext(candidate,{partial:true});
    const result = settlePoliticalTurnEvent(world,event,{claimContext,nativeScheduledElections:true});
    assert.deepEqual(result.operations,[poll]);
    assert.equal(result.refused.length,4);
    assert.equal(result.world.politicalActors.byPolity.East.government.headOfState,"Current");
    assert.deepEqual(result.world.politicalActors.byPolity.East.parties.map(p=>p.seats),[6,4]);
  }
});

test("rejected count diagnostics require a unique deadline and an independent matching native issue", () => {
  const count = {kind:"election",results:[{partyId:"a",seats:8}]};
  const appointment = {kind:"leadership",leader:{name:"Intruder"}};
  const issue = {index:0,kind:"election-result",polityKey:key,expected:["party seat result"]};
  function inspect({rows=[count,appointment],day=date,concerns=[key],problem=issue,extra=false} = {}) {
    const world=makeWorld();
    if (extra) world.politicalActors.byPolity.East.government.electionCalendar=[
      {kind:"legislative",scope:"national",contestId:"other",earliestDate:date,latestDate:date},
    ];
    const event = {id:"notice",date:day,title:"Unverified",description:"Unverified",concerns,
      impacts:{politicalProposals:rows.map(row=>JSON.stringify(row))}};
    normalizePoliticalProposalField(event,structuredClone(event));
    const result=settlePoliticalTurnEvent(world,event,{nativeScheduledElections:true});
    assert.deepEqual(result.operations,[]);
    assert.ok(result.refused.length);
    event.politicalOutcomeIncomplete=true;
    finalizePoliticalReports({events:[event]},[problem]);
    assert.ok(event.politicalOutcomes.every(row=>row.status==="pending"));
    assert.doesNotMatch(JSON.stringify(event),/Intruder|Unverified|partyId/);
    return event.politicalOutcomes[0]?.result;
  }
  assert.equal(inspect().op,"election");
  for (const config of [
    {rows:[appointment]}, {rows:[count,count]}, {rows:[count,appointment,appointment]},
    {rows:[{...count,polityKey:"West"}]}, {rows:[{...count,results:[{partyId:"a",seats:-1}]}]},
    {day:originDate}, {extra:true}, {concerns:[key,"West"]},
    {problem:{...issue,id:"other"}}, {problem:{...issue,polityKey:"West"}},
    {problem:{...issue,kind:"leadership",expected:["headOfState"]}},
  ]) assert.notEqual(inspect(config).op,"election");
});

test("campaign news with a map link coexists with one election result",async()=>{
  const world=makeWorld(),event={id:"campaign",date,kind:"world",source:"ai",concerns:[key],
    title:"Final tour of the campaign",digest:"The leader concludes the campaign ahead of elections.",
    description:"The premier concluded his final major campaign tour in the capital on the eve of the elections.",
    places:[{kind:"city",name:"Capital",lat:47,lng:19}],impacts:{}};
  const settled=settlePoliticalTurnEvent(world,event,{nativeScheduledElections:true});
  assert.deepEqual(settled.refused,[]);
  const resolved=await runElectionResolutionPass({world,originDate,targetDate:date,payload:{events:[event]}});
  assert.equal(resolved.generated.length,1);
  assert.equal(resolved.events.length,2);
  assert.equal(resolved.events[0],event);
  assert.equal(resolved.events[0].places[0].name,"Capital");
  assert.equal(resolved.events[1].politicalOutcomes[0].status,"confirmed");
});

test("existing saves hide only a stale same-turn warning. Public history retains every other refusal.",()=>{
  const world=makeWorld(), dated="event-ai-r0004-20140406-";
  const issue={id:"legacy",eventId:dated+"005",date,polityKey:key,status:"pending",kind:"legacy",
    reason:"The election report has no corresponding certified outcome.",result:{op:"election"}};
  const held={id:"held",eventId:dated+"007",date,polityKey:key,status:"confirmed",kind:"election",
    result:{id:"ballot",kind:"legislative",scope:"national",outcome:"held",simulated:true}};
  const notice={id:issue.eventId,date,source:"ai",kind:"world",concerns:[key],politicalOutcomeIncomplete:true,
    places:[{kind:"city",name:"Capital",lng:19,lat:47}],politicalOutcomes:[issue],impacts:{}};
  const article={id:held.eventId,date,source:"ai",kind:"politics",concerns:[key],politicalOutcomes:[held],impacts:{}};
  const events=[notice,article],records=[issue,held];
  const before=structuredClone(events);
  assert.deepEqual(politicalHistoryForDisplay(records),[held]);
  assert.equal(politicalReaderEvents(events),events);
  assert.equal(politicalReaderEvents(events,{complete:true,focusId:notice.id}),events);
  const visible=politicalReaderEvents(events,{complete:true});
  assert.equal(visible.length,1);
  assert.equal(visible[0].places[0].name,"Capital");
  assert.deepEqual(events,before);
  world.politicalRecords=records;
  assert.equal(buildPoliticalDashboard({world,polityKey:key,date,viewerPolity:"West"}).pending.length,0);
  for(const change of [{eventId:"event-ai-r0005-20140406-007"},{polityKey:"West"},{status:"partial"},
    {date:"2014-04-07"},{result:{...held.result,simulated:false}},{result:{...held.result,outcome:"deferred"}}]){
    assert.equal(politicalHistoryForDisplay([issue,{...held,...change}]).length,2);
  }
  assert.equal(politicalHistoryForDisplay([issue,held,{...held,id:"other",eventId:dated+"008"}]).length,3);
  assert.equal(politicalHistoryForDisplay([{...issue,result:{op:"set-strategy"}},held]).length,2);
});

test("old incomplete reports use public effects only and suppress stale claims and quotes",()=>{
  const old=report();
  delete old.impacts.politicalActorOps;
  old.politicalOutcomeIncomplete=true;
  old.politicalOutcomes=[{id:"pending",status:"pending",eventId:old.id,date,kind:"legacy",polityKey:key,result:{op:"set-strategy"}}];
  old.quote={text:"unverified quote"};
  const before=structuredClone(old);
  const [visible]=politicalReaderEvents([old],{complete:true});
  assert.match(visible.title,/Internal security.*62/);
  assert.equal(visible.quote,undefined);
  assert.doesNotMatch(visible.description,/Private|unverified/);
  assert.deepEqual(old,before);
});
