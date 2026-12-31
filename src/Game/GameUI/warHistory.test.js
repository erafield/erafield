/*! erafield | Archive access and projection tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { warGroups, playerWars, theatre, geography, mapPath, measure } from "./warHistory.js";

test("the archive keeps both concluded sides, including a player with no active fronts",()=>{
  const past={id:"1",sideA:["East"],sideB:["West"],status:"ended",endedDate:"1912-01-03"};
  const live={...past,id:"2",status:"active",endedDate:"",startedDate:"1913-05-01"};
  const wars=[past,live];
  assert.deepEqual(playerWars([past],"West"),[past]);
  assert.deepEqual(playerWars(wars,"west"),[live,past]);
  assert.deepEqual(playerWars(wars,"Third"),[]);
  assert.equal(wars[0],past);
});
test("an archive groups only a player's own fronts and keeps separate settlements selectable",()=>{
  const front=(id,a,b,status="active")=>({id,sideA:[a],sideB:[b],status,conflict:{id:"scenario-conflict-1"}});
  const hidden=front("bc","B","C");
  const ac=front("ac","A","C");
  const ab=front("ab","A","B","ended");
  const other={id:"scenario-conflict-1",sideA:["D"],sideB:["A"],status:"active"};
  assert.deepEqual(warGroups(playerWars([ac,ab,other,hidden],"A")),[[ac,ab],[other]]);
});

test("unknown personnel and fractional land are distinct from zero",()=>{
  assert.equal(measure(null),"—");
  assert.equal(measure(0),"0");
  assert.equal(measure(.02),"<1");
  assert.equal(measure(17512),"17,512");
});
test("historical projection spans the date line and keeps a fixed scale",()=>{
  const frames=[179,-179].map(lng=>({fronts:[{name:"A",points:[[[lng,40]],[]]}]}));
  const map=theatre(frames,"A");
  const x=map.project([179,40])[0];
  assert.ok(x>0 && x<300);
  assert.ok(map.project([-179,40])[0]>400);
  assert.equal(theatre(frames,"B"),null);
  assert.ok(mapPath([[179,40],[-179,40]],map).startsWith("M"));
});
test("only map geometry and local place labels are read from the geographic context",()=>{
  const frame={fronts:[{name:"B",lines:[[[10,11],[11,12]]]}]};
  const camera=theatre([frame],"B");
  const places={features:[{geometry:{coordinates:[10.5,11.5]},properties:{name:"Town",owner:"Elsewhere"}}]};
  const regions={features:[{geometry:{type:"Polygon",coordinates:[[[10,11],[11,11],[11,12],[10,11]]]},properties:{owner:"Elsewhere"}}]};
  const map=geography(regions,places,camera);
  assert.ok(map.land[0].endsWith("Z"));
  assert.equal(map.labels[0].label,"Town");
  assert.ok(!JSON.stringify(map).includes("Elsewhere"));
});
