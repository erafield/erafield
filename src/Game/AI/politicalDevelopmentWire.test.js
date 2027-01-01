/*! erafield - political visibility and replay. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { advancePoliticalAuthority } from "../../runtime/politicalDevelopments.js";
import { projectWorld } from "../../multiplayer/host/projection.js";
import { executeLookup,buildLookupContext } from "./lookupTools.js";
import { prepareAuthorityTimeline,checkDevelopmentDependencies,admitDevelopment,authorityBrief } from "./politicalDevelopmentWire.js";
import { advancePoliticalTurn,settlePoliticalTurnEvent,bindPoliticalProof } from "./politicalTurn.js";
import { buildPoliticalDecisionContext } from "./politicalDecisionContext.js";
import { normalizeWorldState,normalizeEvents } from "../../runtime/gameState.js";
import { canExercisePoliticalPower,politicalAuthorityView,renameAuthority } from "../../runtime/politicalAuthority.js";
import { applyPoliticalActorOperation } from "../../runtime/politicalActorOps.js";

const start="1900-01-01",date="1900-01-05",end="1900-01-10",polityKey="Realm",slot="headOfState";
function opening() {
  const gov={headOfState:{id:"a",name:"Anna"},headOfGovernment:{id:"b",name:"Bea"},
    officePeople:[{id:"c",name:"Carla",birthDate:"1900-01-04"},{id:"x",name:"UNANNOUNCED"}],
    officeSchedule:[{id:"script-id",kind:"death",personId:"a",date}],
    officeRules:[{id:"inherit",slot,trigger:"death",mode:"automatic",chain:[{personId:"c"}]}]};
  return normalizeWorldState({politicalActors:{byPolity:{Realm:{polityKey,government:gov,
    leader:{id:"a",name:"Anna",office:slot}},Other:{polityKey:"Other",government:{form:"Republic"}}}}});
}
const step=(w,events=[],from=start,to=end)=>advancePoliticalTurn(w,events,{originWorld:w,originDate:from,targetDate:to});
const move=(personId,power="speech")=>({kind:"exercise",source:"turn",polityKey,personId,power,slot,id:"exercise-"+personId});
const exercise=(personId,power)=>({id:"e1",date:end,concerns:[polityKey],impacts:{},politicalDevelopments:[move(personId,power)]});

test("calendar announcements are published once even on an offline turn and have lasting evidence",()=>{
  const base=opening(),game={gameDate:start};
  const cards=prepareAuthorityTimeline(base,game,[],end,[]);
  assert.equal(cards.length,1);
  assert.match(cards[0].title,/Anna/);
  assert.match(cards[0].description,/Carla/);
  const event={...cards[0],id:"event-ai-r0001-19000105-001"};
  bindPoliticalProof([event],[],game,base);
  const w=step(base,normalizeEvents([event]));
  assert.equal(w.politicalAuthority.history[0].eventId,event.id);
  assert.deepEqual(prepareAuthorityTimeline(w,{gameDate:end},[],"1900-01-11",[]),[]);
  assert.equal(w.politicalActors.byPolity.Realm.government.headOfState.id,"c");
  assert.equal(step(step(base,[],start,"1900-01-04"),[],"1900-01-04").politicalActors.byPolity.Realm.government.headOfState.id,"c");
});

test("earlier advisor, simulation lookup and host projections use the requested day",()=>{
  const base=opening(),w=step(base);
  w.politicalSimulation={lastProcessedDate:end};
  const lookup=executeLookup(buildLookupContext({world:w,gameDate:start}),"political_actor",{polity:polityKey});
  for (const data of [
    lookup,
    projectWorld(w,"Realm",{host:"Other",date:start}).politicalActors.byPolity.Realm,
    projectWorld(w,"Other",{host:"Other",date:start}).politicalActors.byPolity.Realm,
    buildPoliticalDecisionContext(w,"Realm",{asOf:start}).text,
    buildPoliticalDecisionContext(w,"Other",{counterpartPolity:"Realm",asOf:start}).text,
    authorityBrief(w,[polityKey],start),
  ]) {
    const value=JSON.stringify(data);
    assert.match(value,/Anna/);
    assert.doesNotMatch(value,/script-id|Carla|UNANNOUNCED|officeSchedule|officePeople/);
  }
  assert.ok(base.politicalActors.byPolity.Realm.government.officeSchedule.length);
});

test("a stale official cannot speak after a native appointment, including a change before first activation",()=>{
  const base=opening();
  delete base.politicalActors.byPolity.Realm.government.officeSchedule;
  const appointment={id:"e0",date,impacts:{politicalActorOps:[{op:"replace-leader",polityKey,
    argsJson:JSON.stringify({office:slot,leader:{id:"d",name:"Dora"}})}]}};
  const speech=exercise("a");
  assert.ok(checkDevelopmentDependencies([appointment,speech],{gameDate:start},base).has(speech.id));
  const result=step(base,[appointment,speech]);
  assert.equal(politicalAuthorityView(result,polityKey,start).offices[0].holders[0].name,"Anna");
  assert.equal(politicalAuthorityView(result,polityKey,end).offices[0].holders[0].name,"Dora");
  assert.equal(canExercisePoliticalPower(result,{polityKey,slot,personId:"a",power:"speech",date:end}),false);
  assert.equal(applyPoliticalActorOperation(result,{op:"replace-leader",polityKey,office:slot,
    leader:{id:"b",name:"Bea"}},{eventDate:end}).applied,true);
  assert.equal(canExercisePoliticalPower(result,{polityKey,slot,personId:"d",power:"speech",date:end}),false);
});

test("a rejected multi-office legacy act cannot leave its first appointment behind",()=>{
  const world=step(opening()),before=JSON.stringify(world);
  const patch={headOfState:{id:"r",name:"Reed"},headOfGovernment:{id:"a",name:"Anna"}};
  assert.ok(applyPoliticalActorOperation(world,{op:"set-government",polityKey,patch},{eventDate:end}).error);
  assert.equal(JSON.stringify(world),before);
});

test("an invalid second exercise cannot retain orders when another proposal fails first",()=>{
  const w=opening();
  for (const reverse of [false,true]) {
    const event=exercise("b","command");
    event.impacts.unitOps=[{op:"move"}];
    event.politicalDevelopments.push({source:"turn",id:"withdraw",kind:"withdraw_support",polityKey,partyId:"absent",mode:"support"});
    if (reverse) event.politicalDevelopments.reverse();
    const held=checkDevelopmentDependencies([event],{gameDate:start},w);
    assert.equal(held.has("e1"),true);
    assert.equal(event.impacts.unitOps,undefined);
  }
});

test("office powers alone do not satisfy missing, circular or later prerequisites",()=>{
  const base=opening(),r={...move("a"),date:start};
  const decisions=advancePoliticalAuthority(base,[
    {...r,id:"first",requires:["last"]},{...r,id:"last"},
    {...r,id:"wait",kind:"withdraw_support",partyId:"party",mode:"support",requires:["missing"]},
    {...r,id:"blocked",requires:["missing"]},{...r,id:"cycle",requires:["cycle"]},
    {...r,id:"too-soon",requires:["later"]},{...r,date,id:"later"}],
    {originDate:start,targetDate:end}).politicalAuthority.decisions;
  assert.equal(decisions.first.status,"confirmed");
  for (const key of ["blocked","cycle","too-soon","wait"]) assert.equal(decisions[key].status,"deferred");
});

test("a native rename preserves office, tenure, duty and scenario identities without transferring them to a new country",()=>{
  const base=step(opening(),[],start,date);
  const renamed=renameAuthority(base,polityKey,"Harbour");
  const actor=base.politicalActors.byPolity.Realm;
  const w={...renamed,politicalActors:{...base.politicalActors,byPolity:{Harbour:{...actor,polityKey:"Harbour"}}}};
  const restored=normalizeWorldState(JSON.parse(JSON.stringify(w)));
  const next=step(restored,[],date,end);
  assert.equal(next.politicalAuthority.history.length,1);
  assert.deepEqual(next.politicalAuthority.tenures.map(t=>t.id),base.politicalAuthority.tenures.map(t=>t.id));
  assert.equal(canExercisePoliticalPower(next,{date:end,polityKey:"Harbour",slot,personId:"c",power:"orders"}),true);
  assert.equal(politicalAuthorityView(next,"Realm",end).offices.length,0);
  assert.equal(base.politicalAuthority.history[0].polityKey,"Realm");
});

test("one visible match in the supplied roster can locate a person, multiple matches cannot",()=>{
  const w=opening(),event={date,impacts:{},concerns:[polityKey]};
  const row={polityKey,development:"death",personId:"Anna"};
  assert.equal(admitDevelopment(w,event,row).source,"scenario");
  w.politicalActors.byPolity.Realm.government.officePeople.push({id:"namesake",name:"Anna"});
  assert.equal(admitDevelopment(w,event,row),undefined);
  assert.equal(admitDevelopment(w,event,{...row,personId:"a"}).source,"scenario");
  for (const raw of ["uncertain","[{",'{ "development": "death", "polityKey": "Realm", "personId": "a", "certified": true }']) {
    const article={...event,id:"bad",politicalProposals:raw};
    assert.ok(settlePoliticalTurnEvent(w,article).refused.length);
    assert.equal(article.politicalDevelopments,undefined);
  }
});
