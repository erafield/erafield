/*! erafield - historical jump boundaries. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addGameDays } from "../../runtime/gameDates.js";
import { createJumpBudget, jumpRequestCap, SKIP_SPENDERS } from "./requestBudget.js";
import {
  autoReachedStop, checkHistoryWindow, confirmHistoryReceipts, historyCostLabel,
  MAX_HISTORY_DAYS, planHistoryJump,
} from "./historyJump.js";

const origin = "2027-09-01";
const game = { gameDate: origin, startDate: origin, round: 1 };
const beat = (day, id = "unpublished") => ({ id, date: addGameDays(origin, day), trigger: {mode:"history"} });
const plan = (events, options) => planHistoryJump({
  game, direction:{scriptedEvents:events}, days:30, ...options,
});

test("no additional work for ordinary, disabled, past or already settled events", () => {
  for (const result of [
    plan([{...beat(2), trigger:{mode:"rules"}}]),
    plan([beat(1)], {direction:null}),
    plan([beat(0)], {game:{...game,round:2}}),
    plan([beat(1)], {game:{...game,scriptedEventState:{unpublished:{outcome:"skipped"}}}}),
    plan([beat(31)]),
  ]) {
    assert.equal(result.active,false);
    assert.deepEqual(result.spans,[30]);
    assert.equal(result.checks,0);
    assert.equal(historyCostLabel(result),"");
  }
});

test("saved range dates and the opening day's prehistory survive both skip modes", () => {
  const row = {...beat(3), endDate:"2027-09-23"};
  const scheduled = { ...game, scriptedEventDates:[{id:row.id,date:row.date,endDate:row.endDate,scheduledDate:"2027-09-15"}]};
  for (const mode of ["jump","auto"]) {
    assert.deepEqual(plan([row],{game:scheduled,mode}).spans,[13,17]);
    assert.deepEqual(plan([beat(0),beat(1,"next")],{mode}).spans,[0,30]);
    assert.deepEqual(plan([beat(1)],{mode}).spans,[30]);
    assert.deepEqual(plan([beat(0)],{mode,days:0.25}).spans,[0]);
  }
});

test("date boundaries deduplicate, preserve ordinary segments and cap a dense auto-jump", () => {
  const dense = Array.from({length:500},(_,i)=>beat(14,"event"+i));
  const result = plan(dense,{original:[13,7,10]});
  assert.deepEqual(result.spans,[13,7,10]);
  assert.equal(result.checks,MAX_HISTORY_DAYS);
  assert.equal(result.extra,0);
  assert.equal(result.tooMany,false);
  assert.doesNotMatch(historyCostLabel(result),/event0|2027/);
  const blocked = plan(dense.slice(0,MAX_HISTORY_DAYS+1).map((_,i)=>beat(i+1,"event"+i)),{mode:"auto"});
  assert.equal(blocked.tooMany,true);
  assert.match(historyCostLabel(blocked),/shorter/);
});

test("auto stops at a notable boundary, passes a quiet one and rejects date salvage", () => {
  const target = "2027-09-14";
  const event = {date:target,notable:false};
  const payload = { stopDate:target,events:[event] };
  assert.equal(autoReachedStop(payload,target),false);
  assert.equal(autoReachedStop(payload,"2027-09-15"),true);
  assert.equal(autoReachedStop({...payload,events:[{...event,notable:true}]},target),true);
  checkHistoryWindow({origin,target,payload,mode:"auto"});
  for(const date of ["bad",origin,"2027-09-15","2027-09-31"]) {
    assert.throws(()=>checkHistoryWindow({origin,target,payload:{...payload,events:[{date}]},mode:"auto"}));
  }
  assert.throws(()=>checkHistoryWindow({origin,target,payload:{...payload,stopDate:origin},mode:"auto"}));
  checkHistoryWindow({origin,target:origin,payload:{stopDate:origin,events:[{date:origin}]},mode:"auto",firstDay:true});
});

test("the production request budget reserves every generation and never spends a history slot on an unrelated task", () => {
  const source = readFileSync(new URL("./gameplay.js",import.meta.url),"utf8");
  const code = source.slice(source.indexOf("const createJumpRequests ="),source.indexOf("const jumpTaskOptions ="));
  const make = Function("createJumpBudget","jumpRequestCap","SKIP_SPENDERS","HISTORY_SPENDER","skipRules",
    code + "\nreturn createJumpRequests;")(createJumpBudget,jumpRequestCap,SKIP_SPENDERS,"historyEligibility",()=>({unlimited:false}));
  const plain = make({segments:2}).budget;
  assert.equal(plain.take("historyEligibility"),false);
  const opt = make({segments:2,historyChecks:2}).budget;
  assert.equal(opt.cap,plain.cap+2);
  assert.equal(opt.take("stats"),false);
  assert.equal(opt.take("historyEligibility"),true);
  assert.equal(opt.take("historyEligibility"),true);
  assert.equal(opt.take("jump"),true);
  assert.equal(opt.take("jump"),true);
});

test("a lost binding cannot be supplied by an unrelated saved event with the same temporary id", () => {
  const state = {a:{date:origin,history:{disposition:"fired"},outcome:"fired"}};
  const args = {state,after:[{id:"old",date:origin}],before:[],idMap:new Map([["another","saved"]]),
    bindings:[{id:"a",eventId:"old"}]};
  assert.throws(()=>confirmHistoryReceipts(args),/lost/);
  assert.throws(()=>confirmHistoryReceipts({...args,state:{}}),/Missing/);
  assert.deepEqual(confirmHistoryReceipts({...args,idMap:new Map([["old","fresh"]]),after:[{id:"fresh",date:origin}]}),state);
});
test("shared campaigns cannot confirm a jump that requires the private adjudicator", () => {
  const blocked = plan([beat(14)],{shared:true});
  assert.equal(blocked.shared,true);
  assert.match(historyCostLabel(blocked),/single-player/);
  const ordinary = plan([],{shared:true});
  assert.equal(ordinary.active,false);
  assert.equal(historyCostLabel(ordinary),"");
});

test("event and ending blocker references follow accepted IDs even when no positive citation survives", () => {
  const before = [{ id: "tmp", date: origin, title: "Talks", description: "The two sides signed." }];
  const after = [{ ...before[0], id: "saved" }];
  const node = { verdict: "insufficient", refs: [], blockerRefs: ["event:tmp"] };
  const state = { a: { date: addGameDays(origin, 1), outcome: "skipped", history: {
    ...node, disposition: "blocked", outcomes: { end: node },
  } } };
  const args = { state, before, after, idMap: new Map([["tmp", "saved"]]), bindings: [] };
  const { history } = confirmHistoryReceipts(args).a;
  assert.deepEqual(history.blockerRefs, ["event:saved"]);
  assert.deepEqual(history.outcomes.end.blockerRefs, ["event:saved"]);
  assert.throws(() => confirmHistoryReceipts({ ...args, after: [] }), /no longer retained/);
});
