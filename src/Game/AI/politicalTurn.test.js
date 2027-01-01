/*! erafield - political timeline integration. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { renameAuthority } from "../../runtime/politicalAuthority.js";
import { settleCountedElection, settlePoliticalTurnEvent, bindPoliticalProof, advancePoliticalTurn, finalizePoliticalReports, verifyPoliticalProof } from "./politicalTurn.js";
import { politicalFailureKind, politicalFailureNotice, recoverPoliticalReport } from "./politicalReportRecovery.js";
import { preparePoliticalClaimContext, politicalImpactCompletenessIssue, politicalCompletenessRowsForEvent } from "./politicalImpactCompleteness.js";
import { normalizeGameplayPayload } from "./gameplaySchemas.js";
import { normalizePoliticalProposalField, politicalQuestions, readPoliticalProposals } from "./politicalOutcomeWire.js";
import { politicalDynamics } from "../../runtime/politicalDynamics.js";
import { historyEvidencePreview } from "./scriptedHistoryEvidence.js";
import { applyEventImpactsToWorld, normalizeWorldState, normalizeEvents } from "../../runtime/gameState.js";
import { dedupeEventLog } from "../../runtime/eventDedup.js";
import { settleOrders } from "./playerFocus.js";
import { addGameDays } from "../../runtime/gameDates.js";

const date = "2028-02-01", originDate = "2028-01-31", polityKey = "East";
const game = {country:polityKey};
const actions = [{id:"order-1",kind:"action",status:"planned",text:"Enact a revolving credit fund for cooperatives."}];
const world = () => normalizeWorldState({customRegions:true,ownerCodes:[polityKey],
  polityOverrides:{East:{name:"East",code:"East",status:"active"}},
  politicalActors:{byPolity:{East:{polityKey,
    politicalSystem:{type:"parliamentary_republic",representation:"electoral"},
    parties:[{id:"p",name:"Union",seats:4},{id:"q",name:"Labour",seats:6}],
    government:{form:"Republic",headOfState:"Jan",headOfGovernment:"Kim",rulingPartyIds:["q"],
      legislatureSeats:10,nextElection:{kind:"legislative",status:"scheduled",earliestDate:date,latestDate:date}},
  }}}});
const electionId = "election:legislative:2028-02-01..2028-02-01";
const election = {kind:"election",polityKey,electionId,electionKind:"legislative",complete:true,
  results:[{partyId:"p",seats:6},{partyId:"q",seats:4}]};
const decision = {kind:"decision",polityKey,actionId:"order-1",scope:"national",
  disposition:"enacted",decisionType:"programme",name:"revolving credit fund"};
const reaction = {kind:"reaction",polityKey,actorId:"q",issue:"economic_intervention",stance:"oppose",objective:"Cap lending"};
const pressure = [{polityKey,issue:reaction.issue,direction:"negative",intensity:"major",contentious:true}];
const pack = (op,args) => ({polityKey,op,argsJson:JSON.stringify(args)});
const report = (rows,changes = {}) => ({date,id:"slot-1",title:"A new cabinet",description:"The premier was replaced.",
  concerns:[polityKey],politicalProposals:JSON.stringify(rows),impacts:{},...changes});
test("an unaddressed campaign, postponement or count explains the gap without adopting any claim",()=>{
  const opening=world();
  const cases=[
    [{kind:"campaign",act:"development",electionId,short:"INVENTED",partyIds:["p"]},/Campaign report/],
    [{kind:"election",outcome:"deferred",electionId,nextElection:"pending",reason:"INVENTED"},/delay unconfirmed/],
    [{kind:"election",electionId,scope:"national",complete:true,electionKind:"legislative",
      results:[{partyId:"p",seats:8}],totalVotes:200},/seat totals unconfirmed/],
  ];
  for (const [raw,expected] of cases) for(const nested of [false,true]) {
    const event=report([],{title:"INVENTED",quote:"INVENTED",description:"INVENTED"});
    delete event.politicalProposals;
    const target=nested?event.impacts:event;
    target.politicalProposals=[raw];
    let payload={events:[event]};
    for (const task of ["jumpForward","autoJumpForward","jumpForward"]) payload=normalizeGameplayPayload(task,payload);
    Object.assign(event,payload.events[0]);
    const result=admit(opening,event);
    assert.equal(result.refused.length,1);
    assert.equal(event.politicalOutcomeIncomplete,true);
    assert.match(event.title,expected);
    assert.doesNotMatch(JSON.stringify(event),/INVENTED/);
    assert.deepEqual(event.impacts.politicalActorOps,[]);
    assert.equal(event.politicalOutcomes,undefined);
    assert.equal(normalizeEvents([event])[0].title,event.title);
    const invalid=report([{...raw,private:true}]);
    normalizePoliticalProposalField(invalid,structuredClone(invalid));
    admit(opening,invalid);
    assert.doesNotMatch(invalid.title,expected);
  }
  for (const [claim,shown] of [[decision,true],[{...decision,private:true},false],[{...decision,polityKey:"Other"},false]]) {
    const event=report([JSON.stringify(claim)]);
    normalizePoliticalProposalField(event,structuredClone(event));
    assert.equal(admit(opening,event).refused.length,1);
    assert.equal(/measure unconfirmed/.test(event.title),shown);
    assert.equal(event.politicalOutcomes,undefined);
    assert.deepEqual(event.impacts.politicalActorOps,[]);
  }
  const decisionOnly=report([{...decision,actionId:"invented",name:"INVENTED"}]);
  admit(opening,decisionOnly);
  assert.match(decisionOnly.title,/measure unconfirmed/);
  assert.doesNotMatch(JSON.stringify(decisionOnly),/INVENTED/);
});

function admit(opening,event,options = {}) {
  const settled = settlePoliticalTurnEvent(opening,event,{actions,players:[polityKey],playerCountry:polityKey,...options});
  event.impacts.politicalActorOps = settled.operations;
  if (settled.refused.length) event.politicalOutcomeIncomplete = true;
  finalizePoliticalReports({events:[event]},[],null);
  return settled;
}
function apply(opening,events,through = date,from = originDate) {
  const retained = normalizeEvents(events);
  bindPoliticalProof(retained,actions,game);
  const merged = applyEventImpactsToWorld({world:opening,events:retained,requirePoliticalActorOps:true});
  const result = advancePoliticalTurn(merged.world,retained,{originDate:from,targetDate:through,originWorld:opening});
  return normalizeWorldState(JSON.parse(JSON.stringify(result)));
}

test("reconciled legislative return persists with no automatic accession, repeated votes cannot rewrite it",()=>{
  const opening = world(), event = report([election]);
  const settled = admit(opening,event);
  assert.deepEqual(settled.refused,[]);
  assert.equal(event.politicalOutcomes[0].status,"confirmed");
  const saved = apply(opening,[event]);
  assert.deepEqual(saved.politicalActors.byPolity.East.parties.map(row=>row.seats),[6,4]);
  assert.deepEqual(saved.politicalActors.byPolity.East.government.headOfGovernment,
    opening.politicalActors.byPolity.East.government.headOfGovernment);
  assert.equal(saved.politicalElectionCalendar.records[0].status,"confirmed");
  assert.equal(saved.politicalRecords[0].eventId,event.id);
  assert.equal(admit(saved,report([election])).operations.length,0);
  assert.equal(apply(opening,[],originDate).politicalElectionCalendar.records.length,0);
});

test("incomplete count cannot appoint a cabinet, later returns answer the same obligation",()=>{
  const opening = world();
  const event = report([{kind:"government",scope:"national",act:"investiture",polityKey,electionId,
    headOfGovernment:"Bob",rulingPartyIds:["p"],coalitionPartyIds:[]},{...election,results:election.results.slice(0,1)}]);
  assert.equal(admit(opening,event).operations.length,0);
  assert.equal(event.politicalOutcomes.find(row=>row.kind==="election").status,"partial");
  assert.doesNotMatch(JSON.stringify(event),/premier was replaced/);
  const partial = apply(opening,[event]);
  assert.equal(partial.politicalElectionCalendar.pending.length,1);
  assert.match(politicalQuestions(partial,{originDate:date,targetDate:"2028-02-02"}),/electionId/);
  const retry = report([{...election,heldDate:date}],{id:"return",date:"2028-02-02"});
  assert.deepEqual(admit(partial,retry).refused,[]);
  const done = apply(partial,[retry],retry.date,date);
  assert.equal(done.politicalElectionCalendar.pending.length,0);
  assert.deepEqual(done.politicalRecords.filter(row=>row.kind==="election").map(row=>row.status),["confirmed"]);
});

test("partial legacy ministry cannot change the constitutional form or imply investiture",()=>{
  const opening = world();
  const event = report([],{impacts:{politicalActorOps:[pack("set-government",{patch:{form:"Other regime"}})]}});
  const settled = admit(opening,event,{claimContext:{mode:"structured",byEvent:new Map([[event,[{polityKey,effects:["election"]}]]])}});
  assert.equal(settled.operations.length,0);
  assert.ok(event.politicalOutcomeIncomplete);
  assert.equal(apply(opening,[event]).politicalActors.byPolity.East.government.form,"Republic");
});

test("government measure survives unresolved reaction, remapping, settlement and save",()=>{
  const opening = world();
  const event = report([decision,reaction],{impacts:{actionIds:["order-1"]}});
  const settled = admit(opening,event);
  assert.deepEqual(settled.operations,[]);
  assert.deepEqual(event.politicalOutcomes.map(row=>row.status),["confirmed","pending"]);
  const events = normalizeEvents([{...event,id:"permanent-1"}]);
  bindPoliticalProof(events,actions,game);
  assert.equal(events[0].politicalOutcomes[0].eventId,"permanent-1");
  assert.equal(settleOrders(actions,events,{game,round:2,world:opening})[0].status,"resolved");
  const saved = apply(opening,events);
  assert.equal(saved.politicalRecords.length,2);
  assert.deepEqual(saved.politicalActors,opening.politicalActors);
  assert.equal(admit(saved,report([decision],{impacts:{actionIds:["order-1"]}})).refused.length,1);
  events[0].impacts.actionIds = [];
  bindPoliticalProof(events,actions,game);
  assert.equal(events[0].politicalOutcomes[0].status,"pending");
});

test("unconfirmed headlines cannot become history evidence or swallow other independent reports",()=>{
  const opening = world();
  const events = [report([election]),report([reaction],{id:"other"})];
  events[0].politicalProposals = JSON.stringify([{...election,results:[]}]);
  for (const event of events) admit(opening,event);
  assert.equal(dedupeEventLog([...events,{...events[0],id:"duplicate"}]).length,2);
  const preview = historyEvidencePreview({date:"2028-02-03",id:"h",title:"Crisis",text:"Election",
    trigger:{mode:"history",criteria:"Was a new premier appointed?"},outcomes:[]},
    {world:opening,events,date:"2028-02-03",campaignId:"game"});
  assert.equal(preview.records.length,0);
});

test("dated public grievances use existing constituencies, cool with time and close explicitly",()=>{
  const opening = world(), event = report([reaction],{impacts:{politicalPressureSignals:pressure}});
  assert.deepEqual(admit(opening,event).refused,[]);
  const saved = apply(opening,[event]);
  assert.deepEqual(politicalDynamics(saved,originDate),[]);
  assert.equal(politicalDynamics(saved,date)[0].condition,"coalition friction");
  assert.equal(politicalDynamics(saved,"2028-03-15")[0].relevance,"watch");
  assert.deepEqual(politicalDynamics(saved,"2028-06-01"),[]);
  const final = report([{...reaction,stance:"resolved"}],{id:"resolved",date:"2028-02-03",impacts:{politicalPressureSignals:pressure}});
  assert.deepEqual(admit(saved,final).refused,[]);
  const after = apply(saved,[final],final.date,date);
  assert.deepEqual(politicalDynamics(after,final.date),[]);
  assert.deepEqual(politicalDynamics(after,date),politicalDynamics(saved,date));
  assert.deepEqual(after.politicalActors,saved.politicalActors);
});

test("100 offline advances preserve a partial count and public objectives at equivalent dates",()=>{
  const opening = world(), event = report([{...election,results:[]},reaction],{impacts:{politicalPressureSignals:pressure}});
  admit(opening,event);
  const start = apply(opening,[event]);
  const run = days => {
    let state = start;
    for (let i=0;i<100;i+=days) state = advancePoliticalTurn(state,[],{originWorld:state,
      originDate:addGameDays(date,i),targetDate:addGameDays(date,Math.min(100,i+days))});
    return [state.politicalElectionCalendar,state.politicalRecords,politicalDynamics(state,addGameDays(date,100))];
  };
  assert.deepEqual(run(1),run(7));
  assert.deepEqual(run(7),run(30));
});

test("party changes conserve the chamber through a split and merger and refuse a double allocation",()=>{
  const opening = world();
  const split = {kind:"party",act:"split",polityKey,scope:"party",party:{id:"n",name:"New Union"},
    donors:[{partyId:"p",seats:2}]};
  const event = report([split]);
  assert.deepEqual(admit(opening,event).refused,[]);
  const saved = apply(opening,[event]);
  assert.deepEqual(saved.politicalActors.byPolity.East.parties.map(p=>p.seats),[2,6,2]);
  const merger = {kind:"party",act:"merger",scope:"party",polityKey,partyId:"p",donors:[{partyId:"n"}]};
  const follow = report([merger],{date:"2028-02-02",id:"next"});
  assert.deepEqual(admit(saved,follow).refused,[]);
  assert.deepEqual(apply(saved,[follow],follow.date,date).politicalActors.byPolity.East.parties.map(p=>p.seats),[4,6]);
  for (const invalid of [{...split,donors:[{partyId:"p",seats:9}]},{...split,party:{id:"n",name:"Union"}},
      {...merger,donors:[{partyId:"p",seats:1}]}]) {
    const held = report([invalid]);
    assert.equal(admit(opening,held).operations.length,0);
    assert.ok(held.politicalOutcomeIncomplete);
  }
});

test("cabinet depends on its retained certified result, while a nonparty caretaker is explicit",()=>{
  const opening = world();
  const vote = report([election]);
  const elected = admit(opening,vote);
  const cabinet = {kind:"government",scope:"national",polityKey,act:"investiture",electionId,
    headOfGovernment:{name:"Alex",id:"alex"},rulingPartyIds:["p"],coalitionPartyIds:[]};
  const appointed = report([cabinet],{id:"ministry"});
  assert.deepEqual(admit(elected.world,appointed).refused,[]);
  const together = normalizeEvents([vote,appointed]);
  bindPoliticalProof(together,actions,game,opening);
  assert.equal(together[1].politicalOutcomes[0].status,"confirmed");
  const withoutVote = normalizeEvents([appointed]);
  bindPoliticalProof(withoutVote,actions,game,opening);
  assert.equal(withoutVote[0].politicalOutcomes[0].status,"pending");
  assert.deepEqual(withoutVote[0].impacts.politicalActorOps,[]);
  const caretaker = {...cabinet,act:"caretaker",rulingPartyIds:[]};
  delete caretaker.electionId;
  assert.deepEqual(admit(opening,report([caretaker])).refused,[]);
});

test("questions rotate and an outstanding party demand cannot be answered by another actor",()=>{
  const opening = world();
  const pending = Array.from({length:8},(_,n)=>({kind:"reaction",id:"retry-"+n,polityKey,date,status:"pending",
    reason:"missing evidence",result:{subject:{actorId:"q",issue:reaction.issue}}}));
  const state = {...opening,politicalRecords:pending};
  const options = {originDate:date,targetDate:"2028-02-02"};
  assert.doesNotMatch(politicalQuestions(state,options),/retry-7/);
  assert.match(politicalQuestions(state,{...options,round:1}),/retry-7/);
  const source = actorId => report([{...reaction,actorId,retryId:"retry-2"}],{id:"statement",impacts:{politicalPressureSignals:pressure}});
  assert.equal(admit(state,source("p")).refused.length,1);
  assert.deepEqual(admit(state,source("q")).refused,[]);
});

test("a nested cabinet assertion cannot piggyback on an otherwise valid election or summary",()=>{
  const opening = world();
  const event = report([{...election,government:{primeMinister:"Someone"}}]);
  const settled = admit(opening,event);
  assert.ok(settled.refused.length);
  assert.equal(event.politicalOutcomes.find(row=>row.kind==="election").status,"confirmed");
  assert.equal(event.politicalOutcomes.find(row=>row.kind==="government").status,"pending");
  const candidate = {events:[event],summary:"Someone took power."};
  finalizePoliticalReports(candidate,[],null);
  assert.doesNotMatch(candidate.summary,/Someone/);
  const saved = apply(opening,[event]);
  assert.deepEqual(saved.politicalActors.byPolity.East.parties.map(p=>p.seats),[6,4]);
  assert.deepEqual(saved.politicalActors.byPolity.East.government.headOfGovernment,
    opening.politicalActors.byPolity.East.government.headOfGovernment);
});

test("rejected party acts and stale government clarifications have no authority",()=>{
  const opening = world();
  assert.equal(admit(opening,report([{kind:"party",scope:"party",act:"foundation",
    party:{id:"n",name:"New Union"},successful:false,polityKey}])).operations.length,0);
  const state = {...opening,politicalRecords:[
    {kind:"government",date,polityKey,id:"missing",status:"pending",reason:"missing office",result:{}},
    {kind:"government",date:"2028-02-02",polityKey,id:"newer",status:"confirmed",result:{}},
  ]};
  const retry = report([{kind:"government",act:"investiture",scope:"national",polityKey,retryId:"missing",
    headOfGovernment:"Alex",rulingPartyIds:["p"],coalitionPartyIds:[]}],{date:"2028-02-03"});
  assert.equal(admit(state,retry).operations.length,0);
  assert.match(retry.politicalOutcomes[0].reason,/Stale/);
});

test("an executive result closes the ballot while only a matching inauguration transfers linked offices",()=>{
  const opening = world(), actor = opening.politicalActors.byPolity.East;
  actor.politicalSystem.type = "presidential_republic";
  actor.government.headOfGovernment = actor.government.headOfState;
  actor.government.nextElection.kind = "head-of-state";
  actor.government.electionRules = {system:"plurality"};
  const executive = {...election,electionId:electionId.replace("legislative","head-of-state"),
    electionKind:"head-of-state",totalVotes:100,winnerId:"new",
    results:[{candidateId:"new",votes:62},{candidateId:"old",votes:38}]};
  const leader = {id:"new",name:"Lee"};
  const vote = report([executive],{title:"Election results announced",description:"Lee wins."});
  assert.deepEqual(admit(opening,vote).refused,[]);
  const check = event => politicalImpactCompletenessIssue(event,
    {world:opening,claimRows:politicalCompletenessRowsForEvent(null,event,opening)});
  assert.equal(check(vote),null);
  assert.equal(check(structuredClone(vote)).kind,"leadership-result");
  const saved = apply(opening,[vote]);
  assert.equal(saved.politicalElectionCalendar.records[0].winnerId,"new");
  assert.deepEqual(saved.politicalActors.byPolity.East.government.headOfState,actor.government.headOfState);
  const bundled = report([{...executive,assumesOffice:true,leader}]);
  assert.ok(admit(opening,bundled).refused.length);
  assert.deepEqual(bundled.impacts.politicalActorOps.map(op=>Object.keys(JSON.parse(op.argsJson).patch)),[["nextElection"]]);
  const inauguration = {kind:"leadership",act:"inauguration",scope:"national",office:"headOfState",polityKey,
    electionId:executive.electionId,leader};
  const later = {date:"2028-03-02",id:"swearing-in"};
  for (const change of [{leader:{id:"old",name:"Old"}},{electionId:"wrong"},{office:"headOfGovernment"}]) {
    assert.equal(admit(saved,report([{...inauguration,...change}],later)).operations.length,0);
  }
  const legacy = report([],{...later,impacts:{politicalActorOps:["headOfState","headOfGovernment"]
    .map(office=>pack("replace-leader",{office,leader}))}});
  assert.equal(admit(saved,legacy).operations.length,0);
  const receipt={id:"prior",eventId:"previous-oath",kind:"leadership",date,polityKey,status:"confirmed",
    result:{act:"inauguration",electionId:executive.electionId}};
  for (const flags of [{date:originDate},{date:"2028-04-03"},{date:"bad"},{private:true},
      {stale:true},{result:{...receipt.result,status:"pending"}},{result:{...receipt.result,date:later.date}},
      {result:{...receipt.result,polityKey:"Elsewhere"}},{result:{...receipt.result,classified:true}}]) {
    const replay=structuredClone(saved);
    replay.politicalRecords.push({...receipt,...flags});
    assert.deepEqual(admit(replay,report([inauguration],later)).refused,[],JSON.stringify(flags));
  }
  const consumed=structuredClone(saved);
  consumed.politicalRecords.push(receipt);
  assert.equal(admit(consumed,report([inauguration],later)).operations.length,0);
  const transfer = report([inauguration],later);
  const installed = admit(saved,transfer);
  assert.deepEqual(installed.refused,[]);
  for (const office of ["headOfState","headOfGovernment"]) {
    assert.equal(installed.world.politicalActors.byPolity.East.government[office].id,"new");
    assert.equal(installed.world.politicalActors.byPolity.East.officeTenure[office].since,later.date);
  }
  assert.equal(admit(installed.world,report([inauguration],{...later,id:"again"})).operations.length,0);
  bindPoliticalProof([transfer],actions,game,opening);
  assert.deepEqual(transfer.impacts.politicalActorOps,[]);
});

const declared = (event,lines = ["East~legislative-election-result"]) => {
  const candidate = {events:[event],politicalClaims:lines.map(row => "1~"+row).join("\n")};
  const claimContext = preparePoliticalClaimContext(candidate);
  assert.equal(claimContext.error,"");
  return {claimContext};
};

test("a declared but unproved electoral result or delay is withheld only for its named polity",()=>{
  for (const effect of ["legislative-election-result","election","election-schedule"]) {
    const event = report([],{title:"Unverified",description:"Unverified",digest:"Unverified",
      quote:{text:"Unverified"},concerns:["East","Other"]});
    delete event.politicalProposals;
    const candidate = {events:[event],summary:event.title};
    const options = declared(event,["East~"+effect]);
    admit(world(),event,options);
    finalizePoliticalReports(candidate,[],options.claimContext);
    assert.ok(event.politicalOutcomeIncomplete);
    assert.doesNotMatch(JSON.stringify(candidate),/Unverified/);
    assert.deepEqual(event.politicalOutcomes.map(row=>row.polityKey),["East"]);
  }
  const mixed = report([election],{concerns:["East","Other"],title:"Election results announced",description:"Both win."});
  const claims = declared(mixed,["East~legislative-election-result","Other~election"]);
  assert.ok(admit(world(),mixed,claims).refused.some(row=>row.polityKey==="Other"));
  assert.equal(mixed.politicalOutcomes.find(row=>row.kind==="election").status,"confirmed");
  const order = report([decision],{title:"Election victory",impacts:{actionIds:["order-1"]}});
  admit(world(),order,declared(order));
  assert.equal(order.politicalOutcomes.find(row=>row.kind==="decision").status,"confirmed");
  assert.doesNotMatch(order.title,/victory/i);
});

test("undeclared words in any article field cannot grant or withhold a political result", () => {
  const opening = world();
  for (const story of [
    "The premier concluded his final major campaign tour in the capital on the eve of the elections.",
    "National elections concluded. The electoral board certified a winner.",
    "The minister denied that the elections were postponed or that the opposition won.",
    "A series of national elections concluded in several countries.",
    "Los comicios fueron aplazados. El presidente dimiti\u00f3.",
    "\u9078\u6319\u306e\u7d50\u679c\u304c\u767a\u8868\u3055\u308c\u305f\u3002",
  ]) {
    const news = {title:story,description:story,digest:story,quote:{text:story}};
    const event = report([],{...news,concerns:[polityKey,"Other"]});
    const result = admit(opening,event,{nativeScheduledElections:true});
    assert.deepEqual(result.refused,[]);
    assert.deepEqual(result.operations,[]);
    assert.deepEqual(result.world.politicalActors,opening.politicalActors);
    assert.equal(event.politicalOutcomes,undefined);
    assert.equal(event.politicalOutcomeIncomplete,undefined);
    for (const [field,value] of Object.entries(news)) assert.deepEqual(event[field],value);
  }
});

test("a beat label alone grants no authority to count a scheduled national ballot",()=>{
  const opening = world();
  const event = report([election],{scriptedBeat:"unsupported"});
  const settled = admit(opening,event,{nativeScheduledElections:true});
  assert.equal(settled.operations.length,0);
  assert.equal(event.politicalOutcomes[0].status,"pending");
  assert.deepEqual(settled.world.politicalActors,opening.politicalActors);
});

test("a validated scheduled date settles only a schedule declaration",()=>{
  const opening = world();
  delete opening.politicalActors.byPolity.East.government.nextElection;
  const nextElection = {status:"scheduled",kind:"legislative",earliestDate:"2028-04-04",latestDate:"2028-04-04"};
  const schedule = () => report([],{impacts:{politicalActorOps:[pack("set-government",{patch:{nextElection}})]}});
  const announced = schedule();
  const options = {nativeScheduledElections:true,...declared(announced,["East~election-schedule"])};
  const admitted = admit(opening,announced,options);
  assert.deepEqual(admitted.refused,[]);
  assert.deepEqual(admitted.world.politicalActors.byPolity.East.government.nextElection,nextElection);
  const conflict = schedule();
  const rejected = admit(opening,conflict,{nativeScheduledElections:true,...declared(conflict,["East~election,election-schedule"])});
  assert.ok(rejected.refused.some(row=>row.op==="election"));
});

const securityReport = () => report([],{
  title:"UNPROVEN security policy approved",description:"UNPROVEN change took effect.",
  quote:{text:"UNPROVEN quote"},digest:"UNPROVEN digest",
  impacts:{
    politicalActorOps:[pack("set-strategy",{patch:{unsupported:true}})],
    polityChanges:[{operation:"update",code:polityKey,stats:{customStats:{internalSecurity:62}}}],
    reports:[{op:"create",title:"PRIVATE assessment",body:"PRIVATE details",visibleTo:[polityKey]}],
    politicalPressureSignals:[{polityKey,issue:"authoritarianism",direction:"positive",intensity:"moderate",contentious:false}],
  },
});

test("rejected strategy preserves public pressure and a recorded index through curation without quoting private evidence", () => {
  const opening = world();
  const event = securityReport();
  const settled = admit(opening,event);
  assert.equal(settled.refused.length,1);
  assert.equal(event.politicalOutcomeIncomplete,true);
  assert.equal(event.politicalOutcomes[0].status,"pending");
  assert.deepEqual(settled.operations,[]);
  assert.equal(event.quote,undefined);
  assert.match(event.title,/Internal security.*East.*62/);
  assert.match(event.description,/stronger executive.*moderate/);
  assert.match(politicalFailureNotice(event),/strategy change was rejected.*goals/);
  assert.equal(politicalFailureKind(event),"strategy");
  const candidate = {events:[event],summary:"UNPROVEN outcome"};
  finalizePoliticalReports(candidate,[],null);
  assert.equal(candidate.summary,event.title);
  const retained = normalizeEvents([{...event,id:"permanent-1",quote:{text:"UNPROVEN again"}}]);
  bindPoliticalProof(retained,actions,game,opening);
  const [rebound] = retained;
  assert.equal(rebound.politicalOutcomes[0].eventId,rebound.id);
  assert.equal(rebound.title,event.title);
  assert.equal(rebound.description,event.description);
  assert.equal(rebound.quote,undefined);
  assert.equal(rebound.impacts.reports[0].body,"PRIVATE details");
  assert.doesNotMatch([rebound.title,rebound.description,rebound.digest,politicalFailureNotice(rebound)].join(" "),/PRIVATE|UNPROVEN/);
  const stored = JSON.parse(JSON.stringify(rebound));
  verifyPoliticalProof([stored],retained);
  stored.politicalOutcomes[0].status = "confirmed";
  assert.throws(() => verifyPoliticalProof([stored],retained),/evidence changed/);
  rebound.impacts.politicalPressureSignals = [];
  bindPoliticalProof(retained,actions,game,opening);
  assert.doesNotMatch(rebound.title,/Internal security/);
});

test("recovery requires a bound public pressure signal and never treats failure text as news", () => {
  const event = securityReport();
  admit(world(),event);
  const old = {...event,title:"Political report from East",description:"Generic",digest:"Generic"};
  const before = structuredClone(old);
  assert.equal(recoverPoliticalReport(old).title,event.title);
  assert.deepEqual(old,before);
  for (const extra of [{private:true},{secret:true},{audience:[polityKey]},{historyEvidenceExcluded:true},
      {scriptedBeat:"beat"},{id:"another"},{date:originDate},{politicalOutcomeIncomplete:false}]) {
    assert.equal(recoverPoliticalReport({...old,...extra}),null);
    assert.equal(politicalFailureNotice({...old,...extra}),"");
  }
  const [row] = old.politicalOutcomes;
  assert.equal(recoverPoliticalReport({...old,politicalOutcomes:[row,{...row,kind:"election"}]}),null);
  row.reason = "set-strategy requires a patch containing goals, fears, ambitions and/or domesticPressures.";
  assert.match(politicalFailureNotice(old),/strategy change was rejected.*goals/);
  row.reason = "PRIVATE malformed argument";
  assert.doesNotMatch(politicalFailureNotice(old),/PRIVATE/);
  old.impacts.polityChanges[0].stats.customStats.internalSecurity = "PRIVATE";
  assert.doesNotMatch(JSON.stringify(recoverPoliticalReport(old)),/PRIVATE/);
  old.impacts.politicalPressureSignals[0].polityKey = "West";
  assert.equal(recoverPoliticalReport(old),null);
});

test("malformed political wire cannot be bypassed through unaddressed legacy operations",()=>{
  const event = report([{kind:"malformed"}],{concerns:[],impacts:{politicalActorOps:[
    pack("replace-leader",{office:"headOfGovernment",leader:"Lee"}),pack("set-party-support",{partyId:"p",percent:80})]}});
  const result = admit(world(),event);
  assert.ok(event.politicalOutcomeIncomplete);
  assert.deepEqual(result.operations,[]);
});

test("large local returns settle through the normal checks without expanding the provider wire",()=>{
  const opening=world(),actor=opening.politicalActors.byPolity.East;
  actor.government.legislatureSeats=500;
  actor.government.electionRules={system:"fptp"};
  actor.parties[0].seats=300;
  actor.parties[1].seats=200;
  const districts=Array.from({length:500},(_,i)=>({id:"district-"+i+"x".repeat(48),totalVotes:10,
    results:[{partyId:"p",votes:6},{partyId:"q",votes:4}]}));
  const proposal={...election,totalVotes:5000,results:[{partyId:"p",votes:3000},{partyId:"q",votes:2000}],districts};
  assert.ok(JSON.stringify([proposal]).length>64000);
  assert.deepEqual(readPoliticalProposals([proposal]),[{kind:"malformed"}]);
  const event=report([]);
  const settled=settleCountedElection(opening,event,proposal);
  assert.deepEqual(settled.refused,[]);
  assert.equal(event.politicalOutcomes[0].status,"confirmed");
  assert.deepEqual(event.politicalOutcomes[0].result.results.map(x=>x.seats),[500,0]);
  for(const patch of [{id:districts[1].id},{winnerId:"q"},{totalVotes:9},
    {results:[{partyId:"p",votes:10,seats:1}]}]){
    const bad=[{...districts[0],...patch},...districts.slice(1)];
    const rejected=settleCountedElection(opening,report([]),{...proposal,districts:bad});
    assert.deepEqual(rejected.operations,[]);
    assert.ok(rejected.refused.length);
  }
  assert.deepEqual(settleCountedElection(opening,report([]),{...proposal,reason:"x".repeat(70000)}).operations,[]);
});

test("a separately admitted scenario transfer supersedes only an exact bare office repeat", () => {
  const opening = world();
  const g = opening.politicalActors.byPolity.East.government;
  g.headOfState = {name:"Jan",title:"President"};
  g.headOfGovernment = {...g.headOfState};
  const changes = [{code:polityKey,operation:"update",stats:{leader:"Lee"}}];
  const options = {nativeScheduledElections:true,authoredChanges:changes,verifiedBeatId:"scenario"};
  const eventFor = args => report([], {scriptedBeat:"scenario",title:"A transfer of power",description:"A long account.",
    impacts:{polityChanges:changes,politicalActorOps:[pack("replace-leader",args)]}});
  const args = {leader:"Lee",office:"headOfState"};
  const event = eventFor(args);
  const proof = admit(opening,event,options);
  assert.deepEqual(proof.refused,[]);
  assert.equal(proof.operations.length,2);
  assert.equal(event.politicalOutcomeIncomplete,undefined);
  assert.equal(event.politicalOutcomes,undefined);
  const kept = normalizeEvents([{...event,id:"event-ai-r0002-20280201-001"}]);
  bindPoliticalProof(kept,[],game,opening);
  const [reloaded] = normalizeEvents(JSON.parse(JSON.stringify(kept)));
  assert.equal(reloaded.politicalScriptId,"scenario");
  assert.equal(reloaded.description,event.description);
  assert.equal(reloaded.title,event.title);
  assert.equal(reloaded.impacts.politicalActorOps.length,2);
  for (const other of [{...args,leader:"Sam"},{...args,role:"party"},{...args,leader:{name:"Lee"}}]) {
    const conflict = eventFor(other);
    assert.ok(admit(opening,conflict,options).refused.length);
    assert.equal(conflict.politicalOutcomes[0].status,"pending");
    assert.equal(conflict.politicalOutcomeIncomplete,true);
    const retained = normalizeEvents([conflict]);
    bindPoliticalProof(retained,[],game,opening);
    assert.equal(retained[0].description,conflict.description);
    assert.equal(retained[0].politicalOutcomeIncomplete,true);
  }
  const distinct = world();
  const wrongOffice = eventFor({...args,office:"headOfGovernment"});
  assert.ok(admit(distinct,wrongOffice,options).refused.length);
  assert.equal(wrongOffice.impacts.politicalActorOps.length,1);
  const spoofs = eventFor(args);
  spoofs.politicalScriptId = "scenario";
  const refused = admit(opening,spoofs,{nativeScheduledElections:true});
  assert.equal(spoofs.politicalScriptId,undefined);
  assert.equal(refused.operations.length,0);
  assert.ok(refused.refused.length);
  assert.notEqual(spoofs.description,"A long account.");
});

test("old articles explain an unconfirmed office change using only dated public evidence", () => {
  const event = report([],{quote:{text:"SECRET"},impacts:{politicalActorOps:[
    pack("replace-leader",{office:"headOfState",leader:"SECRET"})]}});
  const result = admit(world(),event,{nativeScheduledElections:true});
  assert.equal(result.operations.length,0);
  assert.match(event.title,/Leadership change unconfirmed/);
  assert.match(politicalFailureNotice(event),/appointment/);
  assert.equal(politicalFailureKind(event),"office");
  assert.equal(politicalFailureKind({...event,secret:true}),"");
  assert.equal(event.quote,undefined);
  const old = {...event,title:"Generic",description:"Generic"};
  const before = structuredClone(old);
  assert.doesNotMatch(JSON.stringify(recoverPoliticalReport(old)),/SECRET|Generic/);
  assert.deepEqual(old,before);
  old.impacts.politicalActorOps = ["headOfState","headOfGovernment"].map(office=>pack("replace-leader",{office,leader:"Kim"}));
  old.impacts.polityChanges = [{operation:"update",code:polityKey,stats:{leader:"Kim"}}];
  assert.match(recoverPoliticalReport(old).title,/Kim/);
  assert.match(recoverPoliticalReport(old).description,/both/);
  for (const mutate of [e=>{e.private=true;},e=>{e.impacts.politicalActorOps[0].private=true;},
    e=>{e.impacts.polityChanges[0].stats.secret=true;},e=>{e.impacts.polityChanges[0].stats.leader="Other";},
    e=>{e.impacts.politicalActorOps[0].argsJson="{";},e=>{e.id="other";},e=>{e.date=originDate;},
    e=>{e.orderClaimEvidence={};},e=>{e.politicalScriptId="verified";}]) {
    const copy=structuredClone(old);
    mutate(copy);
    assert.equal(recoverPoliticalReport(copy),null);
  }
});

test("a real chamber may negotiate without committing a human party to an agreement",()=>{
  const base=world();
  base.politicalRecords=[{id:"previous",status:"confirmed",date:originDate,kind:"election",polityKey,eventId:"return",
    result:{kind:"legislative",scope:"national",outcome:"held",id:"prior"}}];
  const check=(act,partyIds,playerCountry,players,orders=[],ids=[])=>{
    const e=report([{kind:"formation",act,partyIds,polityKey,electionId:"prior",summary:"Coalition talks."}],
      {impacts:{actionIds:ids}});
    settlePoliticalTurnEvent(base,e,{playerCountry,players,actions:orders});
    return e;
  };
  const party=["p","q"],status=e=>e.politicalOutcomes?.find(x=>x.kind==="formation")?.status;
  assert.equal(status(check("agreement",party,"Away",["Away"])),"confirmed");
  // A non-governing pair can conclude an agreement without our signature.
  // An individual party may start talks but cannot agree with itself.
  base.politicalActors.byPolity.East.parties[0].seats=3;
  base.politicalActors.byPolity.East.parties.push({id:"r",name:"Rural",seats:1});
  assert.equal(status(check("agreement",["p","r"],polityKey,[polityKey])),"confirmed");
  assert.equal(status(check("talks",["p"],polityKey,[polityKey])),"confirmed");
  assert.equal(status(check("agreement",["p"],polityKey,[polityKey])),"pending");
  assert.equal(status(check("talks",party,polityKey,[polityKey])),"confirmed");
  assert.equal(status(check("agreement",party,polityKey,[polityKey])),"pending");
  assert.equal(status(check("agreement",["Union","Labour"],"Away",["Away",polityKey])),"pending");
  const order={...actions[0],ownerCode:polityKey,text:"Conclude a coalition agreement with Union."};
  const ids=[order.id];
  assert.equal(status(check("agreement",party,polityKey,[polityKey],actions,ids)),"pending");
  assert.equal(status(check("agreement",party,polityKey,[polityKey],[{...order,ownerCode:"Away"}],ids)),"pending");
  assert.equal(status(check("agreement",party,polityKey,[polityKey],[order,order],ids)),"pending");
  for (const text of ["Do not conclude a coalition agreement with Union.","Investigate Union.",
    "Sign a coalition agreement with Another, excluding Union.","Sign a coalition agreement with Union?",
    "Conclude a coalition agreement with Union if they agree to our terms."]) {
    assert.equal(status(check("agreement",party,polityKey,[polityKey],[{...order,text,title:order.text}],ids)),"pending");
    assert.equal(status(check("agreement",party,polityKey,[polityKey],[{...order,rawInput:text}],ids)),"pending");
  }
  const e=check("agreement",party,polityKey,[polityKey],[order],ids);
  assert.equal(status(e),"confirmed");
  const copy={...structuredClone(e),id:"second-signature"};
  bindPoliticalProof([e,copy],[order],game,base);
  assert.equal(status(e),"confirmed");
  assert.equal(status(copy),"pending");
  const saved=normalizeWorldState({...base,politicalRecords:[...base.politicalRecords,...e.politicalOutcomes]});
  const replay=structuredClone(e);
  bindPoliticalProof([replay],[order],game,saved);
  assert.equal(status(replay),"pending");
  e.impacts.actionIds=[];
  bindPoliticalProof([e],[order],game,base);
  assert.equal(status(e),"pending");
});

test("renaming a country retains its election, agreement and order receipts under one current key",()=>{
  const base=world(),to="Harbour",final="Port Republic";
  const article=report([decision],{impacts:{actionIds:["order-1"]}});
  const signed=admit(base,article).world;
  const order=signed.politicalRecords.find(r=>r.kind==="decision");
  assert.equal(order.status,"confirmed");
  const tally={id:"feb",status:"partial",polityKey,kind:"legislative",date,scope:"national"};
  signed.politicalElectionCalendar={records:[tally],pending:[]};
  signed.politicalRecords.push({id:"old-return",polityKey,date,kind:"election",status:"partial",eventId:"return",result:tally},
    {id:"old-deal",polityKey,date,kind:"formation",status:"confirmed",eventId:"deal",result:{act:"agreement",partyIds:["p","q"]}});
  const first=renameAuthority(signed,polityKey,to),second=normalizeWorldState(renameAuthority(first,to,final));
  assert.equal(signed.politicalRecords[0].polityKey,polityKey);
  assert.equal(second.politicalElectionCalendar.records[0].polityKey,final);
  assert.equal(second.politicalRecords.length,3);
  assert.deepEqual(second.politicalRecords.map(r=>r.id),signed.politicalRecords.map(r=>r.id));
  assert.ok(second.politicalRecords.every(row=>row.polityKey===final));
  assert.equal(second.politicalRecords.find(r=>r.kind==="decision").eventId,order.eventId);
  assert.equal(second.politicalRecords.find(r=>r.kind==="election").result.polityKey,final);
});
test("a ministry cannot choose a hidden, obsolete or contradictory election record",()=>{
  const base=world(),vote=report([election]),elected=admit(base,vote).world;
  const cabinet={kind:"government",scope:"national",polityKey,act:"investiture",electionId,
    headOfGovernment:{name:"Alex",id:"alex"},rulingPartyIds:["p"],coalitionPartyIds:[]};
  const source=elected.politicalRecords.find(r=>r.kind==="election");
  const check=(records,ok)=>{
    const event=report([cabinet],{id:"ministry",date:"2028-02-04"});
    const w={...elected,politicalRecords:records};
    const outcome=admit(w,event);
    assert.equal(outcome.refused.length===0,ok);
    if (!ok) assert.deepEqual(outcome.operations,[]);
    const later=report([cabinet],{id:"retained",date:"2028-02-04"});
    admit(elected,later);
    bindPoliticalProof([later],actions,game,w);
    assert.equal(later.politicalOutcomes[0].status,ok?"confirmed":"pending");
    if (!ok) assert.deepEqual(later.impacts.politicalActorOps,[]);
  };
  check([source],true);
  check([source,{...source,id:"copy",eventId:"second"}],true);
  check([source,{...source,id:"second",result:{...source.result,results:source.result.results.slice().reverse()}}],true);
  const premature={...source,id:"future",result:{...source.result,id:"later",heldDate:"2028-02-05"}};
  check([source,premature],true);
  check([{...premature,result:{...premature.result,id:electionId}}],false);
  for (const flags of [{stale:true},{classified:true},{result:{...source.result,stale:true}}]) {
    const saved=normalizeWorldState({...elected,politicalRecords:[{...source,...flags}]});
    assert.equal(saved.politicalRecords?.length || 0,0);
    check(saved.politicalRecords || [],false);
  }
  for (const change of [{private:true},{hidden:true},{stale:true},{historyEvidenceExcluded:true},{classified:true},
      {result:{...source.result,secret:true}},{date:"2028-02-05"}]) check([{...source,...change}],false);
  for (const second of [{result:{...source.result,id:"conflicting"}},
      {result:{...source.result,results:[]}},{date:"2028-02-02",result:{...source.result,id:"newer"}}]) {
    const other={...source,id:"second",...second};
    check([source,other],false);
    check([other,source],false);
    check([source,{...other,private:true}],true);
  }
});
