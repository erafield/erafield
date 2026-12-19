import test from "node:test";
import assert from "node:assert/strict";
import { prepareInstitutionAgenda } from "./institutionAgendaWork.js";
import { selectInstitutionCouncilWork } from "./institutionCouncilScheduling.js";
import { normalizeInstitutions } from "./institutions.js";
import { isPendingInstitutionAgenda, consideredInstitutionAgenda, institutionAgendaSourceKey } from "./institutionAgendaLedger.js";
import { applyInstitutionOpeningIssueDecision, institutionOpeningIssueActionsFromJump } from "./institutionOpeningAgenda.js";
import { applyInstitutionAgendaDecision } from "./institutionAgendaDecision.js";
import { collectInstitutionDialogueOpportunities } from "./institutionalDialogue.js";
import { activeInstitutionAgendaCount } from "../Game/GameUI/institutionCommandBriefing.js";

const start="2026-01-01", next="2026-01-15", later="2026-01-29";
const forum=(id,kind,members,agendaTopics=[])=>({id,name:id,kind,status:"active",proposals:{},
  members:members.map(polity=>({polity,status:"member"})),
  charter:{lifecycle:{agendaTopics},votingRule:{type:"simple-majority",eligibleStatuses:["member"]}}});
const fixture=()=>({
  playerCountry:"Humania",humanCountries:["Humania"],date:start,
  world:{wars:[
    {id:"war-a",title:"Regional war",status:"active",startedDate:"2025-01-01",sideA:["East"],sideB:["Rebels"]},
    {id:"war-b",title:"Distant war",status:"active",startedDate:"2025-01-01",sideA:["Far"],sideB:["Insurgents"]},
  ],institutions:{byId:{
    shared:forum("shared","regional_bloc",["Humania","East","West"]),
    distant:forum("distant","security_alliance",["Far","Elsewhere"]),
    technical:forum("technical","international_organization",["Humania","East","Rebels"]),
  }}},events:[],chats:[],
});
const pending=world=>Object.values(world.institutions.byId).flatMap(i=>(i.agendaConsiderations||[]).filter(isPendingInstitutionAgenda).map(entry=>({...entry,institutionId:i.id})));
const selected=plan=>selectInstitutionCouncilWork({freshCandidates:plan.candidates,world:plan.world,date:next});
const reload=world=>({...world,institutions:normalizeInstitutions(JSON.parse(JSON.stringify(world.institutions)),world)});
test("opening-day discovery queues real political business without a fabricated decision or technical remit",()=>{
  const f=fixture(),before=structuredClone(f.world);
  const plan=prepareInstitutionAgenda(f);
  assert.deepEqual(f.world,before,"pure preparation must not write into a source snapshot");
  assert.deepEqual(pending(plan.world).map(r=>[r.institutionId,r.sourceIssueRef]).sort(),[["distant","war:war-b"],["shared","war:war-a"]]);
  assert.ok(pending(plan.world).every(r=>r.status==="queued"&&!r.decision&&r.createdDate===start));
  assert.equal(plan.candidates.length,2);
  assert.ok(plan.candidates.every(c=>c.forumChoices.length===1&&c.eligibleActors.length<=6));
  const normalized=reload(plan.world);
  assert.deepEqual(pending(normalized),pending(plan.world));
  assert.equal(activeInstitutionAgendaCount(normalized.institutions.byId.shared,start),1);
  assert.equal(prepareInstitutionAgenda({...f,world:normalized}).world,normalized,"idempotent discovery keeps the existing canonical world");
});
test("an omitted shared offer rotates to overdue wider-world business after actual persistence",()=>{
  const f=fixture(), plan=prepareInstitutionAgenda(f), one=selectInstitutionCouncilWork({freshCandidates:plan.candidates,world:plan.world,date:start});
  assert.equal(one.institutionId,"shared");
  const committed=prepareInstitutionAgenda({...f,world:reload(plan.world),date:next,offered:{candidate:one,sourceCheckedDate:start,sourceGameRound:1}});
  const row=pending(committed.world).find(r=>r.institutionId==="shared");
  assert.equal(row.lastOfferedDate,next);
  assert.equal(row.createdDate,start);
  assert.equal(row.decision,undefined);
  assert.equal(selected(committed).institutionId,"distant");
  assert.equal(consideredInstitutionAgenda(committed.world.institutions.byId.shared).length,0);
});
test("the first legacy-save offer cannot beat untouched equal-date matters after main-turn refresh",()=>{
  const f=fixture(),plan=prepareInstitutionAgenda(f);
  const one=selectInstitutionCouncilWork({freshCandidates:plan.candidates,world:plan.world,date:start});
  const committed=prepareInstitutionAgenda({...f,date:next,offered:{candidate:one,sourceCheckedDate:start,sourceGameRound:1}});
  assert.equal(selected(committed).institutionId,"distant");
});
test("standing decision replaces the pending row and preserves its native date/service history",()=>{
  const f=fixture(), plan=prepareInstitutionAgenda(f),candidate=plan.candidates.find(c=>c.institutionId==="shared");
  const world=prepareInstitutionAgenda({...f,world:plan.world,date:next,offered:{candidate,sourceCheckedDate:start,sourceGameRound:1}}).world;
  const decision={institutionId:"shared",sourceIssueRef:candidate.sourceIssueRef,decision:"discuss",actorName:"East",message:"We request consultations."};
  const result=applyInstitutionOpeningIssueDecision({...f,world,date:next,sourceCheckedDate:start,candidate,result:institutionOpeningIssueActionsFromJump(decision,candidate)});
  assert.equal(result.changed,true,result.reason);
  const after=reload(result.world),row=after.institutions.byId.shared.agendaConsiderations[0];
  assert.equal(row.decision,"discussed");assert.equal(row.status,undefined);assert.equal(row.createdDate,start);assert.equal(row.lastOfferedDate,next);
  assert.equal(after.institutions.byId.shared.agendaConsiderations.length,1);
  assert.ok(!prepareInstitutionAgenda({...f,world:after,date:next}).candidates.some(c=>c.institutionId==="shared"));
  const replies=collectInstitutionDialogueOpportunities({...f,world:after,chats:result.chats,events:result.events,date:next,maxInstitutions:128});
  assert.equal(replies[0]?.institutionId,"shared");
  assert.equal(selectInstitutionCouncilWork({freshCandidates:prepareInstitutionAgenda({...f,world:after,date:next}).candidates,followUps:replies,world:after,date:next}).kind,"continuation");
});
test("queued sources are revalidated, and temporary procedure capacity does not erase pending work",()=>{
  const f=fixture(),plan=prepareInstitutionAgenda(f);
  const world=structuredClone(plan.world);
  const shared=world.institutions.byId.shared;
  for(let i=0;i<3;i++)shared.proposals["p-"+i]={id:"p-"+i,status:"debate"};
  const full=prepareInstitutionAgenda({...f,world,date:next});
  assert.ok(pending(full.world).some(r=>r.institutionId==="shared"));
  assert.ok(!full.candidates.some(c=>c.institutionId==="shared"));
  const ended=structuredClone(full.world);
  ended.wars[0].status="ended";ended.wars[0].endedDate=next;
  const pruned=prepareInstitutionAgenda({...f,world:ended,date:next});
  assert.ok(!pending(pruned.world).some(r=>r.institutionId==="shared"));
  assert.equal(consideredInstitutionAgenda(pruned.world.institutions.byId.shared).length,0);
});
test("an exact pending event survives a crowded discovery window but not private, ambiguous or expired canon",()=>{
  const f=fixture();
  f.world.institutions.byId.shared.charter.lifecycle.agendaTopics=["border security"];
  const source={id:"incident",title:"Border security incident",description:"Border security consultations.",date:start,importance:"major"};
  f.events=[source];const one=prepareInstitutionAgenda(f);
  assert.ok(pending(one.world).some(r=>r.sourceEventId===source.id));
  const filler=Array.from({length:80},(_,i)=>({id:"filler-"+i,title:"Unrelated event",date:next,importance:"minor"}));
  const crowded=prepareInstitutionAgenda({...f,world:one.world,events:[source,...filler],date:next});
  assert.ok(crowded.candidates.some(c=>c.sourceEventId===source.id));
  for(const events of [[{...source,private:true}],[source,source],[]]){
    const p=prepareInstitutionAgenda({...f,world:one.world,date:next,events});
    assert.ok(!pending(p.world).some(r=>r.sourceEventId===source.id));
  }
  assert.ok(!pending(prepareInstitutionAgenda({...f,world:one.world,date:"2026-02-10"}).world).some(r=>r.sourceEventId===source.id));
});
test("pending caps, duplicate protection, and existing actual decision provenance survive normalization",()=>{
  const f=fixture(),row=f.world.institutions.byId.shared;
  row.agendaConsiderations=[
    {sourceIssueRef:"war:war-a",decision:"declined",date:start},
    {status:"queued",sourceIssueRef:"war:war-a",createdDate:start,focus:"Duplicate"},
    ...Array.from({length:7},(_,i)=>({status:"queued",sourceEventId:"event-"+i,createdDate:start,focus:"Pending "+i})),
    {status:"queued",sourceEventId:"bad",sourceIssueRef:"war:bad",createdDate:start,focus:"Mixed"},
    {status:"queued",sourceEventId:"bad-date",createdDate:"not-a-date",focus:"Bad date"},
  ];
  const saved=reload(f.world),entries=saved.institutions.byId.shared.agendaConsiderations;
  assert.equal(entries.filter(isPendingInstitutionAgenda).length,4);
  assert.equal(entries.filter(r=>institutionAgendaSourceKey(r)==="war:war-a").length,1);
  assert.equal(entries[0].decision,"declined");
});
test("native discovery stays bounded across many relevant independent forums",()=>{
  const f=fixture();
  for(let i=0;i<80;i++)f.world.institutions.byId["forum-"+i]=forum("forum-"+i,"security_alliance",["East","Other"+i]);
  const first=prepareInstitutionAgenda(f);
  assert.equal(pending(first.world).length,32);
  assert.ok(Object.values(first.world.institutions.byId).every(r=>(r.agendaConsiderations||[]).filter(isPendingInstitutionAgenda).length<=4));
});
test("direct name alone, even on a major event, does not grant operational authority",()=>{
  const f=fixture(),source={id:"named",title:"shared ministers convene",date:start,importance:"major"};
  f.world.institutions.byId.shared.name="Shared Council";
  source.title="Shared Council ministers convene";
  const plan=prepareInstitutionAgenda({...f,events:[source]});
  const candidate=plan.candidates.find(c=>c.sourceEventId===source.id);
  assert.ok(candidate);
  assert.equal(candidate.declaratoryOnly,true);
  const refused=applyInstitutionAgendaDecision({...f,world:plan.world,events:[source],candidate,actions:[{type:"institution_lodge_proposal",actorName:"East",proposalType:"operational-mandate",title:"Operate",summary:"Binding action"}]});
  assert.notEqual(refused.decision,"proposed");assert.equal(refused.proposal,null);
});


test("a mediator?s membership does not route unrelated storylines, and consultative groups require evidence",()=>{
  const f=fixture();
  f.world.storylines=[{id:"peace",title:"Distant peace process",state:"Mediation is ongoing.",status:"active",participants:["East","Elsewhere"]}];
  f.world.institutions.byId.consultative=forum("consultative","consultative_group",["Humania","East"]);
  let plan=prepareInstitutionAgenda(f);
  assert.ok(!pending(plan.world).some(r=>r.sourceIssueRef==="storyline:peace"));
  assert.ok(!pending(plan.world).some(r=>r.institutionId==="consultative"));
  f.world.storylines[0].state="The Shared Council is explicitly asked to convene consultations.";
  f.world.institutions.byId.shared.name="Shared Council";
  plan=prepareInstitutionAgenda(f);
  assert.ok(pending(plan.world).some(r=>r.institutionId==="shared"&&r.sourceIssueRef==="storyline:peace"));
});
