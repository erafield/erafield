/*! erafield - political turn, interventions and provider trust. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { advancePoliticalTurn,bindPoliticalProof,settlePoliticalTurnEvent,verifyPoliticalProof,finalizePoliticalReports } from "./politicalTurn.js";
import { buildPublicPoliticalView } from "../../runtime/politicalKnowledge.js";
import { authorityBrief,prepareAuthorityTimeline,labelCalendarReports,politicalAdviceEvents } from "./politicalDevelopmentWire.js";
import { buildPoliticalDecisionContext } from "./politicalDecisionContext.js";
import { politicalQuestions } from "./politicalOutcomeWire.js";
import { buildDiplomaticPoliticalContext } from "./diplomaticPoliticalContext.js";
import { settleOrders } from "./playerFocus.js";
import { normalizePoliticalActors } from "../../runtime/politicalActors.js";
import { preparePoliticalClaimContext } from "./politicalImpactCompleteness.js";
import { applyPoliticalClaimRepairResponse,collectPoliticalClaimRepairTargets,linkedRepairFor,bindLinkedRepair } from "./politicalClaimRepair.js";
import { applyEventImpactsToWorld,normalizeWorldState,normalizeEvents,visiblePoliticalSeats } from "../../runtime/gameState.js";
import { canExercisePoliticalPower,politicalAuthorityView,datedPoliticalActor } from "../../runtime/politicalAuthority.js";
import { applyPoliticalActorOperation } from "../../runtime/politicalActorOps.js";

const start="1900-01-01",date="1900-01-05",end="1900-01-13";
const polityKey="Realm",slot="headOfState";
function opening(schedule=true) {
  return normalizeWorldState({politicalActors:{byPolity:{Realm:{polityKey,politicalSystem:{type:"monarchy"},
    leader:{id:"a",name:"Anna",office:slot},government:{
      headOfState:{id:"a",name:"Anna"},headOfGovernment:{id:"b",name:"Bea"},
      officePeople:[{id:"c",name:"Carla"}],
      officeSchedule:schedule?[{id:"vacancy",date,kind:"death",personId:"a"}]:[],
      officeRules:[{id:"interim",slot,trigger:"death",mode:"acting",powers:["speech"],durationDays:5,
        electionDays:4,chain:[{slot:"headOfGovernment"}]}],
    },parties:[{id:"p",name:"People",leader:{id:"a",name:"Anna"}}]}}}});
}
const entry=(development,extra={})=>({id:"native-1",date,kind:"politics",title:"A transfer",description:"Article",
  concerns:[polityKey],impacts:{},politicalProposals:JSON.stringify([{polityKey,development,...extra}])});
const step=(w,events=[],to=date,from=start)=>advancePoliticalTurn(w,events,{originWorld:w,originDate:from,targetDate:to});
const save=w=>normalizeWorldState(JSON.parse(JSON.stringify(w)));
const power=(w,personId,power,dateAt=date)=>canExercisePoliticalPower(w,{polityKey,slot,personId,power,date:dateAt});

test("a dated death outlives article curation, affects every verified office and survives reload",()=>{
  const base=opening(),before=JSON.stringify(base);
  const event=entry("death",{personId:"a"});
  assert.equal(settlePoliticalTurnEvent(base,event).refused.length,0);
  event.id="event-ai-r0001-19000105-001";
  bindPoliticalProof([event],[],{gameDate:start},base);
  assert.match(event.title,/Anna/);
  const retained=normalizeEvents(JSON.parse(JSON.stringify([event])));
  verifyPoliticalProof([event],retained);
  const state=save(step(base,retained));
  assert.equal(JSON.stringify(base),before);
  const offline=save(step(base));
  assert.deepEqual(state.politicalAuthority.tenures,offline.politicalAuthority.tenures);
  assert.ok(state.politicalAuthority.history.every(r=>r.eventId===event.id));
  assert.equal(power(state,"a","speech"),false);
  assert.equal(power(state,"b","speech"),true);
  assert.equal(power(state,"b","diplomacy"),false);
  assert.equal(state.politicalActors.byPolity.Realm.parties[0].leader,undefined);
  assert.equal(state.politicalActors.byPolity.Realm.government.headOfGovernment.name,"Bea");
  assert.equal(politicalAuthorityView(state,polityKey,date).history.length,2);
  assert.equal(politicalAuthorityView(state,polityKey,start).history.length,0);
  assert.equal(power(step(state,[],end,date),"b","speech",end),false);
  assert.equal(power(save(step(base,[],start)),"a","speech",start),true);
  assert.equal(step(base,[],start).politicalAuthority,undefined);
  assert.deepEqual(save(step(state,[],end,date)).politicalAuthority,save(step(base,retained,end)).politicalAuthority);
  assert.match(politicalQuestions(state,{originDate:date,targetDate:end,focus:[polityKey]}),/acting/);
  assert.match(buildDiplomaticPoliticalContext({world:state,speakingAs:polityKey}).text,/Bea acting \(speech\)/);
});

test("article text, an order and fabricated scenario authority cannot remove a leader",()=>{
  for (const fields of [{},{source:"scenario"},{certified:true},{authorized:true},{status:"confirmed"},{date}]) {
    const base=opening(false),event=entry("death",{personId:"a",...fields});
    event.scriptedBeat="vacancy";
    event.impacts.actionIds=["order"];
    event.politicalDevelopments=[{source:"scenario",kind:"death",personId:"a"}];
    assert.ok(settlePoliticalTurnEvent(base,event).refused.length);
    assert.equal(event.politicalDevelopments,undefined);
    assert.equal(power(step(base,[event]),"a","orders"),true);
    assert.equal(step(base,[event]).politicalAuthority,undefined);
  }
  for(const field of ["officeSchedule","officePeople","officePersonIds","officeRules","autonomyRules","officeDefinitions"]) {
    assert.ok(applyPoliticalActorOperation(opening(),{polityKey,op:"set-government",patch:{[field]:[]}}).error);
  }
});

test("a refusal also invalidates the dependent exercise before impacts are applied",()=>{
  const w=opening();
  for (const [power,ok] of [["speech",true],["orders",false],["diplomacy",false]]) {
    const e=entry("exercise",{slot,power,personId:"b"});
    settlePoliticalTurnEvent(w,e);
    e.impacts.createdChats=[{text:"A message"}];
    e.impacts.actionIds=["unanswered"];
    bindPoliticalProof([e],[],{gameDate:start},w);
    assert.equal(!!e.politicalOutcomeIncomplete,!ok);
    if (!ok) assert.deepEqual(e.impacts,{actionIds:["unanswered"]});
  }
});

test("a disputed transfer cannot silently direct strategy, unrelated operations survive",()=>{
  const base=opening(false),refused={id:"e1",date:start,concerns:[polityKey],impacts:{},politicalOutcomes:[
    {id:"refused",date:start,eventId:"e1",kind:"legacy",status:"pending",polityKey,result:{op:"replace-leader"}}]};
  const independent={op:"set-strategy",polityKey:"Elsewhere"};
  const e={id:"e2",date,title:"A new ruler speaks",impacts:{politicalActorOps:[independent,{op:"set-strategy",polityKey}]}};
  bindPoliticalProof([e,refused],[],{gameDate:start},base);
  assert.deepEqual(e.impacts.politicalActorOps,[independent]);
  assert.doesNotMatch(e.title,/new ruler/);
  assert.equal(e.politicalOutcomeIncomplete,true);
});

test("private, unaccepted and out-of-window rules cannot create acting powers",()=>{
  for (const patch of [{private:true},{accepted:false},{from:end},{until:date},{source:"generated"}]) {
    const w=opening();
    Object.assign(w.politicalActors.byPolity.Realm.government.officeRules[0],patch);
    const state=step(w);
    assert.equal(power(state,"b","speech"),false);
    assert.equal(power(state,"a","speech"),false);
  }
});

test("a deceased nominee cannot leave consent awaiting a reply after reload",()=>{
  const w=opening(), gov=w.politicalActors.byPolity.Realm.government;
  gov.officeRules=[{id:"oath",slot,trigger:"death",mode:"automatic",chain:[{personId:"c"}],requiresConsent:true}];
  gov.officeSchedule.push({id:"loss",date:end,kind:"death",personId:"c",slot});
  const first=save(step(w));
  const pending=(world,at)=>politicalAuthorityView(world,polityKey,at).obligations.filter(x=>x.kind==="consent"&&x.personId==="c");
  assert.equal(pending(first,date).length,1);
  const last=save(step(first,[],end,date));
  assert.equal(pending(last,end).length,0);
  assert.equal(pending(last,date).length,1);
  assert.equal(power(last,"c","speech",end),false);
});

test("replacing one member of a collective does not take another member's mandate",()=>{
  const w=opening(false), gov=w.politicalActors.byPolity.Realm.government;
  gov.officeDefinitions={[slot]:{collective:true}};
  gov.officeRules=[{id:"appoint",trigger:"appointment",slot,mode:"automatic",authorityId:"assembly"},
    {id:"cover",trigger:"incapacity",slot,mode:"regent",powers:["orders"],chain:[{personId:"c"}],reviewDays:4}];
  gov.officeSchedule=[{id:"co",date,kind:"appointment",slot,personId:"b",authorityId:"assembly",consent:true},
    {id:"ill",date:end,kind:"incapacity",personId:"a",slot}];
  const last=save(step(w,[],end));
  assert.equal(power(last,"b","orders",end),true);
  assert.equal(power(last,"c","orders",end),true);
  assert.equal(power(last,"a","orders",end),false);
  assert.equal(power(last,"c","command",end),false);
});

test("a local abdication preserves independent earlier title records in a shared monarchy",()=>{
  const w=opening(false), a=w.politicalActors.byPolity.Realm;
  const east=w.politicalActors.byPolity.East=structuredClone(a);
  east.polityKey="East";
  east.government.officeSchedule=[{id:"death",date:end,kind:"death",personId:"a"}];
  a.government.officeRules=[{id:"transfer",slot,trigger:"abdication",mode:"automatic",chain:[{personId:"c"}]}];
  a.government.officeSchedule=[{id:"abdication",date,slot,kind:"abdication",personId:"a"}];
  const direct=save(step(w,[],end));
  const segmented=save(step(save(step(w,[],"1900-01-08")),[],end,"1900-01-08"));
  for (const result of [direct,segmented]){
    const authority=at=>canExercisePoliticalPower(result,{polityKey:"East",slot,personId:"a",power:"orders",date:at});
    assert.equal(authority(date),true);
    assert.equal(authority(end),false);
    assert.equal(power(result,"a","orders"),false);
    assert.equal(power(result,"c","orders"),true);
  }
});

test("public office dates stay fixed across silent turns and time slicing",()=>{
  for (const field of ["none","actor","government","holder"]){
    const w=opening(false), a=w.politicalActors.byPolity.Realm;
    const g=a.government;
    g.officeSchedule=[{id:"death",date:end,kind:"death",personId:"a"}];
    if(field!=="none") ({actor:a,government:g,holder:g.headOfState})[field].date=date;
    const direct=save(step(w,[],end)), segmented=save(step(save(step(w,[],"1900-01-08")),[],end,"1900-01-08"));
    for (const result of [direct,segmented]){
      assert.equal(power(result,"a","speech",start),field==="none",field);
      assert.equal(power(result,"a","speech",date),true,field);
      assert.equal(power(result,"a","speech",end),false,field);
      assert.equal(power(result,"b","speech",end),true,field);
    }
  }
});

test("a personId-only officeholder retains identity across normalization, including a personal union",()=>{
  const w=opening(false), a=w.politicalActors.byPolity.Realm;
  a.government.headOfState={name:"Anna",personId:"shared"};
  a.leader={...a.government.headOfState,office:slot};
  const b=w.politicalActors.byPolity.East=structuredClone(a);
  b.polityKey="East";
  a.government.officeSchedule=[{id:"death",date,kind:"death",personId:"shared"}];
  const result=save(step(save(w)));
  for (const key of ["Realm","East"]){
    assert.equal(canExercisePoliticalPower(result,{polityKey:key,slot,personId:"shared",power:"orders",date:start}),true);
    assert.equal(canExercisePoliticalPower(result,{polityKey:key,slot,personId:"shared",power:"orders",date}),false);
  }
  assert.equal(result.politicalAuthority.people.shared.deathDate,date);
});

test("a future, hidden or stale title does not leak through a duplicate leader",()=>{
  for (const mask of [{date:end},{private:true},{stale:true}]) {
    const w=opening(false), actor=w.politicalActors.byPolity.Realm;
    Object.assign(actor.government.headOfState,mask);
    actor.government.officeSchedule.push({id:"assertion",date,kind:"claim",slot,personId:"b"});
    for (const result of [w,save(step(w)),save(step(w,[],end))]){
      const current=datedPoliticalActor(result,polityKey,date,result.politicalActors.byPolity.Realm);
      assert.equal(current?.leader?.id,undefined);
      assert.equal(current?.government?.headOfState,undefined);
      assert.equal(power(result,"a","speech"),false);
    }
  }
});

test("a long skip cannot apply an incident to a person outside the public roster on that day",()=>{
  for (const kind of ["death","incapacity","detention"]){
    const w=opening(false), g=w.politicalActors.byPolity.Realm.government;
    g.officePeople[0].date="1900-01-08";
    g.officeRules=[{id:"inherit",slot,trigger:"death",mode:"automatic",chain:[{personId:"c"}]}];
    g.officeSchedule=[{id:"early",kind,date,personId:"c"},{id:"vacancy",date:end,kind:"death",personId:"a"}];
    const direct=save(step(w,[],end));
    const split=save(step(save(step(w)),[],end,date));
    assert.deepEqual(direct.politicalAuthority,split.politicalAuthority);
    assert.equal(power(direct,"c","orders",end),true);
    assert.equal(Object.values(direct.politicalAuthority.decisions).find(x=>x.date===date)?.status,"rejected");
  }
});

test("public and advisor projections hide the same embargoed chamber references and rules",()=>{
  for (const mask of [{private:true},{hidden:true},{stale:true},{date:end}]){
    const w=opening(false), actor=w.politicalActors.byPolity.Realm;
    actor.politicalSystem={...mask,type:"unreleased_regime",label:"Under embargo"};
    actor.parties.push({id:"under-seal",name:"Unreleased Party",shortName:"U-P",...mask});
    Object.assign(actor.government,{rulingPartyIds:["p","under-seal"],rulingParties:["People","Unreleased Party"],
      coalition:["U-P"],coalitionName:"People with Unreleased Party",
      nextElection:{...mask,kind:"national",status:"scheduled",earliestDate:end,latestDate:end},
      constitution:{...mask,office:"headOfState",succession:"hereditary",legislature:"none"}});
    const snapshot=JSON.stringify(w);
    const view=buildPublicPoliticalView(w,polityKey,date);
    assert.deepEqual(view.government.rulingPartyIds,["p"]);
    assert.equal(view.government.constitution,undefined);
    assert.equal(view.government.nextElection,undefined);
    assert.equal(view.politicalSystem,undefined);
    for(const result of [view,buildPoliticalDecisionContext(w,polityKey,{asOf:date})?.text]){
      assert.doesNotMatch(JSON.stringify(result),/under-seal|unreleased|Under embargo|U-P/i);
    }
    assert.equal(JSON.stringify(w),snapshot);
  }
});

test("scoped deputy powers remain scoped in diplomatic and development contexts",()=>{
  const base=opening(), state=step(base),t=state.politicalAuthority.tenures.find(row=>row.capacity==="acting");
  t.territory="Western Coast";
  assert.equal(power(state,"b","speech"),false);
  assert.equal(canExercisePoliticalPower(state,{polityKey,slot,personId:"b",power:"speech",date,territory:t.territory}),true);
  assert.match(authorityBrief(state,[polityKey],date),/Western Coast/);
  assert.match(buildPoliticalDecisionContext(state,polityKey,{asOf:date})?.text||"",/Western Coast/);
});

test("partial Dispatch replay keeps just the revealed succession, including after a same-day intervention",()=>{
  const base=opening(),g=base.politicalActors.byPolity.Realm.government;
  g.officeSchedule.push({id:"second",date,kind:"death",personId:"b"});
  const cards=prepareAuthorityTimeline(base,{gameDate:start},[],date,[]);
  const first=cards.filter(e=>e.title.startsWith("Anna "));
  assert.equal(first.length,1);
  const partial=events=>save(advancePoliticalTurn(base,events,{originWorld:base,originDate:start,targetDate:date,partialReveal:true}));
  assert.equal(partial([]).politicalActors.byPolity.Realm.government.headOfState.id,"a");
  const shown=partial(first);
  assert.equal(shown.politicalAuthority.people.a.deathDate,date);
  assert.equal(shown.politicalAuthority.people.b.deathDate,undefined);
  assert.equal(power(shown,"b","speech"),true);
  assert.equal(shown.politicalAuthority.history.every(h=>h.eventId===first[0].id),true);
  const next=step(shown,[],end,date);
  assert.equal(next.politicalAuthority.people.b.deathDate,date);
  assert.equal(power(next,"b","speech",end),false);
  assert.equal(partial(cards).politicalAuthority.people.b.deathDate,date);
});

test("advisor briefing uses the revealed date for roster and coalition references before the first full turn",async()=>{
  const { buildAdvisorPoliticalDiplomacyContext }=await import("./advisorPoliticalDiplomacyContext.js");
  const w=opening(false),actor=w.politicalActors.byPolity.Realm;
  actor.parties.push({name:"Hidden Future",id:"future",date:end},{name:"No Disclosure",id:"secret",private:true});
  Object.assign(actor.government,{coalitionPartyIds:["p","future","secret"],coalitionName:"People with Hidden Future"});
  const world=save(w),brief=asOf=>JSON.stringify(buildAdvisorPoliticalDiplomacyContext({world,playerPolity:polityKey,asOf}));
  assert.doesNotMatch(brief(start),/Hidden Future|No Disclosure/);
  assert.match(brief(end),/Hidden Future/);
  assert.doesNotMatch(brief(end),/No Disclosure/);
});

// The same decision passes through admission, curation, orders and reload.
{
  const key='Harbour',date='1923-01-05',origin='1923-01-03';
  const game={country:key,gameDate:origin};
  const world=normalizeWorldState({customRegions:true,ownerCodes:[key],polityOverrides:{[key]:{name:key,status:'active'}},politicalActors:{byPolity:{[key]:{
   polityKey:key,politicalSystem:{type:'parliamentary_republic',representation:'electoral'},
   government:{headOfGovernment:{name:'Mara'},legislatureSeats:100,rulingPartyIds:['a']},parties:[{id:'a',name:'Assembly',seats:43},{id:'b',name:'Union',seats:57}]
  }}}});
  function run({kind='bill',disposition='submitted',text='Submit the health bill to parliament.',name='health bill',rawInput=text,title=name,player=key,actor='a',edit,reference=true,extra=false,additional=true,reload=world}={}){
   const action={kind:'action',id:'item',text,rawInput,title,ownerCode:player,status:'planned'};
   const actions=[action,{...action,id:'second',text:'Send an audit team.',rawInput:'Send an audit team.'}];
   const decision={kind:'decision',name,scope:'national',disposition,polityKey:key,actionId:action.id,decisionType:kind};
   const reaction={kind:'reaction',polityKey:key,actorId:actor,issue:'economic_intervention',stance:'oppose',objective:'Cap lending'};
   const event={id:'article',date,title:'A public report',description:'The clerk presents the public record.',concerns:[key],
    impacts:{actionIds:reference?(extra?['item','second']:['item']):[]},politicalProposals:JSON.stringify(additional?[decision,reaction]:[decision])};
   const result=settlePoliticalTurnEvent(reload,event,{actions,players:[key],playerCountry:key});
   event.impacts.politicalActorOps=result.operations;
   if(result.refused.length)event.politicalOutcomeIncomplete=true;
   finalizePoliticalReports({events:[event]},[],null);
   const events=normalizeEvents([structuredClone(event)]);
   if(edit)edit(actions[0],events[0]);
   bindPoliticalProof(events,actions,game,reload);
   verifyPoliticalProof(events,JSON.parse(JSON.stringify(events)));
   const merged=applyEventImpactsToWorld({world:reload,events,requirePoliticalActorOps:true});
   const next=normalizeWorldState(JSON.parse(JSON.stringify(advancePoliticalTurn(merged.world,events,{originDate:origin,targetDate:date,originWorld:reload,players:[key]}))));
   const orders=settleOrders(actions,events,{world:reload,game,round:2});
   const receipts=(next.politicalRecords||[]).filter(r=>r.kind==='decision'&&r.status==='confirmed');
   assert.deepEqual(next.politicalActors,reload.politicalActors);
   assert.deepEqual(result.operations,[]);
   assert.equal(orders[1].status,'planned');
   return {event:events[0],confirmed:receipts.length,receipt:receipts[0],order:orders[0],next,refused:result.refused};
  }
  function accept(options){
   const r=run(options);
   assert.equal(r.confirmed,1,JSON.stringify(r.refused));assert.equal(r.order.status,'resolved');
   assert.equal(r.receipt.result.disposition,options.disposition??'submitted');
   assert.equal(r.receipt.result.actionId,'item');
   return r;
  }
  function refuse(options){
   const r=run(options);assert.equal(r.confirmed,0);assert.equal(r.order.status,'planned');assert.equal(r.order.overdue,true);
  }
  test('submitted only with an order to submit, mixed party issue leaves primary result intact',()=>{
   const r=accept({extra:true});
   assert.match(r.event.title,/submits/i);assert.doesNotMatch(r.event.title,/enact/i);
   assert.ok(r.event.politicalOutcomes.some(p=>p.kind==='reaction'&&p.status==='pending'));
   const replay=run({reload:r.next});
   assert.equal(replay.confirmed,1);
  });
  test('draft only on completed draft, no vote, no enactment, no scheduled election',()=>{
   const r=accept({disposition:'drafted',text:'Direct the Ministry of Health to draft the health bill.'});
   assert.match(r.event.title,/drafts/i);
   assert.equal(r.next.politicalActors.byPolity[key].government.nextElection,undefined);
   assert.ok(!(r.next.politicalRecords||[]).some(r=>r.kind==='confidence'||r.kind==='election'));
  });
  test('submission is not a draft, and drafting is not submission or adoption',()=>{
   refuse({text:'Draft the health bill.'});refuse({disposition:'drafted'});
   refuse({disposition:'enacted'});refuse({kind:'policy',disposition:'enacted'});
   refuse({kind:'policy',disposition:'enacted',text:'Enact the health bill.'});
   refuse({kind:'policy',disposition:'enacted',text:'Direct the Ministry of Health to draft the health bill.'});
  });
  test('direct policy and programme adoption remain separate from party reactions',()=>{
   const positive=accept({kind:'policy',disposition:'enacted',text:'Adopt a harbour maintenance policy.',name:'harbour maintenance policy'});
   assert.match(positive.event.title,/enacts/i);
   accept({kind:'programme',disposition:'enacted',text:'Create a modest revolving credit fund for farms, financed from current savings.',name:'revolving credit fund'});
   accept({kind:'programme',disposition:'enacted',text:'沿岸漁業基金を創設',name:'沿岸漁業基金'});
  });
  test('after curation, loss of a mandate, actor, citation or order stage reopens the question',()=>{
   refuse({player:'Elsewhere'});refuse({reference:false});
   refuse({edit:(a,e)=>{e.impacts.actionIds=[];}});
   refuse({edit:a=>{a.rawInput='Draft the health bill.';}});
   refuse({edit:a=>{a.ownerCode='Elsewhere';}});
   const prior=run({edit:a=>{a.status='resolved';}});
   assert.equal(prior.confirmed,0);assert.equal(prior.order.status,'resolved');
   refuse({edit:(a,e)=>{delete e.agency;}});
  });
  test('negative, conditional, unrelated and stale titles cannot establish adoption',()=>{
   for(const text of ['Do not adopt the harbour policy.','Debate the harbour policy.','If the chamber approves, adopt the harbour policy.','Reject the harbour policy.','Create an unrelated grant.', 'Adopt the harbour policy if Parliament passes it.']){
    refuse({kind:'policy',disposition:'enacted',text,title:'harbour policy',name:'harbour policy'});
   }
   refuse({text:'Submit the health bill.',rawInput:'Do not submit the health bill.'});
  });
  test('a separate spending prohibition does not block filing the specified bill',()=>{
    const text='Submit a bill to the Saeima to establish a revolving credit fund for agricultural cooperatives. Ask our coalition partners to back it. Do not spend or enact anything yet.';
    const name="Agricultural Credit Fund Bill";
    const r=accept({text,name});
    assert.equal(r.receipt.result.name,'a bill to the Saeima to establish a revolving credit fund for agricultural cooperatives');
    refuse({text,name,kind:'programme',disposition:'enacted'});
    refuse({text,name:'Agricultural Military Command Bill'});
    refuse({text,name:'Bill'});
    refuse({text:text+' Do not submit anything.',name});
    refuse({text:text.replace('Submit','If parliament agrees, submit'),name});
    refuse({text,name,edit:a=>{a.rawInput='Submit a bill to create a health service.';}});
    accept({text:"Draft a bill on regional rail links. Do not enact it.",name:"Regional Rail Bill",disposition:"drafted"});
    refuse({text:"Draft a bill on regional rail links. Do not submit it.",name:"Regional Rail Bill"});
  });
  test('claiming an excerpt inside a different word cannot authorize a different object',()=>{
   refuse({kind:'policy',disposition:'enacted',name:'port',text:'Adopt a transport regulation.',title:'Transport.'});
  });
  test("the cited order remains conditional after a comma and an unrelated title supplies no consent",()=>{
    for (const text of ["Adopt the harbour policy, only if the chamber agrees.","Adopt the harbour policy, subject to a vote.","Adopt the harbour policy?"])
      refuse({kind:"policy",disposition:"enacted",text,name:"harbour policy"});
    accept({kind:"programme",disposition:"enacted",text:"Izveidot zemnieku kredīta fondu.",name:"zemnieku kredīta fondu"});
    accept({kind:"bill",disposition:"submitted",text:"Présenter le budget de la santé.",name:"budget de la santé"});
    refuse({kind:"policy",disposition:"enacted",text:"Adoptar la ley de salud.",name:"ley de salud"});
  });
}

test("a compact exercise row verifies the current power, and cannot smuggle an operation",()=>{
  const base=opening(), args={kind:"exercise",polityKey,slot,personId:"a",power:"speech"};
  for (const [extra,expected] of [[{},true],[{politicalActorOps:[]},false],[{development:"appointment"},false],[{slot:"privyCouncil",power:"orders"},true]]) {
    const event={...entry("exercise"),politicalProposals:JSON.stringify([{...args,...extra}])};
    settlePoliticalTurnEvent(base,event,{nativeScheduledElections:true});
    assert.equal(!!event.politicalDevelopments?.length,expected);
    const after=step(base,[event]);
    assert.ok(!Object.values(after.politicalAuthority.decisions).some(row=>row.eventId===event.id && row.status==="confirmed"));
  }
});

test("undirected election headers remain refused and local notices cannot settle a national count",()=>{
  const base=opening(false);
  Object.assign(base,{customRegions:true,ownerCodes:[polityKey],polityOverrides:{Realm:{name:polityKey,code:polityKey,status:"active"}}});
  base.politicalActors.byPolity.Realm.government.nextElection={kind:"legislative",status:"scheduled",earliestDate:date,latestDate:date};
  const header={kind:"election",scope:"national",electionKind:"legislative",electionId:"election:legislative:"+date+".."+date,reason:"scheduled",complete:true};
  for (const [extra,matched] of [[{},true],[{electionId:"wrong"},false],[{electionKind:"local",scope:"local"},true],
      [{actionId:"hidden"},false],[{winnerId:"unproven"},false],[{private:true},false],[{electionKind:"head-of-state"},false]]) {
    const event={...entry("claim"),politicalProposals:JSON.stringify([{...header,...extra}])};
    const result=settlePoliticalTurnEvent(base,event,{nativeScheduledElections:true});
    assert.ok(result.refused.length);
    assert.deepEqual(result.operations,[]);
    const rows=event.politicalOutcomes || [];
    assert.equal(rows.length,Number(matched),JSON.stringify(extra));
    if (matched) {
      assert.equal(rows[0].status,"pending");
      assert.equal(rows[0].result.scope,extra.scope || "national");
      event.politicalOutcomeIncomplete=true;
      finalizePoliticalReports({events:[event]},[],null);
      assert.match(event.title,extra.scope?/local/i:/parliamentary/i);
    }
  }
});

test("hidden party and bloc chairs do not surface in old or newly seeded appointment books",()=>{
  for (const [key,field] of [["party","parties"],["bloc","powerBlocs"]]) {
    const w=opening(),actor=w.politicalActors.byPolity.Realm;
    actor[field]=[{id:"obscured",name:"Unreleased",leader:{id:"secret-id",name:"Restricted Name"}}];
    const old=step(w);
    const parent=old.politicalActors.byPolity.Realm[field][0];
    assert.match(authorityBrief(old,[polityKey],date),/Restricted Name/);
    for(const mask of [{private:true},{date:end},{stale:true}]) {
      const sealed=structuredClone(old);
      Object.assign(sealed.politicalActors.byPolity.Realm[field][0],mask);
      const scoped=key+":obscured";
      assert.equal(canExercisePoliticalPower(sealed,{polityKey,date,personId:"secret-id",slot:scoped,power:"speech"}),false);
      assert.doesNotMatch(JSON.stringify(politicalAuthorityView(sealed,polityKey,date)),/Restricted Name|obscured/);
      assert.doesNotMatch(authorityBrief(sealed,[polityKey],date),/Restricted Name|obscured/);
      const fresh=structuredClone(w);
      Object.assign(fresh.politicalActors.byPolity.Realm[field][0],mask);
      assert.equal(step(fresh).politicalAuthority.people["secret-id"],undefined);
    }
    parent.date=end;
    assert.match(authorityBrief(old,[polityKey],end),/Restricted Name/);
  }
});
test("a civil order does not confer military command on a temporary delegate",()=>{
  const base=opening(),g=base.politicalActors.byPolity.Realm.government;
  g.officeDefinitions={headOfState:{powers:["speech","command"]},headOfGovernment:{powers:["speech","orders"]}};
  const current=save(step(base)),read=(world,asOf)=>buildPoliticalDecisionContext(world,polityKey,{asOf}).text;
  const active=read(current,date);
  assert.match(active,/Executive military command on 1900-01-05: none granted by these offices/);
  assert.match(active,/Bea acting \(speech\) expires 1900-01-10/);
  assert.match(active,/Bea holder \(speech, civil orders\)/);
  assert.doesNotMatch(read(save(step(current,[],end,date)),end),/Bea acting/);
  assert.equal(power(current,"b","command"),false);
});

test("calendar labels follow only accepted renames at that point in the turn",()=>{
  const base=opening(),change=(id,code,name,day)=>({id,date:day,kind:"politics",title:"A new name",concerns:[code],
    impacts:{polityChanges:[{operation:"rename",code,name}]}});
  const changes=[change("a1",polityKey,"Crown","1900-01-02"),change("a2","Crown","Assembly","1900-01-03")];
  const receipt=prepareAuthorityTimeline(base,{gameDate:start},changes,end,[])
    .find(e=>e.politicalDevelopments?.[0]?.kind==="death");
  const events=[...changes,receipt,change("a3","Assembly","Federation",end)];
  const source=structuredClone(receipt.politicalDevelopments);
  const merged=applyEventImpactsToWorld({world:base,colors:{},events});
  assert.equal(merged.eventRenames.length,3);
  assert.match(receipt.title,/Realm$/);
  labelCalendarReports(events,merged.eventRenames);
  assert.match(receipt.title,/Assembly$/);
  assert.equal(receipt.digest,receipt.title);
  assert.match(receipt.description,/^Assembly · /);
  assert.deepEqual(receipt.concerns,["Assembly"]);
  assert.deepEqual(receipt.politicalDevelopments,source);
  assert.equal(changes[0].title,"A new name");
});

test("first-turn rename keeps the calendar source across a partial reveal and intervention",()=>{
  for (const day of ["1900-01-02",date]) {
    const base=opening(),to="Successor",rename={id:"change",date:day,kind:"politics",title:"A new name",
      concerns:[polityKey],impacts:{polityChanges:[{operation:"rename",code:polityKey,name:to}]}};
    const prepared=prepareAuthorityTimeline(base,{gameDate:start},[rename],end,[]);
    const receipt=prepared.find(e=>e.politicalDevelopments?.[0]?.kind==="death");
    const prior=JSON.stringify(prepared);
    const replay=retained=>{
      const merged=applyEventImpactsToWorld({world:base,colors:{},events:retained});
      assert.equal(merged.renamedPolities.length,1);
      return save(advancePoliticalTurn(merged.world,retained,{originWorld:base,originDate:start,targetDate:date,
        renames:merged.renamedPolities,partialReveal:true}));
    };
    const seen=replay([rename,receipt]);
    assert.equal(seen.politicalAuthority.people.a.deathDate,date);
    assert.ok(seen.politicalAuthority.history.every(r=>r.eventId===receipt.id && r.polityKey===to));
    assert.equal(politicalAuthorityView(seen,to,date).offices.find(o=>o.slot===slot).holders[0]?.name,"Bea");
    const before=replay([rename]);
    assert.equal(before.politicalAuthority?.people.a?.deathDate,undefined);
    assert.equal(save(step(before,[],end,date)).politicalAuthority.people.a.deathDate,date);
    assert.equal(JSON.stringify(prepared),prior);
  }
});
test("only native continuity repairs transfer the exact linked role, not the primary office or a copy",()=>{
  const packed = (op, polityKey, args) => ({ op, polityKey, argsJson: JSON.stringify(args) });
const event = (title, description) => ({
  date: "2026-07-06",
  title,
  description,
  impacts: { politicalActorOps: [] },
});
  const linkedWorld=()=>({politicalActors:normalizePoliticalActors({byPolity:{Latvia:{
  politicalSystem:{type:"parliamentary_republic",representation:"electoral"},
  government:{headOfState:"Outgoing Person",headOfGovernment:"Outgoing Person",rulingPartyIds:["incumbent"],coalitionPartyIds:[],legislatureSeats:100},
  parties:[{id:"incumbent",name:"Incumbent",leader:"Outgoing Person",seats:60},{id:"opposition",name:"Opposition",leader:"Incoming Person",role:"opposition",seats:40}],
  powerBlocs:[{id:"linked",name:"Linked bloc",leader:"Outgoing Person",publicForeignPolicy:["Independent outlook"]},{id:"unrelated",name:"Unrelated bloc",leader:"Other"}],
}}})});
const linkedOp=(op,args)=>packed(op,"Latvia",args);
const linkedCandidate=()=>({events:[{...event("Succession",""),impacts:{politicalActorOps:[linkedOp("set-government",{patch:{headOfGovernment:"Incoming Person",ideology:"New government"}})]}}]});
const linkedRepair=(candidate,world,ops)=>{
  const claimContext=preparePoliticalClaimContext(candidate);
  const targets=collectPoliticalClaimRepairTargets(candidate,claimContext,{world});
  const outcome=applyPoliticalClaimRepairResponse({candidate,world,claimContext,targets,payload:{eventRepairs:[{eventNumber:1,politicalActorOps:ops,reason:"Complete linked roles"}],summary:"Repair"}});
  return {outcome,targets};
};
const completeLinked=[
  linkedOp("set-government",{patch:{headOfState:null}}),
  linkedOp("update-party",{partyId:"incumbent",patch:{leader:null}}),
  linkedOp("update-power-bloc",{blocId:"linked",patch:{leader:"New figure"}}),
  linkedOp("form-coalition",{rulingPartyIds:["opposition"],coalitionPartyIds:[]}),
];
  const candidate=linkedCandidate(),original=candidate.events[0];
  Object.assign(original,{id:"dated",scriptedBeat:"receipt"});
  const {outcome}=linkedRepair(candidate,linkedWorld(),completeLinked);
  assert.equal(outcome.applied,true,outcome.error);
  const ops=original.impacts.politicalActorOps,role=ops.find(op=>op.op==="update-power-bloc");
  assert.deepEqual(ops.filter(linkedRepairFor(original)).map(op=>op.op),["update-party","update-power-bloc"]);
  assert.equal(linkedRepairFor(original)(structuredClone(role)),false);
  for (const other of [structuredClone(original),{...original,id:"different"},{...original,date:end},
      {...original,scriptedBeat:"wrong"},{...original,impacts:{politicalActorOps:ops.slice().reverse()}}]) {
    bindLinkedRepair(original,other);
    assert.equal(other.impacts.politicalActorOps.some(linkedRepairFor(other)),false);
  }
  const corrected={...original,impacts:{politicalActorOps:[...ops]}};
  assert.equal(linkedRepairFor(corrected)(role),false);
  bindLinkedRepair(original,corrected);
  assert.equal(linkedRepairFor(corrected)(role),true);
  corrected.id="other";
  assert.equal(linkedRepairFor(corrected)(role),false);
  role.argsJson=JSON.stringify({blocId:"unrelated",patch:{leader:"New figure"}});
  assert.equal(linkedRepairFor(original)(role),false);
});
test("a breakaway reusing an old country name has independent offices and schedule IDs",()=>{
  const base=opening(),to="Reconstituted",rename={id:"change",date:start,kind:"politics",title:"A new name",
    concerns:[polityKey],impacts:{polityChanges:[{operation:"rename",code:polityKey,name:to}]}};
  const merged=applyEventImpactsToWorld({world:base,colors:{},events:[rename]});
  const first=save(advancePoliticalTurn(merged.world,[rename],{originWorld:base,originDate:start,targetDate:date,renames:merged.renamedPolities}));
  const fresh=opening().politicalActors.byPolity.Realm;
  fresh.government.headOfState={id:"d",name:"Dora"};
  fresh.government.headOfGovernment={id:"e",name:"Eve"};
  fresh.leader={...fresh.government.headOfState,office:slot};
  fresh.parties=[];
  Object.assign(fresh.government.officeSchedule[0],{personId:"d",date:"1900-01-11"});
  first.politicalActors.byPolity.Realm=fresh;
  const w=save(step(first,[],end,date));
  assert.equal(w.politicalAuthority.people.d.deathDate,"1900-01-11");
  assert.equal(w.politicalAuthority.people.a.deathDate,date);
  assert.equal(power(w,"e","speech",end),true);
  assert.equal(canExercisePoliticalPower(w,{polityKey:to,personId:"e",power:"speech",slot,date:end}),false);
  assert.equal(power(w,"b","speech",date),false);
  assert.equal(canExercisePoliticalPower(w,{polityKey:to,personId:"b",power:"speech",slot,date}),true);
});
test("viewing a partial turn projects the correct multiplayer seat once, never the host",()=>{
  const world=(keys,originalKeys)=>({politicalActors:{byPolity:Object.fromEntries(keys.map(k=>[k,{polityKey:k}]))},
    politicalAuthority:{originalKeys}});
  const final=world(["Third","Second","Host"],{Third:"Second",Second:"First"});
  const before=world(["First","Second","Host"],{});
  const game={country:"Third",humanCountries:["Host","Third","Second"],playerControl:{formerCountries:["Second"]}};
  const chats=[{countries:["Third",{name:"Second",code:"Second"}],messages:[{speaker:"Third",writtenBy:"Second",text:"Second"}],events:[{by:"Third",id:"Second"}]}];
  const viewed=visiblePoliticalSeats(final,before,game,chats);
  assert.equal(viewed.game.country,"Second");
  assert.deepEqual(viewed.game.humanCountries,["Host","Second","First"]);
  assert.deepEqual(viewed.game.playerControl.formerCountries,["First"]);
  assert.deepEqual(viewed.chats[0].countries,["Second",{name:"First",code:"First"}]);
  assert.deepEqual(viewed.chats[0].messages,[{speaker:"Second",writtenBy:"First",text:"Second"}]);
  assert.deepEqual(viewed.chats[0].events,[{by:"Second",id:"Second"}]);
  assert.equal(chats[0].messages[0].speaker,"Third");
  assert.equal(game.country,"Third");
  assert.equal(chats[0].countries[0],"Third");
});
test("separate countries in a joint report cannot pool civil, military or diplomatic permissions",()=>{
  const base=opening(false),other="Union";
  base.politicalActors.byPolity.Union={polityKey:other,government:{headOfState:{id:"u",name:"Una"}}};
  base.units=[{id:"ours",ownerCode:polityKey},{id:"theirs",ownerCode:other}];
  const e=entry("exercise");
  e.concerns.push(other);
  e.politicalProposals=JSON.stringify([{polityKey,slot,personId:"a",development:"exercise",power:"diplomacy"},
    ...["command","orders"].map(power=>({polityKey:other,slot,personId:"u",development:"exercise",power}))]);
  settlePoliticalTurnEvent(base,e);
  e.impacts.createdChats=[{speaker:polityKey},{speaker:other}];
  e.impacts.unitOps=[{op:"move",unitId:"ours",ownerCode:other},{op:"move",unitId:"theirs"},
    {op:"spawn",unit:{ownerCode:polityKey}},{op:"spawn",unit:{ownerCode:other}}];
  e.impacts.politicalActorOps=[{polityKey,op:"set-strategy"},{polityKey:other,op:"set-strategy"}];
  assert.ok(bindPoliticalProof([e],[],{gameDate:start},base).has(e.id));
  assert.deepEqual(e.impacts.createdChats,[{speaker:polityKey}]);
  assert.deepEqual(e.impacts.unitOps,[{op:"move",unitId:"theirs"},{op:"spawn",unit:{ownerCode:other}}]);
  assert.deepEqual(e.impacts.politicalActorOps,[{polityKey:other,op:"set-strategy"}]);
});

test("an unknown speaker or power cannot avoid the dependent command check by failing admission",()=>{
  for (const [personId,power] of [["invisible","command"],["a","absolute"]]) {
    const base=opening(false), e=entry("exercise",{slot,personId,power});
    settlePoliticalTurnEvent(base,e);
    e.impacts.unitOps=[{op:"spawn",unit:{ownerCode:polityKey}}];
    assert.ok(bindPoliticalProof([e],[],{gameDate:start},base).has(e.id));
    assert.equal(e.impacts.unitOps,undefined);
    assert.ok(e.politicalOutcomeIncomplete);
  }
});

test("a reported decree stays available as an account, but advice sees only dated civil powers",()=>{
  const base=opening(false),e=entry("exercise",{slot:"headOfGovernment",personId:"b",power:"orders"});
  e.description="The court claims Bea will command permanently.";
  settlePoliticalTurnEvent(base,e);
  bindPoliticalProof([e],[],{gameDate:start},base);
  assert.match(e.title,/Bea issues a civil order/);
  assert.match(e.description,/Reported account/);
  const original=e.description;
  bindPoliticalProof([e],[],{gameDate:start},base);
  assert.equal(e.description,original);
  const state=save(step(base,[e]));
  const [advice]=politicalAdviceEvents(state,normalizeEvents([e]));
  assert.doesNotMatch(advice.description,/permanently/);
  assert.match(advice.description,/does not transfer/);
  assert.match(e.description,/permanently/);
});
test("office tenure metadata cannot advertise tomorrow's leader on an earlier observation",()=>{
  const base=opening(false),actor=base.politicalActors.byPolity.Realm;
  const next={name:"Future person",id:"future-person"};
  actor.government[slot]=next;
  actor.leader={...next,office:slot};
  actor.officeTenure={[slot]:{holder:next,since:end}};
  assert.doesNotMatch(JSON.stringify(datedPoliticalActor(base,polityKey,date,actor)),/Future person|future-person/);
  assert.equal(datedPoliticalActor(base,polityKey,end,actor).government.headOfState.name,"Future person");
  const state=step(opening(),[],date);
  const old=datedPoliticalActor(state,polityKey,start,actor);
  assert.equal(old.government.headOfState.name,"Anna");
  assert.doesNotMatch(JSON.stringify(old),/Future person|future-person/);
  assert.equal(actor.officeTenure.headOfState.since,end);
});

test("internal counsel receives reconciled seat totals, never future or incomplete party counts",async()=>{
  const { buildAdvisorPoliticalDiplomacyContext }=await import("./advisorPoliticalDiplomacyContext.js");
  const world=opening(false),p=world.politicalActors.byPolity.Realm;
  p.government.legislatureSeats=150;
  p.parties=[{id:"A",name:"Alliance",seats:27},{id:"B",name:"Bloc",seats:123}];
  const advice=()=>buildAdvisorPoliticalDiplomacyContext({world,playerPolity:polityKey,asOf:date}).politicalText;
  assert.match(advice(),/150 seats, absolute majority 76.*Bloc 123, Alliance 27/);
  p.parties[0].seats=33;
  assert.match(advice(),/Allocation incomplete/);
  assert.doesNotMatch(advice(),/Alliance 33/);
  p.parties[0].seats=27;
  world.politicalRecords=[{kind:"election",polityKey,status:"confirmed",date:end}];
  assert.doesNotMatch(advice(),/Alliance 27/);
});
test("an unseeded authority check never backdates a recorded appointment into the preceding term",()=>{
  const base=opening(false),actor=base.politicalActors.byPolity.Realm;
  const person=actor.government.headOfState;
  actor.parties=[];
  actor.officeTenure={[slot]:{since:date,holder:person}};
  actor.government.officeOrigins={from:start,holders:{[slot]:{from:start,personId:person.id}}};
  assert.doesNotMatch(authorityBrief(base,[polityKey],start),/Anna/);
  assert.match(authorityBrief(base,[polityKey],date),/Anna/);
  assert.equal(power(base,"a","command",start),false);
  assert.equal(power(base,"a","command",date),true);
  const event=entry("exercise",{slot,power:"command",personId:"a"});
  settlePoliticalTurnEvent(base,event);
  const stored=save(step(base,[event],end));
  assert.equal(power(stored,"a","command",start),false);
  assert.equal(power(stored,"a","command",date),true);
});
test("sparse term metadata needs independent ID corroboration and cannot outrank contrary evidence",()=>{
  const base=opening(false),actor=base.politicalActors.byPolity.Realm;
  actor.parties=[];
  actor.officeTenure={[slot]:{since:date}};
  assert.equal(power(base,"a","command",start),false);
  assert.equal(power(base,"a","command",date),true);
  assert.equal(datedPoliticalActor(base,polityKey,date,actor).government.headOfState.name,"Anna");
  actor.officeTenure[slot].holder={id:"z",name:"Anna"};
  assert.equal(power(base,"a","command",date),false);
  delete actor.officeTenure[slot].holder;
  delete actor.leader.id;
  assert.equal(power(base,"a","command",date),false);
});
test("an unaddressed campaign or attempted return can explain a refusal but never write seats or support",()=>{
  const base=opening(false);
  Object.assign(base,{customRegions:true,ownerCodes:[polityKey],polityOverrides:{Realm:{name:polityKey,code:polityKey,status:"active"}}});
  base.politicalActors.byPolity.Realm.government.nextElection={kind:"legislative",status:"scheduled",earliestDate:start,latestDate:date};
  const electionId="election:legislative:"+start+".."+date;
  const poll={kind:"election",scope:"national",electionKind:"legislative",electionId,complete:true};
  const campaign={kind:"campaign",electionId,partyIds:["p"],short:"Hidden manifesto",act:"development"};
  for (const [row,label] of [[{...poll,reason:"Completed as scheduled"},"Parliamentary"],
      [{...poll,results:[{partyId:"p",votes:900}],totalVotes:900},"Parliamentary"],[campaign,"Campaign"]]) {
    for (const [change,match] of [[{},true],[{electionId:"foreign"},false],[{private:true},false],[{winnerId:"invalid"},false]]) {
      const e={...entry("claim"),politicalProposals:JSON.stringify([{...row,...change}])};
      const answer=settlePoliticalTurnEvent(base,e,{nativeScheduledElections:true});
      assert.ok(answer.refused.length);
      assert.deepEqual(answer.operations,[]);
      assert.equal(e.politicalOutcomes?.length || 0,Number(match));
      if (!match) continue;
      e.politicalOutcomeIncomplete=true;
      finalizePoliticalReports({events:[e]},[],null);
      assert.ok(e.title.includes(label),e.title);
      assert.equal(e.politicalOutcomes[0].status,"pending");
      assert.doesNotMatch(JSON.stringify(e),/Hidden manifesto|:900/);
    }
  }
});

test("a stale territorial position cannot support recognition or veto a valid observer",()=>{
  const base=opening(false),g=base.politicalActors.byPolity.Realm.government;
  const fact=(kind,personId,day)=>({kind,personId,id:kind+personId,date:day,slot,powers:["speech"],
    territory:"Coast",...(kind==="recognition" && {observer:"South"})});
  g.officeSchedule=[fact("control","c",date),fact("recognition","c",end),fact("recognition","a",end)];
  const saved=save(step(base)),active=saved.politicalAuthority.tenures.find(t=>t.capacity==="control");
  assert.ok(active);
  const receipts=world=>step(save(world),[],end,date).politicalAuthority.tenures
    .filter(t=>t.capacity==="recognition" && !t.end).map(t=>t.personId);
  assert.deepEqual(receipts(saved),[]);
  for (const flags of [{stale:true},{private:true},{date:"1910-01-03"}]) {
    const changed=structuredClone(saved);
    Object.assign(changed.politicalAuthority.tenures.find(t=>t.id===active.id),flags);
    assert.deepEqual(receipts(changed),["a"]);
  }
});

test("a foreign namesake's public death does not vacate a local chair in advice",()=>{
  const base=opening(),foreign=base.politicalActors.byPolity.Realm;
  const local=base.politicalActors.byPolity.Harbour=structuredClone(foreign);
  local.polityKey="Harbour";
  local.government={headOfState:{name:"Anna",id:"other"}};
  local.leader={...local.government.headOfState,office:slot};
  local.parties=[];
  const after=save(step(save(base)));
  const note=(w,asOf=date)=>buildPoliticalDecisionContext(w,"Harbour",{asOf}).text;
  assert.match(note(after),/Anna remains the head of state of Harbour.*different person/);
  const localView=(world,asOf=date)=>buildPoliticalDecisionContext(world,polityKey,{asOf}).text;
  assert.match(localView(after),/Anna remains the head of state of Harbour.*different person/);
  assert.doesNotMatch(localView(after,start),/different person/);
  for (const flags of [{private:true},{stale:true},{date:end}]) {
    const hidden=structuredClone(after);
    Object.assign(hidden.politicalActors.byPolity.Harbour.government.headOfState,flags);
    assert.doesNotMatch(localView(hidden),/different person/);
  }
  assert.doesNotMatch(note(after,start),/different person/);
  assert.match(after.politicalAuthority.history.find(r=>r.kind==="death").title,/Realm/);
  for (const mask of [{private:true},{date:end},{stale:true}]) {
    const hidden=structuredClone(after);
    Object.assign(hidden.politicalAuthority.people.a,mask);
    assert.doesNotMatch(note(hidden),/different person/);
    assert.doesNotMatch(authorityBrief(hidden,[polityKey],date),/deceased/);
  }
});

test("an embargoed recorded office is not reopened from its legacy aliases",()=>{
  const base=opening(false),g=base.politicalActors.byPolity.Realm.government;
  g.officeSchedule=[{id:"claim",kind:"claim",date,slot,personId:"c"}];
  delete g.headOfGovernment;
  base.politicalActors.byPolity.Realm.parties=[];
  const observed=save(step(base));
  assert.equal(power(observed,"a","speech"),true);
  for (const flags of [{date:end},{stale:true},{classified:true}]) {
    const state=structuredClone(observed);
    const office=Object.values(state.politicalAuthority.offices).find(o=>o.slot===slot);
    Object.assign(office,flags);
    const w=save(state);
    assert.equal(power(w,"a","speech"),false);
    // The vacant second office is still public.
    assert.deepEqual(politicalAuthorityView(w,polityKey,date).offices.map(o=>o.slot),["headOfGovernment"]);
    assert.equal(datedPoliticalActor(w,polityKey,date,w.politicalActors.byPolity.Realm).leader,undefined);
    for (const o of Object.values(w.politicalAuthority.offices)) Object.assign(o,flags);
    assert.deepEqual(politicalAuthorityView(w,polityKey,date).offices,[]);
    assert.doesNotMatch(authorityBrief(w,[polityKey],date),/Anna/);
    if (flags.date) assert.equal(power(w,"a","speech",end),true);
  }
});

test("each named co-holder remains addressable after the legacy single seat is cleared",()=>{
  const base=opening(false),actor=base.politicalActors.byPolity.Realm;
  actor.parties=[];
  const g=actor.government;
  g.officeDefinitions={[slot]:{collective:true}};
  g.officeRules=[{id:"appoint",trigger:"appointment",slot,mode:"automatic",authorityId:"assembly"}];
  g.officeSchedule=[{id:"co",date,kind:"appointment",slot,personId:"b",authorityId:"assembly",consent:true}];
  const next=save(step(base));
  assert.equal(next.politicalActors.byPolity.Realm.government.headOfState,undefined);
  for (const personId of ["a","Anna","b"]) {
    const event=entry("exercise",{slot,power:"speech",personId});
    event.date=end;
    assert.deepEqual(settlePoliticalTurnEvent(next,event).refused,[],personId);
    assert.equal(event.politicalDevelopments[0].personId,personId==="b"?"b":"a");
  }
  next.politicalAuthority.people.a.private=true;
  const event=entry("exercise",{slot,power:"speech",personId:"a"});
  event.date=end;
  assert.ok(settlePoliticalTurnEvent(next,event).refused.length);
});








