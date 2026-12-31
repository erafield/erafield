/*! erafield - political pressure across native turn and initiative boundaries. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { politicalBehaviorIndex } from "../../runtime/politicalBehavior.js";
import { politicalDynamics } from "../../runtime/politicalDynamics.js";
import { buildPublicPoliticalView } from "../../runtime/politicalKnowledge.js";
import { buildPoliticalDecisionContext } from "./politicalDecisionContext.js";
import { buildWorldInitiativeContext } from "./nativeWorldDirector.js";
import { buildNativeWorldExplorationSlate } from "./nativeWorldIntegrity.js";
import { settlePoliticalTurnEvent } from "./politicalTurn.js";
import { runElectionResolutionPass } from "./electionResolutionPass.js";

const date="1931-06-11", next="1931-06-12", polityKey="East";
const codes=["West",polityKey,...Array.from({length:15},(_,i)=>"Other"+i)];
const game={gameDate:date,round:7,country:"West"};
const make=()=>normalizeWorldState({
  customRegions:true,ownerCodes:codes,
  polityOverrides:Object.fromEntries(codes.map(name=>[name,{name,status:"active"}])),
  politicalSimulation:{lastProcessedDate:date},
  politicalActors:{byPolity:{East:{polityKey,
    politicalSystem:{type:"parliamentary_republic",representation:"electoral"},
    government:{form:"Republic",legislatureSeats:10,rulingPartyIds:["a"],confidenceRules:{method:"absolute"}},
    parties:[{id:"a",name:"One",seats:6},{id:"b",name:"Two",seats:4}],
  }}},
});
const row=(kind,result,patch={})=>({id:kind,kind,result,date,eventId:"source",polityKey,status:"confirmed",...patch});
const defeat=row("confidence",{act:"no-confidence",yes:6,no:4,passed:true,quorate:true});
const reload=world=>normalizeWorldState(JSON.parse(JSON.stringify(world)));
const context=world=>buildPoliticalDecisionContext(world,polityKey,{asOf:date,maxChars:1900});
const slate=world=>buildNativeWorldExplorationSlate({bundle:{world,game}});
const lane=rows=>rows.find(r=>r.actor===polityKey);

test("a reconciled no-confidence roll changes actual world initiative and bargaining, then a later cabinet clears it",()=>{
  const world=make();
  const votes=[{partyId:"a",yes:2,no:4,absent:0,abstain:0},{partyId:"b",yes:4,no:0,absent:0,abstain:0}];
  const event={id:"vote",date,concerns:[polityKey],politicalProposals:[{kind:"confidence",polityKey,act:"no-confidence",votes}]};
  const settled=settlePoliticalTurnEvent(world,event,{nativeScheduledElections:true});
  assert.equal(event.politicalOutcomes[0].status,"confirmed");
  const after=reload(settled.world);
  assert.notDeepEqual(slate(world),slate(after));
  const result=buildWorldInitiativeContext({game,world:after,events:[],chats:[]},{targetDate:next});
  const slot=lane(result.analysis.explorationSlate);
  assert.match(slot.domain,/domestic politics/);
  assert.match(slot.basis,/Confidence lost/);
  assert.match(result.text,/Confidence lost/);
  assert.equal(result.analysis.explorationSlate.length,10);
  assert.match(context(after).text,/Seek parliamentary backing/);
  assert.doesNotMatch(context(world).text,/Confidence lost/);
  assert.equal(context(after).text.length<=1900,true);
  assert.deepEqual(after.politicalActors,world.politicalActors);
  after.politicalRecords.push(row("government",{act:"appointment",headOfGovernment:{name:"Other"}}));
  assert.doesNotMatch(context(after).text,/Confidence lost/);
  assert.match(context(after).text,/New leadership/);
  assert.equal(politicalBehaviorIndex(after,"1931-09-11").size,0);
});

test("no ghost crisis from private, pending, future or inquorate votes. No independent lane for a human or selected story",()=>{
  const world=make(), before=slate(world);
  for (const patch of [{date:next},{status:"pending"},{secret:true},{eventId:""},{result:{...defeat.result,private:true}},
      {result:{...defeat.result,quorate:false}},{result:{...defeat.result,act:"investiture"}}]){
    world.politicalRecords=[{...defeat,...patch}];
    assert.deepEqual(slate(reload(world)),before);
  }
  world.politicalRecords=[defeat];
  const bundle={world,game};
  const hosted=buildWorldInitiativeContext(bundle,{targetDate:next,humanPolities:["West",polityKey]});
  assert.equal(lane(hosted.analysis.explorationSlate),undefined);
  assert.equal(lane(buildNativeWorldExplorationSlate({bundle,selectedStorylines:[{id:"s",participants:[polityKey]}]})),undefined);
  assert.equal(lane(buildNativeWorldExplorationSlate({bundle:{world,game:{...game,country:polityKey}}})),undefined);
});

test("coalition dissent needs a public cause and disappears on resolution across reload",()=>{
  const world=make();
  const demand={actorId:"a",issue:"reform",objective:"Reopen talks",stance:"oppose",intensity:"major"};
  const objection=row("reaction",demand);
  for(const flags of [{private:true},{hidden:true},{secrecy:"classified"},{visibility:"restricted"},{audience:["West"]}]){
    world.politicalRecords=[{...objection,...flags}];
    const after=reload(world);
    assert.deepEqual(politicalDynamics(after,date),[]);
    assert.equal(politicalBehaviorIndex(after,date).size,0);
  }
  world.politicalRecords=[objection];
  assert.equal(politicalDynamics(reload(world),date).length,1);
  assert.match(context(world).text,/Governing partner objects/);
  world.politicalRecords.push(row("reaction",{...demand,stance:"resolved"},{id:"resolution",eventId:"r"}));
  assert.equal(politicalBehaviorIndex(reload(world),date).size,0);
  assert.deepEqual(politicalDynamics(reload(world),date),[]);
});

test("even with no party response profiles, severe strain changes the topic and actor guidance without publicising private metrics",()=>{
  const world=make();
  const actor=world.politicalActors.byPolity.East;
  actor.politicalPressures={updatedAt:date,issues:{war_weariness:{salience:88,strain:78}}};
  const after=reload(world);
  const review=buildNativeWorldExplorationSlate({bundle:{world:after,game},diplomaticActors:[polityKey]});
  assert.match(lane(review).domain,/society/);
  assert.doesNotMatch(JSON.stringify(review),/War weariness|78|88/);
  assert.match(context(after).text,/negotiations or a pause/);
  actor.politicalPressures.updatedAt=next;
  assert.doesNotMatch(context(world).text,/negotiations or a pause/);
  actor.parties[0].seats=4;
  actor.parties[1].seats=6;
  assert.match(context(world).text,/Seek outside votes/);
  actor.parties[1].seats=5;
  assert.doesNotMatch(context(world).text,/Seek outside votes/);
});

test("a future support figure and restricted candidates cannot become public eligibility on reload",async()=>{
  for(const flags of [{private:true},{date:"1931-06-13"},{scope:"regional"}]){
    const world=make();
    const actor=world.politicalActors.byPolity.East;
    actor.politicalSystem.type="presidential_republic";
    actor.government.nextElection=next;
    actor.government.nextElectionKind="head-of-state";
    actor.parties[0].support={percent:93,date:"1931-06-13"};
    actor.parties[0].leader={name:"Restricted",...flags};
    actor.parties[1].leader={name:"Public"};
    const after=reload(world),pub=buildPublicPoliticalView(after,polityKey);
    assert.equal(pub.parties[0].support,undefined);
    assert.doesNotMatch(context(after).text,/93%/);
    if (!flags.scope) assert.doesNotMatch(JSON.stringify(pub),/Restricted/);
    const result=await runElectionResolutionPass({world:after,originDate:date,targetDate:next});
    assert.equal(result.generated.length,0);
  }
});

test("reusing a short event id on a turn boundary cannot suppress a distinct dated act, including legacy saves",async()=>{
  const {bindPoliticalProof,advancePoliticalTurn}=await import("./politicalTurn.js");
  const {allocateCanonicalTurnEventIds}=await import("../../runtime/eventIdentity.js");
  const poll=percent=>({id:"e1",date,concerns:[polityKey],
    politicalProposals:[{kind:"support",polityKey,partyId:"a",act:"poll",scope:"party",percent}]});
  const world=make(),first=poll(42);
  settlePoliticalTurnEvent(world,first);
  const localId=first.politicalOutcomes[0].id;
  const events=allocateCanonicalTurnEventIds({newEvents:[first],round:1}).events;
  bindPoliticalProof(events,[],game,world);
  assert.notEqual(events[0].politicalOutcomes[0].id,localId);
  const after=reload(advancePoliticalTurn(world,events,{originWorld:world,originDate:"1931-06-10",targetDate:date}));
  for(const old of [false,true]){
    const saved=structuredClone(after);
    if (old) saved.politicalRecords[0].id=localId;
    const second=poll(44);
    const result=settlePoliticalTurnEvent(saved,second);
    assert.deepEqual(result.refused,[]);
    const more=allocateCanonicalTurnEventIds({newEvents:[second],round:2}).events;
    bindPoliticalProof(more,[],game,saved);
    const end=reload(advancePoliticalTurn(saved,more,{originWorld:saved,originDate:date,targetDate:next}));
    assert.deepEqual(end.politicalRecords.map(row=>row.result.percent),[42,44]);
  }
});

test("restricted partial counts cannot block the public election calendar",async()=>{
  const {advanceElectionCalendar,planPoliticalElections}=await import("../../runtime/politicalElectionCalendar.js");
  const world=make();
  world.politicalActors.byPolity.East.government.nextElection=next;
  const range={originDate:date,targetDate:next};
  const [contest]=planPoliticalElections(world,range);
  const partial={kind:"election",polityKey,status:"partial",result:{id:contest.id,kind:"legislative",
    scope:"national",status:"partial",polityKey,date:next,heldDate:next}};
  for (const event of [{private:true,politicalOutcomes:[partial]},
    {politicalOutcomes:[{...partial,secret:true}]},{politicalOutcomes:[{...partial,result:{...partial.result,hidden:true}}]}]) {
    const after=advanceElectionCalendar(world,[{...event,date:next}],range);
    assert.equal(after.politicalElectionCalendar.records.length,0);
    assert.equal((await runElectionResolutionPass({world:after,...range})).generated.length,1);
  }
});
