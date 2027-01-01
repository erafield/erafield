/*! erafield - political timeline integration. AGPL-3.0-or-later. */
import test from "node:test";
import { prepareJumpAnswer } from "./jumpAnswerPipeline.js";
import assert from "node:assert/strict";
import { settleCountedElection, settlePoliticalTurnEvent, bindPoliticalProof, advancePoliticalTurn, finalizePoliticalReports, verifyPoliticalProof } from "./politicalTurn.js";
import { politicalFailureKind, politicalFailureNotice, recoverPoliticalReport } from "./politicalReportRecovery.js";
import { preparePoliticalClaimContext, politicalImpactCompletenessIssue, politicalCompletenessRowsForEvent } from "./politicalImpactCompleteness.js";
import { politicalQuestions, readPoliticalProposals } from "./politicalOutcomeWire.js";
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
function admit(opening,event,options = {}) {
  const settled = settlePoliticalTurnEvent(opening,event,{actions,players:[polityKey],playerCountry:polityKey,...options});
  event.impacts.politicalActorOps = settled.operations;
  if (settled.refused.length) event.politicalOutcomeIncomplete = true;
  finalizePoliticalReports({events:[event]},[],null);
  return settled;
}
function apply(opening,events,through = date,from = originDate,orders = actions) {
  const retained = normalizeEvents(events);
  bindPoliticalProof(retained,orders,game);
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

const adoptFund = [{...actions[0],text:"Enact a revolving credit fund."}];

test("a domestic programme can survive a separate numeric update on the same order",()=>{
  const opening = world();
  for (const stats of [{economy:{gdpGrowth:1.75}},{backend:{budgetBalance:-4.8,publicDebt:66}},
      {stability:67,indices:{internalSecurity:55},customStats:{localResilience:76}}]) {
    const event=report([decision],{kind:"player",playerRelated:true,source:"ai",
      impacts:{actionIds:["order-1"],polityChanges:[{operation:"update",code:polityKey,stats}]}});
    const result=admit(opening,event,{actions:adoptFund});
    assert.deepEqual(result.refused,[]);
    const saved=normalizeEvents(JSON.parse(JSON.stringify([event])));
    bindPoliticalProof(saved,adoptFund,game);
    assert.equal(saved[0].politicalOutcomes[0].status,"confirmed");
    assert.equal(settleOrders(adoptFund,saved,{game,round:2,world:opening})[0].status,"resolved");
    assert.equal(apply(opening,saved,date,originDate,adoptFund).politicalRecords[0].status,"confirmed");
    assert.deepEqual(saved[0].impacts.polityChanges[0].stats,stats);
    saved[0].impacts.polityChanges[0].name="New country";
    bindPoliticalProof(saved,adoptFund,game);
    assert.equal(saved[0].politicalOutcomes[0].status,"pending");
  }
});

test("numeric readings cannot supply a missing mandate or hide other powers",()=>{
  for (const patch of [{code:"West"},{name:"New"},{tags:[]},{operation:"rename"},{operation:"create"},
      {stats:{leader:"Unknown"}},{stats:{economy:{invalid:4}}},{stats:{stability:"45"}},
      {stats:{indices:{index:{private:true}}}},{military:{rating:50}},{intelligence:22},{secret:true},{note:"Profile edit"},{stats:{backend:{gdp:-2}}},
      {stats:{economy:{unemployment:102}}},{stats:{indices:{internalSecurity:118}}}]) {
    const event=report([decision],{kind:"player",playerRelated:true,source:"ai",
      impacts:{actionIds:["order-1"],polityChanges:[{operation:"update",code:polityKey,stats:{stability:48},...patch}]}});
    admit(world(),event,{actions:adoptFund});
    assert.equal(event.politicalOutcomes[0].status,"pending",JSON.stringify(patch));
  }
  for(const actionIds of [[],["other"],["order-1","other"]]) {
    const event=report([decision],{kind:"player",playerRelated:true,source:"ai",
      impacts:{actionIds,polityChanges:[{operation:"update",code:polityKey,stats:{stability:48}}]}});
    admit(world(),event,{actions:adoptFund});
    assert.ok(!event.politicalOutcomes?.some(row=>row.status==="confirmed"),JSON.stringify({actionIds,ids:event.impacts.actionIds}));
  }
});

test("an independent native appointment survives a failed programme in an old save",()=>{
  const id="event-ai-r0002-20280201-001";
  const event={id,source:"ai",date,kind:"politics",concerns:[polityKey],politicalOutcomeIncomplete:true,
    title:"Political report from East",description:"Unconfirmed",impacts:{actionIds:["order-1"],
      politicalActorOps:[pack("replace-leader",{office:"headOfState",leader:{name:"Alma Stone"}}),
        pack("set-strategy",{patch:{goals:["negotiate"]}})],
      polityChanges:[{code:polityKey,operation:"update",stats:{stability:67}}]},
    politicalOutcomes:[{id:"decision:"+JSON.stringify([polityKey,"order-1"]),kind:"decision",
      polityKey,eventId:id,date,actionId:"order-1",reason:"unverified-mandate",status:"pending",result:{}}]};
  const [saved]=normalizeEvents(JSON.parse(JSON.stringify([event])));
  const before=structuredClone(saved), report=recoverPoliticalReport(saved);
  assert.match(report.title,/Alma Stone/);
  assert.match(report.description,/unconfirmed/);
  assert.equal(saved.politicalOutcomes[0].status,"pending");
  assert.deepEqual(before,saved);
  for (const change of [e=>{e.hidden=true;},e=>{e.stale=true;},e=>{e.visibleTo=["Someone"];},
    e=>{e.politicalOutcomes[0].eventId="different";},e=>{e.politicalOutcomes[0].date=originDate;},
    e=>{e.impacts.politicalActorOps[0].secret=true;},e=>{e.impacts.politicalActorOps[0].argsJson="{";},
    e=>{e.impacts.polityChanges[0].stats.leader="Someone else";},e=>{e.impacts.politicalActorOps.push(e.impacts.politicalActorOps[0]);}]) {
    const copy=structuredClone(saved);
    change(copy);
    assert.equal(recoverPoliticalReport(copy),null);
  }
});

test("a numeric update and a quoted or copied order cannot manufacture consent",()=>{
  for (const rawInput of ["Draft a revolving credit fund.","Do not enact a revolving credit fund.",
      "Open talks with the council for a revolving credit fund.","Enact a revolving credit fund if parliament agrees.",
      "Enact a revolving credit fund. First consult the minister."]) {
    for (const name of [decision.name,rawInput]) {
      const event=report([{...decision,name}],{kind:"player",playerRelated:true,source:"ai",
        impacts:{actionIds:["order-1"],polityChanges:[{operation:"update",code:polityKey,stats:{stability:51}}]}});
      admit(world(),event,{actions:[{...adoptFund[0],rawInput,text:rawInput,title:decision.name}]});
      assert.equal(event.politicalOutcomes[0].status,"pending");
      assert.ok(!JSON.stringify(event.politicalOutcomes).includes(rawInput));
    }
  }
});

test("restricted and stale decision evidence cannot become public through normalization",()=>{
  const entry=report([decision],{impacts:{actionIds:["order-1"]}});
  admit(world(),entry);
  assert.equal(entry.politicalOutcomes[0].status,"confirmed");
  for (const mask of [{stale:true},{visibleTo:["Other"]},{secret:true},{visibleTo:"invalid"}]) {
    for(const nested of [false,true]) {
      const copy=structuredClone(entry), row=copy.politicalOutcomes[0];
      Object.assign(nested ? row.result : row,mask);
      assert.equal(normalizeEvents([copy])[0].politicalOutcomes.length,0);
    }
  }
});

test("a declared consultation can answer its contact mandate without enacting anything",()=>{
  const opening=world(), meeting=[{...actions[0],ownerCode:polityKey,
    rawInput:"Open talks with the Harbour Workers Council of Islands about support for budget stabilisation in exchange for labour safeguards."}];
  const contact={...decision,decisionType:"consultation",name:"Budget talks with the council"};
  const make=()=>report([contact],{source:"ai",kind:"player",playerRelated:true,
    title:"Minister Opens Budget Dialogue with the Council",
    description:"Delegates met to discuss the budget. The council offered amendments.",
    impacts:{actionIds:["order-1"],politicalPressureSignals:pressure}});
  const event=make(), before=structuredClone(opening);
  const result=admit(opening,event,{actions:meeting});
  assert.equal(result.adjusted[0]?.op,"nonbinding consultation");
  assert.deepEqual(result.operations,[]);
  assert.deepEqual(result.refused,[]);
  assert.equal(event.politicalOutcomes,undefined);
  assert.deepEqual(opening,before);
  const [retained]=normalizeEvents(JSON.parse(JSON.stringify([event])));
  assert.equal(settleOrders(meeting,[retained],{game,round:2,world:opening})[0].status,"resolved");
  for(const mutate of [(e,a)=>{a[0].rawInput+=" Ratify the pact.";},
    (e,a)=>{a[0].rawInput="Open talks with the council if parliament consents.";},
    (e,a)=>{a[0].ownerCode="West";},e=>{e.hidden=true;},e=>{e.visibleTo=["West"];},
    e=>{e.description="No invitation was sent.";},e=>{e.description+=" The invitation was never sent.";},
    e=>{e.impacts.politicalPressureSignals=[];},
    e=>{e.impacts.actionIds.push("second");},e=>{e.impacts.projectOps=[{}];},
    e=>{e.politicalProposals=JSON.stringify([{...contact,official:true}]);}]) {
    const next=make(), orders=structuredClone(meeting);
    mutate(next,orders);
    const rejected=admit(opening,next,{actions:orders});
    assert.ok(rejected.refused.length,String(mutate));
    assert.ok(!next.politicalOutcomes?.some(row=>row.status==="confirmed"));
    assert.equal(settleOrders(orders,[next],{game,round:2,world:opening})[0].status,"planned");
  }
});

test("a policy label cannot enact an invitation or strand later evidence of contact",()=>{
  const text="Open talks with the Metal Workers Council of Islands about support for budget stabilisation in exchange for labour safeguards.";
  const orders=[{...actions[0],text,rawInput:text,ownerCode:polityKey}];
  const opening=world();
  const response=(id,name,signals)=>report([{...decision,name}],{id,source:"ai",kind:"player",playerRelated:true,
    title:"Minister and Council Begin Budget Talks",description:"The parties met to discuss labour safeguards. The opposition would not support the proposed budget.",
    impacts:{actionIds:["order-1"],politicalPressureSignals:signals}});
  const first=response("first",text.slice(0,40),[]);
  assert.equal(admit(opening,first,{actions:orders}).refused.length,1);
  assert.equal(first.politicalOutcomes,undefined);
  assert.equal(first.politicalOutcomeIncomplete,true);
  const reopened=settleOrders(orders,normalizeEvents([first]),{game,round:2,world:opening});
  assert.equal(reopened[0].status,"planned");
  const second=response("next",text,pressure);
  const result=admit(opening,second,{actions:reopened});
  assert.equal(result.adjusted[0]?.op,"nonbinding consultation");
  assert.deepEqual(result.operations,[]);
  assert.equal(second.politicalOutcomes,undefined);
  assert.equal(settleOrders(reopened,normalizeEvents([second]),{game,round:3,world:opening})[0].status,"resolved");
  const unrelated=response("unsafe",text,pressure);
  unrelated.impacts.projectOps=[{}];
  admit(opening,unrelated,{actions:orders});
  assert.equal(unrelated.politicalOutcomes[0].status,"pending");
});

test("an encoded proposal cannot turn a contact into a policy or supply a missing mandate",()=>{
  const text="Open talks with the Harbour Council about credit.";
  const contact={...actions[0],id:"invite",ownerCode:polityKey,rawInput:text,text};
  const invites={...decision,actionId:contact.id,name:"Credit consultation"};
  const make=(row,title)=> {
    const raw={id:"one",date,title,kind:"player",playerRelated:true,concerns:[polityKey],
      description:"The council met with delegates. They proposed narrower terms.",
      impacts:{actionIds:[row.actionId],politicalProposals:[JSON.stringify(row)],
        politicalPressureSignals:[polityKey+"~economic_intervention~positive~minor~false"]}};
    const {payload}=prepareJumpAnswer("jumpForward",{events:[raw],stopDate:date,summary:"Credit"});
    return {...payload.events[0],source:"ai"};
  };
  const entry=make(invites,"Cabinet Opens Talks with the Harbour Council");
  const orders=[...adoptFund,contact], opening=world();
  assert.equal(admit(opening,entry,{actions:orders}).adjusted[0]?.op,"nonbinding consultation");
  assert.equal(entry.politicalOutcomes,undefined);
  const fund=make(decision,"A new credit fund");
  fund.id="two";
  assert.deepEqual(admit(opening,fund,{actions:orders}).refused,[]);
  const saved=normalizeEvents(JSON.parse(JSON.stringify([entry,fund])));
  bindPoliticalProof(saved,orders,game);
  assert.deepEqual(settleOrders(orders,saved,{game,round:2,world:opening}).map(a=>a.status),["resolved","resolved"]);
  const after=apply(opening,saved,date,originDate,orders);
  assert.deepEqual(after.politicalRecords.filter(r=>r.status==="confirmed").map(r=>r.actionId),["order-1"]);
  for (const invalid of [[],[{...adoptFund[0],ownerCode:"Other"}],[{...adoptFund[0],status:"resolved"}],
      [{...adoptFund[0],text:"Repair the quay."}]]) {
    const bad=make(decision,"Fund announced");
    assert.ok(admit(opening,bad,{actions:invalid}).refused.length);
    assert.equal(bad.politicalOutcomes[0].status,"pending");
  }
});
