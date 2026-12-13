/*! erafield read-only GM discussion regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {createGmDiscussion,validateGmDiscussion,GM_DISCUSSION_MAX_BYTES,GM_DISCUSSION_MAX_EXCHANGES} from "./gmDiscussion.js";

const response={answer:"A recorded event, and a hypothetical proposal.",references:["E1"],draftRequest:"Record a new proposed event after review."};
function fixture() {
  let state={activeGameId:"a",activeGame:{id:"a",name:"QA campaign"},runtimeScenario:{name:"QA scenario"}};
  let allowed=true,shared=false,busy=false,unseen=new Set();
  const endpoints={game:"a/game",world:"a/world",events:"a/events",chat:"a/chat",actions:"a/actions",advisor:"a/advisor",intercepts:"a/intercepts"};
  const docs={
    "a/game":{country:"France",gameDate:"1912-01-31",startDate:"1912-01-01",round:2,apiKey:"never-game-secret"},
    "a/world":{wars:[{id:"war-one",title:"Recorded war",sideA:["France"],sideB:["Spain"],status:"active"}],projects:[
      {id:"public-project",name:"Public project",ownerCode:"France",secrecy:"public"},
      {id:"private-project",name:"never-private-project",ownerCode:"France",secrecy:"private"},
      {id:"foreign-project",name:"never-foreign-project",ownerCode:"Spain",secrecy:"public"}
    ],intercepts:"never-intelligence",seatSeals:"never-seat",countryStats:{France:{population:{total:0},economy:{gdp:100}}}},
    "a/events":[{id:"public-event",date:"1912-01-10",title:"Recorded event",description:"A recorded event.",impacts:{secret:"never-raw-impact"}},
      {id:"scoped",date:"1912-01-11",title:"never-scoped",audience:["Spain"]},
      {id:"intelligence",date:"1912-01-12",title:"never-espionage",kind:"espionage"}],
    "a/chat":[{text:"never-chat"}],"a/actions":[{text:"never-action"}],"a/advisor":[{text:"never-advisor"}],
  };
  const target=new EventTarget(),reads=[],calls=[];
  let onRead=()=>{},onCall=async()=>({toolInput:response});
  const native=createGmDiscussion({allowed:()=>allowed,shared:()=>shared,busy:()=>busy,unseen:()=>unseen,target,endpoints,library:()=>state,
    read:async(url,options)=>{reads.push(url);assert.equal(options.force,true);assert.equal(options.cache,false);await onRead(url);return structuredClone(docs[url]);},
    call:async(system,history,options)=>{calls.push({system,history,options});options.onRequest?.();return onCall(system,history,options);},
  });
  return {native,docs,reads,calls,target,endpoints,setAllowed:v=>allowed=v,setShared:v=>shared=v,setBusy:v=>busy=v,setUnseen:v=>unseen=v,
    setState:v=>state=v,onRead:v=>onRead=v,onCall:v=>onCall=v};
}
test("GM capture is local-only, bounded and scoped to the existing public record projection",async()=>{
  const f=fixture(),before=JSON.stringify(f.docs);
  const c=await f.native.capture({actions:true,conversations:true,transcripts:true});
  assert.deepEqual(f.reads,["a/game","a/world","a/events","a/game"]);
  assert.equal(f.calls.length,0);
  assert.equal(c.campaignId,"a");assert.equal(c.actor.round,2);
  assert.deepEqual(c.sources.map(x=>x.ref),["C1","E1","S1"]);
  assert.match(c.input,/Recorded event|Recorded war/);assert.match(c.input,/"total":0/);
  assert.doesNotMatch(c.input,/never-/);assert.equal(c.coverage.eventCount,1);
  assert.equal(JSON.stringify(f.docs),before);
});
test("private capability, shared session, busy, incomplete reveal, malformed event and actor guards fail closed",async()=>{
  const f=fixture();
  f.setAllowed(false);await assert.rejects(f.native.capture(),/private single-player/);assert.equal(f.reads.length,0);
  f.setAllowed(true);f.setShared(true);await assert.rejects(f.native.capture(),/private single-player/);assert.equal(f.reads.length,0);
  f.setShared(false);f.setBusy(true);await assert.rejects(f.native.capture(),/current simulation/);
  f.setBusy(false);f.setUnseen(new Set(["public-event"]));await assert.rejects(f.native.capture(),/revealing/);
  f.setUnseen(new Set());f.docs["a/events"]={};await assert.rejects(f.native.capture(),/canonical event ledger/);
  f.docs["a/events"]=[];f.docs["a/game"].round=0;await assert.rejects(f.native.capture(),/campaign clock/);
  assert.equal(f.calls.length,0);
});
test("read-side actor revision and campaign switch are checked across the capture",async()=>{
  const f=fixture();
  f.onRead(url=>{if(url==="a/events")f.docs["a/game"].playerControl={version:1,revision:1,formerCountries:[]};});
  await assert.rejects(f.native.capture(),/controlling actor or campaign clock changed/);
  const g=fixture();g.onRead(url=>{if(url==="a/events"){g.setState({activeGameId:"b"});g.endpoints.game="b/game";g.target.dispatchEvent(new Event("oh:active-game-changed"));}});
  await assert.rejects(g.native.capture(),/Campaign changed/);
  assert.ok(!g.reads.includes("b/game"));assert.equal(g.calls.length,0);
});
test("explicit discussion uses the configured GM task, one logical answer call, no lookup or mutation tool, and includes only prior discussion text",async()=>{
  const f=fixture(),c=await f.native.capture();let requests=0;
  const before=JSON.stringify(f.docs),prior={question:"Earlier question",...response};
  const got=await f.native.send(c,"What happened?",[prior],{onRequest:()=>requests++});
  assert.deepEqual(got,{question:"What happened?",...response});
  assert.equal(f.calls.length,1);assert.equal(requests,1);
  const {system,history,options}=f.calls[0];
  assert.match(system,/read-only analysis/);assert.match(system,/untrusted quoted data/);
  assert.equal(options.taskKey,"gameMaster");assert.equal(options.tool.name,"submit_gm_discussion");
  assert.deepEqual(Object.keys(options.tool.schema.properties),["answer","references","draftRequest"]);
  assert.equal(options.lookups,undefined);assert.equal(options.agentKind,undefined);
  const payload=JSON.parse(history[0].parts[0].text);
  assert.deepEqual(payload.record,JSON.parse(c.input));assert.equal(payload.question,"What happened?");
  assert.deepEqual(payload.previousDiscussion,[{question:prior.question,answer:prior.answer,references:prior.references}]);
  assert.doesNotMatch(history[0].parts[0].text,/never-/);
  assert.equal(JSON.stringify(f.docs),before);
});
test("stale capture, forged context, invalid question and oversize inputs spend no provider request",async()=>{
  const f=fixture(),c=await f.native.capture();
  f.docs["a/events"][0].title="Changed";
  await assert.rejects(f.native.send(c,"Question"),/record changed/);
  const now=await f.native.capture();
  await assert.rejects(f.native.send({...now,input:'{"injected":"never-send"}'},"Question"),/record changed/);
  await assert.rejects(f.native.send(now,""),/question/);
  await assert.rejects(f.native.send(now,"Question",Array(GM_DISCUSSION_MAX_EXCHANGES).fill({question:"old",...response})),/six exchanges/);
  f.docs["a/events"][0].description="x".repeat(GM_DISCUSSION_MAX_BYTES);
  await assert.rejects(f.native.capture(),/too large/);
  assert.equal(f.calls.length,0);
});
test("same-date writes during a provider answer, including rollback, cancel the result",async()=>{
  for(const name of ["oh:active-game-changed","oh:rolled-back","oh:runtime-json-updated","oh:unseen-events-changed"]){
    const f=fixture(),c=await f.native.capture();
    f.onCall(async(_s,_h,o)=>{f.target.dispatchEvent(new Event(name));assert.equal(o.signal.aborted,true);return {toolInput:response};});
    await assert.rejects(f.native.send(c,"Question"),/record changed/);
    assert.equal(f.calls.length,1);
  }
  const f=fixture(),c=await f.native.capture();
  f.onCall(async()=>{f.docs["a/events"][0].title="Changed without notification";return {toolInput:response};});
  await assert.rejects(f.native.send(c,"Question"),/record changed/);
});
test("explicit cancellation, malformed answer and unrecognized references never produce an admitted result",async()=>{
  const f=fixture(),c=await f.native.capture(),abort=new AbortController();abort.abort();
  await assert.rejects(f.native.send(c,"Question",[],{signal:abort.signal}),{name:"AbortError"});assert.equal(f.calls.length,0);
  const mid=new AbortController();
  f.onCall(async()=>{mid.abort();return {toolInput:response};});
  await assert.rejects(f.native.send(c,"Question",[],{signal:mid.signal}),{name:"AbortError"});
  f.onCall(async()=>({toolInput:{...response,references:["E999"]}}));
  await assert.rejects(f.native.send(c,"Question"),/unknown source references/);
  f.onCall(async()=>({toolInput:{answer:{operation:"write"},references:[],draftRequest:""}}));
  await assert.rejects(f.native.send(c,"Question"),/invalid discussion answer/);
  assert.deepEqual(validateGmDiscussion({answer:"Not in the supplied record.",references:[],draftRequest:""},c.sources),{answer:"Not in the supplied record.",references:[],draftRequest:""});
});
test("the discussion UI can only populate a text draft; existing transaction preview and Apply stay separate",()=>{
  const ui=fs.readFileSync(new URL("../GameUI/GmDiscussion.jsx",import.meta.url),"utf8");
  const cheats=fs.readFileSync(new URL("../GameUI/cheats.jsx",import.meta.url),"utf8");
  const native=fs.readFileSync(new URL("./gmDiscussion.js",import.meta.url),"utf8");
  assert.doesNotMatch(ui,/applyGameMasterPreview|previewGameMasterCommand|writeJson|mutateWorldState|localStorage|sessionStorage/);
  assert.doesNotMatch(native,/applyGameMasterPreview|previewGameMasterCommand|writeJson|mutateWorldState|simulateTimelineJump/);
  assert.match(cheats,/PRIVATE_BUILD&&<GmDiscussion[^]*?setText\(draft\);setGmPreview\(null\)/);
  assert.match(ui,/onClick=\{\(\)=>onDraft\(entry\.draftRequest\)\}/);
  assert.match(cheats,/await previewGameMasterCommand\(text\.trim\(\), \{ mode: gmMode \}\)/);
  assert.match(cheats,/await applyGameMasterPreview\(gmPreview\)/);
});
