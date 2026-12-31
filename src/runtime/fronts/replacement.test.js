/*! erafield | Campaign regression tests. AGPL-3.0-or-later (see LICENSE). */
import assert from "node:assert/strict";
import test from "node:test";
import { beginReplacements, changeEffort, deliverReplacements, replacementsOf, saveReplacements } from "./replacement.js";
import { manpowerReport, mendBudget, sendHome } from "./manpower.js";
import { applyOrder } from "./orders.js";
import { createTroop, dropTheDead } from "./troops.js";
import { syntheticMap } from "./syntheticMap.js";
import { battlefieldOn, readBattlefield } from "./testKit.js";
import { closeDay } from "./combat.js";
import { SUSTAINED } from "./constants.js";
import { battlefieldForViewer } from "./view.js";

const near = (a,b) => assert.ok(Math.abs(a-b) < 1e-8, a + " != " + b);
const makeRun = (people = 1e6, menEach = 10000) => ({
  input: { fromDate:"2026-01-01", peopleOf: () => people }, menEach, manpowerShare:1,
  mech:{military:true}, militaryOf: () => ({}), manpower:new Map(), battles:[], day:0
});
function front(run, strength=98) {
  const b = { sustainedCombat: true, name:"North", warId:"one", status:"active", sides:[["Aland"],["Borduria"]], named:[],
    gone:[new Set(),new Set()], troops:[[createTroop({strength})],[]], effort:["major","major"],
    pool:[30,0], edge:[{reserves:1,mend:1},{reserves:1,mend:1}], mendedBy:[[],[]],
    field:{cols:10,rows:10}, look:5, place:{kmAt:()=>1,rowKm:[1]}, anchors:[], log:[], orders:[] };
  run.battles.push(b);
  beginReplacements(b,run);
  return b;
}
function step(run) {
  run.day++;
  for (const battle of run.battles) {
    beginReplacements(battle,run);
    battle.mendOf=(s,o)=>mendBudget(run,run.day)(battle.sides[s][o]);
    for (const s of [0,1]) for (const t of battle.troops[s]) deliverReplacements(battle,s,t,SUSTAINED.reinforce*battle.edge[s].mend);
  }
}
function save(run,b) {
  const record={name:b.name,warId:b.warId,sides:b.sides,asOf:run.input.fromDate,troops:["encoded",""],brief:{carry:{}}};
  record.brief.carry.replacements=saveReplacements(b,record,run);
  return JSON.parse(JSON.stringify(record));
}
test("standard campaigns deliver and record daily reserves without a training queue", () => {
  const r = makeRun(), b = front(r);
  b.sustainedCombat = false;
  beginReplacements(b, r);
  closeDay(b);
  assert.equal(b.troops[0][0].strength, 99);
  assert.equal(b.pool[0], 29);
  assert.equal(b.troops[0][0].replacements, undefined);
  assert.deepEqual(replacementsOf(b)[0], { delivered: 100, waiting: 0 });
});

test("training, travel, receipt, actual daily close and destruction",()=>{
  const r=makeRun(), b=front(r), t=b.troops[0][0];
  for (let d=1;d<10;d++) {
    step(r);
    assert.deepEqual(replacementsOf(b)[0],{delivered:0,waiting:200});
    assert.deepEqual(manpowerReport(r),[]);
    assert.equal(b.pool[0],30);
  }
  beginReplacements(b,r);
  closeDay(b);
  assert.deepEqual(replacementsOf(b)[0],{delivered:6,waiting:194});
  assert.equal(t.replaced,6);
  near(t.strength,98.06);
  near(b.pool[0],29.94);
  assert.equal(manpowerReport(r)[0].drawn,6);
  beginReplacements(b,r);
  t.loss=100;
  closeDay(b);
  assert.equal(t.strength,0);
  assert.equal(t.replaced,0);
  assert.equal(t.replacements,undefined);
  assert.equal(manpowerReport(r)[0].drawn,6);
});
test("weak supply requires more travel days, pockets halt receipt and training batches stay bounded",()=>{
  const r=makeRun(), b=front(r), t=b.troops[0][0];
  t.supply=0.4;
  for(let i=0;i<12;i++) step(r);
  near(t.strength,98);
  step(r);
  near(t.strength,98.06);
  t.pocket=true;
  for(let i=0;i<250;i++) {
    t.strength -= 0.01;
    step(r);
    assert.ok(t.replacements.batches.length<=13);
  }
  assert.equal(manpowerReport(r)[0].drawn,6);
  t.pocket=false;
  step(r);
  assert.equal(manpowerReport(r)[0].drawn,12);
});
test("two fronts cannot exceed national headroom and depleted pool cannot spend",()=>{
  const r=makeRun(19608), a=front(r), b=front(r);
  for(let i=0;i<14;i++) step(r);
  near(a.pool[0],29.94);
  near(b.pool[0],29.98);
  assert.equal(manpowerReport(r)[0].drawn,8);
  const p=makeRun(), c=front(p);
  c.pool[0]=0.025;
  for(let i=0;i<30;i++) step(p);
  assert.equal(manpowerReport(p)[0].drawn,2);
  near(c.pool[0],0.005);
});
test("national mobilisation has one peak across orders, splits and JSON reload",()=>{
  const r=makeRun(), a=front(r), b=front(r);
  for(const effort of ["total","major","total","token","major"]) changeEffort(a,r,0,effort);
  changeEffort(b,r,0,"total");
  near(a.pool[0],42);
  near(b.pool[0],30);
  const saved=save(r,a), r2=makeRun(), restored=front(r2);
  restored.pool=[...a.pool];
  beginReplacements(restored,r2,saved);
  changeEffort(restored,r2,0,"total");
  near(restored.pool[0],42);
  const c=makeRun(), d=front(c);
  changeEffort(d,c,0,"token");
  changeEffort(d,c,0,"major");
  near(d.pool[0],30);
});
test("JSON restore before compaction preserves pipeline and fractional throughput",()=>{
  function play(split) {
    let r=makeRun(1e6,2000), b=front(r,70), paid=0;
    for(let i=0;i<90;i++) {
      if(split.includes(i)) {
        paid+=manpowerReport(r)[0]?.drawn??0;
        const old=b;
        old.troops[0].unshift(createTroop({strength:0}));
        const record=save(r,old);
        r=makeRun(1e6,2000);
        b=front(r,old.troops[0][1].strength);
        b.pool=old.pool.slice();
        b.troops[0].unshift(createTroop({strength:0}));
        beginReplacements(b,r,record,b.troops);
        b.troops=dropTheDead(b.troops,[]).troops;
      }
      step(r);
    }
    return [b.troops[0][0].strength,b.pool[0],paid+manpowerReport(r)[0].drawn,replacementsOf(b)[0]];
  }
  const baseline=play([]);
  assert.deepEqual(play([1,7,8,9,10,11,30,31,32,55,89]),baseline);
  assert.equal(baseline[2],97);
});
test("stale or malformed requests cannot bypass training",()=>{
  const r=makeRun(), b=front(r);
  for(let i=0;i<10;i++) step(r);
  for(const invalid of ["stale","overfull","fraction","negative"]) {
    const saved=save(r,b), fresh=makeRun(), current=front(fresh);
    const row=saved.brief.carry.replacements.requests[0][0];
    if(invalid==="stale") saved.asOf="2024-01-02";
    if(invalid==="overfull") row[1]=10001;
    if(invalid==="fraction") row[2]=1;
    if(invalid==="negative") row[3]=[[-1,0]];
    beginReplacements(current,fresh,saved);
    step(fresh);
    assert.equal(current.troops[0][0].replaced,0);
  }
});
test("a frozen day keeps unfilled requests private, without repeating receipts",()=>{
  const r=makeRun(), b=front(r);
  for(let i=0;i<10;i++) step(r);
  b.status="frozen";
  beginReplacements(b,r);
  assert.deepEqual(replacementsOf(b)[0],{delivered:0,waiting:194});
  const record={...save(r,b),status:"frozen",orders:[],named:[],pool:b.pool};
  assert.ok(record.brief.carry.replacements);
  for(const name of ["Aland","Borduria","Observer"]) {
    assert.equal(battlefieldForViewer(record,name)?.brief?.carry?.replacements,undefined);
  }
});
test("existing-front landing obeys remaining national headroom and cannot produce people on withdrawal",()=>{
  for(const people of [950,2500,1000000]) {
    const r=makeRun(people), b=front(r,0);
    if(people===1000000) b.pool[0]=25.006;
    const world=syntheticMap({layout:["AABB","AABB"],legend:{A:"Aland",B:"Borduria"}});
    const {arena,place,field}=readBattlefield(battlefieldOn(world),world);
    Object.assign(b,{arena,place,field});
    const notes=[];
    applyOrder(b,{side:"Aland",order:"land",objective:"region: Borduria 3.0"},{run:r,date:r.input.fromDate},notes);
    if(people===950) {
      assert.equal(notes[0]?.kind,"landing-refused");
      assert.equal(b.pool[0],30);
      assert.deepEqual(manpowerReport(r),[]);
    } else {
      assert.equal(manpowerReport(r)[0].drawn,2500);
      near(b.pool[0],people===2500 ? 5 : 0.006);
      sendHome(r,b,0);
      assert.equal(manpowerReport(r)[0].returned,2500);
    }
  }
});
