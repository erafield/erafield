/*! erafield - public dispatches, queue closure and authority. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { normalizeActions, normalizeEvents } from "../../runtime/gameState.js";
import { dedupeEventLog } from "../../runtime/eventDedup.js";
import { applyPoliticalRecords, decisionMandate, reportedDecisionMandate } from "../../runtime/politicalDecisionRecords.js";
import { readPoliticalArticle, readPoliticalNarrative } from "../../runtime/politicalNarrative.js";
import { projectEvents } from "../../multiplayer/host/projection.js";
import { settleOrders } from "./playerFocus.js";
import { bindPoliticalProof, finalizePoliticalReports, recordUnverifiedOrders } from "./politicalTurn.js";
import { politicalReaderCards, politicalCardDetails, isOrderReportOnly } from "./politicalReportStatus.js";
import { buildActionHistoryText } from "./promptContext.js";
import { planHistoryConsolidation } from "./historyConsolidation.js";

const key = "High Coast";
const oldDate = "1744-02-01", date = "1744-02-04";
const game = {country:key,gameDate:oldDate,round:4};
const action = {id:"pier",ownerCode:key,kind:"action",title:"Repair the quay",
  status:"planned",rawInput:"Fund the repairs and reopen the city pier.",overdue:true};
const decision = {id:"decision:"+JSON.stringify([key,action.id]),polityKey:key,
  eventId:"event-ai-r0004-17440201-002",actionId:action.id,date:oldDate,kind:"decision",
  status:"pending",reason:"unverified-mandate",result:{submittedEnactment:true}};
const world = {politicalActors:{byPolity:{[key]:{}}},politicalRecords:[decision]};
const options = {round:5,throughDate:"1744-02-05",game,world,closeReportedOrders:true};
const original = {title:"Harbour guilds debate the new pier",description:"The merchants presented their case.",
  quote:{text:"Our ships need a berth.",speaker:"The harbour master"}};
const mandate = {authority:"player-order",authorityRef:action.id};
const event = () => ({...structuredClone(original),date,id:"event-ai-r0005-17440204-001",kind:"economy",
  source:"ai",playerRelated:true,concerns:[key],impacts:{actionIds:[action.id]},
  agency:{schemaVersion:3,principalKind:"polity",principal:key,sovereignPolity:key,...mandate,
    sovereignActors:[{polity:key,...mandate}]}});
const reload = obj => JSON.parse(JSON.stringify(obj));

test("an individual follow-up closes an overdue decision without granting a policy or leaking its story",()=>{
  const entry=event();
  bindPoliticalProof([entry],[action],game,world);
  assert.deepEqual(readPoliticalArticle(entry),original);
  const closed=settleOrders([action],[entry],options);
  assert.equal(closed[0].resolution,"unverified");
  assert.equal(closed[0].status,"resolved");
  assert.equal(closed[0].overdue,undefined);
  recordUnverifiedOrders([entry],closed,5);
  const saved=normalizeEvents(reload([entry]));
  const [card]=politicalReaderCards(saved,{complete:true});
  assert.equal(politicalCardDetails(card).outcome,"not-enacted");
  assert.equal(card.title,original.title);
  assert.deepEqual(card.quote,original.quote);
  const result=applyPoliticalRecords(world,saved);
  assert.equal(result.politicalRecords.length,1);
  const [record]=result.politicalRecords;
  assert.equal(record.status,"pending");
  assert.equal(record.eventId,entry.id);
  assert.equal(record.result.orderOutcome,"unverified");
  assert.equal(world.politicalRecords[0].result.orderOutcome,undefined);
  const actions=normalizeActions(reload(closed));
  assert.equal(actions[0].resolution,"unverified");
  assert.doesNotMatch(buildActionHistoryText(actions,{includeResolved:true}),/quay|city pier/);
  const earlier=Array.from({length:240},(_,i)=>({id:"e-"+i,date,title:"A public meeting",description:"Agenda"}));
  const other={...action,id:"road",status:"resolved",title:"Repair road"};
  const consolidation=planHistoryConsolidation({events:earlier,actions:[...actions,other],world:{},game},{force:true});
  assert.deepEqual(consolidation.actionsToConsolidate.map(a=>a.id),["road"]);
  assert.doesNotMatch(JSON.stringify(projectEvents(saved,"Other")),/Harbour guilds|our ships/i);
});

test("secondary, foreign, unfinished, unbound and old references cannot close a queue",()=>{
  for (const patch of [
    ({e})=>{e.impacts.actionIds.push("other");},
    ({e})=>{e.impacts.unitOps=[{}];},
    ({e})=>{e.impacts.projectOps=[{}];},
    ({e})=>{e.agency.authorityRef="unknown";},
    ({e})=>{e.private=true;},
    ({e})=>{e.stale=true;},
    ({e})=>{e.concerns=["Elsewhere"];},
    ({a})=>{a.overdue=false;},
    ({r})=>{r.result={};},
    ({r})=>{r.result.orderOutcome="unverified";},
    ({r})=>{r.eventId="event-ai-r0005-17440201-001";},
  ]) {
    const e=event(),a=structuredClone(action),r=structuredClone(decision);
    patch({e,a,r});
    const before={...world,politicalRecords:[r]};
    bindPoliticalProof([e],[a],game,before);
    assert.equal(e.politicalOutcomes,undefined);
    assert.equal(settleOrders([a],[e],{...options,world:before})[0].status,"planned",String(patch));
  }
});

test("a confirmed policy stays confirmed when the next article covers its implementation",()=>{
  const existing={...decision,status:"confirmed",reason:"",result:{actionId:action.id,decisionType:"programme",
    name:"Repair the quay",scope:"national",disposition:"enacted"}};
  const before={...world,politicalRecords:[existing]};
  const e=event();
  bindPoliticalProof([e],[action],game,before);
  assert.equal(e.politicalOutcomes,undefined);
  const [answered]=settleOrders([action],[e],{...options,world:before});
  assert.equal(answered.status,"resolved");
  assert.equal(answered.resolution,undefined);
  assert.equal(applyPoliticalRecords(before,[e]),before);
  assert.equal(before.politicalRecords[0].status,"confirmed");
});

test("stripping a stale order citation preserves its public account, never the mandate",()=>{
  const e=event();
  e.impacts.actionIds=[];
  delete e.agency;
  e.politicalOutcomes=[{...decision,eventId:e.id,date}];
  e.politicalOutcomeIncomplete=true;
  const candidate={events:[e],summary:original.title};
  finalizePoliticalReports(candidate,[]);
  const [saved]=normalizeEvents(reload([e]));
  assert.deepEqual(readPoliticalArticle(saved),original);
  assert.equal(readPoliticalNarrative(saved),null);
  assert.equal(saved.quote,undefined);
  assert.notEqual(saved.title,original.title);
  assert.doesNotMatch(candidate.summary,/Harbour guilds/);
  assert.equal(settleOrders([action],[saved],options)[0].status,"planned");
  assert.equal(applyPoliticalRecords(world,[saved]),world);
  assert.equal(readPoliticalArticle({...saved,visibleTo:["Other"]}),null);
  assert.equal(readPoliticalArticle({...saved,stale:true}),null);
  assert.equal(readPoliticalArticle({...saved,politicalNarrative:{...saved.politicalNarrative,quote:{...original.quote,private:true}}}).quote,undefined);
});

test("different public stories under the same fallback survive, exact duplicates do not",()=>{
  function make(id,title){
    const row={...original,title,id,date,source:"ai",kind:"world",politicalOutcomeIncomplete:true,
      concerns:[key],impacts:{}};
    finalizePoliticalReports({events:[row]},[]);
    return row;
  }
  const stories=[make("a","Traders appeal"),make("b","The guilds respond"),make("c","Traders appeal")];
  assert.equal(stories[0].title,stories[1].title);
  assert.deepEqual(politicalReaderCards(dedupeEventLog(normalizeEvents(reload(stories)))).map(e=>e.title),
    ["Traders appeal","The guilds respond"]);
});

test("a composition may accompany an answer but is never evidence for enactment",()=>{
  const e=event();
  e.kind="player";
  const shares={agrarian:5500,industrial:4500};
  e.impacts.polityChanges=[{code:key,operation:"update",stats:{customStats:{employment:{kind:"composition",shares}}}}];
  assert.equal(reportedDecisionMandate(e,key,action.id),true);
  assert.equal(decisionMandate(e,key,action.id),false);
  shares.industrial=6500;
  assert.equal(reportedDecisionMandate(e,key,action.id),false);
});

test("bare order references display as reports and never supply a policy badge",()=>{
  const entry={...event(),kind:"player"};
  for (const ids of [[action.id],[action.id,"other"]]) {
    const report={...entry,impacts:{actionIds:ids}};
    const before=JSON.stringify(report);
    assert.ok(isOrderReportOnly(report));
    assert.equal(JSON.stringify(report),before);
    for(const patch of [{private:true},{stale:true},{agency:null},{politicalOutcomeIncomplete:true},
      {politicalOutcomes:[decision]},{playerRelated:false},{scriptedBeat:"known"},
      {impacts:{actionIds:ids,polityChanges:[{}]}},{impacts:{actionIds:["different"]}}])
      assert.equal(isOrderReportOnly({...report,...patch}),false);
  }
});
