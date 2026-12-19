import test from "node:test";
import assert from "node:assert/strict";
import { collectInstitutionAgendaOpportunities } from "./institutionalAgendaOpportunities.js";
import { applyInstitutionAgendaDecision } from "./institutionAgendaDecision.js";
import { applyInstitutionalPlayerMessage, applyInstitutionalChatGovernanceBatch } from "./institutionalGovernance.js";
import { captureCouncilInteractiveFloor } from "./institutionDialogueThread.js";
import { normalizeChatEntry } from "./gameState.js";
import { normalizeInstitutions } from "./institutions.js";
import { collectInstitutionDialogueOpportunities, applyInstitutionDialogueDecision } from "./institutionalDialogue.js";
import { institutionalAgendaJumpDirective, institutionAgendaActionsFromJump } from "../Game/AI/institutionAgendaJump.js";

const from = "2026-11-23";
const end = "2026-12-23";
const source = {
  id: "border-incident", date: "2026-11-22",
  title: "Border surveillance disruption",
  description: "The border surveillance network has suffered verified gaps.",
  importance: "major", source: "simulation",
};
const base = () => ({
  world: { institutions: { byId: {
    council: {
      id: "council", name: "Frontier Cooperation Council", status: "active",
      charter: { lifecycle: { purpose: ["Border surveillance"] } },
      members: [
        { polity: "Humania", status: "member" },
        { polity: "Eastmark", status: "member" },
        { polity: "Westland", status: "member" },
      ],
      proposals: {},
    },
  } } },
  events: [structuredClone(source)],
  chats: [],
});
const humans = ["Humania"];
const open = (input = base()) => {
  const candidate = collectInstitutionAgendaOpportunities({
    world: input.world, events: input.events, date: from,
    playerCountry: "Humania", humanCountries: humans,
  })[0];
  assert.ok(candidate, "canon supports initial Council issue");
  const started = applyInstitutionAgendaDecision({
    ...input, date: from, playerCountry: "Humania", humanCountries: humans,
    candidate, actions: [{
      type: "send_message", actorName: "Eastmark",
      content: "The disruption requires a coordinated security assessment.",
    }],
  });
  assert.equal(started.changed, true);
  return started;
};
const choose = (value, date = from, humanCountries = humans) => collectInstitutionDialogueOpportunities({
  world: value.world, chats: value.chats, events: value.events,
  date, playerCountry: "Humania", humanCountries,
})[0];
const reply = (value, candidate, actions, date = end) => applyInstitutionDialogueDecision({
  world: value.world, chats: value.chats, events: value.events,
  playerCountry: "Humania", humanCountries: humans,
  sourceCheckedDate: from, date, candidate, actions,
});

test("a real native Council opener records a bounded canonical transcript anchor", () => {
  const started = open();
  const root = started.world.institutions.byId.council.agendaConsiderations[0];
  assert.equal(root.decision, "discussed");
  assert.equal(root.dialogueStatus, "open");
  assert.equal(root.dialogueTurns, 0);
  assert.equal(root.dialogueMessageCount, started.chats[0].messages.length);
  assert.ok(root.dialogueMessageCount >= 2);
  assert.equal(root.dialogueLastDate, from);
  assert.deepEqual(
    normalizeInstitutions(started.world.institutions, started.world).byId.council.agendaConsiderations[0],
    root, "all canonical dialogue anchor fields survive save normalization",
  );
});

test("a distinct eligible NPC can answer prior speech without a second AI request", () => {
  const started = open();
  const candidate = choose(started);
  assert.ok(candidate);
  assert.equal(candidate.kind, "continuation");
  assert.equal(candidate.sourceEventId, source.id);
  assert.equal(candidate.sourceLastSpeaker, "Eastmark");
  assert.deepEqual(candidate.eligibleActors, ["Westland"]);
  assert.deepEqual(candidate.recentStatements, [{
    speaker: "Eastmark", text: "The disruption requires a coordinated security assessment.",
  }]);
  const instruction = institutionalAgendaJumpDirective(candidate);
  assert.match(instruction, /EXISTING COUNCIL CONVERSATION/);
  assert.match(instruction, /Eastmark/);
  assert.match(instruction, /response must substantively answer, challenge, qualify or negotiate/);
  const actions = institutionAgendaActionsFromJump({
    institutionId: "council", sourceEventId: source.id,
    decision: "discuss", actorName: "Westland",
    message: "We disagree with the timetable, but support a joint technical review.",
  }, candidate);
  assert.equal(actions.length, 1);
  const decided = reply(started, candidate, actions);
  assert.equal(decided.changed, true, decided.reason);
  assert.equal(decided.decision, "discussed");
  assert.equal(decided.chats.length, 1);
  assert.equal(decided.chats[0].messages.at(-1).speaker, "Westland");
  assert.match(decided.chats[0].messages.at(-1).text, /disagree/);
  const root = decided.world.institutions.byId.council.agendaConsiderations[0];
  assert.equal(root.dialogueTurns, 1);
  assert.equal(root.dialogueStatus, "open");
  assert.equal(root.dialogueLastDate, end);
  assert.equal(root.dialogueMessageCount, decided.chats[0].messages.length);
  assert.equal(reply(decided, candidate, actions).changed, false, "old message anchor cannot replay");
});

test("a time skip can table a real proposal after disagreement, but cannot adopt or vote on it", () => {
  const started = open();
  const candidate = choose(started);
  const proposed = reply(started, candidate, [{
    type: "institution_lodge_proposal", actorName: "Westland",
    proposalType: "declaration", title: "Joint border observation",
    summary: "Members should establish a shared border-monitoring review.",
  }]);
  assert.equal(proposed.changed, true, proposed.reason);
  assert.equal(proposed.decision, "proposed");
  assert.ok(proposed.proposal?.id);
  assert.equal(proposed.proposal?.status, "debate");
  assert.deepEqual(proposed.proposal?.sourceEventIds, [source.id]);
  assert.equal(proposed.world.institutions.byId.council.agendaConsiderations[0].dialogueStatus, "closed");
  assert.equal(choose(proposed), undefined, "formal proposition ends this autonomous continuation lane");
});

test("explicit declining or max turns closes the bounded Council exchange", () => {
  const initial = open();
  const one = choose(initial);
  const declined = reply(initial, one, []);
  assert.equal(declined.changed, true);
  assert.equal(declined.decision, "declined");
  assert.equal(declined.world.institutions.byId.council.agendaConsiderations[0].dialogueStatus, "closed");
  assert.equal(choose(declined), undefined);

  let now = initial;
  let date = from;
  for (let i = 0; i < 3; i += 1) {
    const next = choose(now, date);
    assert.ok(next, "there should be another Council turn before the native cap");
    assert.equal(next.recentStatements.length, i + 1, "context tracks this exact debate across rounds");
    assert.equal(next.recentStatements.at(-1).speaker, next.sourceLastSpeaker);
    now = applyInstitutionDialogueDecision({
      ...now, date, sourceCheckedDate: date,
      candidate: next, playerCountry: "Humania", humanCountries: humans,
      actions: [{ type: "send_message", actorName: next.eligibleActors[0],
        content: "We continue to evaluate the implementation details in good faith." }],
    });
    assert.equal(now.changed, true, now.reason);
    date = end;
  }
  const receipt = now.world.institutions.byId.council.agendaConsiderations[0];
  assert.equal(receipt.dialogueTurns, 3);
  assert.equal(receipt.dialogueStatus, "closed");
  assert.equal(choose(now, end), undefined);
});

test("human statements, other Council activity, and changed membership make a queued answer stale", () => {
  const started = open();
  const candidate = choose(started);
  const actions = [{ type: "send_message", actorName: "Westland", content: "We have an alternative." }];
  const intervened = applyInstitutionalPlayerMessage({
    world: started.world, chats: started.chats, institutionId: "council",
    playerCountry: "Humania", date: from, text: "I have another plan.",
  });
  assert.equal(reply({ ...started, ...intervened }, candidate, actions).changed, false, "player turn owns its floor");
  assert.equal(choose({ ...started, ...intervened })?.sourceLastSpeaker, "Humania", "a new answer may be selected from the updated floor");
  const changed = structuredClone(started);
  changed.world.institutions.byId.council.members.find((member) => member.polity === "Westland").status = "suspended";
  assert.equal(reply(changed, candidate, actions).changed, false, "suspended sponsor cannot speak");
  assert.equal(choose(changed), undefined);
});

test("the model cannot impersonate a human, repeat the same speaker, or vote through the conversation lane", () => {
  const started = open();
  const candidate = choose(started);
  const wrong = [
    { type: "send_message", actorName: "Humania", content: "As the player, I accept." },
    { type: "send_message", actorName: "Eastmark", content: "I answer myself." },
    { type: "institution_vote", actorName: "Westland", proposalId: "invented", voteChoice: "yes" },
    { type: "institution_lodge_proposal", actorName: "Westland", proposalType: "treaty", title: "Treaty", summary: "Binding." },
  ];
  for (const action of wrong) assert.equal(reply(started, candidate, [action]).changed, false, action.type);
  assert.equal(reply(started, candidate, [{ type: "send_message", actorName: "Westland", content: "yes" },
    { type: "send_message", actorName: "Eastmark", content: "yes" }]).changed, false);
  assert.equal(reply(started, { ...candidate, sourceMessageCount: 999 }, [{
    type: "send_message", actorName: "Westland", content: "This source cannot be spoofed.",
  }]).changed, false);
  assert.equal(reply(started, { ...candidate, recentStatements: [{
    speaker: "Eastmark", text: "This is not what the real government said.",
  }] }, [{ type: "send_message", actorName: "Westland", content: "I reply to a forged history." }]).changed, false,
  "the whole issue-scoped dialogue must still match canonical Council history");
  assert.equal(reply(started, candidate, [{ type: "send_message", actorName: "Westland", content: "one" }], "2026-11-20").changed, false);
});

test("one AI seat cannot manufacture a second NPC position; NPC-only councils can respond legitimately", () => {
  const solitary = open();
  solitary.world.institutions.byId.council.members.find((member) => member.polity === "Westland").status = "suspended";
  assert.equal(choose(solitary), undefined);
  assert.equal(choose(open(), from, ["Humania", "Westland"]), undefined);

  const npcOnly = base();
  npcOnly.world.institutions.byId.council.members =
    npcOnly.world.institutions.byId.council.members.filter((member) => member.polity !== "Humania");
  const started = open(npcOnly);
  const candidate = choose(started);
  assert.ok(candidate);
  assert.deepEqual(candidate.eligibleActors, ["Westland"]);
  const decided = reply(started, candidate, [{
    type: "send_message", actorName: "Westland", content: "We request technical clarification before any motion.",
  }]);
  assert.equal(decided.changed, true);
  assert.equal(decided.world.institutions.byId.council.members.some((entry) => entry.polity === "Humania"), false);
});

test("without a canonical source or without the original anchored receipt, Council autonomy stays silent", () => {
  const started = open();
  const noSource = { ...started, events: [] };
  assert.equal(choose(noSource), undefined);
  const legacy = structuredClone(started);
  delete legacy.world.institutions.byId.council.agendaConsiderations[0].dialogueMessageCount;
  assert.equal(choose(legacy), undefined, "legacy receipts are not assumed current");
  const tooOld = choose(started, "2027-04-01");
  assert.equal(tooOld, undefined, "a stale private conversation cannot resurface months later");
  const liveStartOldEnd = reply(started, choose(started), [{
    type: "send_message", actorName: "Westland", content: "A year later I reply.",
  }], "2027-11-23");
  assert.equal(liveStartOldEnd.changed, false, "a very long time skip cannot publish a year-old response");
});


test("explicit minor event remains declaration-only through an actual Council continuation", () => {
  const input=base();
  input.events[0]={...source,importance:"minor",notable:false,title:"Frontier Cooperation Council considers border surveillance"};
  const started=open(input);
  const candidate=choose(started);
  assert.ok(candidate);
  assert.equal(candidate.declaratoryOnly,true);
  const operational={type:"institution_lodge_proposal",actorName:"Westland",proposalType:"operational-mandate",
    title:"Operational authorization",summary:"Create a binding mandate."};
  assert.equal(reply(started,candidate,[operational]).changed,false);
  assert.equal(institutionAgendaActionsFromJump({institutionId:"council",sourceEventId:source.id,decision:"propose",
    actorName:"Westland",proposalType:operational.proposalType,title:operational.title,summary:operational.summary},candidate),null);
  const declared=reply(started,candidate,[{...operational,proposalType:"declaration",title:"Political statement",summary:"Express concern."}]);
  assert.equal(declared.changed,true,declared.reason);
  assert.equal(declared.proposal.implementationMode,"declaratory");
  assert.deepEqual(declared.proposal.consequences,[]);
  assert.equal(choose({...started,events:[{...input.events[0],visibility:"private"}]}),undefined);
  assert.equal(choose({...started,events:[input.events[0],input.events[0]]}),undefined);
});


test("a human intervention invalidates an in-flight answer but preserves a fresh source-linked response",()=>{
  const started=open(),old=choose(started);
  const intervened={...started,...applyInstitutionalPlayerMessage({
    world:started.world,chats:started.chats,institutionId:"council",
    playerCountry:"Humania",date:from,text:"I oppose this timetable.",
  })};
  assert.equal(reply(intervened,old,[{type:"send_message",actorName:"Westland",content:"Old answer."}]).changed,false);
  const fresh=choose(intervened);
  assert.ok(fresh,"current source still has the floor");
  assert.equal(fresh.sourceLastSpeaker,"Humania");
  assert.equal(fresh.recentStatements.at(-1).text,"I oppose this timetable.");
  assert.ok(fresh.sourceMessageIds.includes(intervened.chats[0].messages.at(-1).id));
  assert.ok(!fresh.eligibleActors.includes("Humania"));
  const accepted=reply(intervened,fresh,[{type:"send_message",actorName:"Westland",content:"We can revise the timetable."}]);
  assert.equal(accepted.changed,true,accepted.reason);
  const row=accepted.world.institutions.byId.council.agendaConsiderations[0];
  assert.equal(row.dialogueTurns,1);
  assert.deepEqual(row.dialogueMessageIds,accepted.chats[0].messages.slice(-3).map(m=>m.id));
});

test("native opener binds a durable message identity and refuses a replaced identical line",()=>{
  const started=open(),candidate=choose(started);
  const root=started.world.institutions.byId.council.agendaConsiderations[0];
  assert.deepEqual(root.dialogueMessageIds,[started.chats[0].messages.at(-1).id]);
  const forged=structuredClone(started);
  forged.chats[0].messages.at(-1).id="replacement";
  assert.equal(choose(forged),undefined);
  assert.equal(reply(forged,candidate,[{type:"send_message",actorName:"Westland",content:"No."}]).changed,false);
});


const intervene=(started, text="We request a different timetable.",playerCountry="Humania")=>({...started,...applyInstitutionalPlayerMessage({
  world:started.world,chats:started.chats,institutionId:"council",playerCountry,date:from,text,
})});
const captureFloor=(value,people=humans)=>captureCouncilInteractiveFloor({
  institution:value.world.institutions.byId.council,channel:value.chats[0],
  humans:new Set(people.map(name=>name.toLowerCase())),date:from,player:"Humania",
  playerMessage:value.chats[0].messages.at(-1).text,
});
const interactiveSpeech=(value,token,overrides={})=>({...value,...applyInstitutionalChatGovernanceBatch({
  world:value.world,chats:value.chats,events:value.events,institutionId:"council",playerCountry:"Humania",
  people:humans,date:from,dialogueFloor:token,chatEvents:[{
    id:"interactive-reply-1",kind:"message",by:"Westland",role:"leader",time:from,
    text:"We can consider revised terms.",
  }],...overrides,
})});
const receipt=value=>value.world.institutions.byId.council.agendaConsiderations[0];

test("ordinary Council batch binds actual accepted replies to the same matter, not a duplicate transcript",()=>{
  const intervened=intervene(open());
  const token=captureFloor(intervened);
  assert.ok(token);
  const old=choose(intervened);
  const answered=interactiveSpeech(intervened,token);
  assert.deepEqual(receipt(answered).dialogueMessageIds,answered.chats[0].messages.slice(-3).map(m=>m.id));
  assert.equal(receipt(answered).dialogueTurns,0,"interactive exchange does not consume autonomous rounds");
  assert.equal(receipt(answered).dialogueLastDate,from);
  const normalized={...answered,world:{...answered.world,institutions:normalizeInstitutions(JSON.parse(JSON.stringify(answered.world.institutions)),answered.world)},
    chats:answered.chats.map(chat=>normalizeChatEntry(JSON.parse(JSON.stringify(chat))))};
  const current=choose(normalized);
  assert.equal(current.sourceLastSpeaker,"Westland");
  assert.deepEqual(current.eligibleActors,["Eastmark"]);
  assert.equal(current.recentStatements.length,3);
  assert.equal(reply(normalized,old,[{type:"send_message",actorName:"Westland",content:"Stale."}]).changed,false);
  const next=reply(normalized,current,[{type:"send_message",actorName:"Eastmark",content:"We accept a review of the timetable."}]);
  assert.equal(next.changed,true,next.reason);
  assert.equal(receipt(next).dialogueTurns,1);
  assert.equal(receipt(next).dialogueMessageIds.length,4);
});

test("unbound NPC speech, system notices and stale interactive request tokens cannot be attached",()=>{
  const value=intervene(open()),token=captureFloor(value);
  for(const opts of [
    {dialogueFloor:null},
    {dialogueFloor:null,chatEvents:[{id:"sys",kind:"message",role:"system",by:"System",text:"Formal notice",time:from}]},
    {formalActions:[{type:"institution_lodge_proposal",actorName:"Westland",proposalType:"declaration",title:"Other business",summary:"A separate matter."}]},
  ]){
    const after=interactiveSpeech(value,token,opts);
    assert.deepEqual(receipt(after).dialogueMessageIds,receipt(value).dialogueMessageIds);
    assert.equal(choose(after),undefined,"unlinked speech or formal business cannot become this source's reply");
  }
  for(const forged of [{...token,channelId:"another"},{...token,sourceKey:"event:forged"},{...token,lines:token.lines.map(line=>[...line.slice(0,4),"Altered words"])}]) {
    assert.throws(()=>interactiveSpeech(value,forged),/floor changed/);
  }
  assert.throws(()=>interactiveSpeech(value,token,{chatEvents:[{id:"forged-person",kind:"message",role:"leader",by:"Humania",text:"I consent",time:from}]}),/unauthorized speaker/);
  const later=intervene(value,"Another intervening line.");
  assert.throws(()=>interactiveSpeech(later,token),/floor changed/);
  assert.ok(choose(later),"refusing stale interactive speech preserves the current topic");
});

test("a current co-player's real line is eligible context but neither human may be selected as NPC",()=>{
  const started=open();
  const world=started.world;
  world.institutions.byId.council.members.push({polity:"Guest",status:"member"});
  const value=intervene(started,"I request clarification.","Guest");
  assert.equal(choose(value,from,humans),undefined,"unattributed non-human user role cannot extend the floor");
  const candidate=choose(value,from,["Humania","Guest"]);
  assert.equal(candidate.sourceLastSpeaker,"Guest");
  assert.ok(!candidate.eligibleActors.some(actor=>["Humania","Guest"].includes(actor)));
});

test("stable source IDs survive removal of unrelated older history but not missing or duplicate linked lines",()=>{
  const value=open();
  const original=choose(value);
  const trimmed=structuredClone(value);
  trimmed.chats[0].messages=trimmed.chats[0].messages.slice(-1);
  assert.equal(choose(trimmed)?.sourceMessageIds[0],original.sourceMessageIds[0]);
  const duplicate=structuredClone(value);
  duplicate.chats[0].messages.push({...duplicate.chats[0].messages.at(-1)});
  assert.equal(choose(duplicate),undefined);
  const damaged=structuredClone(value);
  receipt(damaged).dialogueMessageIds=["missing"];
  assert.equal(choose(damaged),undefined);
  for(const ids of [[],["x","x"],"not-array",Array.from({length:13},(_,i)=>"id"+i)]){
    const imported=structuredClone(value);
    receipt(imported).dialogueMessageIds=ids;
    imported.world.institutions=normalizeInstitutions(imported.world.institutions,imported.world);
    assert.deepEqual(receipt(imported).dialogueMessageIds,[]);
    assert.equal(choose(imported),undefined);
  }
});

test("legacy positional receipt is recoverable only while its original exact NPC floor survives",()=>{
  const legacy=open();
  delete receipt(legacy).dialogueMessageIds;
  const candidate=choose(legacy);
  assert.ok(candidate);
  assert.equal(choose(intervene(legacy)),undefined,"do not guess an interrupted legacy matter");
  const next=reply(legacy,candidate,[{type:"send_message",actorName:"Westland",content:"We support the review."}]);
  assert.equal(next.changed,true,next.reason);
  assert.equal(receipt(next).dialogueMessageIds.length,2);
});

test("repeated native messages carry distinct blind IDs and the bounded linked floor cannot grow indefinitely",()=>{
  let value=open();
  for(let i=0;i<2;i++) value=intervene(value,"Same words.");
  const ids=value.chats[0].messages.slice(-2).map(m=>m.id);
  assert.equal(new Set(ids).size,2);
  assert.ok(choose(value));
  for(let i=0;i<9;i++) value=intervene(value,"Another comment "+i);
  assert.equal(choose(value),undefined,"bound protects request context without truncating a source link");
});
