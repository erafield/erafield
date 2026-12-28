/*! erafield — institution contact and consultation regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeOfficeSender } from "./institutionCorrespondence.js";
import { correspondenceFor, hasInstitutionOffice } from "../../runtime/institutionCorrespondence.js";
import { normalizeWorldState, normalizeEvents } from "../../runtime/gameState.js";
import { prepareInstitutionAgenda } from "../../runtime/institutionAgendaWork.js";
import { applyInstitutionAgendaDecision } from "../../runtime/institutionAgendaDecision.js";
import { selectInstitutionCouncilWork } from "../../runtime/institutionCouncilScheduling.js";
import { institutionalAgendaJumpDirective, captureInstitutionAgendaAnswer, institutionAgendaActionsFromJump } from "./institutionAgendaJump.js";
import { prepareJumpAnswer } from "./jumpAnswerPipeline.js";
import { validateGameplayPayload } from "./gameplaySchemas.js";
import { applyInstitutionDialogueDecision, collectInstitutionDialogueOpportunities } from "../../runtime/institutionalDialogue.js";
import { projectWorld } from "../../multiplayer/host/projection.js";

const day = "2016-01-08", player = "Republic of Latvia", eu = "eu";
const world = normalizeWorldState(JSON.parse(readFileSync(new URL("../../../server/seed/default/world.json", import.meta.url))));
const events = normalizeEvents([
  { id:"trade", date:day, title:"Cross-border freight suspended", importance:"major",
    tags:["Economy"], concerns:[player,"Republic of Estonia"] },
  { id:"border", date:day, title:"Border air patrols clash", importance:"major",
    tags:["Military"], combatants:[player,"Russian Federation"] },
]);
const agenda = (w, feed) => prepareInstitutionAgenda({world:w, events:feed, date:day, playerCountry:player, humanCountries:[player]});
test("unnamed cross-border issues can reach eligible Councils without granting operational powers", () => {
  const planned = agenda(world, events);
  for (const [id, source] of [[eu,"trade"],["nato","border"],["un","border"]]) {
    const candidate = planned.candidates.find(c=>c.institutionId===id && c.sourceEventId===source);
    assert.ok(candidate,id);
    assert.equal(candidate.declaratoryOnly,true);
    assert.match(institutionalAgendaJumpDirective(candidate),/Countries affected by the event: .*Republic of Latvia/);
    assert.doesNotMatch(institutionalAgendaJumpDirective(candidate),/institution explicitly named/);
    assert.ok(!candidate.eligibleActors.includes(player));
    const input={world:planned.world, events, chats:[], date:day, playerCountry:player, humanCountries:[player],candidate};
    const actorName = candidate.eligibleActors[0];
    const refused=applyInstitutionAgendaDecision({...input, actions:[{type:"institution_lodge_proposal",actorName,
      title:"Send troops", summary:"Issue a military order",proposalType:"operational-mandate"}]});
    assert.equal(refused.decision,"refused");
    const discussed=applyInstitutionAgendaDecision({...input,actions:[{type:"send_message",actorName,content:"Can we arrange a joint review?"}]});
    assert.equal(discussed.decision,"discussed");
    const restored=JSON.parse(JSON.stringify(discussed));
    assert.equal(applyInstitutionAgendaDecision({...input,...restored,actions:[]}).changed,false);
    const followUps=collectInstitutionDialogueOpportunities({...input,...restored,date:"2016-01-15"});
    assert.ok(followUps.some(c=>c.institutionId===id && c.declaratoryOnly),id);
  }
  assert.ok(!planned.candidates.some(c=>c.institutionId==="imf" || c.institutionId==="nato" && c.sourceEventId==="trade"));
});

test("no automatic business for quiet, private, unrelated, minor, future or single-country economic events",()=>{
  for (const feed of [[], ...[{audience:["State"]},{private:true},{importance:"minor"},{date:"2016-02-01"},
      {concerns:[player]},{tags:["Culture"]},{concerns:["A","B"]}].map(change=>[{...events[0],...change}])]) {
    assert.equal(agenda(world,feed).candidates.length,0);
  }
  const edited=structuredClone(world);
  delete edited.institutions.byId[eu].charter.lifecycle.discussionInterest;
  edited.institutions.byId[eu].charter.lifecycle.purpose=["Fisheries monitoring"];
  assert.equal(agenda(edited,[events[0]]).candidates.length,0);
});

function office(options={}) {
  const game={country:"Russian Federation",round:3,gameDate:day};
  let saved=structuredClone(world), calls=0;
  saved.institutions.byId[eu].note="PRIVATE-CHARTER-NOTE";
  const life=saved.institutions.byId[eu].charter.lifecycle;
  life.identity.internal="PRIVATE-UNREVIEWED";
  life.accession.note="Applicants should consult neighbours.";
  saved.institutions.byId[eu].members[0].note="PRIVATE-MEMBER-REASON";
  saved.institutions.byId[eu].agendaConsiderations=[{focus:"PRIVATE-FLOOR"}];
  const send=makeOfficeSender({
    library:()=>({activeGameId:"fixture"}), endpoints:{game:"fixture"}, shared:()=>false, guard:()=>{},
    readGame:async()=>structuredClone(game), readWorld:async()=>saved,
    readEvents:async()=>[...events,{...events[0],id:"secret",title:"PRIVATE-INTELLIGENCE",audience:["Other"]},
      {...events[0],id:"hidden",title:"PRIVATE-UNSEEN"}],unseen:()=>new Set(["hidden"]),
    mutate:async (fn,opts)=>{assert.equal(opts.expectedGameId,"fixture");saved=await fn(saved);return saved;},
    call:async (_,history,opts)=>{
      calls++;
      assert.equal(opts.taskKey,"chatActions");
      const input=history[0].parts[0].text;
      assert.doesNotMatch(input,/PRIVATE-/);
      const {record}=JSON.parse(input);
      assert.equal(record.senderStatus,"non-member");
      assert.deepEqual(record.office.geographicScope,["Europe"]);
      assert.ok(record.office.politicalCharacter);
      assert.equal(record.office.publicMembershipTerms.accession,"Applicants should consult neighbours.");
      return {toolInput:{reply:"We are prepared to discuss transit."}};
    }, ...options,
  });
  return {game,send:signal=>send({signal,player:game.country,institutionId:eu,text:"May we discuss transit?"}),saved:()=>saved,calls:()=>calls};
}
test("a nonmember can correspond with an office and cannot acquire a seat or a Council transcript",async()=>{
  const ex=office(), prior=structuredClone(ex.saved());
  await ex.send(); await ex.send();
  assert.equal(ex.calls(),2);
  const loaded=normalizeWorldState(JSON.parse(JSON.stringify(ex.saved())));
  assert.equal(correspondenceFor(loaded,eu,ex.game.country).length,2);
  assert.deepEqual(correspondenceFor(loaded,eu,player),[]);
  assert.deepEqual(correspondenceFor(loaded,"nato",ex.game.country),[]);
  assert.equal(projectWorld(loaded,player).institutionCorrespondence,undefined);
  assert.deepEqual(ex.saved().institutions,prior.institutions);
  assert.deepEqual(ex.saved().agreements,prior.agreements);
  assert.equal(hasInstitutionOffice({...world.institutions.byId.nato,status:"dissolved"}),false);
});
test("no letter is applied after a seat change or a malformed response",async()=>{
  const ex=office({call:async()=>{ex.game.country=player;return {toolInput:{reply:"Yes"}};}});
  await assert.rejects(ex.send());
  assert.equal(ex.saved().institutionCorrespondence,undefined);
  const invalid=office({call:async()=>({toolInput:{reply:"Yes",vote:"yes"}})});
  await assert.rejects(invalid.send(),/usable reply/);
  assert.equal(invalid.saved().institutionCorrespondence,undefined);
});

test("consultation interests are scenario data and an authored opt-out survives reload",()=>{
  const edited=structuredClone(world);
  const lifecycle=edited.institutions.byId[eu].charter.lifecycle;
  lifecycle.discussionInterest="none";
  assert.equal(agenda(normalizeWorldState(edited),events.slice(0,1)).candidates.length,0);
  edited.builtInMap="other-scenario";
  lifecycle.discussionInterest="union";
  assert.equal(agenda(normalizeWorldState(edited),events.slice(0,1)).candidates.length,1);
  delete lifecycle.discussionInterest;
  lifecycle.agendaTopics=["freight"];
  assert.equal(agenda(normalizeWorldState(edited),[{...events[0],importance:"minor"}]).candidates.length,0);
});

test("a month of ordinary selection serves multiple Councils and their follow-ups across reloads",()=>{
  const feed=events.map(e=>({...e,date:"2016-01-02"}));
  let current=structuredClone(world), chats=[];
  const days=["02","06","10","14","18","22","26","30"].map(d=>"2016-01-"+d);
  const served=[];
  for(let n=0;n<days.length-1;n++){
    const date=days[n],stopDate=days[n+1];
    const args={world:current,events:feed,chats,date,playerCountry:player,humanCountries:[player]};
    const planned=prepareInstitutionAgenda(args);
    const candidate=selectInstitutionCouncilWork({...args,freshCandidates:planned.candidates,
      followUps:collectInstitutionDialogueOpportunities(args)});
    if(!candidate) continue;
    const {institutionId,sourceEventId,eligibleActors}=candidate;
    const institutionAgenda={institutionId,sourceEventId,actorName:eligibleActors[0],decision:"discuss",
      message:"Delegations, can we compare reports from our authorities before the meeting on "+stopDate+"?"};
    const payload=prepareJumpAnswer("jumpForward",{summary:"Talks",stopDate,events:[],institutionAgenda}).payload;
    assert.ok(validateGameplayPayload("jumpForward",payload).valid);
    const {draft}=captureInstitutionAgendaAnswer({candidate,generation:{source:"ai"},payload,game:{gameDate:date,round:n+1}});
    const after=prepareInstitutionAgenda({...args,world:planned.world,date:stopDate,offered:draft});
    const apply=candidate.kind==="continuation"?applyInstitutionDialogueDecision:applyInstitutionAgendaDecision;
    const result=apply({...args,world:after.world,date:stopDate,sourceCheckedDate:date,candidate,
      actions:institutionAgendaActionsFromJump(draft.decision,candidate)});
    assert.ok(result.changed,result.reason);
    current=normalizeWorldState(JSON.parse(JSON.stringify(result.world)));
    chats=JSON.parse(JSON.stringify(result.chats));
    served.push([stopDate,institutionId,candidate.kind||"starter",sourceEventId]);
  }
  assert.deepEqual([...new Set(served.map(row=>row[1]))].sort(),[eu,"nato","un"]);
  assert.ok(served.some(row=>row[2]==="continuation"));
  assert.equal(chats.length,3);
});

test("cancel, shared play and stale responses cannot commit an exchange",async()=>{
  const controller=new AbortController();
  const canceled=office({call:async()=>{controller.abort();return {toolInput:{reply:"Late"}};}});
  await assert.rejects(canceled.send(controller.signal),{name:"AbortError"});
  assert.equal(canceled.saved().institutionCorrespondence,undefined);
  const shared=office({shared:()=>true});
  await assert.rejects(shared.send());
  assert.equal(shared.calls(),0);
  const stale=office({call:async()=>{
    stale.saved().institutions.byId[eu].status="dissolved";
    return {toolInput:{reply:"This reply no longer applies."}};
  }});
  await assert.rejects(stale.send());
  assert.equal(stale.saved().institutionCorrespondence,undefined);
});

test("an unanswered jump leaves an offer pending and gives another Council a turn",()=>{
  const planned=agenda(world,events);
  const first=selectInstitutionCouncilWork({world:planned.world,date:day,freshCandidates:planned.candidates});
  const {offer,draft,status}=captureInstitutionAgendaAnswer({
    candidate:first,generation:{source:"ai"},payload:{events:[]},game:{gameDate:day,round:1},
  });
  assert.equal(draft,null);
  assert.equal(status,"omitted");
  const date="2016-01-11";
  const next=prepareInstitutionAgenda({world:planned.world,events,date,playerCountry:player,humanCountries:[player],offered:offer});
  assert.ok(next.candidates.some(c=>c.institutionId===first.institutionId && c.previouslyOffered));
  const other=selectInstitutionCouncilWork({world:next.world,date,freshCandidates:next.candidates});
  assert.notEqual(other.institutionId,first.institutionId);
});
