/*! erafield (election weighting regressions) - AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import {weights} from "./electionWeights.js";

const day = "2030-04-04";
const row = {polityKey:"test",id:"national",latestDate:day};
const gov = {rulingPartyIds:["a"],approval:50};
const party = (id,percent,basis="generated-estimate") => ({id,support:{percent,basis}});
const poll = (id,percent) => party(id,percent,"campaign-derived");
const records = parties => new Map(parties.filter(p => p.support?.basis === "campaign-derived")
  .map(({id,support}) => [id,{partyId:id,date:day,percent:support.percent}]));
const run = (parties,patch={},simulated=false,polls=records(parties)) =>
  weights(row,parties,{...gov,...patch},"seed",simulated,polls);
const amounts = model => model.weighted.map(item=>item.weight);
const close = (x,y) => assert.ok(Math.abs(x-y) < 1e-8, x+" != "+y);

test("approval changes estimates proportionally, once per member and less for authored support",()=>{
  const roster = [party("a",40),party("b",2),party("c",58)];
  const before = structuredClone(roster);
  const event = {coalitionPartyIds:["a","b"]};
  const low = run(roster,{...event,approval:10});
  const high = run(roster,{...event,approval:90});
  assert.deepEqual(amounts(low),[32,1.6,58]);
  assert.deepEqual(amounts(high),[48,2.4,58]);
  assert.match(high.signals,/government approval/);
  assert.deepEqual(amounts(run(roster)),[40,2,58]);
  assert.deepEqual(roster,before);
  close(amounts(run([party("a",40,"authored"),party("b",60)],{approval:90}))[0],41.6);
  close(amounts(run([{id:"a",support:40},party("b",60)],{approval:90}))[0],41.6);
  for (const patch of [{approval:null},{approval:101},{approval:99,status:"caretaker"},
    {approval:99,rulingPartyIds:[]}]) {
    const neutral = run(roster,patch);
    assert.deepEqual(amounts(neutral),[40,2,58]);
    assert.doesNotMatch(neutral.signals,/government approval/);
  }
});

test("current party support already carries campaign movement, with no change from stale seats",()=>{
  const roster = [party("a",45),party("b",55)];
  const revised = [{...party("a",36),seats:80},{...party("b",64),seats:20}];
  revised[0].support.date = day;
  assert.deepEqual(amounts(run(roster)),[45,55]);
  assert.deepEqual(amounts(run(revised)),[36,64]);
  assert.deepEqual(amounts(run(revised,{approval:40})),[36*0.95,64]);
  revised[0].support.percent = 0;
  assert.deepEqual(amounts(run(revised,{approval:100})),[0,64]);
});

test("verified polls keep their share when estimates underfill or overfill the ballot",()=>{
  for (const share of [0,25,55,90,100]) {
    const roster = [poll("a",share),party("b",35),party("c",20)];
    const snapshot = structuredClone(roster);
    for (const approval of [0,50,100]) {
      const result = run(roster,{approval});
      const [a,b,c] = amounts(result);
      assert.equal(a,share);
      close(b,35/55*(100-share));
      close(c,20/55*(100-share));
      assert.equal(result.factors[0].approval,null);
      assert.doesNotMatch(result.signals,/government approval/);
      const varied = run(roster,{approval},true);
      assert.equal(amounts(varied)[0],share);
      assert.equal(varied.factors[0].swing,0);
      close(amounts(varied).reduce((n,x)=>n+x),100);
    }
    assert.deepEqual(roster,snapshot);
  }
});

test("unmeasured support fills only the remainder and cannot erase a measured tie",()=>{
  const tied = [poll("a",50),party("b",60)];
  assert.deepEqual(amounts(run(tied,{rulingPartyIds:["b"],approval:99})),[50,50]);
  const roster = [poll("a",40),poll("b",20),{id:"c",seats:15},{id:"d",seats:5},
    {...party("e",0),seats:50},{...party("f",90),role:"banned"}];
  assert.deepEqual(amounts(run(roster)),[40,20,30,10,0,0]);
  assert.deepEqual(amounts(run(roster.toReversed())),[0,0,10,30,20,40]);
});

test("incompatible readings cannot decide a contest and harmless whole-point rounding still resolves",()=>{
  assert.equal(run([poll("a",75),poll("b",35),party("c",1)]),null);
  assert.equal(run([poll("a",60),party("b",0)]),null);
  for(const other of [49,50,51]) {
    assert.deepEqual(amounts(run([poll("a",50),poll("b",other)],{approval:100})),[50,other]);
  }
});

test("uncorroborated, hidden and future observations remain missing",()=>{
  const absent = [{id:"a",seats:30},party("b",60)];
  for (const support of [
    {percent:88,basis:"campaign-derived"},{percent:88,date:"2030-04-05"},
    {percent:88,date:"invalid"},{percent:88,private:true},
  ]) {
    const roster = [{...absent[0],support},absent[1]];
    assert.deepEqual(run(roster,{},false,new Map()),run(absent));
  }
  assert.equal(run([{id:"a"},{id:"b"}]),null);
});

test("only current receipts are fixed when older polling and a newer reading conflict",()=>{
  // The ledger validator returns the latest public poll group.
  const roster = [poll("a",80),poll("b",60)];
  const latest = records([roster[1]]);
  const result = run(roster,{approval:95},false,latest);
  assert.deepEqual(amounts(result),[40,60]);
  assert.equal(result.factors[0].support,null);
  assert.equal(result.factors[1].support,60);
  assert.equal(run([poll("a",0),poll("b",0)]),null);
  assert.equal(run([poll("a",0),party("b",0)]),null);
});

test("incomplete polling never creates a zero denominator or reverses measured strength",()=>{
  for (let share = 0; share <= 100; share++) {
    for (const approval of [0,50,100]) {
      const partial = [party("a",4),poll("b",share),party("c",66),party("d",0)];
      const [a,b,c,d] = amounts(run(partial,{approval}));
      assert.equal(b,share);
      assert.equal(d,0);
      close(a+b+c+d,100);
      assert(a >= 0 && c >= 0 && a <= c);
    }
  }
});
