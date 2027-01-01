/*! erafield - public accounts and political evidence are distinct. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { readPoliticalNarrative, retainPoliticalNarrative } from "./politicalNarrative.js";
import { normalizeEvents, normalizeWorldState } from "./gameState.js";
import { allocateCanonicalTurnEventIds } from "./eventIdentity.js";
import { dedupeGeneratedEvents, dedupeEventLog } from "./eventDedup.js";
import { prepareJumpAnswer } from "../Game/AI/jumpAnswerPipeline.js";
import { preparePoliticalClaimContext } from "../Game/AI/politicalImpactCompleteness.js";
import { bindPoliticalProof, finalizePoliticalReports, settlePoliticalTurnEvent } from "../Game/AI/politicalTurn.js";
import { politicalReaderCards, politicalCardDetails } from "../Game/AI/politicalReportStatus.js";
import { MISSING_OFFICE_ACT } from "./politicalTransitions.js";
import { projectEvents } from "../multiplayer/host/projection.js";

const key = "Lower Basin", date = "1788-06-11";
const title = "The council opens talks with the dock guilds";
const description = "Ferries resumed at dawn. The guilds sent two delegates to the quay.";
const original = {title,description};
const base = () => ({...original,id:"segment-1-event-1",date,kind:"world",source:"ai",
  politicalOutcomeIncomplete:true,concerns:[key],impacts:{}});
const world = () => normalizeWorldState({customRegions:true,ownerCodes:[key],
  polityOverrides:{[key]:{name:key,status:"active"}},
  politicalActors:{byPolity:{[key]:{polityKey:key,goals:["Maintain the crossings"]}}}});

for (const task of ["jumpForward","autoJumpForward"]) for (const parallel of [true,false]) {
  test(task+" retains news across malformed submissions, with parallel strategy "+parallel,()=>{
    const start=world(), before=structuredClone(start);
    const item={...base(),politicalClaims:"",politicalProposals:JSON.stringify([{kind:"unrecognized"}]),
      politicalNarrative:{title:"Injected",description:"Injected",date}};
    if (parallel) item.impacts.politicalActorOps=[{op:"set-strategy",polityKey:key,
      argsJson:JSON.stringify({patch:{goals:["Abandon the crossings"]}})}];
    const payload=prepareJumpAnswer(task,{events:[item],stopDate:date,summary:description}).payload;
    const event=payload.events[0];
    assert.equal(event.politicalNarrative,undefined);
    assert.equal(event.politicalOutcomeIncomplete,undefined);
    const claims=preparePoliticalClaimContext(payload,{partial:true});
    const result=settlePoliticalTurnEvent(start,event,{claimContext:claims,nativeScheduledElections:true});
    assert.ok(result.refused.some(r=>r.op==="malformed"));
    assert.deepEqual(result.operations,[]);
    if (parallel) assert.match(result.refused.find(r=>r.op==="set-strategy").reason,/unaddressed/i);
    assert.deepEqual(start,before);
    event.politicalOutcomeIncomplete=true;
    finalizePoliticalReports(payload,[],claims);
    assert.deepEqual(readPoliticalNarrative(event),original);
    assert.notEqual(event.title,title);
    assert.notEqual(event.description,description);
    assert.doesNotMatch(payload.summary,/dock guilds|ferries/i);
    const {events}=allocateCanonicalTurnEventIds({newEvents:normalizeEvents([{...event,source:"ai"}]),round:6});
    bindPoliticalProof(events,[],{country:key},start);
    const [saved]=normalizeEvents(JSON.parse(JSON.stringify(events)));
    assert.deepEqual(readPoliticalNarrative(saved),original);
    assert.equal(saved.politicalOutcomes?.some(r=>r.status==="confirmed") ?? false,false);
    assert.doesNotMatch([saved.title,saved.description,saved.digest].join(" "),/dock guilds|ferries/i);
    assert.doesNotMatch(JSON.stringify(projectEvents([saved],"Other")),/dock guilds|ferries/i);
  });
}

test("untrusted detail, adjudicated decisions and restricted news never reappear after normalization",()=>{
  for (const mask of [{private:true},{draft:true},{status:"draft"},{status:"proposed"},{status:"rejected"},{trigger:{}},{outcomes:[{}]},{visibility:"private"},{visibleTo:[key]},{audience:[key]},
    {secret:true},{classified:true},{hidden:true},{stale:true},{historyEvidenceExcluded:true},{accepted:false},
    {scriptedBeat:"beat"},{politicalScriptId:"beat"},{source:"scenario"},{politicalOutcomeIncomplete:false},
    {impacts:{reports:[{}]}},{impacts:{spyOps:[{}]}},{impacts:{private:true}},{publicStatement:{text:"test"}},
    {politicalOutcomes:[{kind:"legacy",status:"pending",eventId:"other",date,result:{op:"set-strategy"}}]},
    {politicalOutcomes:[{kind:"decision",status:"confirmed",date,result:{}}]},
    {politicalOutcomes:[{kind:"legacy",status:"pending",date,result:{op:"replace-leader"}}]}]) {
    const event={...base(),...mask};
    retainPoliticalNarrative(event);
    assert.equal(event.politicalNarrative,undefined);
    event.politicalNarrative={...original,date};
    assert.equal(readPoliticalNarrative(event),null);
    assert.equal(normalizeEvents([event])[0].politicalNarrative,undefined);
  }
  for (const patch of [{date:"1788-06-12"},{title:"x".repeat(501)},{description:"x".repeat(16001)},
    {description:{}},{title:" "},{description:"\u0000text"},{private:true}]) {
    const event={...base(),politicalNarrative:{date,...original,...patch}};
    assert.equal(readPoliticalNarrative(event),null);
    assert.equal(normalizeEvents([event])[0].politicalNarrative,undefined);
  }
  const [clean]=normalizeEvents([{...base(),politicalNarrative:{...original,date,other:"non-prose"}}]);
  assert.deepEqual(clean.politicalNarrative,{...original,date});
});

test("incomplete reports for two separate orders on the same day survive generic fallback and reload",()=>{
  const make=(ref,id)=>({...base(),id,agency:{authority:"player-order",principal:key,sovereignPolity:key,authorityRef:ref},
    kind:"player",playerRelated:true,impacts:{actionIds:[ref]}});
  const events=[make("a","first"),make("b","second"),make("a","repeated")];
  finalizePoliticalReports({events},[]);
  const retained=dedupeGeneratedEvents([],events);
  assert.deepEqual(retained.map(e=>e.id),["first","second"]);
  assert.deepEqual(dedupeEventLog([...retained,...events]).map(e=>e.id),["first","second"]);
  assert.equal(dedupeEventLog(events.map(e=>({...e,agency:null}))).length,1);
});

test("one refused appointment retains the article separately from the official refusal",()=>{
  const entry={...base(),title:"Minister claims appointment",description:"The cabinet challenged the claim."};
  entry.politicalOutcomes=[{id:"legacy:"+JSON.stringify([key,date,"","replace-leader",entry.id]),
    kind:"legacy",status:"pending",date,polityKey:key,eventId:entry.id,reason:MISSING_OFFICE_ACT,result:{op:"replace-leader"}}];
  finalizePoliticalReports({events:[entry]},[]);
  const {events}=allocateCanonicalTurnEventIds({newEvents:normalizeEvents([entry]),round:6});
  bindPoliticalProof(events,[],{country:key},world());
  const [saved]=normalizeEvents(JSON.parse(JSON.stringify(events)));
  assert.match(saved.title,/Leadership change unconfirmed/);
  const [card]=politicalReaderCards([saved]);
  assert.equal(card.title,"Minister claims appointment");
  assert.equal(politicalCardDetails(card).context.title,saved.title);
  assert.equal(saved.politicalOutcomes[0].status,"pending");
  assert.equal(saved.impacts.politicalActorOps.length,0);
  assert.doesNotMatch(JSON.stringify(projectEvents([saved],"Other")),/Minister claims/);
  for (const mask of [{eventId:"other"},{reason:"wrong"},{id:"forged"},{visibleTo:["Other"]}])
    assert.equal(readPoliticalNarrative({...saved,politicalOutcomes:[{...saved.politicalOutcomes[0],...mask}]}),null);
});

test("a failed decision preserves the public article but never settles a programme",()=>{
  const entry={...base(),kind:"player",playerRelated:true,impacts:{actionIds:["p"]}};
  entry.politicalOutcomes=[{id:"decision:"+JSON.stringify([key,"p"]),kind:"decision",actionId:"p",
    status:"pending",date,polityKey:key,eventId:entry.id,reason:"unverified-mandate",result:{}}];
  finalizePoliticalReports({events:[entry]},[]);
  const {events}=allocateCanonicalTurnEventIds({newEvents:normalizeEvents([entry]),round:6});
  bindPoliticalProof(events,[],{country:key},world());
  const [saved]=normalizeEvents(JSON.parse(JSON.stringify(events)));
  assert.equal(saved.politicalOutcomes[0].status,"pending");
  assert.deepEqual(readPoliticalNarrative(saved),original);
  assert.notEqual(saved.title,title);
  assert.equal(readPoliticalNarrative({...saved,impacts:{actionIds:["p","other"]}}),null);
  assert.equal(readPoliticalNarrative({...saved,impacts:{actionIds:["p"],polityChanges:[{private:true}]}}),null);
  assert.doesNotMatch(JSON.stringify(projectEvents([saved],"Other")),/dock guilds|ferries/i);
});

test("a missing strategy write and an unanswered order share one public story, never a mandate",()=>{
  for (const reverse of [false,true]) {
    const entry={...base(),kind:"player",playerRelated:true,impacts:{actionIds:["p"]}};
    const decision={id:"decision:"+JSON.stringify([key,"p"]),kind:"decision",actionId:"p",
      status:"pending",date,polityKey:key,eventId:entry.id,reason:"unverified-order",result:{}};
    const strategy={id:"legacy:"+JSON.stringify([key,date,"","",entry.id]),kind:"legacy",status:"pending",
      date,polityKey:key,eventId:entry.id,reason:"strategy",result:{expected:["set-strategy with goals, fears or ambitions"]}};
    entry.politicalOutcomes=reverse?[strategy,decision]:[decision,strategy];
    finalizePoliticalReports({events:[entry]},[]);
    assert.deepEqual(readPoliticalNarrative(entry),original);
    const {events}=allocateCanonicalTurnEventIds({newEvents:normalizeEvents([entry]),round:6});
    bindPoliticalProof(events,[],{country:key},world());
    const [saved]=normalizeEvents(JSON.parse(JSON.stringify(events)));
    const [card]=politicalReaderCards([saved]);
    assert.equal(card.title,title);
    assert.deepEqual(saved.politicalOutcomes.map(row=>row.status),["pending","pending"]);
    assert.notEqual(saved.title,title);
    assert.doesNotMatch(JSON.stringify(projectEvents([saved],"Other")),/dock guilds|ferries/i);
    for (const patch of [{date:"1788-06-10"},{eventId:"other"},{polityKey:"High Basin"},{private:true},
      {result:{private:true}},{status:"confirmed"},{reason:"election"},{result:{op:"replace-leader"}},
      {id:"wrong"},{actionId:"q"},{...decision}])
      assert.equal(readPoliticalNarrative({...entry,politicalOutcomes:[decision,{...strategy,...patch}]}),null);
    assert.equal(readPoliticalNarrative({...entry,politicalOutcomes:[decision,strategy,strategy]}),null);
    const reaction=op=>({...strategy,reason:"refused",result:{op},id:"legacy:"+JSON.stringify([key,date,"",op,entry.id])});
    for (const op of ["set-strategy","set-traits","set-party-support"]) {
      const mixed={...entry,politicalOutcomes:[reaction(op),...entry.politicalOutcomes]};
      assert.deepEqual(readPoliticalNarrative(normalizeEvents([mixed])[0]),original);
      assert.equal(readPoliticalNarrative({...mixed,politicalOutcomes:[...mixed.politicalOutcomes,reaction(op)]}),null);
    }
    assert.equal(readPoliticalNarrative({...entry,politicalOutcomes:[decision,strategy,reaction("replace-leader")]}),null);
  }
});
