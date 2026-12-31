/*! erafield - political decision and feed boundaries. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { applyEventImpactsToWorld, normalizeEvents, normalizeWorldState } from "../../runtime/gameState.js";
import { advancePoliticalTurn, bindPoliticalProof, settlePoliticalTurnEvent } from "./politicalTurn.js";
import { buildPoliticalDashboard } from "../GameUI/politicalWorldDashboard.js";
import { politicalFeedContext, politicalRulesBrief } from "./politicalFollowThrough.js";
import { buildAdvisorPoliticalDiplomacyContext } from "./advisorPoliticalDiplomacyContext.js";
import { buildPoliticalDecisionContext,buildBoundedPoliticalDecisionContextSet } from "./politicalDecisionContext.js";
import { buildPublicPoliticalView } from "../../runtime/politicalKnowledge.js";
import { politicalQuestions } from "./politicalOutcomeWire.js";

const date = "1923-06-05", polityKey = "North";
const row = (kind,result,patch={})=>({kind,result,polityKey,date,id:kind,eventId:"e-1",status:"confirmed",...patch});
const north = {polityKey,politicalSystem:{type:"constitutional_monarchy",representation:"electoral"},
  parties:[{id:"a",name:"Rural",seats:43,support:{percent:3}},{id:"b",name:"Liberal",seats:57,support:{percent:97}}],
  government:{headOfState:{name:"Alma"},headOfGovernment:{name:"Sara"},rulingPartyIds:["a"],legislatureSeats:100,
    constitution:{template:"constitutional",office:"headOfState",succession:"hereditary",legislature:"elected",heir:{name:"Elise"}},
    confidenceRules:{method:"absolute",quorum:50}},
  fears:["concealed ambition"],goals:["private goal"]};
const world = {
  ownerCodes:[polityKey,"South"],polityOverrides:{North:{name:"North",status:"active"},South:{name:"South",status:"active"}},
  politicalSimulation:{lastProcessedDate:date},
  politicalActors:{byPolity:{North:north,South:{polityKey:"South",politicalSystem:{type:"absolute_monarchy"}}}},
  politicalRecords:[row("government",{act:"appointment",headOfGovernment:{name:"Sara"}}),
    row("confidence",{act:"confidence",yes:43,no:57,passed:false}),
    row("campaign",{summary:"forbidden"},{date:"1923-07-01"}),
    row("formation",{act:"talks"},{status:"pending"}),row("campaign",{summary:"private plan"},{private:true})],
};

test("a speaker and their adviser see arithmetic, inherited commitments and public defeats",()=>{
  const context = buildPoliticalDecisionContext(world,polityKey,{counterpartPolity:"South"});
  assert.match(context.text,/Governing seats 43\/100 \(majority 51\)/);
  assert.match(context.text,/Existing commitments continue/);
  assert.match(context.text,/Confidence motion failed/);
  const own = buildAdvisorPoliticalDiplomacyContext({world,playerPolity:polityKey});
  assert.match(own.politicalText,/Governing seats 43\/100/);
  const group = buildBoundedPoliticalDecisionContextSet(world,{actorPolities:["North","South"],maxTotalChars:2800,perActorMaxChars:900});
  assert.ok(group.text.length<=2800);
  assert.match(group.text,/Governing seats/);
  assert.doesNotMatch(group.text,/forbidden|private plan/);
  assert.doesNotMatch(group.contexts[1].text,/Sara|Governing seats/);
  const prior = buildPoliticalDecisionContext(world,polityKey,{asOf:"1923-03-01"});
  assert.doesNotMatch(prior.text,/Confidence motion failed/);
});

test("incomplete seat totals and non-legislative systems confer no majority",()=>{
  const broken = structuredClone(world);
  delete broken.politicalActors.byPolity.North.parties[1].seats;
  assert.doesNotMatch(buildPoliticalDecisionContext(broken,polityKey).text,/Governing seats/);
  assert.doesNotMatch(buildPoliticalDecisionContext(broken,"South").text,/Governing seats/);
});

test("Vox only gets dated public material from its country, even with access to private sources",()=>{
  const message = politicalFeedContext(world,date,polityKey);
  assert.match(message,/Confidence motion failed/);
  assert.doesNotMatch(message,/private goal|private plan|concealed ambition|forbidden|Elise|talks/);
  assert.equal(politicalFeedContext(world,date,"South"),"");
  assert.equal(politicalFeedContext(world,"1923-01-01",polityKey),"");
  assert.equal(politicalFeedContext(world,date,""),"");
});

test("the normal request supplies authored succession rules separately from actions",()=>{
  const context = politicalQuestions(world,{originDate:date,targetDate:"1923-06-12",focus:[polityKey]});
  const foreign = buildPublicPoliticalView(world,polityKey);
  assert.equal(foreign.government.constitution.succession,"hereditary");
  assert.doesNotMatch(JSON.stringify(foreign),/Elise|private plan/);
  assert.match(context,/Scenario rules/);
  assert.match(context,/hereditary/);
  assert.match(context,/Elise/);
  assert.doesNotMatch(context,/concealed ambition|private goal|private plan|forbidden/);
  assert.equal(politicalRulesBrief(world,["South"]),"");
});

test("a confidence loss survives reload, and a later voted-in minority cabinet inherits commitments",()=>{
  const opening = normalizeWorldState(structuredClone({...world,politicalRecords:[]}));
  function commit(start,id,when,...proposals) {
    const event = {id,date:when,title:"Parliament votes",description:"The parliamentary clerk records the vote.",
      concerns:[polityKey],impacts:{},politicalProposals:JSON.stringify(proposals.map(p=>({polityKey,...p})))};
    const result = settlePoliticalTurnEvent(start,event);
    assert.deepEqual(result.refused,[]);
    event.impacts.politicalActorOps = result.operations;
    const retained = normalizeEvents([structuredClone(event)]);
    bindPoliticalProof(retained,[],{country:polityKey},start);
    const applied = applyEventImpactsToWorld({world:start,events:retained,requirePoliticalActorOps:true});
    const projected = advancePoliticalTurn(applied.world,retained,{originWorld:start,originDate:date,targetDate:when});
    return normalizeWorldState(JSON.parse(JSON.stringify(projected)));
  }
  const vote = {kind:"confidence",act:"no-confidence",votes:[
    {partyId:"a",yes:0,no:43,abstain:0,absent:0},{partyId:"b",yes:57,no:0,abstain:0,absent:0}]};
  const lost = commit(opening,"first",date,vote);
  const dashboard = (state,when)=>buildPoliticalDashboard({world:state,date:when,viewerPolity:polityKey,polityKey});
  assert.equal(dashboard(lost,date).next,"confidence");
  assert.equal(lost.politicalActors.byPolity.North.government.headOfGovernment.name,"Sara");
  const later = "1923-06-07";
  const successor = commit(lost,"second",later,{kind:"government",act:"investiture",scope:"national",
    rulingPartyIds:["a"],coalitionPartyIds:[],headOfGovernment:{name:"Mara"}},{...vote,act:"investiture"});
  assert.equal(dashboard(successor,later).chamber.standing,"minority");
  assert.equal(dashboard(successor,later).next,"");
  assert.equal(successor.politicalActors.byPolity.North.government.headOfGovernment.name,"Mara");
  assert.equal(successor.politicalRecords.length,3);
  assert.match(politicalFeedContext(successor,later,polityKey),/Mara formed a government/);
  const speaker = buildPoliticalDecisionContext(successor,polityKey,{asOf:later});
  assert.match(speaker.text,/Mara formed a government. Existing commitments continue/);
  assert.equal(opening.politicalActors.byPolity.North.government.headOfGovernment.name,"Sara");
});

test("election context includes relevant public conditions but excludes a classified debate",()=>{
  const source = structuredClone(world);
  source.politicalActors.byPolity.North.government.nextElection = "1923-07";
  source.politicalActors.byPolity.North.government.nextElectionKind = "legislative";
  source.countryStatsHistory = {North:[{date,inflation:13}]};
  source.wars = [{id:"war",status:"ended",endedDate:date,title:"Border war",sideA:["South"],sideB:["North"]}];
  const options = {originDate:date,targetDate:"1923-06-12",focus:[polityKey]};
  const message = politicalQuestions(source,options);
  assert.match(message,/inflation 13%/);
  assert.match(message,/War ended - Border war/);
  const id = message.match(/"electionId":"([^"]+)"/)?.[1];
  assert.ok(id);
  source.politicalRecords.push(row("campaign",{electionId:id,act:"debate",summary:"secret debate",classified:true}));
  assert.doesNotMatch(politicalQuestions(source,options),/secret debate/);
});
