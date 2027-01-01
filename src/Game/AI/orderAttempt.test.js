/*! erafield - nonbinding orders and retained consequences. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import {normalizeActions, normalizeEvents} from "../../runtime/gameState.js";
import {resolveGovernmentDecision} from "../../runtime/politicalDecisionRecords.js";
import {retainPoliticalNarrative} from "../../runtime/politicalNarrative.js";
import {settleActorActions} from "../../runtime/playerControlActions.js";
import {repeatedOrder,settleOrders} from "./playerFocus.js";
import {verifyPoliticalProof} from "./politicalTurn.js";

const country = "Lake Confederation";
const game = {country, gameDate:"1657-09-01", round:4};
const world = {politicalActors:{byPolity:{[country]:{}, Coast:{}}}};
const context = {round:5, game, world, throughDate:"1657-10-01"};
function fixture() {
  const action = {
    id:"a", kind:"action", status:"planned", overdue:true, title:"Seek support",
    rawInput:"Open talks with the guilds and the council for a written accord on tariffs, in exchange for harbour repairs.",
  };
  const mandate = {authority:"player-order", authorityRef:action.id};
  const event = {
    id:"event-ai-r0005-16570903-001", source:"ai", kind:"player", playerRelated:true, date:"1657-09-03",
    title:"Guilds decline an invitation", description:"The council approached the guilds. The guilds refused to meet.",
    concerns:[country], agency:{schemaVersion:3, principalKind:"polity", principal:country,
      sovereignPolity:country, ...mandate, sovereignActors:[{polity:country, ...mandate}]},
    impacts:{actionIds:[action.id], politicalPressureSignals:[
      {polityKey:country, issue:"reform", direction:"negative", intensity:"moderate", contentious:true},
    ]},
    politicalOutcomeIncomplete:true,
  };
  retainPoliticalNarrative(event);
  event.title = "Political report";
  event.description = "No policy was adopted.";
  return {event, action};
}
const settle = ({action,event}, opts = context) => settleOrders([action], [event], opts)[0];
const close = {...context,closeReportedOrders:true};

function reported(reason = "unverified-order") {
  const {action,event} = fixture();
  if (reason !== "contact-unverified") {
    action.title = "Harbour repair programme";
    action.text = action.rawInput = "Fund harbour repairs.";
    event.politicalNarrative.title = "Council announces a harbour programme";
    event.politicalNarrative.description = "The ministry announced that repairs were funded.";
  }
  event.politicalOutcomes = [{
    id:"decision:"+JSON.stringify([country,action.id]), kind:"decision", actionId:action.id,
    polityKey:country, eventId:event.id, date:event.date, status:"pending", reason,
    result:reason === "invalid-decision" ? {submittedEnactment:true} : {},
  }];
  return {action,event};
}

test("the player can keep a reported but unverifiable outcome without automatic resubmission", () => {
  for (const reason of ["unverified-order","invalid-decision","contact-unverified"]) {
    const {action,event} = reported(reason);
    const unaddressed = {...action,id:"other",title:"A different order"};
    const orders = [action,unaddressed];
    const before = structuredClone({event,orders,world});
    assert.deepEqual(settleOrders(orders,[event],context),orders, "holding a failed turn still allows retry");
    const result = settleActorActions(orders,[event],game,world,close);
    assert.deepEqual(result.map(row=>row.status),["resolved","planned"]);
    assert.equal(result[0].resolution,"unverified");
    assert.equal(result[0].overdue,undefined);
    assert.equal(result[0].resolvedRound,5);
    assert.equal(result[1].overdue,true);
    assert.deepEqual({event,orders,world},before);
    const saved = normalizeActions(JSON.parse(JSON.stringify(result)));
    assert.equal(saved[0].resolution,"unverified");
    assert.equal(repeatedOrder(saved,action.title,{round:5}),null,"a deliberate new attempt is allowed");
    assert.deepEqual(settleOrders(saved,[],{...close,round:6}),saved);
  }
});

test("an unaddressed, stale, cross-owner or unfinished measure is never closed by an article", () => {
  for (const patch of [
    ({event:e})=>{delete e.politicalNarrative;},
    ({event:e})=>{e.private=true;},
    ({event:e})=>{e.stale=true;},
    ({event:e})=>{e.visibleTo=["Coast"];},
    ({event:e})=>{e.impacts.actionIds=[];},
    ({event:e})=>{e.impacts.actionIds.push("second");},
    ({event:e})=>{e.agency.authorityRef="other";},
    ({event:e})=>{e.agency.sovereignActors=[];},
    ({event:e})=>{e.agency.sovereignActors[0].polity="Coast";},
    ({event:e})=>{e.impacts.projectOps=[{op:"create"}];},
    ({event:e})=>{e.impacts.unitOps=[{op:"deploy"}];},
    ({event:e})=>{e.politicalOutcomes[0].reason="in-progress";},
    ({event:e})=>{e.politicalOutcomes[0].reason="invalid-decision";},
    ({event:e})=>{e.politicalOutcomes[0].status="partial";},
    ({event:e})=>{e.politicalOutcomes[0].actionId="other";},
    ({event:e})=>{e.politicalOutcomes[0].eventId="old";},
    ({event:e})=>{e.politicalOutcomes[0].polityKey="Coast";},
    ({event:e})=>{e.politicalOutcomes[0].reason="contact-unverified";},
    ({event:e})=>{e.politicalOutcomes=[];},
    ({action:a})=>{a.ownerCode="Coast";},
    ({action:a})=>{a.rawInput="Fund harbour repairs. Issue a second directive.";},
  ]) {
    const input=reported();
    patch(input);
    assert.deepEqual(settle(input,close),input.action,String(patch));
  }
  const {action,event}=reported();
  const other={...event,id:"event-ai-r0005-16570904-002",date:"1657-09-04"};
  for (const events of [[event,event],[event,other],[other,event]]) {
    assert.deepEqual(settleOrders([action],events,close),[action]);
  }
  assert.deepEqual(settleOrders([action,action],[event],close),[action,action]);
  for (const options of [{round:6},{throughDate:"1657-09-02"},{world:{}},
    {world:{...world,polityOverrides:{[country]:{status:"dissolved"}}}},
    {world:{...world,politicalRecords:[{kind:"decision",actionId:action.id,status:"partial"}]}},
    {world:{...world,politicalRecords:[{...event.politicalOutcomes[0],reason:"in-progress"}]}}]) {
    assert.deepEqual(settleOrders([action],[event],{...close,...options}),[action]);
  }
});

test("keeping a report closes only the controlled country's matching action after normalization", () => {
  const {action,event} = reported();
  const [stored] = normalizeEvents(JSON.parse(JSON.stringify([event])));
  const active = {...game,playerControl:{revision:1}};
  const own = {...action,ownerCode:country};
  const other = {...action,id:"external",ownerCode:"Coast"};
  const answered = settleActorActions([own,other],[stored],active,world,{...close,game:active});
  assert.equal(answered[0].resolution,"unverified");
  assert.deepEqual(answered[1],other);
  assert.deepEqual(stored.politicalOutcomes,event.politicalOutcomes);
  const control = reported("contact-unverified");
  control.action.rawInput = "Open talks with the guilds and approve their terms.";
  assert.deepEqual(settle(control,close),control.action);
});

test("a retained public reaction can settle a single approach even if the initiative fails", () => {
  const {action,event} = fixture();
  const events = normalizeEvents(JSON.parse(JSON.stringify([event])));
  const before = structuredClone({world,events});
  const actions = normalizeActions([action]);
  const next = settleActorActions(actions, events, game, world, context);
  assert.equal(next[0].status, "resolved");
  assert.equal(next[0].resolvedRound, 5);
  assert.equal(next[0].overdue, undefined);
  assert.equal(actions[0].status, "planned");
  assert.deepEqual({world,events}, before);
  assert.deepEqual(settleOrders(normalizeActions(next), [], {...context, round:6}), next);
  assert.equal(events[0].politicalOutcomeIncomplete, true);
});

test("initiative credit requires exact authority, a live polity, and independently admitted consequences", () => {
  for (const change of [
    ({event:e}) => {delete e.politicalNarrative;},
    ({event:e}) => {e.impacts.actionIds = [];},
    ({event:e}) => {e.impacts.actionIds = [" a "];},
    ({event:e}) => {e.impacts.actionIds = ["a","a"];},
    ({event:e}) => {e.agency.sovereignActors = [];},
    ({event:e}) => {e.agency.principal = "Coast";},
    ({event:e}) => {e.playerRelated = false;},
    ({event:e}) => {e.kind = "world";},
    ({event:e}) => {e.source = "scripted";},
    ({event:e}) => {e.politicalNarrative.date = game.gameDate;},
    ({event:e}) => {e.private = true;},
    ({event:e}) => {e.scriptedBeat = "b";},
    ({event:e}) => {e.stale = true;},
    ({event:e}) => {e.status = "rejected";},
    ({event:e}) => {e.accepted = false;},
    ({event:e}) => {e.trigger = "proposal";},
    ({event:e}) => {e.impacts.projectOps = [{op:"create"}];},
    ({event:e}) => {e.agency.sovereignActors.push({...e.agency.sovereignActors[0]});},
    ({event:e}) => {e.agency.authorityRef = "other";},
    ({event:e}) => {e.agency.sovereignActors[0].authorityRef = "other";},
    ({event:e}) => {e.impacts.actionIds.push("other");},
    ({event:e}) => {e.impacts.politicalPressureSignals = [];},
    ({event:e}) => {e.impacts.politicalPressureSignals[0].intensity = "unspecified";},
    ({event:e}) => {e.concerns.push("Coast"); e.impacts.politicalPressureSignals[0].polityKey = "Coast";},
    ({event:e}) => {e.impacts.politicalActorOps = [{op:"set-government"}];},
    ({event:e}) => {e.impacts.strikes = [{}];},
    ({event:e}) => {e.politicalOutcomes = [{kind:"decision",actionId:"a",status:"pending"}];},
    ({event:e}) => {e.id = "event-ai-r0004-16570903-001";},
    ({action:a}) => {a.ownerCode = "Coast";},
    ({action:a}) => {a.id = "different";},
  ]) {
    const input = fixture();
    change(input);
    assert.deepEqual(settle(input), input.action, String(change));
  }
  for (const override of [
    {round:6}, {game:{...game,round:3}}, {throughDate:undefined},
    {game:{...game,gameDate:"1657-09-04"}}, {throughDate:"1657-09-02"}, {world:{}},
    {world:{...world, polityOverrides:{[country]:{status:"dissolved"}}}},
    {world:{...world, politicalRecords:[{kind:"decision",status:"pending",actionId:"a"}]}},
  ]) {
    const input = fixture();
    assert.deepEqual(settle(input, {...context,...override}), input.action);
  }
  const {action,event} = fixture();
  assert.deepEqual(settleOrders([action], [event,event], context), [action]);
  assert.deepEqual(settleOrders([action,action], [event], context), [action,action]);
});

test("curation cannot substitute a different approach or lose its supporting reaction",()=>{
  const {event} = fixture();
  verifyPoliticalProof([event],normalizeEvents([event]));
  for (const change of [
    e=>{e.politicalNarrative.title="Other initiative";},
    e=>{e.agency.authorityRef="other";},
    e=>{e.impacts.actionIds=["other"];},
    e=>{e.impacts.politicalPressureSignals=[];},
    e=>{delete e.politicalNarrative;},
  ]) {
    const replacement=structuredClone(event);
    change(replacement);
    assert.throws(()=>verifyPoliticalProof([event],[replacement]),/Order evidence/);
  }
});

test("a second citation cannot erase a refused obligation",()=>{
  const {action,event} = fixture();
  action.rawInput="Open talks with the guilds and present the budget.";
  const other={id:"another", impacts:{actionIds:[action.id]}};
  for (const list of [[other,event],[event,other]]) {
    assert.deepEqual(settleOrders([action],list,context),[action]);
  }
  const done={...other,agency:event.agency,source:"ai",kind:"player",playerRelated:true,
    id:"event-ai-r0005-16570904-002",date:"1657-09-04"};
  const stale={...done,id:"event-ai-r0004-16570904-002"};
  assert.deepEqual(settleOrders([action],[event,stale],context),[action]);
  assert.equal(settleOrders([action],[event,done],context)[0].status,"resolved");
});

test("requests to achieve a result, conditions, contradictions and compound instructions stay due", () => {
  for (const rawInput of [
    "Ratify a written accord on tariffs.", "Form a coalition with the guilds.",
    "Do not open talks with the guilds.", "Open talks with the guilds if the assembly agrees.",
    "Open talks with the guilds and sign a pact.", "Open talks with the guilds; suspend taxes.",
    "Open talks with the guilds and then declare war.", "Open talks with the guilds and immediately appoint a minister.",
    "Open talks with the guilds. Present the budget.", "Open talks with the guilds, enact a law.",
    "Adopt a package and open talks with the guilds.", "Should we open talks with the guilds?",
  ]) {
    const input = fixture();
    input.action.title = input.action.rawInput;
    input.action.rawInput = rawInput;
    assert.deepEqual(settle(input), input.action, rawInput);
  }
  for (const contradiction of ["Talks never began.", "The council did not approach the guilds.",
    "Talks were postponed.", "The meeting never took place.", "The council plans to open talks.", "The council didn't send an invitation."]) {
    const input = fixture();
    input.event.politicalNarrative.description = contradiction;
    assert.deepEqual(settle(input), input.action, contradiction);
  }
});

test("an unrelated report carrying the same player mandate and pressure cannot answer contact", () => {
  for (const title of [
    "Harvest improves after rains", "Assembly debates the request", "Council will begin talks",
    "League plans to open talks", "Opposition disputes the proposal", "Treasury raises tariffs",
    "Cabinet to open talks", "Council opens talks?", "Officials refuse to initiate talks",
  ]) {
    const input = fixture();
    input.event.politicalNarrative.title = title;
    input.event.politicalNarrative.description = "Rural households continue to report increasing prices.";
    assert.deepEqual(settle(input), input.action, title);
  }
  const input = fixture();
  input.event.politicalNarrative.title = "Council initiates preliminary tariff talks";
  input.event.politicalNarrative.description = "The parties have not reached agreement.";
  assert.equal(settle(input).status, "resolved");
});

test("an explicitly nonbinding order can be made in another language without matching article wording", () => {
  for (const rawInput of ["Begin consultations with the council.", "Sākt sarunas ar padomi.",
    "Начать переговоры с советом.", "Ouvrir des négociations avec le conseil."]) {
    const input = fixture();
    input.action.rawInput = rawInput;
    assert.equal(settle(input).status, "resolved", rawInput);
  }
});

test("a withheld article cannot turn a secondary citation into a direct answer", () => {
  const {action,event} = fixture();
  action.rawInput = "Open talks with the guilds and approve the pact.";
  delete event.politicalNarrative;
  const passing = {
    id:"event-ai-r0005-16570904-002", date:"1657-09-04", source:"ai", kind:"player",
    playerRelated:true, impacts:{actionIds:[action.id]},
  };
  const direct = {...passing, agency:event.agency};
  for (const extra of [
    passing, {...direct, stale:true}, {...direct, status:"rejected"}, {...direct, accepted:false},
    {...direct, impacts:{actionIds:["other",action.id]}},
    {...direct, agency:{...event.agency, sovereignActors:[]}},
    {...direct, id:event.id, date:event.date}, {...direct, id:"event-ai-r0005-16571002-002", date:"1657-10-02"},
    {...direct, agency:{...event.agency, authorityRef:"other"}},
  ]) {
    for (const events of [[event,extra],[extra,event]]) {
      assert.deepEqual(settleOrders([action], events, context), [action]);
    }
  }
  assert.equal(settleOrders([action], [event,direct], context)[0].status, "resolved");
});

test("one attempted approach never discharges a second mandate or a pending policy", () => {
  const {action,event} = fixture();
  const compound = {...action, id:"other", rawInput:"Ratify the pact after opening talks."};
  const saved = structuredClone([action,compound]);
  const next = settleOrders(saved, [event], context);
  assert.deepEqual(next.map(order => order.status), ["resolved","planned"]);
  assert.deepEqual(normalizeActions(next).map(order => !!order.overdue), [false,true]);
  const extra = {...event,id:"event-ai-r0005-16570903-002"};
  assert.deepEqual(settleOrders(saved, [event,extra], context), saved);
  const pending = {kind:"decision", actionId:action.id, polityKey:country, status:"pending"};
  assert.deepEqual(settleOrders(saved,[event], {...context, world:{...world,politicalRecords:[pending]}}), saved);
});

test("a bounded subject excludes a second directive even without punctuation", () => {
  for (const rawInput of [
    "Open talks with the guilds and the governor will grant concessions.",
    "Open talks with the guilds assuming the navy approves.",
    "Open talks with the guilds under the condition that we win the vote.",
    "Open talks with the guilds as long as parliament consents.",
    "Open talks with the guilds contingent upon the council's assent.",
    "Open talks with the guilds but secure a binding pledge.",
    "Open talks with the guilds AND--declare war.",
    "Open talks with the guilds when funds permit.",
    "Open talks with the council about the budget but secure approval first.",
    "Open talks with the council on tariffs as long as parliament consents.",
    "Open talks with the council for a pact assuming a majority.",
    "Open talks with the council for a pact in case of war.",
    "Open talks with the council for the treaty and the Governor must ratify it.",
    "Open talks with the council for a tariff pact, in exchange for duties but require written approval first.",
  ]) {
    const input = fixture();
    input.action.rawInput = rawInput;
    assert.deepEqual(settle(input), input.action, rawInput);
  }
});

test("secondary claims about past, conditional or hypothetical talks do not count as an attempt", () => {
  for (const title of [
    "What if talks began", "Officials claim talks began", "Talks began last year",
    "Council opened talks if funding arrived", "Guilds could have declined an invitation",
    "Mayor denies that talks began", "Proposal for talks began to gain ground",
  ]) {
    const input = fixture();
    input.event.politicalNarrative.title = title;
    assert.deepEqual(settle(input), input.action, title);
  }
  for (const description of [
    "The invitation was never sent.", "The parties deny that they were invited.",
    "An invitation has yet to be sent.", "Nothing has happened yet.", "Talks did not proceed.",
    "The invitation remains unsent.", "The authorities have made no move.",
    "The events described are purely hypothetical.", "Harvests improved considerably.",
    "No one was approached. Negotiators opened talks on the proposed programme.",
    "The council approached the guilds. The invitation was never sent.",
  ]) {
    const input = fixture();
    input.event.politicalNarrative.description = description;
    assert.deepEqual(settle(input), input.action, description);
  }
});

test("a negotiation proposal can state several terms without ordering their adoption", () => {
  const {action,event} = fixture();
  action.rawInput = "Open talks with the council and the port guilds for a written agreement on trade and currency stability, in exchange for harbour repairs and the relaxation of tariffs.";
  event.politicalNarrative.title = "Minister Initiates Trade Pact Talks with Council";
  event.politicalNarrative.description = "Negotiators opened talks on the proposed programme. No agreement has been signed.";
  const next = settleOrders([action], [event], context);
  assert.equal(next[0].status, "resolved");
  assert.equal(event.politicalOutcomes, undefined);
});

test("a confirmed policy answers its own mandate alongside an unresolved initiative", () => {
  const {action,event} = fixture();
  action.rawInput = "Open talks with the guilds and adopt a tariff policy.";
  const policy = {id:"policy", kind:"action", status:"planned", text:"Adopt a harbour policy.", overdue:true};
  const actions = [action,policy];
  const measure = {
    ...event, id:"event-ai-r0005-16570904-002", date:"1657-09-04",
    agency:{...event.agency, authorityRef:policy.id,
      sovereignActors:[{...event.agency.sovereignActors[0], authorityRef:policy.id}]},
    impacts:{actionIds:[policy.id]},
  };
  delete measure.politicalNarrative;
  const proposal = {kind:"decision", polityKey:country, actionId:policy.id, scope:"national",
    disposition:"enacted", name:"harbour policy", decisionType:"policy"};
  const receipt = resolveGovernmentDecision(world, proposal, {date:measure.date,event:measure,actions,game});
  assert.equal(receipt.status,"confirmed");
  const row = {...receipt, kind:"decision", date:measure.date,
    actionId:policy.id, polityKey:country, eventId:measure.id};
  const pending = {...row, status:"pending", result:{}};
  const options = {...context, world:{...world, politicalRecords:[pending]}};
  const before = settleOrders(actions,[event,{...measure,politicalOutcomes:[pending]}],options);
  assert.deepEqual(before, actions);
  measure.politicalOutcomes = [row];
  for (const events of [[event,measure],[measure,event]]) {
    const next = settleOrders(before, events, options);
    assert.deepEqual(next.map(order => order.status), ["planned","resolved"]);
    assert.equal(next[1].resolvedRound,5);
    assert.deepEqual(settleOrders(next, [], {...context, round:6}), next);
  }
});

test("one bare generated article cannot answer several distinct orders by listing their ids",()=>{
  const {action,event}=fixture();
  const second={...action,id:"second",rawInput:"Approve the maintenance grant."};
  const joint={...event,politicalOutcomeIncomplete:false,impacts:{actionIds:[action.id,second.id]}};
  delete joint.politicalNarrative;
  for (const actionIds of [[action.id,second.id],[second.id,action.id]]) {
    const bare={...joint,impacts:{actionIds}};
    const orders=[action,second];
    assert.deepEqual(settleOrders(orders,[bare],context).map(row=>row.status),["planned","planned"]);
    const single={...joint,id:"event-ai-r0005-16570904-002",impacts:{actionIds:[second.id]},
      agency:{...event.agency,authorityRef:second.id,sovereignActors:[{polity:country,authority:"player-order",authorityRef:second.id}]}};
    for (const list of [[bare,single],[single,bare]])
      assert.deepEqual(settleOrders(orders,list,context).map(row=>row.status),["planned","resolved"]);
  }
});
