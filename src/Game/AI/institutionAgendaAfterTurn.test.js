import { prepareInstitutionAgenda } from "../../runtime/institutionAgendaWork.js";
import { selectInstitutionCouncilWork } from "../../runtime/institutionCouncilScheduling.js";
import test from "node:test";
import assert from "node:assert/strict";
import { setRuntimeAssetEndpoints } from "../../runtime/assets.js";
import { normalizeWorldState, normalizeGameData, writeCanonicalTurnState } from "../../runtime/gameState.js";
import { collectInstitutionOpeningIssueOpportunity } from "../../runtime/institutionOpeningAgenda.js";
import { commitInstitutionBallotSettlement, commitInstitutionalPlayerMessage, commitInstitutionalChatGovernanceBatch } from "../../runtime/institutionalGovernance.js";
import { captureCouncilInteractiveFloor } from "../../runtime/institutionDialogueThread.js";
import { collectInstitutionDialogueOpportunities } from "../../runtime/institutionalDialogue.js";
import { activeInstitutionAgendaCount } from "../GameUI/institutionCommandBriefing.js";
import { primeRuntimeValue, getRuntimeValue, __resetRuntimeStoreForTests } from "../../runtime/runtimeStore.js";
import { getGameplayTool, withInstitutionAgenda, validateGameplayPayload } from "./gameplaySchemas.js";
import { salvageTaskAnswer } from "./answerImpactOps.js";
import { captureInstitutionAgendaAnswer } from "./institutionAgendaJump.js";
import { parkedTurnRecord, restoreParkedTurn } from "./parkedTurn.js";
import { applyPostTurnInstitutionAgenda, mergeCommittedTurnResult } from "./institutionAgendaAfterTurn.js";

// Actual queued native commit seam, with a local in-memory transport in place
// of the game store. No provider requests, real save or filesystem access.
const keys = ["actions", "chat", "events", "game", "colors", "world"];
const store = new Map();
let puts = 0, gets = 0, sequence = 0, activeCampaign = "audit-campaign";
globalThis.fetch = async (url, init = {}) => {
  if (String(url).startsWith("/api/runtime/turn-commit")) {
    assert.equal(init.method, "PUT");
    const assets = JSON.parse(String(init.body));
    if (assets.expectedGameId !== activeCampaign) return new Response("wrong campaign", {status:400});
    puts++;
    for (const key of keys) store.set(key, JSON.stringify(assets[key]));
    return new Response(JSON.stringify({assets, transactionId:"tx-"+puts}), {status:200,headers:{"Content-Type":"application/json"}});
  }
  const match = /\/api\/runtime\/json\/(\w+)/.exec(String(url));
  if (!match) {
    assert.ok(!/^https?:\/\//i.test(String(url)), "unexpected external request");
    return new Response("not found", {status:404});
  }
  gets++;
  return store.has(match[1]) ? new Response(store.get(match[1]),{status:200,headers:{"Content-Type":"application/json"}})
    : new Response("not found",{status:404});
};
const from="2026-01-01", to="2026-01-15";
const player="Humania";
const seed = () => {
  activeCampaign="audit-campaign";
  store.clear();puts=0;gets=0;
  setRuntimeAssetEndpoints({token:"institution-postturn-"+(++sequence)});
  __resetRuntimeStoreForTests();
  const game=normalizeGameData({country:player,round:1,gameDate:from,startDate:from});
  const world=normalizeWorldState({
    polityOverrides:Object.fromEntries(["Humania","Eastmark","Westland","Insurgents"].map(name=>[name,{name,code:name,status:"active",aliases:[]}])),
    wars:[{id:"conflict-1",title:"Civil conflict",status:"active",startedDate:"2024-01-01",
      sideA:["Eastmark"],sideB:["Insurgents"],cause:"Regional security and humanitarian displacement."}],
    institutions:{byId:{council:{id:"council",name:"Continental Council",kind:"regional_bloc",status:"active",
      members:["Humania","Eastmark","Westland"].map(polity=>({polity,status:"member"})),
      charter:{votingRule:{type:"simple-majority",quorum:0.5,eligibleStatuses:["member"]}},proposals:{}}}},
  });
  const base={world,game,events:[],actions:[],chats:[],colors:{}};
  const candidate=collectInstitutionOpeningIssueOpportunity({...base,playerCountry:player,date:from,sourceGameRound:1});
  assert.ok(candidate,"canonical baseline has eligible business");
  const payload={events:[],stopDate:to,summary:"Quiet world interval.",institutionAgenda:{
    institutionId:"council",sourceIssueRef:candidate.sourceIssueRef,decision:"discuss",actorName:"Eastmark",message:"Members, we request consultation."
  }};
  return {base,candidate,payload};
};
const capture = (f, payload=f.payload, generation={source:"ai"}, removed=[]) =>
  captureInstitutionAgendaAnswer({candidate:f.candidate,payload,generation,removed,game:f.base.game});
const restored = (f, captured) => {
  const applyArgs={
    campaignId:activeCampaign,baseGame:f.base.game,baseWorld:f.base.world,
    baseActions:f.base.actions,baseChats:f.base.chats,baseEvents:f.base.events,baseColors:f.base.colors,
    result:{stopDate:to,events:[]},institutionAgendaCandidate:captured.offer,institutionAgendaDecision:captured.draft,
  };
  return restoreParkedTurn(JSON.parse(JSON.stringify(parkedTurnRecord({campaignId:activeCampaign,applyArgs}))),{campaignId:activeCampaign}).applyArgs;
};
const landMainTurn = async (f) => {
  const committed = await writeCanonicalTurnState({...f.base,game:{...f.base.game,gameDate:to,round:2}}, {expectedGameId:activeCampaign});
  return {...committed,chats:committed.chat,restorePointSaved:true,generation:{source:"ai"}};
};
const matter = world => world.institutions.byId.council.agendaConsiderations;
test("accepted source-bound provider answer survives parked restart, native write and the actual UI prime", async () => {
  const f=seed();
  const offered=withInstitutionAgenda(getGameplayTool("jumpForward"),{sourceIssueRef:true,openingIssue:true});
  assert.ok(offered.schema.required.includes("institutionAgenda"));
  assert.equal(validateGameplayPayload("jumpForward",f.payload).valid,true);
  const captured=capture(f);
  assert.equal(captured.status,"answered");
  const applyArgs=restored(f,captured);
  assert.deepEqual(applyArgs.institutionAgendaDecision,captured.draft);
  const main=await landMainTurn(f);
  const before=puts;
  // The existing ballot settlement reads current canonical state without a
  // write when no formal work is due. No extra fetch to obtain its generation.
  const settlement=await commitInstitutionBallotSettlement({playerCountry:player,date:to,expectedGameId:activeCampaign,includeNpcOnly:true});
  assert.equal(puts,before);
  assert.ok(settlement.canonical);
  const latest=mergeCommittedTurnResult(main,settlement.canonical);
  const final=await applyPostTurnInstitutionAgenda(latest,{applyArgs});
  assert.equal(puts,before+1,"one existing Council write, no extra mutation");
  assert.equal(final.restorePointSaved,true);
  assert.equal(final.generation,main.generation);
  assert.equal(matter(final.world).length,1);
  assert.equal(matter(final.world)[0].decision,"discussed");
  assert.ok(final.chats.some(c=>c.institutionId==="council"&&c.messages.some(m=>m.text===f.payload.institutionAgenda.message)));
  assert.deepEqual(final.world,JSON.parse(store.get("world")));
  // The UI receives and primes the FINAL generation, not main.world.
  const readsBeforePrime=gets;
  primeRuntimeValue("world",final.world);
  assert.equal(activeInstitutionAgendaCount(getRuntimeValue("world").institutions.byId.council,to),1);
  assert.equal(gets,readsBeforePrime,"no readback to repair the projection");
  const replay=await applyPostTurnInstitutionAgenda(final,{applyArgs});
  assert.equal(puts,before+1,"native source deduplication survives replay");
  assert.equal(matter(replay.world).length,1);
});

test("omission, salvaged invalid output and fallback cannot become a political refusal", async () => {
  const f=seed();
  const {institutionAgenda:_unused,...omitted}=f.payload;
  const invalid={...f.payload,institutionAgenda:{...f.payload.institutionAgenda,decision:"invented"}};
  const salvage=salvageTaskAnswer("jumpForward",invalid,p=>validateGameplayPayload("jumpForward",p));
  assert.equal(salvage.valid,true);
  assert.ok(salvage.removed.some(r=>r.path==="$.institutionAgenda"));
  const attempts=[
    [capture(f,omitted),"omitted"],
    [capture(f,salvage.value,{source:"ai"},salvage.removed),"invalid-discarded"],
    [capture(f,f.payload,{source:"fallback"}),"provider-unavailable"],
    [captureInstitutionAgendaAnswer({payload:f.payload,generation:{source:"ai"},game:f.base.game}),"not-offered"],
  ];
  const main=await landMainTurn(f);
  const before=puts, reads=gets;
  for(const [captured,status] of attempts){
    assert.equal(captured.status,status);
    assert.equal(captured.draft,null);
    const result=await applyPostTurnInstitutionAgenda(main,{applyArgs:restored(f,captured)});
    assert.equal(matter(result.world).length,0);
  }
  assert.equal(puts,before);assert.equal(gets,reads,"unanswered fresh business does not spend another request or native read");
});

test("explicit decline persists, but a human actor, wrong source, wrong round or switched campaign cannot speak", async () => {
  const f=seed();
  const main=await landMainTurn(f);
  const before=puts;
  for(const invalid of [
    {...f.payload.institutionAgenda,actorName:player},
    {...f.payload.institutionAgenda,sourceIssueRef:"war:missing"},
  ]){
    const args=restored(f,capture(f,{...f.payload,institutionAgenda:invalid}));
    const final=await applyPostTurnInstitutionAgenda(main,{applyArgs:args});
    assert.equal(matter(final.world).length,0);
  }
  const valid=restored(f,capture(f));
  const changed=await applyPostTurnInstitutionAgenda(main,{applyArgs:valid,canPublish:()=>false});
  assert.equal(changed,main);
  assert.equal(puts,before);
  const wrongRound={...valid,institutionAgendaDecision:{...valid.institutionAgendaDecision,sourceGameRound:77}};
  assert.equal(matter((await applyPostTurnInstitutionAgenda(main,{applyArgs:wrongRound})).world).length,0);
  assert.equal(puts,before);
  // The actual store fence refuses a decision if the active campaign changed
  // after generation, even when date, country and round happen to match.
  activeCampaign="other-campaign";
  const refused=await applyPostTurnInstitutionAgenda(main,{applyArgs:valid});
  assert.equal(matter(refused.world).length,0);
  assert.equal(puts,before);
  activeCampaign="audit-campaign";
  const decline=restored(f,capture(f,{...f.payload,institutionAgenda:{institutionId:"council",sourceIssueRef:f.candidate.sourceIssueRef,decision:"decline"}}));
  const final=await applyPostTurnInstitutionAgenda(main,{applyArgs:decline});
  assert.equal(puts,before+1);
  assert.equal(matter(final.world)[0].decision,"declined");
  assert.equal(final.chats.length,0);
});

test("a canonical generation is not merged across turns or after an unpublished write", () => {
  const f=seed();
  const applied={...f.base,generation:{source:"ai"}};
  const canonical={...f.base,chat:[],game:{...f.base.game,round:2}};
  assert.equal(mergeCommittedTurnResult(applied,canonical),applied);
  assert.equal(mergeCommittedTurnResult(applied,{...canonical,game:f.base.game,published:false}),applied);
});


test("the actual canonical turn write preserves pending matter identity through the existing parked Council path",async()=>{
  const f=seed();
  const opening=prepareInstitutionAgenda({...f.base,playerCountry:player,date:from});
  f.base.world=opening.world;
  f.candidate=selectInstitutionCouncilWork({freshCandidates:opening.candidates,world:opening.world,date:from});
  const captured=capture(f);
  const applyArgs=restored(f,captured);
  const refreshed=prepareInstitutionAgenda({...f.base,playerCountry:player,date:to,offered:applyArgs.institutionAgendaCandidate});
  f.base.world=refreshed.world;
  const main=await landMainTurn(f),before=puts;
  const row=matter(main.world)[0];
  assert.equal(row.status,"queued");assert.equal(row.decision,undefined);assert.equal(row.lastOfferedDate,to);
  const final=await applyPostTurnInstitutionAgenda(main,{applyArgs});
  assert.equal(puts,before+1,"existing write only");
  assert.equal(matter(final.world).length,1);
  assert.equal(matter(final.world)[0].decision,"discussed");
  assert.equal(matter(final.world)[0].createdDate,from);
  assert.equal(matter(final.world)[0].lastOfferedDate,to);
  assert.equal(activeInstitutionAgendaCount(final.world.institutions.byId.council,to),1);
});


test("canonical player send, interactive reply, parked follow-up and formal agenda remain one source-linked lifecycle",async()=>{
  const f=seed();
  const main=await landMainTurn(f);
  const opened=await applyPostTurnInstitutionAgenda(main,{applyArgs:restored(f,capture(f))});
  const initial=matter(opened.world)[0];
  assert.equal(initial.dialogueMessageIds.length,1);
  const before=puts;
  const human=await commitInstitutionalPlayerMessage({
    institutionId:"council",playerCountry:player,text:"We request a review.\nOur delegation opposes the timetable.",
    date:to,expectedGameId:activeCampaign,fromDraft:"draft-qa",catchUp:"Recent developments.",catchUpLabel:"Since last session",
  });
  assert.equal(puts,before+1);
  assert.equal(human.channel.messages.at(-1).id,human.messageId);
  assert.equal(human.channel.messages.at(-1).text,"We request a review.\nOur delegation opposes the timetable.");
  assert.equal(human.channel.messages.at(-1).fromDraft,"draft-qa");
  assert.equal(human.channel.messages.at(-1).catchUp,"Recent developments.");
  assert.deepEqual(human.chats,JSON.parse(store.get("chat")));
  const makeToken=(value)=>captureCouncilInteractiveFloor({
    institution:value.world.institutions.byId.council,channel:value.channel,
    humans:new Set([player.toLowerCase()]),date:to,player,
    playerMessage:value.channel.messages.at(-1).text,
  });
  const stale=makeToken(human);
  assert.ok(stale);
  const intervened=await commitInstitutionalPlayerMessage({institutionId:"council",playerCountry:player,text:"Please consider a narrower statement.",date:to,expectedGameId:activeCampaign});
  const token=makeToken(intervened);
  assert.ok(token);
  const chatEvents=[{id:"qa-interactive-reply",kind:"message",role:"leader",by:"Westland",time:to,text:"We support a narrower statement."}];
  const args={institutionId:"council",playerCountry:player,date:to,expectedGameId:activeCampaign,
    dialogueGeneration:{round:2,date:to},chatEvents};
  const beforeReply=puts;
  await assert.rejects(commitInstitutionalChatGovernanceBatch({...args,dialogueFloor:stale}),/floor changed/);
  await assert.rejects(commitInstitutionalChatGovernanceBatch({...args,dialogueFloor:token,dialogueGeneration:{round:1,date:from}}),/campaign advanced/);
  assert.equal(puts,beforeReply,"stale answers cannot write any canonical state");
  const answered=await commitInstitutionalChatGovernanceBatch({...args,dialogueFloor:token,includeCanonical:true});
  assert.equal(puts,beforeReply+1);
  assert.equal(matter(answered.world)[0].dialogueMessageIds.length,4);
  assert.equal(matter(answered.world)[0].dialogueTurns,0);
  assert.deepEqual(answered.world,JSON.parse(store.get("world")));
  const candidate=collectInstitutionDialogueOpportunities({
    world:answered.world,chats:answered.chats,events:answered.events,date:to,playerCountry:player,
  })[0];
  assert.ok(candidate);
  assert.equal(candidate.sourceLastSpeaker,"Westland");
  assert.equal(candidate.recentStatements.length,4);
  assert.ok(candidate.eligibleActors.includes("Eastmark"));
  const nextDate="2026-01-29";
  const decision={institutionId:"council",sourceIssueRef:candidate.sourceIssueRef,decision:"propose",actorName:"Eastmark",
    proposalType:"declaration",title:"Narrow Council statement",summary:"Members call for a negotiated cessation of violence."};
  const captured=captureInstitutionAgendaAnswer({candidate,payload:{events:[],stopDate:nextDate,summary:"Quiet interval.",institutionAgenda:decision},
    generation:{source:"ai"},game:answered.canonical.game});
  assert.equal(captured.status,"answered");
  const applyArgs=restoreParkedTurn(JSON.parse(JSON.stringify(parkedTurnRecord({campaignId:activeCampaign,applyArgs:{
    campaignId:activeCampaign,baseGame:answered.canonical.game,baseWorld:answered.world,baseActions:answered.canonical.actions,
    baseChats:answered.chats,baseEvents:answered.events,baseColors:answered.canonical.colors,
    result:{stopDate:nextDate,events:[]},institutionAgendaCandidate:captured.offer,institutionAgendaDecision:captured.draft,
  }}))),{campaignId:activeCampaign}).applyArgs;
  assert.deepEqual(applyArgs.institutionAgendaCandidate.candidate.sourceMessageIds,candidate.sourceMessageIds);
  const next=await writeCanonicalTurnState({world:answered.world,game:{...answered.canonical.game,gameDate:nextDate,round:3},
    chats:answered.chats,events:answered.events,actions:answered.canonical.actions,colors:answered.canonical.colors},
    {expectedGameId:activeCampaign});
  const landed=await applyPostTurnInstitutionAgenda({...next,chats:next.chat,generation:{source:"ai"}},{applyArgs});
  const inst=landed.world.institutions.byId.council,receipt=matter(landed.world)[0];
  assert.equal(receipt.dialogueStatus,"closed");
  assert.ok(receipt.proposalId);
  assert.equal(inst.proposals[receipt.proposalId].status,"debate");
  assert.equal(inst.proposals[receipt.proposalId].sourceIssueRef,candidate.sourceIssueRef);
  assert.equal(activeInstitutionAgendaCount(inst,nextDate),1);
  assert.equal(inst.proposals[receipt.proposalId].voting,null);
});
