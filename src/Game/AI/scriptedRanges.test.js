import { test } from "node:test";
import assert from "node:assert/strict";
import { initializeScriptedDates, normalizeScriptedEvents } from "../../../server/gameFeatures.js";
import { scriptedBeatsInSpan } from "./worldDirection.js";

const event = {id:"x",date:"2024-02-28",endDate:"2024-03-01",text:"A vote"};
const fixed = {id:"y",date:"2024-02-29",text:"Another vote"};
function seed(roll, e=event) {
  return initializeScriptedDates({scriptedEventDates:["stale"]},{worldDirection:{scriptedEvents:[e,fixed]}},{},()=>roll);
}
test("ranged beats pick one inclusive day, including leap day and the BC boundary",()=>{
  assert.equal(seed(0).scriptedEventDates[0].scheduledDate,event.date);
  assert.equal(seed(.5).scriptedEventDates[0].scheduledDate,fixed.date);
  assert.equal(seed(.9999).scriptedEventDates[0].scheduledDate,event.endDate);
  assert.equal(seed(.8,{...event,date:"-0001-12-31",endDate:"0001-01-01"}).scriptedEventDates[0].scheduledDate,"0001-01-01");
  for (const endDate of ["2024-02-27","2024-02-30",""]) assert.deepEqual(normalizeScriptedEvents([{...event,endDate}]),[]);
});
test("save, copy and retry keep the same day and leave fixed beats alone",()=>{
  const game=JSON.parse(JSON.stringify(seed(.99)));
  assert.equal(game.scriptedEventDates.length,1);
  const beats=normalizeScriptedEvents([event,fixed]);
  const span=(originDate,targetDate)=>scriptedBeatsInSpan(beats,{originDate,targetDate,schedule:structuredClone(game.scriptedEventDates)});
  assert.deepEqual(span("2024-02-27",fixed.date).map(b=>b.id),["y"]);
  for(let i=0;i<2;i++) assert.deepEqual(span(fixed.date,event.endDate).map(b=>b.date),[event.endDate]);
  assert.deepEqual(span(event.endDate,"2024-03-02"),[]);
  assert.equal(beats[0].date,event.date);
});

test("editing another game feature or just the wording does not reroll a window",()=>{
  const existing=seed(.8).scriptedEventDates;
  const edited=initializeScriptedDates({}, {},{worldDirection:{scriptedEvents:[{...event,text:"Revised vote"}]}},
    ()=>assert.fail("Unexpected reroll"),existing);
  assert.deepEqual(edited.scriptedEventDates,existing);
});
