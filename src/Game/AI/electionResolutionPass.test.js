/*! erafield - the election pass uses the same settlement and replay as ordinary jumps. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { createJumpBudget, SKIP_SPENDERS } from "./requestBudget.js";
import { refreshElectionSummary, planElectionReturns, runElectionResolutionPass } from "./electionResolutionPass.js";
import { settlePoliticalTurnEvent, advancePoliticalTurn, bindPoliticalProof, verifyPoliticalProof } from "./politicalTurn.js";
import { normalizeWorldState, normalizeEvents, applyEventImpactsToWorld } from "../../runtime/gameState.js";
import { allocateCanonicalTurnEventIds } from "../../runtime/eventIdentity.js";
import { dedupeGeneratedEvents } from "../../runtime/eventDedup.js";
import { planPoliticalElections } from "../../runtime/politicalElectionCalendar.js";

const originDate = "2014-04-05", targetDate = "2014-04-06";
const period = {originDate,targetDate};
const country = (polityKey,kind,day=targetDate) => ({
  polityKey, politicalSystem:{type:kind==="head-of-state"?"presidential_republic":"parliamentary_republic",representation:"electoral"},
  parties:[{id:"a",name:"One",seats:6,leader:{id:"ana",name:"Ana Vale"},support:{percent:61}},{id:"b",name:"Two",seats:4,leader:{id:"bea",name:"Bea Reed"},support:{percent:39}}],
  government:{form:"Republic",headOfState:{name:"Incumbent",id:"inc"},headOfGovernment:{name:"Incumbent",id:"inc"},
    legislatureSeats:10,nextElection:day,...(kind?{nextElectionKind:kind}:{})},
});
const seed = () => normalizeWorldState({
  customRegions:true,ownerCodes:["East","West"],
  polityOverrides:{East:{name:"East",status:"active"},West:{name:"West",status:"active"}},
  politicalActors:{byPolity:{East:country("East","head-of-state"),West:country("West")}},
});
const budget = (cap=3)=>createJumpBudget({cap,only:SKIP_SPENDERS});
const run = (world,params={})=>runElectionResolutionPass({world,...period,state:{},budget:budget(),...params});
const record = (world,key)=>world.politicalActors.byPolity[key];
const replay = (world,events,through=targetDate)=>{
  const retained = allocateCanonicalTurnEventIds({existingEvents:[],newEvents:normalizeEvents(events),round:4}).events;
  bindPoliticalProof(retained,[],{country:"West"},world);
  const merged = applyEventImpactsToWorld({world,events:retained,requirePoliticalActorOps:true});
  verifyPoliticalProof(retained,JSON.parse(JSON.stringify(retained)));
  return advancePoliticalTurn(merged.world,retained,{originDate,targetDate:through,originWorld:world});
};

const ambiguous = () => {
  const world = seed();
  delete record(world,"East").government.nextElectionKind;
  record(world,"East").government.nextElection = targetDate;
  return world;
};
const answer = async ({userMessage}) => ({contests:JSON.parse(userMessage).contests
  .map(({polityKey,electionId})=>({polityKey,electionId,electionKind:"legislative"}))});
const countries = result => result.generated.map(event=>event.concerns[0]);

test("both omitted deadlines settle without provider capacity, survive replay and do not install a government",async()=>{
  const world=seed(), original=structuredClone(world), funds=budget(2);
  funds.reserve("institutionBallots",1);
  funds.take("jump");
  let calls=0;
  const result=await run(world,{budget:funds,execute:()=>{calls++;}});
  assert.equal(calls,0);
  assert.equal(funds.spent,1);
  assert.equal(funds.reserved,1);
  assert.deepEqual(countries(result),["East","West"]);
  assert.deepEqual(result.unresolved,[]);
  assert.deepEqual(world,original);
  for (const event of result.events) {
    assert.equal(event.date,targetDate);
    assert.equal(event.politicalProposals,undefined);
    assert.equal(event.politicalOutcomes[0].status,"confirmed");
    assert.equal(dedupeGeneratedEvents([event],[{...event,id:"duplicate"}]).length,0);
  }
  const after = normalizeWorldState(JSON.parse(JSON.stringify(replay(world,result.events))));
  assert.equal(after.politicalElectionCalendar.records.length,2);
  assert.equal(after.politicalElectionCalendar.pending.length,0);
  assert.equal(record(after,"West").parties.reduce((n,p)=>n+p.seats,0),10);
  for (const c of ["East","West"]) for (const office of ["headOfState","headOfGovernment"]) {
    assert.deepEqual(record(after,c).government[office],record(original,c).government[office]);
  }
  const vote=after.politicalRecords.find(r=>r.polityKey==="East").result;
  assert.equal(vote.winnerId,"ana");
  assert.equal(vote.results[0].candidateName,"Ana Vale");
  assert.equal(vote.voteScale,10000);
  assert.ok(after.politicalRecords.every(row=>row.eventId.startsWith("event-ai-r0004-")));
  assert.deepEqual(planPoliticalElections(after,period),[]);
  assert.deepEqual((await run(after)).generated,[]);
  assert.deepEqual((await run(world,{priorEvents:result.events})).generated,[]);
  const truncated=replay(world,[],originDate);
  assert.equal(truncated.politicalElectionCalendar.records.length,0);
  assert.equal(record(truncated,"East").government.nextElection,targetDate);
});

test("early stops, open windows, later votes and partial returns stay open without a call",async()=>{
  const world=seed();
  assert.deepEqual((await run(world,{targetDate:originDate})).events,[]);
  const contest=planPoliticalElections(world,period).find(q=>q.polityKey==="East");
  const pending={id:contest.id,polityKey:"East",kind:contest.kind,scope:"national",status:"partial",date:targetDate,reason:"Awaiting counted returns."};
  world.politicalElectionCalendar={pending:[],records:[pending]};
  const completed=await run(world);
  assert.equal(completed.generated.length,2);
  assert.equal(replay(world,completed.events).politicalElectionCalendar.records.filter(r=>r.status==="confirmed").length,2);
  for (const detail of [{heldDate:targetDate},{winnerId:"inc"},{results:[{candidateId:"inc",votes:33}]},
    {totalVotes:100},{finalists:["first","second"]}]) {
    world.politicalElectionCalendar.records=[{...pending,...detail}];
    assert.deepEqual(planElectionReturns(world,period).map(c=>c.polityKey),["West"]);
  }
  for(const date of ["2014-04","2014-08-03"]) {
    record(world,"West").government.nextElection=date;
    assert.deepEqual((await run(world)).events,[]);
  }
});

test("deadlines outrank even the player's backlog, which cannot rewrite subsequent political changes",async()=>{
  const world=seed();
  record(world,"West").government.nextElection="2014-03-16";
  assert.deepEqual(countries(await run(world,{people:["West"]})),["East"]);
  record(world,"East").government.nextElection="2014-05";
  assert.deepEqual((await run(world,{finalSegment:false})).generated,[]);
  const {generated:[late]}=await run(world);
  const result=late.politicalOutcomes[0].result;
  assert.equal(late.date,targetDate);
  assert.equal(result.heldDate,"2014-03-16");
  assert.equal(result.date,targetDate);
  world.politicalRecords=[{id:"support",date:originDate,polityKey:"West",kind:"support",status:"confirmed",result:{}}];
  assert.deepEqual((await run(world)).generated,[]);
});

test("identification takes priority over context in a shared request without private or future evidence",async()=>{
  const world=ambiguous();
  record(world,"East").goals=["PRIVATE_SAMPLE"];
  record(world,"East").parties[0].privateNotes="PRIVATE_SAMPLE";
  const {id:electionId}=planElectionReturns(world,period).find(q=>q.polityKey==="East");
  const development = {kind:"campaign",status:"confirmed",date:originDate,polityKey:"East",
    result:{electionId,summary:"Public campaign evidence"}};
  world.politicalRecords=[development,...[{private:true},{hidden:true},{date:"2014-04-07"},{status:"pending"},
    {polityKey:"West"},{result:{electionId:"unrelated"}},{result:{audience:["East"]}}]
    .map(change=>({...development,...change,result:{electionId,summary:"PRIVATE_SAMPLE",...change.result}}))];
  let request;
  const result=await run(world,{people:["West"],execute:async input=>{request=input;return answer(input);}});
  assert.equal(result.requested,2);
  const [first,second]=JSON.parse(request.userMessage).contests;
  assert.deepEqual([first.polityKey,first.question,second.polityKey,second.question],["East","kind","West","context"]);
  assert.match(request.userMessage,/Public campaign evidence/);
  assert.doesNotMatch(JSON.stringify(request),/PRIVATE_SAMPLE/);
  assert.doesNotMatch(JSON.stringify(first),/West/);
  assert.equal(request.tool.name,"identify_election_contests");
  assert.deepEqual(countries(result),["West","East"]);
  assert.equal(result.generated[1].politicalOutcomes[0].result.kind,"legislative");
  assert.equal(result.generated[1].politicalOutcomes[0].result.results.reduce((n,p)=>n+p.seats,0),10);
});

test("a reply cannot supply counts, unsolicited effects, dates, candidates, offices, prose or foreign identities",async()=>{
  for (const patch of [{electionId:"invented"},{polityKey:"West"},{electionKind:"mayor"},{complete:true},
    {results:[{partyId:"a",seats:8},{partyId:"b",seats:8}]},{candidatePartyIds:["a","b"]},{assumesOffice:true},
    {headOfState:"New leader"},{operations:[]},{heldDate:"2014-04-07"},{winnerId:"inc"},{totalVotes:101},
    {nextElection:"2030"},{title:"fake result"},"duplicates","oversize","events","legacy",null]) {
    const world=ambiguous();
    const result=await run(world,{execute:async input=>{
      const {contests:[row]}=await answer(input);
      if (patch==="duplicates") return {contests:[row,row]};
      if (patch==="oversize") return {contests:[row,{},{}]};
      if (patch==="events") return {contests:[row],events:[]};
      if (patch==="legacy") return {returns:[row]};
      return patch && {contests:[{...row,...patch}]};
    }});
    assert.deepEqual(countries(result),["West"]);
    assert.equal(result.unresolved.length,1);
    assert.equal(record(world,"East").government.nextElection,targetDate);
    assert.match(result.events.find(e=>e.concerns[0]==="East").description,/office or chamber/);
    assert.doesNotMatch(JSON.stringify(result.events),/fake result|New leader/);
  }
});

test("an optional question respects reserved slots, cancellation and a single attempt across segments",async()=>{
  const world=ambiguous(),state={},funds=budget();
  const fail=async()=>{throw new Error("transport unavailable")};
  const failed=await run(world,{state,budget:funds,execute:fail});
  assert.equal(failed.failure,"unavailable");
  assert.deepEqual(countries(failed),["West"]);
  assert.equal((await run(world,{state,budget:funds,execute:answer})).attempted,false);
  assert.equal(funds.spent,1);
  const ledger=budget(2);
  ledger.reserve("institutionBallots",1);ledger.take("jump");
  assert.equal((await run(world,{budget:ledger,execute:answer})).attempted,false);
  assert.equal(ledger.reserved,1);
  const timeout=await run(world,{execute:async()=>{throw Object.assign(new Error(),{name:"AbortError",repairStop:true});}});
  assert.equal(timeout.failure,"timeout");
  assert.deepEqual(countries(timeout),["West"]);
  const c=new AbortController();
  await assert.rejects(run(world,{signal:c.signal,execute:async input=>{c.abort();return answer(input);}}),{name:"AbortError"});
  await assert.rejects(run(world,{signal:c.signal}),{name:"AbortError"});
});

test("timeline assertions cannot choose a winner or retain a rejected headline",async()=>{
  const world=seed(), electionId=planElectionReturns(world,period).find(q=>q.polityKey==="East").id;
  const event={id:"claim",kind:"politics",date:targetDate,concerns:["East"],title:"False winner",impacts:{},
    politicalProposals:[{kind:"election",polityKey:"East",electionId,electionKind:"head-of-state",
      heldDate:targetDate,scope:"national",outcome:"held",complete:true,totalVotes:100,direct:true,final:true,
      source:"certified",winnerId:"bea",results:[{candidateId:"ana",votes:3},{candidateId:"bea",votes:97}]}]};
  const control=structuredClone(event);
  settlePoliticalTurnEvent(world,control);
  assert.equal(control.politicalOutcomes[0].status,"confirmed");
  const settled=settlePoliticalTurnEvent(world,event,{nativeScheduledElections:true});
  assert.equal(settled.operations.length,0);
  assert.equal(event.politicalOutcomes[0].status,"pending");
  event.politicalOutcomeIncomplete=true;
  const other={id:"story",date:targetDate,title:"Routine talks",impacts:{}};
  const payload={summary:event.title,events:[other,event]};
  const result=await run(world,{payload});
  assert.equal(result.events.length,3);
  assert.equal(result.events[0],other);
  assert.equal(result.generated[0].politicalOutcomes[0].result.winnerId,"ana");
  payload.events=result.events;
  refreshElectionSummary(payload);
  assert.match(payload.summary,/Routine talks/);
  assert.doesNotMatch(payload.summary,/False winner/);
  assert.equal(replay(world,result.events).politicalRecords.filter(r=>r.status==="confirmed").length,2);
});

test("unsupported district totals have a specific explanation, with no repeat bulletin on the next jump",async()=>{
  const world=seed(),gov=record(world,"West").government;
  gov.nextElectionKind="legislative";
  gov.electionRules={system:"fptp",districts:10};
  const result=await run(world);
  assert.deepEqual(countries(result),["East"]);
  const notice=result.events.find(e=>e.concerns[0]==="West");
  assert.match(notice.description,/district/);
  assert.equal(notice.politicalOutcomes[0].status,"pending");
  const saved=replay(world,result.events);
  assert.equal(record(saved,"West").government.nextElection,targetDate);
  assert.deepEqual((await run(saved,{originDate:targetDate,targetDate:"2014-04-07"})).events,[]);
});

test("a refused election article with a city yields one linked native report and no pending evidence on replay", async () => {
  const world = seed();
  const place = {kind:"city",name:"Budapest",lng:19.02218,lat:47.52572};
  const article = {
    id:"segment-1-event-5",date:targetDate,concerns:["West"],impacts:{actionIds:[],markerOps:[]},
    places:[place],title:"Election result in West awaits confirmation",politicalOutcomeIncomplete:true,
    politicalOutcomes:[{kind:"legacy",status:"pending",id:"legacy-return",date:targetDate,
      polityKey:"West",result:{op:"election"},reason:"The election report has no corresponding certified outcome.",
      eventId:"segment-1-event-5"}],
  };
  const payload = {events:[article],summary:article.title};
  const before = structuredClone(payload);
  const {events,generated} = await run(world,{payload});
  assert.deepEqual(payload,before);
  assert.equal(events.length,2);
  const report = events.find(event => event.concerns[0] === "West");
  assert.ok(generated.includes(report));
  assert.deepEqual(report.places,[place]);
  assert.equal(report.politicalOutcomes[0].status,"confirmed");
  assert.deepEqual(normalizeEvents([report])[0].places,[place]);
  const saved = replay(world,events);
  assert.equal(saved.politicalRecords.length,2);
  assert.ok(saved.politicalRecords.every(row => row.status === "confirmed"));
  const summary = {...payload,events};
  refreshElectionSummary(summary);
  assert.doesNotMatch(summary.summary,/awaits confirmation/);
  const pinned = await run(world,{payload:{...payload,ledger:[{sourceEventIds:[article.id]}]}});
  assert.equal(pinned.events[0],article);
  assert.ok(pinned.generated.every(event => !event.places));
});

const adviceFor = ({polityKey,electionId,electionKind,latestDate})=>({
  polityKey,electionId,electionKind,context:{asOf:latestDate,basis:"historical",confidence:"high",
    factors:[{partyId:"a",condition:"established-advantage"}]},
});
const advise = ({userMessage})=>({contests:JSON.parse(userMessage).contests.map(adviceFor)});

test("advice is optional, bound to the exact public ballot and never changes the role of the native engine",async()=>{
  const world=seed(), ledger=budget(2), state={}, requests=[];
  const base=await run(world);
  const updated=await run(world,{state,budget:ledger,execute:input=>{requests.push(input);return advise(input)}});
  assert.equal(ledger.spent,1);
  assert.equal(requests.length,1);
  assert.ok(requests[0].userMessage.length<=6000);
  assert.equal(updated.requested,2);
  assert.deepEqual(JSON.parse(requests[0].userMessage).contests.map(x=>[x.question,x.electionKind]),
    [["context","head-of-state"],["context","legislative"]]);
  for(const [i,event] of updated.generated.entries()){
    const receipt=event.politicalOutcomes[0].result;
    assert.equal(receipt.explanation.assessment.basis,"historical");
    assert.equal(receipt.explanation.assessment.asOf,targetDate);
    assert.notDeepEqual(receipt.results,base.generated[i].politicalOutcomes[0].result.results);
    assert.equal(receipt.results.reduce((n,x)=>n+x.votes,0),10000);
  }
  assert.equal((await run(world,{state,budget:ledger,execute:advise})).attempted,false);
  assert.equal(ledger.spent,1);
  const timeout=await run(world,{execute:()=>{throw Object.assign(new Error(),{name:"AbortError",repairStop:true});}});
  assert.equal(timeout.failure,"timeout");
  assert.deepEqual(timeout.events,base.events);
  assert.deepEqual((await run(world,{execute:()=>({contests:[]})})).events,base.events);
});

test("reject malformed assessments in full while retaining valid independent advice",async()=>{
  const world=seed(), base=await run(world);
  const factor={partyId:"a",condition:"established-advantage"};
  for (const change of [
    {winnerId:"bea"},{results:[]},{candidatePartyIds:["a","b"]},{finalistPartyIds:["a","b"]},
    {electionKind:"legislative"},{electionId:"foreign"},{polityKey:"foreign"},{laws:{}},
    ...[{basis:"unknown"},{confidence:"low"},{asOf:"2014-04-08"},{seats:8},{weight:4},{note:"later result"},
      ...[[],[factor,factor],[{...factor,partyId:"foreign"}],[{...factor,weight:25}],
        [{...factor,condition:"winner"}],[{...factor,condition:"efficient-geography"}],
        [factor,{...factor,condition:"broad-alliance"},{...factor,condition:"strong-candidate"}]]
        .map(factors=>({factors}))].map(patch=>({patch})),
  ]) {
    const reply=await run(world,{execute:input=>{
      const response=advise(input), [east]=response.contests;
      if(change.patch) Object.assign(east.context,change.patch);
      else Object.assign(east,change);
      return response;
    }});
    assert.deepEqual(reply.generated[0],base.generated[0]);
    assert.equal(reply.generated[1].politicalOutcomes[0].result.explanation.assessment.basis,"historical");
  }
  const duplicates=await run(world,{execute:input=>{
    const [east]=advise(input).contests;
    return {contests:[east,east]};
  }});
  assert.deepEqual(duplicates.generated,base.generated);
  const mixed=await run(ambiguous(),{execute:async input=>{
    const [east]= (await answer(input)).contests;
    return {contests:[{...east,context:advise(input).contests[0].context}]};
  }});
  assert.deepEqual(countries(mixed),["West"]);
});

test("nonfinal segments, backlog, opt-outs, invalid ballots and corroborated campaign polls skip advisory spending",async()=>{
  const world=seed();
  const blocked=async params=>{
    const funds=budget();
    const result=await run(world,{budget:funds,execute:advise,...params});
    assert.equal(funds.spent,0);
    assert.equal(result.attempted,false);
    return result;
  };
  await blocked({finalSegment:false});
  await blocked({originDate:targetDate,targetDate:"2014-04-07"});
  for(const row of planElectionReturns(world,period)){
    record(world,row.polityKey).government.electionSettings=[{electionId:row.id,mode:"simulated"}];
  }
  const optedOut=await blocked();
  assert.ok(optedOut.generated.every(e=>e.politicalOutcomes[0].result.explanation.randomSwing));
  const east=record(world,"East");
  delete east.government.electionSettings;
  east.parties[0].support={percent:61,basis:"campaign-derived",date:originDate};
  world.politicalRecords=[{eventId:"poll",kind:"support",polityKey:"East",date:originDate,status:"confirmed",
    result:{act:"poll",polityKey:"East",partyId:"a",date:originDate,percent:61}}];
  const polls=await blocked();
  assert.equal(polls.generated[0].politicalOutcomes[0].result.explanation.assessment.basis,"polls");
  world.politicalRecords[0].private=true;
  const unverified=await run(world,{execute:advise});
  assert.equal(unverified.requested,1);
  assert.equal(unverified.generated[0].politicalOutcomes[0].result.explanation.assessment.basis,"historical");
  east.parties=[];
  const invalid=await blocked();
  assert.deepEqual(countries(invalid),["West"]);
});

test("a crowded calendar keeps every fresh deadline, one request and no replay after reload",async()=>{
  const keys=Array.from({length:36},(_,i)=>"Seat"+i);
  const world=normalizeWorldState({customRegions:true,ownerCodes:keys,
    polityOverrides:Object.fromEntries(keys.map(name=>[name,{name,status:"active"}])),
    politicalActors:{byPolity:Object.fromEntries(keys.map(name=>[name,country(name)]))}});
  let calls=0;
  const result=await run(world,{execute:async()=>{calls++;return {contests:[]};}});
  assert.equal(result.requested,2);
  assert.equal(calls,1);
  assert.deepEqual(new Set(countries(result)),new Set(keys));
  assert.equal(result.unresolved.length,0);
  const next=normalizeWorldState(JSON.parse(JSON.stringify(replay(world,result.events))));
  assert.equal(next.politicalRecords.filter(r=>r.kind==="election"&&r.status==="confirmed").length,keys.length);
  assert.equal(planElectionReturns(next,period).length,0);
});

test("the monthly economic response is eligible after reload in a world without prior seats",async()=>{
  const {advancePoliticalBackgroundSimulation}=await import("../../runtime/politicalBackground.js");
  const world=seed();
  const actor=record(world,"West");
  actor.government.rulingPartyIds=["a"];
  for(const party of actor.parties){
    delete party.seats;
    party.politicalResponse={issues:{cost_of_living:{position:party.id==="a"?-70:80,sensitivity:100}}};
  }
  world.countryStats={West:{economy:{inflation:16}}};
  const monthly=await advancePoliticalBackgroundSimulation({world,fromDate:"2014-03-04",toDate:originDate,round:2});
  const after=normalizeWorldState(JSON.parse(JSON.stringify(monthly.world)));
  const support=record(after,"West").parties[0].support;
  assert.equal(support.basis,"native-response");
  assert.equal(support.date,originDate);
  assert.ok(support.percent<61);
  const result=await run(after);
  const counted=result.generated.find(e=>e.concerns[0]==="West").politicalOutcomes[0];
  assert.equal(counted.status,"confirmed");
  assert.equal(counted.result.explanation.parties[0].support,support.percent);
});

test("generated edits cannot label a new number as a native public estimate",()=>{
  const world=seed();
  const event={id:"edit",date:originDate,concerns:["West"],impacts:{politicalActorOps:[
    {op:"update-party",polityKey:"West",argsJson:JSON.stringify({partyId:"a",patch:{support:{percent:100,basis:"native-response"}}})}]}};
  const changed=settlePoliticalTurnEvent(world,event,{nativeScheduledElections:true});
  assert.equal(changed.operations.length,0);
  assert.equal(record(changed.world,"West").parties[0].support.percent,61);
});

test("an unanswered contest identifier gets one later opportunity, never a repeated bill or a second headline",async()=>{
  const world=ambiguous();
  record(world,"West").government.nextElection="2014-06-02";
  const first=await run(world,{execute:async()=>({contests:[]})});
  assert.equal(first.generated.length,0);
  assert.equal(first.events.length,1);
  const after=normalizeWorldState(JSON.parse(JSON.stringify(replay(world,first.events))));
  const next={originDate:targetDate,targetDate:"2014-04-07",execute:answer};
  const retry=await run(after,next);
  assert.equal(retry.requested,1);
  assert.deepEqual(countries(retry),["East"]);
  assert.equal(retry.generated[0].politicalOutcomes[0].result.heldDate,targetDate);
  const missed=await run(after,{...next,execute:async()=>({contests:[]})});
  assert.equal(missed.events.length,0);
  const later=await run(after,{originDate:next.targetDate,targetDate:"2014-04-08",execute:answer});
  assert.equal(later.requested,0);
  after.politicalRecords.push({polityKey:"East",kind:"government",date:"2014-04-07",status:"confirmed"});
  assert.equal((await run(after,next)).requested,0);
});

test("a large same-day calendar yields for cancellation before any canonical write",async()=>{
  const keys=Array.from({length:60},(_,i)=>"Test"+i);
  const world=normalizeWorldState({customRegions:true,ownerCodes:keys,
    polityOverrides:Object.fromEntries(keys.map(name=>[name,{name,status:"active"}])),
    politicalActors:{byPolity:Object.fromEntries(keys.map(name=>[name,country(name)]))}});
  const before=structuredClone(world);
  const controller=new AbortController();
  setTimeout(()=>controller.abort(),0);
  const task=run(world,{signal:controller.signal});
  await assert.rejects(task,{name:"AbortError"});
  assert.deepEqual(world,before);
});

function nominated() {
  const w = seed();
  const a = record(w,"East");
  const row = planPoliticalElections(w,period).find(r=>r.polityKey==="East");
  a.parties[0].support.percent=42;
  a.parties[1].support.percent=34;
  a.parties.push({id:"c",name:"Third",support:{percent:24},seats:0});
  a.government.electionRules={system:"runoff"};
  a.government.electionSettings=[{mode:"dynamic",electionId:row.id,runoffDate:"2014-04-20",nominees:[
    {partyId:"a",id:"can-a",name:"First Nominee"},
    {partyId:"b",id:"can-b",name:"Second Nominee"},
    {partyId:"c",id:"can-c",name:"Third Nominee"},
  ]}];
  return w;
}

test("a nominated runoff survives the same jump, a split save, preview and duplicate replay",async()=>{
  const w=nominated();
  const through="2014-04-21";
  const single=await run(w,{targetDate:through});
  const east=result=>result.generated.filter(e=>e.concerns[0]==="East");
  assert.deepEqual(east(single).map(e=>[e.date,e.politicalOutcomes[0].status]),[[targetDate,"partial"],["2014-04-20","confirmed"]]);
  const final=east(single).at(-1);
  assert.match(final.title,/First Nominee/);
  assert.doesNotMatch(final.description,/Ana Vale|Bea Reed|Third Nominee/);
  const closed=replay(w,single.events,through);
  assert.equal(record(closed,"East").parties[0].leader.name,"Ana Vale");
  assert.equal(record(closed,"East").government.headOfState.id,"inc");
  assert.equal(closed.politicalElectionCalendar.records.find(r=>r.polityKey==="East").winnerId,"can-a");
  const initial=await run(w);
  const reload=JSON.parse(JSON.stringify(replay(w,initial.events)));
  const early=await run(reload,{originDate:targetDate,targetDate:"2014-04-19"});
  assert.equal(east(early).length,0);
  const last=await run(reload,{originDate:targetDate,targetDate:through});
  assert.equal(east(last).length,1);
  assert.deepEqual(east(last)[0].politicalOutcomes[0].result.results,final.politicalOutcomes[0].result.results);
  assert.equal(east(await run(closed,{originDate:through,targetDate:"2014-04-30"})).length,0);
  for (const patch of [{disputed:true},{simulated:false},{totalVotes:2},{finalists:["can-a","can-c"]},{winnerId:"can-c"}]) {
    const bad=structuredClone(reload);
    Object.assign(bad.politicalElectionCalendar.records.find(r=>r.polityKey==="East"),patch);
    assert.equal(east(await run(bad,{originDate:targetDate,targetDate:through})).length,0);
  }
});

test("one-off nominees reach public context and recounts reject substitutes, duplicates or hidden sponsors",async()=>{
  const {electionContext}=await import("./electionContext.js");
  const {electionSettingsError}=await import("../../runtime/electionSettings.js");
  const {resolveElectionResult}=await import("../../runtime/politicalElectionResult.js");
  const w=nominated(),a=record(w,"East");
  const row=planPoliticalElections(w,period).find(r=>r.polityKey==="East");
  assert.equal(electionSettingsError(a),"");
  const context=electionContext(w,row,{assessmentKind:row.kind});
  assert.deepEqual(context.parties.map(x=>x.leader.id),["can-a","can-b","can-c"]);
  const vote={kind:"election",polityKey:"East",electionId:row.id,electionKind:row.kind,scope:"national",
    round:1,totalVotes:100,winnerId:"can-b",results:[{candidateId:"can-b",votes:62},{candidateId:"ana",votes:38}],complete:true};
  assert.equal(resolveElectionResult(w,vote,{date:targetDate}).status,"pending");
  const settings=a.government.electionSettings[0];
  const original=structuredClone(settings.nominees[0]);
  for (const patch of [{partyId:"missing"},{id:"can-b"},{name:"Second Nominee"},{private:true},{winner:true},{id:"inc"}]) {
    settings.nominees[0]={...original,...patch};
    assert.ok(electionSettingsError(a));
    assert.equal(electionContext(w,row,{assessmentKind:row.kind}),null);
  }
  settings.nominees[0]=original;
  a.parties[0].private=true;
  assert.ok(electionSettingsError(a));
  a.parties[0].private=false;
  settings.runoffDate=targetDate;
  assert.ok(electionSettingsError(a));
});

test("an unresolved contender stays open without asking a provider to choose a shorter ballot",async()=>{
  for (const patch of [{support:{percent:2},seats:1},{support:{percent:0},seats:1},{},
    {support:{percent:0,stale:true}},{support:{percent:0,date:"2014-04-07"}}]) {
    const world=seed(),east=record(world,"East");
    east.government.electionRules={system:"runoff"};
    east.parties.push({id:"c",name:"Third",leader:{id:"cee",name:"Cee"},support:{percent:3}},
      {id:"missing",name:"Fourth",...patch});
    record(world,"West").government.nextElection="2014-06-01";
    let calls=0;
    const pending=await run(world,{execute:()=>{calls++;return {contests:[]};}});
    assert.equal(calls,0);
    assert.deepEqual(countries(pending),[]);
    assert.equal(pending.events.length,1);
    const [report]=pending.events;
    assert.match(report.description,/candidates/);
    const [proof]=report.politicalOutcomes;
    assert.equal(proof.status,"pending");
    assert.equal(proof.result.revisitOn,undefined);
    const saved=replay(world,pending.events);
    const later=await run(saved,{originDate:targetDate,targetDate:"2014-04-07",execute:()=>{calls++;}});
    assert.equal(calls,0);
    assert.deepEqual(later.events,[]);
  }
});

test("only the engine determines candidate and finalist rosters, including on an otherwise valid advisory request",async()=>{
  const world=seed(),east=record(world,"East");
  east.government.electionRules={system:"plurality"};
  east.parties.push({id:"c",name:"Third",leader:{id:"cee",name:"Cee"},support:{percent:3}});
  const base=await run(world);
  const proof=base.generated.find(e=>e.concerns[0]==="East").politicalOutcomes[0];
  assert.deepEqual(proof.result.results.map(r=>r.candidateId).sort(),["ana","bea","cee"]);
  for (const key of ["candidatePartyIds","finalistPartyIds"]) {
    let request;
    const result=await run(world,{execute:input=>{
      request=input;
      const response=advise(input);
      response.contests.find(row=>row.polityKey==="East")[key]=["a","b"];
      return response;
    }});
    assert.equal(result.failure,undefined);
    assert.doesNotMatch(JSON.stringify(request.tool.schema),/candidatePartyIds|finalistPartyIds/);
    const [ask]=JSON.parse(request.userMessage).contests;
    assert.equal(ask.question,"context");
    assert.deepEqual(result.generated.find(e=>e.concerns[0]==="East").politicalOutcomes[0],proof);
  }
});

function distressedCampaign() {
  const world = seed();
  delete record(world,"East").government.nextElection;
  const a = record(world,"West");
  Object.assign(a.government,{nextElection:"2015-04-04",nextElectionKind:"legislative",
    legislatureSeats:100,rulingPartyIds:["a"],approval:55});
  a.parties.forEach((p,i)=>{
    p.seats = i ? 39 : 61;
    p.politicalResponse = {organization:90,credibility:85,inertia:10,issues:{
      cost_of_living:{position:i?90:-90,sensitivity:100},
      reform:{position:i?100:-100,sensitivity:100},
    }};
  });
  world.countryStats = {West:{economy:{inflation:20}}};
  return normalizeWorldState(world);
}
const allocation = result => result.generated.find(e=>e.concerns[0]==="West").politicalOutcomes[0].result.results.map(p=>p.seats);

test("a jump counts the same chamber as stopping on the eve of the vote without committing projections", async () => {
  const {advancePoliticalBackgroundSimulation} = await import("../../runtime/politicalBackground.js");
  const world = distressedCampaign(), snapshot = structuredClone(world);
  const targetDate = "2015-04-04", eve = "2015-04-03";
  const background = {world,fromDate:originDate,round:1};
  const direct = await run(world,{targetDate,background});
  const stopped = await advancePoliticalBackgroundSimulation({world,previousWorld:world,fromDate:originDate,toDate:eve,round:1});
  assert.equal(stopped.skipped,false);
  const shorter = await run(stopped.world,{originDate:eve,targetDate,background:{world:stopped.world,fromDate:eve,round:2}});
  assert.notDeepEqual(allocation(shorter),allocation(await run(world,{targetDate})));
  assert.deepEqual(allocation(direct),allocation(shorter));
  const settled = replay(world,direct.events,targetDate);
  assert.deepEqual(record(settled,"West").parties.map(p=>p.seats),allocation(shorter));
  assert.deepEqual(world,snapshot);
});

test("only preceding public pressure can inform a count, never private or later events or future stats", async () => {
  const world = distressedCampaign();
  world.countryStats.West.economy.inflation = 1;
  const background = {world,fromDate:originDate,round:3};
  const targetDate = "2015-05-01";
  const event = {id:"march",date:"2014-04-12",concerns:["West"],title:"Public assembly",
    impacts:{politicalPressureSignals:[{polityKey:"West",issue:"reform",direction:"positive",intensity:"major",contentious:true}]}};
  const count = async (events,at=world) => allocation(await run(at,{targetDate,background,payload:{events}}));
  const ordinary = await count([]);
  assert.notDeepEqual(await count([event]),ordinary);
  for (const changes of [{private:true},{hidden:true},{audience:["East"]},{date:"2015-04-04"},{date:"2015-04-05"}])
    assert.deepEqual(await count([{...event,...changes}]),ordinary);
  const future = structuredClone(world);
  future.countryStats.West.economy.inflation = 45;
  assert.deepEqual(await count([],future),ordinary);
});
