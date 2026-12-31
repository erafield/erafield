/*! erafield - public election contract across provider transports. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { planPoliticalElections } from "../../runtime/politicalElectionCalendar.js";
import { electionContext } from "./electionContext.js";
import { executeElectionRequest, runElectionResolutionPass } from "./electionResolutionPass.js";
import { createJumpBudget, SKIP_SPENDERS } from "./requestBudget.js";

const originDate="2001-01-03", targetDate="2001-01-04";
const period={originDate,targetDate};
const lostMotion={kind:"confidence",status:"confirmed",eventId:"motion",date:originDate,polityKey:"West",
  result:{act:"confidence",quorate:true,yes:4,no:6,threshold:6,passed:false,details:"REDACT"}};
function fixture() {
  const polityKey="West";
  const actor={polityKey,politicalSystem:{type:"parliamentary_republic",representation:"electoral"},
    parties:[{id:"a",name:"One",seats:6,support:{percent:54}},{id:"b",name:"Two",seats:4,support:{percent:46}}],
    government:{form:"Republic",approval:34,rulingPartyIds:["a"],legislatureSeats:10,nextElectionKind:"legislative",
      nextElection:targetDate,electionRules:{system:"pr",method:"dhondt",thresholdPercent:4}}};
  const world=normalizeWorldState({customRegions:true,ownerCodes:[polityKey],
    polityOverrides:{West:{name:"West",status:"active"}},politicalActors:{byPolity:{West:actor}}});
  const [row]=planPoliticalElections(world,period);
  world.politicalActors.byPolity.West.government.electionSettings=[{electionId:row.id,mode:"dynamic",legislatureSeats:15}];
  return {world,row};
}
const penalty={partyId:"a",condition:"incumbent-fatigue"};
const reply=({polityKey,electionId,electionKind})=>({polityKey,electionId,electionKind,
  context:{asOf:targetDate,basis:"scenario",confidence:"high",factors:[penalty]}});
async function request(world,respond) {
  const calls=[];
  const budget=createJumpBudget({cap:3,only:SKIP_SPENDERS});
  const result=await runElectionResolutionPass({world,...period,budget,execute:input=>executeElectionRequest(input,{
    callRepairAI:async request=>{
      calls.push(request);
      const [ask]=JSON.parse(request.userMessage).contests;
      return respond(reply(ask),request.tool.name);
    },
  })});
  assert.equal(calls.length,1);
  assert.equal(budget.spent,1);
  assert.equal(result.generated.length,1);
  const proof=result.generated[0].politicalOutcomes[0];
  assert.equal(proof.status,"confirmed");
  assert.equal(proof.result.results.reduce((n,p)=>n+p.seats,0),15);
  return {proof,request:calls[0],failure:result.failure};
}

test("structured calls, plain JSON, fenced replies and mimicked function calls produce the same public request and native receipt",async()=>{
  const {world}=fixture();
  world.politicalRecords=[lostMotion];
  const transports=[
    r=>({toolInput:{contests:[r]}}),
    r=>({toolInput:JSON.stringify({contests:[r]})}),
    r=>JSON.stringify({contests:[r]}),
    r=>({rawText:"<think>private reasoning</think>\n```json\n"+JSON.stringify({contests:[r]})+"\n```"}),
    (r,name)=>({rawText:JSON.stringify([{type:"function",function:{name,arguments:JSON.stringify({contests:[r]})}}])}),
  ];
  let reference;
  for (const transport of transports) {
    const result=await request(world,transport);
    const {userMessage}=result.request;
    assert.equal(result.failure,undefined);
    assert.doesNotMatch(userMessage,/REDACT|motion|private reasoning/);
    const [ask]=JSON.parse(userMessage).contests;
    assert.equal(ask.outgoingLegislatureSeats,10);
    assert.equal(ask.incomingLegislatureSeats,15);
    assert.deepEqual(ask.rules,{system:"pr",method:"dhondt",thresholdPercent:4});
    assert.deepEqual(ask.verifiedFactors,[{...penalty,date:originDate}]);
    assert.deepEqual(result.proof.result.explanation.assessment.changes[0].conditions,[penalty.condition]);
    reference ??= result;
    assert.deepEqual(result,reference);
  }
});

test("incomplete, duplicated, conflicting or unavailable advice falls back to the same complete native count",async()=>{
  const {world}=fixture();
  world.politicalRecords=[lostMotion];
  const base=(await runElectionResolutionPass({world,...period})).generated[0].politicalOutcomes[0];
  const invalid=[
    r=>JSON.stringify({contests:[r]}).slice(0,-2),
    r=>JSON.stringify({contests:[r]})+"\n"+JSON.stringify({contests:[]}),
    r=>({toolInput:{contests:[r,r]}}),
    r=>({toolInput:{contests:[{...r,electionKind:"head-of-state"}]}}),
    r=>({toolInput:{contests:[{...r,context:{...r.context,asOf:originDate}}]}}),
    r=>JSON.stringify({contests:[{...r,context:{...r.context,asOf:"2001-01-05"}}]}),
    r=>({toolInput:{contests:[{...r,verifiedFactors:[{...penalty,date:originDate}]}]}}),
    r=>({toolInput:{contests:[{...r,incomingLegislatureSeats:41}]}}),
    r=>({rawText:JSON.stringify({name:"change_law",arguments:{contests:[r]}})}),
    ()=>{throw new Error("unavailable");},
  ];
  for (const transport of invalid) assert.deepEqual((await request(world,transport)).proof,base);
});

test("the model cannot supply its own proof, or see later, private or rejected facts in the public context",async()=>{
  const {world,row}=fixture();
  const ask=()=>electionContext(world,row,{assessmentKind:"legislative",asOf:"2001-01-02"});
  world.politicalRecords=[lostMotion];
  assert.deepEqual(ask().verifiedFactors,[]);
  for (const patch of [{date:targetDate},{date:"2001-01-06"},
    {result:{...lostMotion.result,date:"2001-01-02"}},{stale:true},{result:{...lostMotion.result,stale:true}},{private:true},{status:"pending"},{polityKey:"East"}]) {
    world.politicalRecords=[{...lostMotion,...patch}];
    const {proof,request:input,failure}=await request(world,r=>({toolInput:{contests:[r]}}));
    assert.equal(failure,undefined);
    assert.deepEqual(JSON.parse(input.userMessage).contests[0].verifiedFactors,[]);
    assert.equal(proof.result.explanation.assessment,undefined);
  }
});

test("each request offers only supported factors and cannot contaminate the next provider's schema",async()=>{
  const {world}=fixture();
  const options=async()=>{
    const result=await request(world,()=>({toolInput:{contests:[]}}));
    const [ask]=JSON.parse(result.request.userMessage).contests;
    const fields=result.request.tool.schema.properties.contests.items.properties;
    assert.deepEqual(ask.interpretations,["established-advantage","broad-alliance"]);
    return fields.context.properties.factors.items.properties.condition.enum;
  };
  const clean=await options();
  assert.deepEqual(clean,["established-advantage","broad-alliance"]);
  world.politicalRecords=[lostMotion];
  const election=await options();
  assert.deepEqual(election,[...clean,"incumbent-fatigue"]);
  world.politicalRecords=[];
  assert.deepEqual(await options(),clean);
  assert.deepEqual(election,[...clean,"incumbent-fatigue"]);
});
