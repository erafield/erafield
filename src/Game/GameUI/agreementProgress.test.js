/*! erafield | Diplomacy presentation. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { deploymentProgress, territoryShapes } from "./agreementProgress.js";
const record = {id:"a",startedDate:"2026-01-01",status:"active",type:"military_cooperation",
  parties:["Poland","Ukraine"],effects:{defence:{volunteers:2,warId:"w"}}};
const wars=[{id:"w",status:"active",sideA:["Ukraine"],sideB:["Russia"]}];
const unit=(id,change={},post={})=>({id,ownerCode:"Poland",name:"Formation "+id,strength:100,...change,
  frontService:{readyOn:"2026-01-03",post:{host:"Ukraine",kind:"volunteers",warId:"w",...post}}});
const world=units=>({wars,agreements:[record,{...record,id:"b"}],units});
const progress=(units,day="2026-01-02")=>deploymentProgress(world(units),record,day,"volunteers");

test("Signed rights are separate from assigned and deployed quantities, even across overlapping agreements",()=>{
  assert.equal(progress([],"2026-01-01").waiting,true);
  const p=progress([unit(1),unit(2,{},{host:"Latvia"}),unit(3,{},{warId:"other"}),unit(4,{ownerCode:"Latvia"}),unit(5,{strength:0})]);
  assert.equal(p.ceiling,2);
  assert.equal(p.assigned,1);
  assert.equal(p.deployed,0);
  assert.equal(p.units[0].state,"Training");
  assert.equal(progress([unit(1,{},{arrive:"2026-01-07"})],"2026-01-04").units[0].state,"In transit");
  const deployed=progress([unit(1,{committedTo:"A"}),unit(2,{committedTo:"A"},{withdraw:true})],"2026-01-07");
  assert.equal(deployed.deployed,1);
  assert.equal(deployed.assigned,1);
  assert.equal(deployed.units[1].state,"Withdrawing");
});
test("Territory previews use actual polygons and reject ambiguous or missing regions",()=>{
  const shape=id=>({properties:{GID_1:id,NAME_1:"East"},geometry:{type:"Polygon",coordinates:[[[179,2],[-179,1],[179,0],[179,2]]]}});
  const all=[shape("A"),shape("B")];
  assert.equal(territoryShapes(all,["East"]),null);
  assert.equal(territoryShapes(all,["A","missing"]),null);
  assert.match(territoryShapes(all,["A"])[0],/^M[\d.]+,[\d.]+L.+Z$/);
});
