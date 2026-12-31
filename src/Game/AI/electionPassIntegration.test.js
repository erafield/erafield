/*! erafield - deadline integration across generated wires, the calendar and saved turns. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { toGeminiSchema } from "./geminiSchema.js";
import { executeElectionRequest, runElectionResolutionPass } from "./electionResolutionPass.js";
import { normalizePoliticalProposalField } from "./politicalOutcomeWire.js";
import { settlePoliticalTurnEvent, finalizePoliticalReports, bindPoliticalProof, advancePoliticalTurn } from "./politicalTurn.js";
import { buildPoliticalDashboard } from "../GameUI/politicalWorldDashboard.js";
import { normalizeWorldState, normalizeEvents, applyEventImpactsToWorld } from "../../runtime/gameState.js";
import { allocateCanonicalTurnEventIds } from "../../runtime/eventIdentity.js";
import { planPoliticalElections } from "../../runtime/politicalElectionCalendar.js";
import { verifyElectionResolutionSources } from "../../runtime/electionObligations.js";
import { createJumpBudget,SKIP_SPENDERS } from "./requestBudget.js";

const originDate="2014-04-05",targetDate="2014-04-06",period={originDate,targetDate};
const keys=["North","South"];
function fixture() {
  const profile=(polityKey,executive)=>({
    polityKey,politicalSystem:{type:executive?"presidential_republic":"parliamentary_republic",representation:"electoral"},
    government:{nextElection:targetDate,...(executive ? {nextElectionKind:"head-of-state"} : {}),
      form:"Republic",headOfState:{name:"Incumbent",id:"inc"},legislatureSeats:386},
    parties:[38,32,30].map((percent,i)=>({name:"Party "+i,id:"p"+i,leader:{id:"c"+i,name:"Leader "+i},
      seats:[184,125,77][i],support:{percent}})),
  });
  return normalizeWorldState({customRegions:true,ownerCodes:keys,
    polityOverrides:Object.fromEntries(keys.map(name=>[name,{name,status:"active"}])),
    politicalActors:{byPolity:{North:profile("North",false),South:profile("South",true)}}});
}
function proposal(world,key,change) {
  const row=planPoliticalElections(world,period).find(r=>r.polityKey===key);
  const event={id:"source-"+key,date:targetDate,concerns:[key],title:"Calendar change",impacts:{},
    politicalProposals:[{kind:"election",polityKey:key,electionId:row.id,electionKind:row.kind,...change}]};
  const settled=settlePoliticalTurnEvent(world,event,{nativeScheduledElections:true});
  event.impacts.politicalActorOps=settled.operations;
  return event;
}
function save(world,events) {
  const retained=allocateCanonicalTurnEventIds({existingEvents:[],newEvents:normalizeEvents(events),round:4}).events;
  bindPoliticalProof(retained,[],{country:"South"},world);
  const persisted=JSON.parse(JSON.stringify(retained));
  verifyElectionResolutionSources(retained,persisted);
  const next=applyEventImpactsToWorld({world,events:persisted,requirePoliticalActorOps:true});
  return normalizeWorldState(advancePoliticalTurn(next.world,persisted,{originWorld:world,...period}));
}
const run=(world,events=[],options={})=>runElectionResolutionPass({world,...period,
  payload:{events},budget:createJumpBudget({only:SKIP_SPENDERS}),...options});

test("nested arrays of stringified proposals and bad offices cannot replace two native returns",async()=>{
  const world=fixture();
  const stories=Array.from({length:5},(_,i)=>({id:"story-"+i,date:originDate,title:"News "+i,impacts:{}}));
  const notices=keys.map((key,i)=>{
    const bad={kind:"election",results:i?[{candidateId:"x",votes:410000},{candidateId:"y",votes:400000}]
      :[{partyId:"x",seats:224}]};
    const event={id:"e-"+key,date:targetDate,title:"Victory in national elections",concerns:[key],
      impacts:{politicalProposals:[JSON.stringify(bad),JSON.stringify({kind:"leadership",leader:{name:"Intruder"}})]}};
    normalizePoliticalProposalField(event,structuredClone(event));
    const refuse=settlePoliticalTurnEvent(world,event,{nativeScheduledElections:true});
    assert.equal(refuse.operations.length,0);
    event.politicalOutcomeIncomplete=true;
    finalizePoliticalReports({events:[event]},[{index:0,kind:i?"leadership":"election-result",polityKey:key,
      expected:[i?"headOfState":"party seat result"]}]);
    return event;
  });
  let calls=0;
  const resolved=await run(world,[...stories,...notices],{execute:()=>{calls++;}});
  assert.equal(calls,1);
  assert.equal(resolved.failure,"invalid-answer");
  assert.deepEqual(resolved.generated,(await run(world)).generated);
  assert.deepEqual(resolved.events.slice(0,5),stories);
  assert.equal(resolved.events.length,7);
  assert.doesNotMatch(JSON.stringify(resolved.events),/politicalOutcomeIncomplete|Intruder|Victory in national/);
  const saved=save(world,resolved.events);
  assert.equal(saved.politicalElectionCalendar.records.filter(row=>row.status==="confirmed").length,2);
  assert.equal(saved.politicalActors.byPolity.North.parties.reduce((n,p)=>n+p.seats,0),386);
  assert.equal(saved.politicalActors.byPolity.South.government.headOfState.id,"inc");
  for (const polityKey of keys) {
    const view=buildPoliticalDashboard({world:saved,polityKey,date:targetDate,viewerPolity:"Other"});
    assert.equal(view.pending.length,0);
    assert.ok(view.history[0].returns.every(r=>r.name && r.share>=0 && r.votes===undefined));
  }
});

test("a lawful deferral is applied first and a later jump cannot resolve the old window",async()=>{
  const world=fixture(),reason="Storm damage to polling stations.";
  const later="2014-04-21";
  const event=proposal(world,"South",{reason,outcome:"deferred",
    nextElection:{status:"scheduled",kind:"head-of-state",reason,earliestDate:later,latestDate:later}});
  assert.equal(event.politicalOutcomes[0].status,"confirmed",event.politicalOutcomes[0].reason);
  const result=await run(world,[event]);
  assert.deepEqual(result.generated.map(e=>e.concerns[0]),["North"]);
  const saved=save(world,result.events);
  assert.equal(saved.politicalElectionCalendar.records.find(row=>row.polityKey==="South").outcome,"deferred");
  assert.deepEqual((await run(saved,[],{originDate:targetDate,targetDate:"2014-04-07"})).generated,[]);
});

test("first-round results retain finalists without a second draw or a premature inauguration",async()=>{
  const world=fixture();
  world.politicalActors.byPolity.South.government.electionRules={system:"runoff"};
  const result=await run(world);
  const event=result.generated.find(e=>e.concerns[0]==="South");
  assert.equal(event.politicalOutcomes[0].status,"partial");
  assert.match(event.title,/runoff/);
  const saved=save(world,result.events);
  const partial=saved.politicalElectionCalendar.records.find(r=>r.polityKey==="South");
  assert.equal(partial.finalists.length,2);
  assert.equal(partial.winnerId,undefined);
  assert.equal(saved.politicalActors.byPolity.South.government.headOfState.id,"inc");
  assert.deepEqual((await run(saved,[],{originDate:targetDate,targetDate:"2014-04-07"})).generated,[]);
});

test("later polling in a longer segment cannot change an election on the 6th",async()=>{
  const world=fixture(),baseline=await run(world);
  const event={id:"later",date:"2014-04-08",title:"A later poll",concerns:["North"],
    impacts:{politicalActorOps:[{op:"set-party-support",polityKey:"North",argsJson:JSON.stringify({partyId:"p1",percent:90})}]}};
  const longer=await run(world,[event],{targetDate:event.date});
  assert.equal(longer.generated[0].date,targetDate);
  assert.deepEqual(longer.generated[0].politicalOutcomes,baseline.generated[0].politicalOutcomes);
  assert.equal(longer.events.at(-1),event);
  const sameDay=await run(world,[{...event,date:targetDate}]);
  assert.notDeepEqual(sameDay.generated[0].politicalOutcomes,baseline.generated[0].politicalOutcomes);
});

test("the election transport batches context once and the native receipt survives replay for tool and text responses",async()=>{
  for (const transport of ["tool","json","wrapper"]) {
    const world=fixture(), before=structuredClone(world), calls=[];
    const controller=new AbortController(), signal=controller.signal, onRequest=()=>{};
    const callRepairAI=async input=>{
      calls.push(input);
      const contests=JSON.parse(input.userMessage).contests.map(({polityKey,electionId,electionKind,latestDate})=>({
        polityKey,electionId,electionKind,context:{asOf:latestDate,basis:"scenario",confidence:"medium",
          factors:[{partyId:"p1",condition:"broad-alliance"}]},
      }));
      if (transport==="tool") return {toolInput:{contests}};
      if (transport==="json") return JSON.stringify({contests});
      return {rawText:JSON.stringify({name:input.tool.name,arguments:{contests}})};
    };
    const resolution=await run(world,[],{signal,
      execute:input=>executeElectionRequest(input,{callRepairAI,signal,onRequest})});
    assert.equal(calls.length,1);
    const [request]=calls;
    assert.equal(request.taskKey,"electionResolution");
    assert.equal(request.reasoningEnabled,false);
    assert.equal(request.hardLimitMs,12000);
    assert.equal(request.onRequest,onRequest);
    assert.equal(request.signal,signal);
    assert.equal(request.tool.name,"identify_election_contests");
    const schema=toGeminiSchema(request.tool.schema).properties.contests.items.properties;
    assert.deepEqual(schema.context.properties.factors.items.properties.condition.enum,
      ["established-advantage","broad-alliance","strong-candidate"]);
    assert.deepEqual(JSON.parse(request.userMessage).contests.map(c=>c.question),["context","context"]);
    assert.equal(resolution.failure,undefined);
    assert.equal(resolution.requested,2);
    assert.deepEqual(world,before);
    const saved=save(world,resolution.events);
    for(const key of keys) {
      const row=saved.politicalRecords.find(r=>r.kind==="election"&&r.polityKey===key);
      assert.equal(row.status,"confirmed");
      assert.equal(row.result.explanation.assessment.basis,"scenario");
      assert.equal(row.result.explanation.assessment.changes[0].partyId,"p1");
      assert.equal(saved.politicalActors.byPolity[key].government.headOfState.id,"inc");
    }
    assert.equal(saved.politicalActors.byPolity.North.parties.reduce((n,p)=>n+p.seats,0),386);
  }
});
