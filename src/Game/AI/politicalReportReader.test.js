/*! erafield - public news and private order topics in the timeline. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { eventMatchesSearch } from "../GameUI/eventsWorkspace.js";
import { politicalReaderCards, politicalCardDetails, politicalCardSource } from "./politicalReportStatus.js";

const date = "1788-06-02", id = "event-ai-r0002-17880602-001";
const notice = () => ({
  id,date,kind:"player",playerRelated:true,source:"ai",concerns:["East"],
  title:"Political report from East",description:"Unconfirmed",digest:"Unconfirmed",
  politicalOutcomeIncomplete:true,impacts:{actionIds:["project"]},
});
const story = () => ({...notice(),politicalNarrative:{
  date,title:"Delegates arrive at the harbour",description:"Their agenda includes grain tariffs.",
}});
const viewer = () => ({round:2,viewer:"East",plannedActions:[
  {id:"project",kind:"action",title:"Consult the guilds",text:"Confidential notes",status:"planned"},
]});

test("timeline and archive search the attributed account without changing canonical evidence",()=>{
  const entry = story();
  const ledger = Object.freeze([Object.freeze(entry),{id:"not-yet-revealed",title:"Later"}]);
  const before = JSON.stringify(ledger);
  for (const options of [{},viewer(),{complete:true}]) {
    const [card,later] = politicalReaderCards(ledger,options);
    assert.equal(card.title,entry.politicalNarrative.title);
    assert.equal(card.description,entry.politicalNarrative.description);
    assert.equal(politicalCardDetails(card).order,false);
    assert.equal(politicalCardDetails(card).event,entry);
    assert.equal(eventMatchesSearch(card,"grain tariffs"),true);
    assert.equal(eventMatchesSearch(entry,"grain tariffs"),false);
    assert.equal(card.id,entry.id);
    assert.equal(later,ledger[1]);
  }
  assert.equal(JSON.stringify(ledger),before);
});

test("a retained public account preserves independent political evidence",()=>{
  const entry = story();
  entry.politicalOutcomes = [{id:"p",eventId:id,polityKey:"East",kind:"legacy",status:"pending",date,
    reason:"strategy",result:{op:"set-strategy"}}];
  entry.impacts.politicalPressureSignals = [{polityKey:"East",issue:"reform",
    direction:"positive",intensity:"major",contentious:true}];
  const [card] = politicalReaderCards([entry]);
  assert.equal(card.title,entry.politicalNarrative.title);
  assert.match(politicalCardDetails(card).context.description,/pressure/i);
  assert.equal(politicalCardSource(card),entry);
  assert.equal(politicalCardDetails(card).event,entry);
  const old = {...entry,quote:"Discard this claim"};
  delete old.politicalNarrative;
  const [recovered] = politicalReaderCards([old]);
  assert.equal(politicalCardSource(recovered),old);
  assert.equal(politicalCardDetails(recovered),undefined);
  assert.match(recovered.description,/pressure/i);
  assert.equal(recovered.quote,undefined);
  assert.equal(entry.title,"Political report from East");
});

test("specific diplomatic context survives and a reused identity never borrows a report",()=>{
  const entry = {...story(),title:"East and West open diplomatic relations",
    description:"Representatives were exchanged."};
  const [card] = politicalReaderCards([entry]);
  assert.equal(politicalCardDetails(card).context.title,entry.title);
  assert.equal(politicalCardDetails(card).context.description,entry.description);
  const ambiguous = politicalReaderCards([entry,notice()],viewer());
  assert.equal(ambiguous.some(politicalCardDetails),false);
  assert.ok(ambiguous.every(row=>!eventMatchesSearch(row,"grain tariffs")));
});

test("the archive cannot reveal hidden or stale articles through a search",()=>{
  for (const patch of [{secret:true},{visibleTo:["South"]},{audience:["South"]},
    {private:true},{draft:true},{stale:true},{status:"proposed"},{classified:true},{visibility:"private"},{accepted:false},
    {politicalScriptId:"script"},{source:"native"},{date:"1788-06-03"},
    {politicalNarrative:{...story().politicalNarrative,private:true}},
    {impacts:{reports:[{}]}},{impacts:{spyOps:[{}]}},{orderClaimEvidence:{}}]) {
    const [card] = politicalReaderCards([{...story(),...patch}],viewer());
    assert.equal(politicalCardDetails(card),undefined);
    assert.equal(eventMatchesSearch(card,"tariffs"),false);
  }
});

test("an older player turn can show its own order topic without inventing success or exposing notes",()=>{
  const record=notice();
  const [card]=politicalReaderCards([record],viewer());
  assert.equal(politicalCardDetails(card).event,record);
  assert.equal(politicalCardDetails(card).order,true);
  assert.equal(card.title,"Consult the guilds");
  assert.match(card.description,/unconfirmed/);
  assert.doesNotMatch(JSON.stringify(card),/Confidential notes/);
  assert.equal(record.title,"Political report from East");
});

test("never borrow another order, a private topic, or text from a different turn",()=>{
  const own=viewer().plannedActions[0];
  for (const options of [{},{...viewer(),viewer:"West"},{...viewer(),round:1},
    {...viewer(),plannedActions:[own,own]}, ...[
      {ownerCode:"West"},{private:true},{status:"resolved"},{id:"another"},{kind:"chat"},
      {visibleTo:["Elsewhere"]},{title:""},{title:own.text},{ownerCode:0},
      {text:"x".repeat(90),title:"x".repeat(61)+"..."},
    ].map(patch=>({...viewer(),plannedActions:[{...own,...patch}]}))]) {
    const [card]=politicalReaderCards([notice()],options);
    assert.equal(politicalCardDetails(card),undefined);
  }
  for(const patch of [{kind:"world"},{source:"fallback"},{playerRelated:false},{date:"1788-06-03"},
    {concerns:["East","West"]},{title:"Treaty talks resume"},{trigger:"scenario"},{stale:true},{status:"draft"},{impacts:{actionIds:["project","other"]}},
    {impacts:{actionIds:["project"],visibleTo:["West"]}},{orderClaimEvidence:{}},{politicalScriptId:"script"}]) {
    const [card]=politicalReaderCards([{...notice(),...patch}],viewer());
    assert.equal(politicalCardDetails(card),undefined);
  }
});

test("stale, restricted and duplicate historical entries cannot acquire a headline or order topic",()=>{
  const entry={...notice(),politicalOutcomes:[{
    id:"pending",eventId:id,polityKey:"East",kind:"legacy",status:"pending",date,
    reason:"strategy",result:{op:"set-strategy"},
  }]};
  entry.impacts.politicalPressureSignals=[{
    polityKey:"East",issue:"reform",direction:"positive",intensity:"major",contentious:true,
  }];
  const [normal]=politicalReaderCards([entry],viewer());
  assert.match(normal.description,/pressure/i);
  assert.equal(politicalCardSource(normal),entry);
  for(const rows of [[entry,notice()],...[{stale:true},{visibleTo:["Other"]},{status:"draft"},{private:true},
    {audience:["Other"]},{accepted:false},
    {politicalOutcomes:[{...entry.politicalOutcomes[0],visibleTo:["Other"]}]},
    {politicalOutcomes:[{...entry.politicalOutcomes[0],result:{op:"set-strategy",stale:true}}]},
  ].map(patch=>[{...entry,...patch}])]){
    const cards=politicalReaderCards(rows,viewer());
    assert.equal(cards[0],rows[0]);
    assert.ok(cards.every(card=>!politicalCardDetails(card)&&!eventMatchesSearch(card,"guilds")));
  }
});

function answeredEvent(reason="unverified-order") {
  return {...story(),politicalOutcomes:[{
    id:'decision:["East","project"]',eventId:id,date,kind:"decision",actionId:"project",
    polityKey:"East",status:"pending",reason,result:{orderOutcome:"unverified"},
  }]};
}

test("a reported response can close an order without enacting the measure or certifying contact",()=>{
  for (const [reason,status] of [["unverified-order","not-enacted"],["contact-unverified","contact-unverified"]]) {
    const event=answeredEvent(reason);
    const before=JSON.stringify(event);
    const [card]=politicalReaderCards([event],viewer());
    assert.equal(politicalCardDetails(card).outcome,status);
    assert.equal(politicalCardSource(card),event);
    assert.equal(card.title,event.politicalNarrative.title);
    assert.equal(card.description,event.politicalNarrative.description);
    assert.equal(JSON.stringify(event),before);
    const old={...event};
    delete old.politicalNarrative;
    const [withoutBody]=politicalReaderCards([old],viewer());
    assert.equal(politicalCardDetails(withoutBody).outcome,status);
    assert.match(withoutBody.description,reason==="contact-unverified"?/contact/i:/measure/i);
    assert.doesNotMatch(withoutBody.description,reason==="contact-unverified"?/enact/i:/contact/i);
    assert.doesNotMatch(JSON.stringify(withoutBody),/Confidential notes/);
  }
});

test("incomplete reports alone never imply an order was closed",()=>{
  const entry=answeredEvent(), [decision]=entry.politicalOutcomes;
  for(const event of [
    {...entry,impacts:{actionIds:["elsewhere"]}},
    {...entry,politicalOutcomes:[decision,decision]},
    ...[{id:"unrelated"},{eventId:"wrong"},{date:"1788-06-03"},{actionId:"elsewhere"},
      {status:"confirmed"},{private:true},{result:{}},{result:{orderOutcome:"resolved"}}]
      .map(patch=>({...entry,politicalOutcomes:[{...decision,...patch}]})),
  ]) {
    const [card]=politicalReaderCards([event],viewer());
    assert.equal(Boolean(politicalCardDetails(card)?.outcome),false);
  }
});

test("a fresh certificate only folds an empty ballot warning, never an original dispatch",()=>{
  const issue={id:"warn",eventId:id,polityKey:"East",status:"pending",kind:"legacy",date,
    reason:"The election report has no corresponding certified outcome.",result:{op:"election"}};
  const empty={id,date,source:"ai",kind:"world",concerns:["East"],politicalOutcomeIncomplete:true,
    politicalOutcomes:[issue],impacts:{}};
  const receiptId="event-ai-r0002-17880602-002";
  const receipt={id:receiptId,date,source:"ai",kind:"politics",concerns:["East"],impacts:{},
    politicalOutcomes:[{id:"vote",eventId:receiptId,date,polityKey:"East",status:"confirmed",kind:"election",
      result:{id:"ballot",kind:"legislative",scope:"national",outcome:"held",simulated:true}}]};
  assert.equal(politicalReaderCards([empty,receipt],{complete:true}).length,1);
  const event={...empty,politicalNarrative:story().politicalNarrative};
  for (const complete of [false,true]) {
    const cards=politicalReaderCards([event,receipt],{complete});
    assert.equal(cards.length,2);
    assert.equal(cards[0].title,event.politicalNarrative.title);
    assert.equal(cards[0].description,event.politicalNarrative.description);
    assert.equal(politicalCardDetails(cards[0]).order,false);
    assert.equal(politicalCardSource(cards[0]),event);
    assert.equal(cards[1],receipt);
  }
});

test("a mixed appointment or disputed public citation can retain its original account without adopting it",()=>{
  const election={id:"result",eventId:id,date,kind:"election",polityKey:"East",status:"confirmed",result:{outcome:"held"}};
  const office={id:"office",eventId:id,date,kind:"leadership",polityKey:"East",status:"pending",result:{}};
  const claim={polityKey:"East",actionIds:["project"]};
  for(const extra of [{politicalOutcomes:[election,office]},{orderClaimEvidence:claim}]){
    const event={...story(),...extra};
    const [card]=politicalReaderCards([event],{complete:true});
    assert.equal(card.title,event.politicalNarrative.title);
    assert.equal(card.description,event.politicalNarrative.description);
    assert.equal(politicalCardDetails(card).order,false);
    assert.equal(Boolean(politicalCardDetails(card).outcome),false);
    assert.equal(politicalCardSource(card),event);
    assert.equal(event.politicalOutcomeIncomplete,true);
    assert.equal(event.title,"Political report from East");
  }
  for(const claimPatch of [{secret:true},{actionIds:["another"]}]){
    const event={...story(),orderClaimEvidence:{...claim,...claimPatch}};
    assert.equal(politicalReaderCards([event])[0],event);
  }
});
