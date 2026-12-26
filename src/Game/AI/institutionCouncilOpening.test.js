/*! erafield | Member-initiated agenda discussion. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { makeCouncilOpening } from "./institutionCouncilOpening.js";
import { materializeInstitutionalChannel } from "../../runtime/institutionalChannels.js";
import { prepareInstitutionAgenda } from "../../runtime/institutionAgendaWork.js";

const day = "2026-01-01";
const player = "Republic of Latvia";
const denmark = "Kingdom of Denmark";
const words = "Can we coordinate a response with Greenland?";
function fixture({event=false}={}) {
  const members = [player,denmark,"Estonia"].map(polity=>({polity,status:"member"}));
  const forum = {id:"council",name:"Regional Council",status:"active",kind:"regional_bloc",members,proposals:{},
    charter:{lifecycle:{purpose:[event ? "Border surveillance and regional security" : "Greenland and Arctic shipping guarantees"]},
      votingRule:{type:"simple-majority",quorum:0.5,eligibleStatuses:["member"]}}};
  const story = {id:"arctic",title:"Greenland crisis",status:"active",state:"Arctic shipping guarantees are at risk.",
    participants:[denmark,"United States of America"]};
  const world = {institutions:{byId:{council:forum}},storylines:event?[]:[story]};
  const events = event?[{id:"border",date:day,title:"Border surveillance disrupted by drones",description:"Drone incursions disrupted border patrols along the eastern corridor.",importance:"major",tags:["Security","Military"],source:"simulation"}]:[];
  const queued = prepareInstitutionAgenda({world,events,playerCountry:player,date:day}).world;
  const opened = materializeInstitutionalChannel({world:queued,chats:[],institutionId:"council",playerCountry:player,date:day});
  const state = {game:{country:player,gameDate:day,round:1},events,chats:opened.chats,world:opened.world};
  const target = {gameId:"one",institutionId:"council",channelId:opened.channel.id,player,date:day,issueRef:event?"event:border":"storyline:arctic"};
  const tracker = {calls:[],writes:0,gameId:"one",answer:{statement:words},hidden:new Set()};
  const request = makeCouncilOpening({
    guard:()=>{},library:()=>({activeGameId:tracker.gameId}),endpoints:{game:"one"},shared:()=>!!tracker.shared,
    readGame:()=>state.game,readWorld:()=>state.world,readEvents:()=>events,readChats:()=>state.chats,unseen:()=>tracker.hidden,
    call:async (_,messages)=>{
      tracker.calls.push(JSON.parse(messages[0].parts[0].text));
      tracker.during?.();
      return {toolInput:tracker.answer};
    },
    mutate:async (fn,opts)=>{
      assert.equal(opts.expectedIdleActor.round,1);
      assert.equal(opts.expectedGameId,"one");
      const patch=fn(state);
      tracker.writes++;
      Object.assign(state,JSON.parse(JSON.stringify(patch)));
      return state;
    },
  });
  return {state,tracker,request,target};
}

test("a queued topic gets one genuine member statement, persisted with the source and never replayed",async()=>{
  for (const event of [false,true]) {
    const {state,tracker,request,target}=fixture({event});
    const [result,again]=await Promise.all([request(target),request(target)]).catch(e=>{throw e.cause||e;});
    assert.equal(result,again);
    assert.equal(tracker.calls.length,1);
    assert.equal(tracker.writes,1);
    const message=result.channel.messages.at(-1);
    assert.equal(message.text,words);
    assert.notEqual(message.speaker,player);
    if(!event)assert.equal(message.speaker,denmark);
    const receipt=state.world.institutions.byId.council.agendaConsiderations.at(-1);
    assert.equal(receipt.decision,"discussed");
    assert.deepEqual(receipt.dialogueMessageIds,[message.id]);
    assert.equal(receipt.dialogueStatus,"open");
    await assert.rejects(request(target));
    assert.equal(tracker.calls.length,1);
    assert.equal(tracker.writes,1);
  }
});

test("invisible, unauthorized and unqueued requests never reach the provider",async()=>{
  for(const change of [
    f=>f.tracker.hidden.add("border"), f=>{f.tracker.shared=true;},
    f=>{f.target.channelId="other";},f=>{f.target.player="Estonia";},
    f=>{f.state.world.institutions.byId.council.agendaConsiderations=[];},
    f=>{f.state.world.institutions.byId.council.members.find(m=>m.polity===player).status="suspended";},
  ]){
    const f=fixture({event:true});change(f);
    await assert.rejects(f.request(f.target));assert.equal(f.tracker.calls.length,0);assert.equal(f.tracker.writes,0);
  }
});

test("a failed opening stays queued and only an explicit retry can call again",async()=>{
  const {request,target,state,tracker}=fixture();
  tracker.answer={statement:words,vote:"yes"};
  await assert.rejects(request(target));await assert.rejects(request(target));
  assert.equal(tracker.calls.length,1);assert.equal(tracker.writes,0);
  assert.equal(state.world.institutions.byId.council.agendaConsiderations[0].status,"queued");
  tracker.answer={statement:words};
  await request(target,true);
  assert.equal(tracker.calls.length,2);assert.equal(tracker.writes,1);
});

test("stale completions cannot write across a campaign, turn, source, speaker or conversation change",async()=>{
  for(const change of [
    f=>{f.tracker.gameId="two";},f=>{f.state.game.round++;},
    f=>{f.state.world.storylines[0].state="A new settlement.";},
    f=>{f.state.world.institutions.byId.council.members.find(m=>m.polity===denmark).status="suspended";},
    f=>{f.state.chats[0].messages.push({id:"next",text:"A new message"});},
  ]){
    const f=fixture();f.tracker.during=()=>change(f);
    await assert.rejects(f.request(f.target));assert.equal(f.tracker.calls.length,1);assert.equal(f.tracker.writes,0);
  }
});

test("opening accepts encoded arguments and uses the agenda's whitespace before measuring",async()=>{
  const {request,tracker,target}=fixture();
  tracker.answer=JSON.stringify({statement:"Can" + " ".repeat(1400) + words.slice(3)});
  const result=await request(target);
  assert.equal(result.channel.messages.at(-1).text,words);
  assert.equal(tracker.writes,1);
});
test("opening failure explains length, extra actions or a provider failure without leaking text",async()=>{
  for (const [answer,pattern] of [[{statement:"x".repeat(1401)},/1,400/],[{statement:words,vote:"yes"},/single opening/],[null,/provider settings/]]) {
    const {request,tracker,target}=fixture();
    tracker.answer=answer;
    if (!answer) tracker.during=()=>{throw Error("private provider response");};
    await assert.rejects(request(target),pattern);
    await assert.rejects(request(target),pattern);
    assert.equal(tracker.writes,0);
    assert.equal(tracker.calls.length,1);
    tracker.during=null;
    tracker.answer={statement:words};
    await request(target,true);
    assert.equal(tracker.writes,1);
  }
});
