/*! erafield | Campaign regression tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import {frontInput,syntheticMap} from './syntheticMap.js';
import {battlefieldOn} from './testKit.js';
import {runFronts} from './engine.js';
function simulate(steps,efforts=['total','major','total'],changes=[]){
 const world=syntheticMap({layout:['AABB','AABB'],legend:{A:'Aland',B:'Borduria'}});
 let b=battlefieldOn(world,{troops:[[{lng:20.5,lat:51.5,strength:80}],[{lng:23.5,lat:51.5}]],pool:[30,30]});
 let paid=0,passed=0;
 for(const days of steps) {
   const moments=efforts.flatMap((effort,i)=>i>=passed&&i<passed+days?[{type:'order',given:true,day:i-passed,side:'Aland',battlefield:b.name,sector:'all',order:'hold',effort}]:[]);
   for(const [d,op] of changes) if(d>passed && d<=passed+days) moments.push({type:'war',warId:'war-1',op,day:d-passed,names:[]});
   const input=frontInput(world,{battlefields:[b],fromDate:b.asOf,days,moments,warSettings:{sustainedCombat:true},landSeed:'test33',peopleOf:()=>1000000,mechanics:{military:true},menEach:10000});
   if(b.status==='frozen') input.wars[0].status='ceasefire';
   const out=runFronts(input);
   b=JSON.parse(JSON.stringify(out.battlefields[0]));
   paid+=out.manpower.find(x=>x.name==='Aland')?.drawn??0;
   passed+=days;
 }
 return {paid,reported:b.materiel.rows.at(-1)[1][0],pool:b.pool,effort:b.effort,n:b.personnel?.rows.at(-1)[1],queue:b.brief.carry.replacements};
}

test("native repeated effort orders, single raise and serialized turns agree",()=>{
  const baseline=simulate([20]);
  assert.equal(baseline.paid,66);
  assert.equal(baseline.pool[0],41.34);
  assert.deepEqual(simulate([20],["total","total","total"]),baseline);
  assert.deepEqual(simulate([1,1,1,5,12]),baseline);
  assert.deepEqual(simulate([1,1,1,1,1,1,1,1,1,1,10]),baseline);
  assert.equal(simulate([9]).paid,0);
  assert.equal(simulate([10]).paid,6);
});

test("native 90 day replacement demand, debit and reserve exactly match across save points",()=>{
  const baseline=simulate([90]);
  assert.equal(baseline.paid,81*6);
  assert.equal(baseline.paid,baseline.reported);
  assert.deepEqual(simulate([1,6,7,14,30,32]),baseline);
  assert.deepEqual(simulate([...Array(12).fill(7),6]),baseline);
});

test("a ceasefire pauses replacement requests and never repeats the previous day's delivery",()=>{
  for(const start of [4,11]) {
    const changes=[[start,"ceasefire"],[start+4,"resume"]];
    const baseline=simulate([20],[],changes);
    assert.equal(baseline.paid,42);
    assert.equal(baseline.reported,baseline.paid);
    assert.deepEqual(simulate([start,2,18-start],[],changes),baseline);
  }
});
