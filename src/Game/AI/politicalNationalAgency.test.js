/*! erafield - substantive foreign initiative after a change abroad. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { emptyAuthority, reconcilePoliticalOffices, seedOffices } from "../../runtime/politicalAuthority.js";
import { buildNativeWorldExplorationSlate } from "./nativeWorldIntegrity.js";
import { buildWorldInitiativeContext } from "./nativeWorldDirector.js";
import { chooseIdleDiplomacyActor } from "./idleDiplomaticKnowledge.js";
import { foreignInitiatives } from "./politicalNationalAgency.js";

const date="2026-03-01", next="2026-03-02", key="Federation", player="Latvia";
const game={gameDate:date,round:7,country:player};
const names=[player,key,"Neighbour",...Array.from({length:24},(_,i)=>"Other"+i)];
const cabinet={headOfGovernment:{name:"Premier"},rulingPartyIds:["new"],coalitionPartyIds:["partner"]};
const parties=[
  {id:"new",name:"Civic",publicForeignPolicy:["Reopen the port agreement"],privateGoal:"UNPUBLISHED"},
  {id:"partner",name:"Union",publicForeignPolicy:["Protect fishing rights"]},
  {id:"former",name:"Old",publicForeignPolicy:["SUPPLANTED"],ruling:true}
];
const actor={polityKey:key,government:cabinet,parties};
const row={id:"new-cabinet",kind:"government",date,polityKey:key,status:"confirmed",eventId:"vote",
  result:{act:"appointment",...cabinet}};
const make=()=>normalizeWorldState({customRegions:true,ownerCodes:names,
  polityOverrides:Object.fromEntries(names.map(name=>[name,{name,status:"active"}])),
  politicalActors:{byPolity:{[key]:structuredClone(actor),Neighbour:{polityKey:"Neighbour",government:{}}}},
  politicalRecords:[structuredClone(row)]});
const reload=world=>normalizeWorldState(JSON.parse(JSON.stringify(world)));
const sweep=(world,options={})=>buildNativeWorldExplorationSlate({bundle:{world,game},...options});
const lane=rows=>rows.find(r=>r.actor===key);
test("Latvia observes a new cabinet abroad. Its government gets a foreign initiative within the existing ten slots",()=>{
  const world=make(), before=JSON.stringify(world);
  const result=buildWorldInitiativeContext({game,world,events:[],chats:[]},{targetDate:next});
  const rows=result.analysis.explorationSlate;
  assert.equal(rows.length,10);
  assert.match(lane(rows).domain,/foreign policy/);
  assert.equal(lane(rows).foreignReview,true);
  assert.match(result.text,/Reopen the port agreement/);
  assert.match(result.text,/Protect fishing rights/);
  assert.doesNotMatch(result.text,/UNPUBLISHED|SUPPLANTED/);
  assert.equal(JSON.stringify(world),before);
  assert.deepEqual(sweep(world),sweep(reload(world)));
  assert.equal(lane(sweep(world,{humanPolities:[key]})),undefined);
  assert.equal(lane(sweep(world,{selectedStorylines:[{id:"s",participants:[key]}]})),undefined);
  const profile=world.politicalActors.byPolity[key];
  profile.parties.find(p=>p.id==="new").publicForeignPolicy=["Offer a common patrol"];
  assert.match(lane(sweep(world)).basis,/Offer a common patrol/);
  assert.doesNotMatch(lane(sweep(world)).basis,/Reopen the port/);
  profile.government.headOfGovernment.name="Replacement";
  assert.equal(foreignInitiatives(world,date).size,0);
});
test("votes, conditional promises, invisible data and stale or dissolved governments do not create an initiative",()=>{
  for (const patch of [{date:next},{status:"pending"},{kind:"election"},{kind:"formation"},{eventId:""},
    {private:true},{accepted:false},{audience:[player]},{visibleTo:[player]},{result:{...cabinet,hidden:true}},
    {result:{headOfGovernment:{name:"Challenger"}}},{result:{...cabinet,act:"caretaker"}},
    {result:{rulingPartyIds:["former"]}},{date:"2025-11-30"}]) {
    const world=make();
    world.politicalRecords=[{...row,...patch}];
    assert.equal(foreignInitiatives(world,date).size,0,JSON.stringify(patch));
  }
  const world=make();
  world.polityOverrides[key].status="dissolved";
  assert.equal(foreignInitiatives(world,date).size,0);
  world.polityOverrides[key].status="active";
  world.politicalActors.byPolity[key].parties[0].private=true;
  assert.doesNotMatch(JSON.stringify([...foreignInitiatives(world,date)]),/Reopen the port/);
});
test("a dated appointment in the office ledger alone can change the next turn. No personality inference",()=>{
  const world=make();
  const a=world.politicalActors.byPolity[key];
  world.politicalRecords=[];
  a.government.headOfGovernment={name:"Old premier",id:"old"};
  const book=world.politicalAuthority=emptyAuthority();
  seedOffices(book,world,key,"2026-02-01");
  const incoming=structuredClone(a);
  incoming.government.headOfGovernment={name:"New premier",id:"successor"};
  reconcilePoliticalOffices(book,a,incoming,key,date);
  world.politicalActors.byPolity[key]=incoming;
  assert.equal(foreignInitiatives(world,"2026-02-28").size,0);
  assert.equal(foreignInitiatives(world,date).size,1);
  assert.match(lane(sweep(reload(world))).domain,/foreign policy/);
  assert.equal(foreignInitiatives(world,"2026-06-01").size,0);
  const appointment=book.history.at(-1);
  appointment.status="disputed";
  assert.equal(foreignInitiatives(world,date).size,0);
  appointment.status="confirmed";
  book.tenures.at(-1).powers=["speech"];
  assert.equal(foreignInitiatives(world,date).size,0);
});
test("a real counted election changes representation. Only investiture activates the incoming party's foreign priority", async()=>{
  const {normalizeEvents,applyEventImpactsToWorld}=await import("../../runtime/gameState.js");
  const {settlePoliticalTurnEvent,bindPoliticalProof,advancePoliticalTurn}=await import("./politicalTurn.js");
  const world=make();
  world.politicalRecords=[];
  const subject=world.politicalActors.byPolity[key];
  subject.politicalSystem={type:"parliamentary_republic",representation:"electoral"};
  subject.government={form:"Republic",headOfState:"Jan",headOfGovernment:"Kim",rulingPartyIds:["former"],
    legislatureSeats:10,nextElection:{kind:"legislative",status:"scheduled",earliestDate:date,latestDate:date}};
  subject.parties=[{id:"new",name:"Civic",seats:4,publicForeignPolicy:["Reopen the port agreement"]},
    {id:"former",name:"Old",seats:6,publicForeignPolicy:["Keep the existing tariff"]}];
  const opening=reload(world), electionId="election:legislative:"+date+".."+date;
  const vote={kind:"election",polityKey:key,electionId,electionKind:"legislative",complete:true,
    results:[{partyId:"new",seats:6},{partyId:"former",seats:4}]};
  const appointment={kind:"government",scope:"national",polityKey:key,act:"investiture",electionId,
    headOfGovernment:{name:"Alex",id:"alex"},rulingPartyIds:["new"],coalitionPartyIds:[]};
  const event=(id,proposal)=>({id,date,concerns:[key],title:id,description:id,politicalProposals:[proposal],impacts:{}});
  const resolve=events=>{
    let state=opening;
    for (const item of events) {
      const result=settlePoliticalTurnEvent(state,item,{players:[player],playerCountry:player});
      assert.deepEqual(result.refused,[]);
      item.impacts.politicalActorOps=result.operations;
      state=result.world;
    }
    const retained=normalizeEvents(events);
    bindPoliticalProof(retained,[],game,opening);
    const merged=applyEventImpactsToWorld({world:opening,events:retained,requirePoliticalActorOps:true});
    return reload(advancePoliticalTurn(merged.world,retained,{originDate:"2026-02-28",targetDate:date,originWorld:opening}));
  };
  const counted=resolve([event("vote",vote)]);
  assert.equal(foreignInitiatives(counted,date).size,0);
  assert.deepEqual(counted.politicalActors.byPolity[key].government.rulingPartyIds,["former"]);
  const changed=resolve([event("vote",vote),event("cabinet",appointment)]);
  const laneAfter=lane(sweep(changed));
  assert.deepEqual(changed.politicalActors.byPolity[key].government.rulingPartyIds,["new"]);
  assert.match(laneAfter.domain,/foreign policy/);
  assert.match(laneAfter.basis,/Reopen the port agreement/);
  assert.doesNotMatch(laneAfter.basis,/Keep the existing tariff/);
});

test("a linked death across two realms can prompt different foreign action according to their own mandates",async()=>{
  const {advancePoliticalAuthority}=await import("../../runtime/politicalDevelopments.js");
  const realm=(successor,powers)=>({
    leader:{id:"monarch",name:"Sovereign",office:"headOfState"},
    government:{headOfState:{id:"monarch",name:"Sovereign"},
      officePeople:[{id:successor,name:successor}],
      officeDefinitions:{headOfState:{powers}},
      officeRules:[{id:"line",slot:"headOfState",trigger:"death",mode:"automatic",chain:[{personId:successor}]}]},
    powerBlocs:[{id:"court",name:"Court",leader:{id:successor,name:successor},publicForeignPolicy:["Seek maritime partners"]}]
  });
  const a=make();
  a.politicalRecords=[];
  a.politicalActors.byPolity={[key]:{polityKey:key,...realm("A",["diplomacy"])},
    Neighbour:{polityKey:"Neighbour",...realm("B",["speech"])}};
  const b=advancePoliticalAuthority(a,[{id:"loss",kind:"death",personId:"monarch",date,slot:"headOfState",polityKey:key}],
    {originDate:"2026-02-28",targetDate:date,players:[player]});
  assert.equal(b.politicalActors.byPolity[key].government.headOfState.id,"A");
  assert.equal(b.politicalActors.byPolity.Neighbour.government.headOfState.id,"B");
  const out=foreignInitiatives(reload(b),next);
  assert.deepEqual([...out.keys()],[key]);
  assert.match(out.get(key).reason,/Seek maritime partners/);
  assert.equal(foreignInitiatives(b,"2026-02-28").size,0);
});

test("new governments can initiate contact. Event relevance, human seats and existing commitments survive",()=>{
  const world=make();
  const agreement={id:"port",type:"trade",parties:[player,key],startedDate:"2020-01-01",status:"active"};
  world.agreements=[agreement];
  const options={candidates:["Neighbour",key,player],people:[player],random:()=>0};
  const bundle={game,world,events:[{date,agency:{principal:"Neighbour"},concerns:["Neighbour"]}]};
  const choose=(overrides={})=>chooseIdleDiplomacyActor(bundle,{...options,...overrides});
  assert.equal(choose(),key);
  assert.equal(choose({people:[player,key]}),"Neighbour");
  assert.equal(choose({event:bundle.events[0]}),"Neighbour");
  assert.deepEqual(world.agreements,[agreement]);
  assert.equal(foreignInitiatives(world,"2026-05-01").get(key).priority,6);
  world.agreements.push({...agreement,id:"new",startedDate:next,parties:[key,"Neighbour"]});
  assert.equal(foreignInitiatives(world,date).size,1);
  assert.equal(foreignInitiatives(world,next).size,0);
  world.agreements[1].private=true;
  assert.equal(foreignInitiatives(world,next).size,1);
  world.agreements[0].secret=true;
  assert.equal(choose(),"Neighbour");
});
