import test from "node:test";
import assert from "node:assert/strict";
import { aidDestinations, aidPhase, aidBrief, commitAid, normalizeMilitaryAid, airAssistance, supportOnFront, equipmentFactor } from "./militaryAid.js";
import { normalizeWorldState } from "./gameState.js";
import { resourcesOf } from "./warResources.js";
import { projectWorld } from "../multiplayer/host/projection.js";
const donor="German Republic", recipient="Ukraine", enemy="Red";
const game={country:donor,gameDate:"2026-03-01"};
const front={warId:"w",name:"East",status:"active",sides:[[recipient],[enemy]]};
const world={wars:[{id:"w",status:"active",sideA:[recipient],sideB:[enemy]}],battlefields:[front]};
const order={donor,date:game.gameDate,recipient,war:front.warId,front:front.name,kit:"shells"};

test("one contribution, one cost and one dated front, with no entry into war",()=>{
  const paid=commitAid(world,game,order);
  assert.equal(resourcesOf(paid.warResources,donor),94);
  assert.deepEqual(paid.wars,world.wars);
  const saved=normalizeWorldState(JSON.parse(JSON.stringify(paid)));
  assert.deepEqual(saved.militaryAid,[order]);
  assert.deepEqual(normalizeMilitaryAid([order,order,{...order,kit:"aircraft"}]),[order]);
  assert.throws(()=>commitAid(paid,game,order),/already/);
  assert.throws(()=>commitAid(world,game,{...order,date:"2026-02-28"}),/changed/);
  assert.throws(()=>commitAid({...world,warResources:[{country:donor,value:4}]},game,order),/Insufficient/);
  assert.deepEqual(aidDestinations(world,enemy),[]);
  assert.equal(airAssistance([order],recipient,order.date).aircraft,0);
  assert.match(aidBrief(saved,donor,recipient,game.gameDate),/funded/);
  assert.equal(aidBrief(saved,donor,enemy,game.gameDate),"");
  assert.equal(projectWorld(saved,enemy,{host:donor}).militaryAid,undefined);
});

test("in transit, cut off, wrong front or expired supplies add no combat power",()=>{
  const rows=[order], t={owner:0,supply:1}, power=(date,troop=t,other=front)=>
    equipmentFactor({aid:supportOnFront(rows,other,date)},0,troop,true);
  assert.equal(power("2026-03-02"),1);
  assert.equal(power("2026-03-03"),1.08);
  assert.equal(power("2026-03-03",{...t,pocket:true}),1);
  assert.equal(power("2026-03-03",{...t,supply:.5}),1.04);
  assert.equal(power("2026-03-03",t,{...front,name:"West"}),1);
  assert.equal(power("2026-03-10"),1);
  const planes={...order,kit:"aircraft"};
  assert.equal(aidPhase(planes,"2026-03-04"),"preparing");
  assert.equal(airAssistance([planes],recipient,"2026-03-08").aircraft,6);
});
