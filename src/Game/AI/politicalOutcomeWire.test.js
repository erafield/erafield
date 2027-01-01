/*! erafield - political outcome transport and targeted recovery. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readPoliticalProposals, politicalQuestions, POLITICAL_PROPOSAL_GUIDANCE } from "./politicalOutcomeWire.js";
import { preparePoliticalClaimContext } from "./politicalImpactCompleteness.js";
import { buildTimelineConsequencePlan } from "./timelineConsequenceCorrection.js";
import { GAMEPLAY_TOOLS, normalizeGameplayPayload, validateGameplayPayload } from "./gameplaySchemas.js";
import { prepareJumpAnswer } from "./jumpAnswerPipeline.js";
import { describeElectionAttention } from "../../runtime/electionObligations.js";

const date = "1923-01-05", polityKey = "East";
const proposal = {kind:"decision",polityKey,actionId:"credit",decisionType:"programme",scope:"national",
  disposition:"enacted",name:"agricultural credit fund"};
const event = {id:"one",date,title:"Credit fund",description:"The cabinet established a fund.",
  concerns:[polityKey],impacts:{actionIds:["credit"]}};
const world = {customRegions:true,ownerCodes:[polityKey],polityOverrides:{East:{name:"East",code:"East"}},
  politicalActors:{byPolity:{East:{polityKey,parties:[{id:"a",name:"Union"}]}}}};

test("provider gets one compact field for proposals and no native proof fields",()=>{
  for (const task of ["jumpForward","autoJumpForward"]) {
    const properties = GAMEPLAY_TOOLS[task].schema.properties.events.items.properties;
    assert.equal(properties.politicalProposals.type,"string");
    assert.equal(properties.politicalOutcomes,undefined);
    const candidate = normalizeGameplayPayload(task,{stopDate:date,summary:"Credit",clearActions:true,events:[{
      ...event,politicalProposals:[proposal],politicalOutcomes:[{status:"confirmed"}],
      politicalOutcomeIncomplete:true,orderClaimEvidence:{polityKey,actionIds:["credit"]},
    }]});
    const answer = candidate.events[0];
    assert.deepEqual(readPoliticalProposals(answer.politicalProposals),[proposal]);
    for (const slot of ["politicalOutcomes","politicalOutcomeIncomplete","orderClaimEvidence"])
      assert.equal(Object.hasOwn(answer,slot),false);
    const checked = validateGameplayPayload(task,candidate);
    assert.ok(checked.valid,checked.error);
  }
});

const ballot = { kind:"election", polityKey, electionId:"east-1", electionKind:"legislative",
  complete:true, results:[{partyId:"a",seats:10}], reason:"Certified count" };

function checkedJump(task, entry) {
  const {payload} = prepareJumpAnswer(task, {stopDate:date, summary:"Vote", clearActions:true, events:[entry]});
  const checked = validateGameplayPayload(task, payload);
  assert.ok(checked.valid, checked.error);
  assert.deepEqual(normalizeGameplayPayload(task,payload),payload);
  assert.equal(Object.hasOwn(payload.events[0].impacts,"politicalProposals"),false);
  assert.deepEqual(payload.events[0].impacts.actionIds,["credit"]);
  return readPoliticalProposals(payload.events[0].politicalProposals);
}

for (const task of ["jumpForward","autoJumpForward"]) {
  test(task+" recovers one misplaced proposal before schema salvage",()=>{
    for (const input of [ballot,[ballot],JSON.stringify([ballot])]) {
      const entry = {...event,impacts:{...event.impacts,politicalProposals:input}};
      assert.deepEqual(checkedJump(task,entry),[ballot]);
      assert.deepEqual(entry.impacts.politicalProposals,input);
    }
    const wrapped = {...event,impacts:{...event.impacts,effects:{politicalProposals:ballot}}};
    assert.deepEqual(checkedJump(task,wrapped),[ballot]);
  });

  test(task+" keeps ambiguous and unsafe claims pending, with no executable rows",()=>{
    const impacts = {...event.impacts,politicalProposals:[ballot]};
    const rejected = [{kind:"malformed"}];
    for (const politicalProposals of [null,false,"","[",ballot,[proposal]]) {
      assert.deepEqual(checkedJump(task,{...event,politicalProposals,impacts}),rejected);
    }
    for (const politicalProposals of [null,false,"[",Array(13).fill(ballot),
      [ballot,{...proposal,operations:[]}],{...ballot,confirmed:true},
      {...ballot,reason:"x".repeat(64001)},'{"kind":"election","polityKey":"East","__proto__":{}}']) {
      assert.deepEqual(checkedJump(task,{...event,impacts:{...impacts,politicalProposals}}),rejected);
    }
    assert.deepEqual(checkedJump(task,{...event,impacts:{...impacts,changes:{politicalProposals:proposal}}}),rejected);
    assert.deepEqual(checkedJump(task,{...event,impacts,effects:{politicalProposals:proposal}}),rejected);
    assert.deepEqual(checkedJump(task,{...event,politicalProposals:[proposal,false]}),[proposal,...rejected]);
  });
}

test("reject untrusted writes, excess input and unsafe keys without discarding unrelated proposals",()=>{
  for (const input of ["{","x".repeat(64001),Array(13).fill(proposal),{...proposal,operations:[]},
    {...proposal,agency:{}},{...proposal,status:"confirmed"},{...proposal,kind:"unknown"},
    '{"kind":"government","polityKey":"East","patch":{"__proto__":{}}}']) {
    assert.deepEqual(readPoliticalProposals(input),[{kind:"malformed"}]);
  }
  assert.deepEqual(readPoliticalProposals([proposal,false]),[proposal,{kind:"malformed"}]);
});

test("a player programme, a spurious platform change and an incomplete ballot cost no repair request",()=>{
  for (const [effect,proposals] of [["party-policy",[proposal]],["party-policy",null],["legislative-election-result",null]]) {
    const e = structuredClone(event);
    if (proposals) e.politicalProposals = JSON.stringify(proposals);
    const candidate = {events:[e],politicalClaims:"1~East~"+effect};
    const context = preparePoliticalClaimContext(candidate);
    assert.equal(Boolean(context.error),false);
    const plan = buildTimelineConsequencePlan(candidate,world,context,{nativeFirst:true});
    assert.equal(plan.targets.length+plan.profileTargets.length+plan.strategyTargets.length,0);
  }
});

test("the ordinary jump reserves national returns for the engine and keeps independent political acts", () => {
  assert.match(POLITICAL_PROPOSAL_GUIDANCE,/native engine handles scheduled national election returns/);
  assert.match(POLITICAL_PROPOSAL_GUIDANCE,/No legacy claims or operations/);
  assert.match(POLITICAL_PROPOSAL_GUIDANCE,/outcome deferred or suspended/);
  assert.match(POLITICAL_PROPOSAL_GUIDANCE,/previously certified winner/);
  assert.match(POLITICAL_PROPOSAL_GUIDANCE,/scripted facts/);
  assert.doesNotMatch(POLITICAL_PROPOSAL_GUIDANCE,/Executive results use|winnerId|districts:\[/);
});

test("calendar context prioritizes deadlines, avoids repeated attention and never asks to retry national counts or dependent appointments", () => {
  const state = structuredClone(world);
  const targetDate = "1923-01-06";
  state.polityOverrides.East.status = "active";
  state.politicalActors.byPolity.East.government = {
    nextElection:targetDate, nextElectionKind:"legislative",
    electionCalendar:Array.from({length:10},(_,i) => ({
      earliestDate:date, latestDate:date, kind:"legislative", contestId:"late-"+i,
    })),
  };
  const id = "election:legislative:"+targetDate+".."+targetDate;
  const pending = {kind:"election",polityKey,date,status:"partial",id:"duplicate-count",
    reason:"missing count",result:{id,scope:"national"}};
  state.politicalRecords = [pending,
    {...pending,id:"duplicate-office",kind:"government",result:{subject:{electionId:id}}},
    {...pending,id:"private-request",kind:"reaction",private:true},
    {...pending,id:"ordinary-request",kind:"reaction",result:{}},
    {...pending,id:"ward-request",result:{scope:"local",id:"ward"}},
  ];
  const context = (selected=[]) => {
    const message = politicalQuestions(state,{originDate:date,targetDate,selected});
    assert.match(message,/native engine handles scheduled national returns/);
    assert.doesNotMatch(message,/duplicate-count|duplicate-office|private-request/);
    return JSON.parse(message.split("\n")[1]);
  };
  const {elections,questions} = context();
  assert.equal(elections.length,8);
  assert.equal(elections[0].status,"deadline");
  assert.equal(elections[0].electionId,id);
  assert.equal(elections[1].status,"overdue");
  assert.deepEqual(questions.map(q => q.retryId),["ordinary-request","ward-request"]);
  const selected = [{polity:polityKey,id}];
  assert.ok(context(selected).elections.every(e => e.electionId !== id));
  state.politicalActors.byPolity.East.government.electionCalendar = [];
  state.politicalRecords = [];
  assert.match(politicalQuestions(state,{originDate:date,targetDate,selected}),/native engine handles scheduled national returns/);
});

test("follow-up asks for outstanding facts only, bounded by date and native election id",()=>{
  const question = {id:"g1",kind:"government",status:"pending",date,polityKey,reason:"missing office",
    result:{privateGoal:"UNRELATED DETAIL"}};
  const context = politicalQuestions({...world,politicalRecords:[question,{...question,id:"future",date:"1930-01-01"},
    {...question,id:"old",status:"confirmed"},{...question,id:"order",kind:"decision"}]},
    {originDate:date,targetDate:"1923-01-06"});
  assert.match(context,/g1/);
  assert.doesNotMatch(context,/UNRELATED DETAIL|future|old|order/);
  const attention = describeElectionAttention({selected:[{polity:polityKey,kind:"legislative",id:"id1",
    earliestDate:date,latestDate:date}]},{outcomes:true});
  assert.match(attention,/politicalProposals/);
  assert.doesNotMatch(attention,/argsJson/);
});

test("one encoded civil proposal still requires an exact player, country and order reference",()=>{
  const item={...event,kind:"player",playerRelated:true};
  const encoded=JSON.stringify(proposal);
  const input=(politicalProposals,patch={})=>({...item,impacts:{...event.impacts,politicalProposals},...patch});
  const refused=[{kind:"malformed"}];
  for (const task of ["jumpForward","autoJumpForward"]) {
    for (const packed of [[encoded],JSON.stringify([encoded])])
      assert.deepEqual(checkedJump(task,input(packed)),[proposal]);
    for (const patch of [{concerns:["Elsewhere"]},{concerns:[polityKey,"Elsewhere"]},{kind:"world"},
      {playerRelated:false},{politicalProposals:[proposal]}])
      assert.deepEqual(checkedJump(task,input([encoded],patch)),refused);
    for (const bad of [[encoded,encoded],[encoded,proposal],[JSON.stringify(encoded)],[JSON.stringify(ballot)],
      [encoded.replace('"kind":','"kind":"leadership","kind":')],["{"],
      ...[{agency:{}},{operations:[]},{result:{}},{confirmed:true},{status:"confirmed"},{name:{}},
        {actionId:"else"},{scope:"local"},{disposition:"proposed"},{kind:"leadership"}]
        .map(patch=>[JSON.stringify({...proposal,...patch})])])
      assert.deepEqual(checkedJump(task,input(bad)),refused);
    assert.deepEqual(readPoliticalProposals([encoded]),refused);
  }
});
