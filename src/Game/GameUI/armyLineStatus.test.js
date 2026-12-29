/*! erafield | War Room army plan picker regressions. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { armyLineStatus, armyPlanChoice, suggestPlanTroops } from "./armyLineStatus.js";

const army = {command:2, troops:[3,7,9,10,14,19]};
const original = {command:2, by:"Aland"};
const second = {...original, slot:1, troops:[14,19]};
const manual = new Set([3]);
const choose = (plans,slot,selected=army.troops)=>armyPlanChoice(plans,army,selected,manual,slot);

test("first line follows the full command unless a subset is selected",()=>{
  assert.deepEqual(choose([]).options,{slot:0});
  assert.deepEqual(choose([],null,[3,10,19]).options,{slot:0,create:true,troops:[10,19]});
  assert.ok(choose([],null,[3]).error);
  assert.deepEqual(choose([original],null,[10,19]).options,{slot:0});
});

test("Add plan stages a balanced split without changing the existing plan or personal orders",()=>{
  const existing = Object.freeze({...original,executing:true});
  const first = choose([existing]);
  const picked = suggestPlanTroops(first,army,army.troops,manual);
  assert.deepEqual(picked,[14,19]);
  const preview = choose([existing],first.nextSlot,picked);
  assert.deepEqual(preview.options,{slot:1,create:true,troops:[14,19]});
  assert.deepEqual(preview.changes,[{slot:0,count:2,remaining:3}]);
  assert.deepEqual(first.current.troops,army.troops);
});

test("selection takes priority over an automatic split and cannot empty either line",()=>{
  const plans = [second,{...original,command:4,slot:2},original];
  const current = choose(plans,1);
  assert.deepEqual(current.rows.map(r=>r.slot),[0,1]);
  assert.deepEqual(current.options,{slot:1});
  assert.deepEqual(suggestPlanTroops(current,army,army.troops,manual),[19]);
  const picked = suggestPlanTroops(current,army,[14,7],manual);
  const review = choose(plans,current.nextSlot,picked);
  assert.deepEqual(review.options,{slot:2,create:true,troops:[7,14]});
  assert.deepEqual(review.changes,[{slot:0,count:1,remaining:2},{slot:1,count:1,remaining:1}]);
  assert.ok(choose(plans,2,[14,19]).error);
  assert.ok(choose(plans,2,[7,9,10]).error);
});

test("a vacant slot is reusable and unassigned troops take priority after clearing a plan",()=>{
  const choice = choose([second]);
  assert.equal(choice.nextSlot,0);
  assert.deepEqual(choice.options,{slot:1});
  const picked = suggestPlanTroops(choice,army,army.troops,manual);
  assert.deepEqual(picked,[7,9,10]);
  assert.deepEqual(choose([second],0,picked).options,{slot:0,create:true,troops:[7,9,10]});
  const singleton = {...second,troops:[19]};
  assert.deepEqual(suggestPlanTroops(choose([original,singleton],1),army,army.troops,manual),[10,14]);
});

test("standing order counts stay with the divisions on the selected plan",()=>{
  const record = {brief:{carry:{under:[{7:0,14:1}]}},orders:[
    {mark:"army:2:front",order:"hold"}, {mark:"army:2:1:offensive",way:[[1,2]]},
  ]};
  const rows = choose([original,second],1).rows;
  const [first,other] = rows.map(r=>armyLineStatus(record,0,{...army,troops:r.troops},manual,"2026-01-01"));
  assert.deepEqual(first.assigned,[7,9,10]);
  assert.deepEqual(first.holding,[7]);
  assert.deepEqual(first.moving,[]);
  assert.deepEqual(other.assigned,[14,19]);
  assert.deepEqual(other.holding,[]);
  assert.deepEqual(other.moving,[14]);
});
