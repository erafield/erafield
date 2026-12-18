import test from "node:test";
import assert from "node:assert/strict";
import {describeHistoryConsolidation,seedHistoryDocumentText} from "../AI/historyConsolidation.js";
import {historySections,historyEditBasis,prepareHistoryEdit,prepareReminderChange,prepareSceneOffer,prepareEventEditorChange} from "./worldwrightHistory.js";
import {normalizeEventEntry} from "../../runtime/gameState.js";
const game={country:"France",gameDate:"1912-01-01",round:1};
const event=normalizeEventEntry({id:"event-manual-test",createdAt:"2026-01-01T00:00:00.000Z",date:"1912-01-01",title:"A meeting",description:"A meeting happened.",source:"manual"});
test("history save and reset preserve coverage, facts and timeline; stale draft refuses",()=>{
 const world={historyDocument:{text:"Old",revision:2,throughDate:"1911-01-01",throughRound:1},consolidatedHistory:[],canonFacts:[{text:"Fact"}],simulationHistory:[{round:1,eventIds:["e"]}]};
 const basis=historyEditBasis(world),saved=prepareHistoryEdit(world,basis,"New",game);
 assert.equal(saved.historyDocument.text,"New");assert.equal(saved.historyDocument.revision,3);assert.equal(saved.historyDocument.throughDate,"1911-01-01");assert.deepEqual(saved.canonFacts,world.canonFacts);assert.deepEqual(saved.simulationHistory,world.simulationHistory);
 assert.throws(()=>prepareHistoryEdit(saved,basis,"Again",game),/changed/);
 const reset=prepareHistoryEdit(saved,historyEditBasis(saved),"",game,{reset:true});assert.equal(reset.historyDocument,null);assert.deepEqual(reset.canonFacts,world.canonFacts);assert.deepEqual(reset.simulationHistory,world.simulationHistory);
});
test("reminders validate limits and reject stale edits",()=>{
 const w=prepareReminderChange({}, {kind:"issue",text:"A standing fact"},game);
 const shown=w.simulationReminders[0];
 const next=prepareReminderChange(w,{kind:"edit",shown,text:"Changed"},game);
 assert.throws(()=>prepareReminderChange(next,{kind:"withdraw",shown},game),/changed/);
 assert.throws(()=>prepareReminderChange(w,{kind:"issue",text:"x".repeat(601)},game),/limit/);
 assert.equal(prepareReminderChange(w,{kind:"withdraw",shown},game).simulationReminders.length,0);
});
test("scene offers require exact unique revealed history and never create a scene",()=>{
 const world={};
 const next=prepareSceneOffer(world,[event],game,{shown:event,unseen:new Set()});assert.deepEqual(next.interactiveOffer,{eventId:event.id,round:1});assert.equal(next.activeInteractive,undefined);
 assert.throws(()=>prepareSceneOffer(world,[event,event],game,{shown:event}),/ambiguous/);
 assert.throws(()=>prepareSceneOffer(world,[event],game,{shown:event,unseen:new Set(["other"])}),/revealing/);
 assert.throws(()=>prepareSceneOffer({activeInteractive:{origin:"player"}},[event],game,{shown:event}),/in progress/);
 assert.throws(()=>prepareSceneOffer(next,[event],game,{shown:event}),/changed/);
});
test("exact event add, edit, retry and delete keep one canonical generation patch",()=>{
 const world={simulationHistory:[],pendingEventOutreach:[],markers:[{id:"untouched"}]};
 const input={world,events:[],game};
 const added=prepareEventEditorChange(input,{add:{...event,npcReaction:{enabled:true}},summary:"Added"},{now:0,outreachId:"job"});
 assert.equal(added.events.length,1);assert.equal(added.world.pendingEventOutreach.length,1);assert.equal(Date.parse(added.world.pendingEventOutreach[0].deliverAfter),12000);assert.equal(added.world.simulationHistory[0].eventIds[0],event.id);
 const shown=added.events[0],edited=prepareEventEditorChange({...added,game},{shown,update:e=>({...e,title:"Corrected"})},{now:5000,outreachId:"new"});
 assert.equal(edited.events[0].title,"Corrected");assert.deepEqual(edited.world.pendingEventOutreach,added.world.pendingEventOutreach);assert.deepEqual(edited.world.markers,world.markers);
 assert.throws(()=>prepareEventEditorChange({...edited,game},{shown,remove:true}),/changed/);
 const retry=prepareEventEditorChange({...edited,game},{shown:edited.events[0],restart:true,update:e=>({...e,npcReaction:{enabled:true}})},{now:15000,outreachId:"new"});assert.equal(Date.parse(retry.world.pendingEventOutreach[0].deliverAfter),27000);
 const deleted=prepareEventEditorChange({...retry,game},{shown:retry.events[0],remove:true});assert.equal(deleted.events.length,0);assert.equal(deleted.world.pendingEventOutreach.length,0);assert.equal(deleted.world.simulationHistory.length,0);assert.deepEqual(deleted.world.markers,world.markers);
});
test("event edits fail closed on duplicate IDs and changes to effects",()=>{
 assert.throws(()=>prepareEventEditorChange({world:{},events:[event,{...event,title:"Duplicate"}],game},{shown:event,remove:true}),/ambiguous/);
 assert.throws(()=>prepareEventEditorChange({world:{},events:[event],game},{shown:event,update:e=>({...e,impacts:{regionTransfers:[{regionId:"x",toCode:"France"}]}})}),/applied state impacts/);
});

test("campaign memory edits only the chosen year, era or note and retains its coverage",()=>{
  const doc={years:[{year:1911,text:"One"},{year:1912,text:"Two"}],eras:[{from:1900,to:1910,text:"Earlier"}],text:"A note",revision:4,throughEventId:"e",throughDate:"1912-01-01",throughRound:7};
  const world={historyDocument:doc,canonFacts:[],consolidatedHistory:[]};
  const basis=historyEditBasis(world);
  assert.deepEqual(historySections(doc).map(x=>x.key),["era-0","year-0","year-1","note"]);
  for(const section of ["era-0","year-1","note"]){
    const changed=prepareHistoryEdit(world,basis,"Edited section",game,{section});
    const next=changed.historyDocument;
    assert.equal(next.revision,5);
    assert.equal(next.source,"manual");
    assert.equal(next.throughEventId,"e");
    assert.equal(next.throughRound,7);
    assert.equal(next.throughDate,doc.throughDate);
    assert.deepEqual(historySections(next),historySections(doc).map(x=>x.key===section?{...x,text:"Edited section"}:x));
    assert.match(seedHistoryDocumentText(changed),/Edited section/);
    assert.deepEqual(changed.canonFacts,world.canonFacts);
    assert.deepEqual(changed.consolidatedHistory,world.consolidatedHistory);
    assert.throws(()=>prepareHistoryEdit(changed,basis,"Later",game,{section}),/changed/);
  }
  for(const section of ["year-44","__proto__",""])assert.throws(()=>prepareHistoryEdit(world,basis,"x",game,{section}),/existing/);
  for(const text of [" ","Two"])assert.throws(()=>prepareHistoryEdit(world,basis,text,game,{section:"year-1"}),/new text/);
  assert.throws(()=>prepareHistoryEdit(world,basis,"x",game),/flattening/);
  assert.equal(prepareHistoryEdit(world,basis,"Merged",game,{flatten:true}).historyDocument.years,undefined);
  assert.equal(historyEditBasis(world),basis);
});

test("campaign memory forecasts the incoming round, retaining recent events and capping the batch",()=>{
  const forecast=(round,count)=>describeHistoryConsolidation({world:{},game:{...game,round},events:Array.from({length:count},(_,i)=>({...event,id:"e"+i,title:"Event "+i}))},{round:round+1});
  assert.equal(forecast(4,24).dueNow,false);
  assert.equal(forecast(4,25).scheduledEvents,1);
  assert.equal(forecast(5,48).dueNow,false);
  assert.equal(forecast(5,49).scheduledEvents,25);
  assert.equal(forecast(2,74).scheduledEvents,50);
  assert.equal(forecast(2,100).scheduledEvents,60);
});
