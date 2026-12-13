import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {adminFormationMap,adminFormationOwners,adminFormationTypes,prepareAdminFormation} from "./adminFormation.js";
import {createAdminFormationService} from "./adminFormationService.js";
import {normalizeWorldState,normalizeUnitEntry,MAX_UNITS_PER_POLITY} from "./gameState.js";

const polygon=(id,owner,x,y,typeId="land")=>({type:"Feature",properties:{id,name:id,owner,typeId},geometry:{type:"Polygon",coordinates:[[[x,y],[x+2,y],[x+2,y+2],[x,y+2],[x,y]]]}});
const geo={type:"FeatureCollection",features:[polygon("fr","France",2,46),polygon("es","Spain",5,40),polygon("sea","",8,40,"water"),polygon("unowned","",10,40)]};
const game={country:"France",gameDate:"1912-01-01",startDate:"1912-01-01",round:1};
const war={air:true,navies:true},at="2026-12-05T17:00:00.000Z";
const worldOf=(patch={})=>normalizeWorldState({units:[],pendingUnitOrders:[],ownerCodes:["France","Spain"],regionTypes:[{id:"water",name:"Sea",water:true}],polityOverrides:{France:{name:"French Republic",aliases:["Republic"]},Spain:{name:"Spain"},Gone:{name:"Gone",status:"dissolved"}},...patch});
const draft={owner:"Spain",name:"Test Guard",type:"infantry",unitType:"",strength:60,lng:6,lat:41,composition:"Two regiments",note:"Holding"};
const plan=(world=worldOf(),patch={},options={})=>prepareAdminFormation({world,game,rows:adminFormationMap(geo,world),wars:war,draft:{...draft,...patch},id:"unit-admin-test",at,...options});
test("native admin spawn has stable exact identity, provenance, source receipt, no order, no other canonical changes",()=>{
 const world=worldOf(),before=JSON.stringify(world),p=plan(world);
 assert.equal(JSON.stringify(world),before);
 assert.equal(p.unit.source,"admin");assert.equal(p.unit.id,"unit-admin-test");assert.equal(p.unit.ownerCode,"Spain");
 assert.equal(p.unit.regionId,"es");assert.equal(p.unit.status,"idle");assert.equal(p.unit.posture,"holding");
 assert.equal(p.unit.strength,60);assert.equal(p.unit.orderId,"");
 assert.equal(normalizeUnitEntry(p.unit).source,"admin");
 assert.equal(p.receipt.id,p.unit.id);assert.equal(p.receipt.round,1);
 assert.deepEqual(p.world.pendingUnitOrders,world.pendingUnitOrders);
 assert.deepEqual({...p.world,units:world.units,gmChanges:world.gmChanges},world);
 assert.throws(()=>plan(p.world),/already exists/);
});
test("roster uses canonical current owners and rejects dissolved, ambiguous/free-text and unowned entries",()=>{
 const world=worldOf({regionOwnershipOverrides:{es:"France"}});
 const rows=adminFormationMap(geo,world);
 assert.deepEqual(adminFormationOwners(world,rows),["France","Spain"]);
 assert.equal(rows.find(r=>r.id==="es").owner,"France");
 for(const owner of ["Gone","Republic","FRA","unclaimed","Invented polity",""])assert.throws(()=>plan(world,{owner}),/existing, non-dissolved/);
 assert.equal(plan(world).position.controller,"France");
});
test("strict terrain, malformed/overlapping map, bounds, coordinates, feature and custom type restrictions",()=>{
 assert.throws(()=>plan(worldOf(),{lng:9,lat:41}),/correct terrain/);
 assert.throws(()=>plan(worldOf(),{type:"naval"}),/correct terrain/);
 assert.equal(plan(worldOf(),{type:"naval",lng:9,lat:41}).position.medium,"water");
 for(const patch of [{lng:0,lat:0},{lng:180},{lat:86},{lng:"6"},{strength:0},{strength:100.5},{name:"Unit"},{name:""}])assert.throws(()=>plan(worldOf(),patch));
 assert.throws(()=>adminFormationMap({type:"FeatureCollection",features:[]},worldOf()),/map could not be read/);
 assert.throws(()=>adminFormationMap({...geo,features:[...geo.features,geo.features[0]]},worldOf()),/invalid region/);
 const overlapping={...geo,features:[...geo.features,polygon("overlap","France",5,40)]};
 const w=worldOf();
 assert.throws(()=>plan(w,{}, {rows:adminFormationMap(overlapping,w)}),/overlapping/);
 assert.throws(()=>plan(worldOf(),{type:"air"},{wars:{air:false,navies:true}}),/not available/);
 assert.throws(()=>plan(worldOf({allowedUnitTypes:["naval"]})),/not available/);
 const types=worldOf({unitTypes:[{id:"guards",name:"Guards",base:"infantry",owners:["Spain"]}]});
 assert.equal(plan(types,{unitType:"guards"}).unit.unitType,"guards");
 assert.throws(()=>plan(types,{owner:"France",unitType:"guards"}),/not available/);
 assert.throws(()=>plan(types,{unitType:"fake"}),/not available/);
 assert.equal(adminFormationTypes(types,"Spain",war).custom.length,1);
});
test("duplicate names across owner aliases and native volume/pruning refusal protect existing units",()=>{
 const row=normalizeUnitEntry({id:"old",name:"Test Guard",ownerCode:"Spain",type:"infantry",lng:6,lat:41,strength:100,createdAt:at,updatedAt:at});
 assert.throws(()=>plan(worldOf({units:[row]}),{name:" test  guard "}),/already exists/);
 const many=Array.from({length:MAX_UNITS_PER_POLITY},(_,i)=>({...row,id:"old-"+i,name:"Existing "+i}));
 assert.throws(()=>plan(worldOf({units:many})),/formation limits/);
 const defeated={...row,id:"defeated",name:"Defeated",strength:0,status:"defeated"};
 assert.throws(()=>plan(worldOf({units:[defeated]})),/alter existing formations/);
 const far=worldOf({units:[{...row,name:"Other",lng:6,lat:41}]});
 assert.throws(()=>plan(far,{type:"garrison",lng:3,lat:47},{rows:adminFormationMap({...geo,features:[...geo.features,polygon("far","France",-120,35)]},far),draft:{...draft,type:"garrison",lng:-119,lat:36}}),/did not accept/);
});
function fixture(){
 let w=worldOf(),g=structuredClone(game),m=structuredClone(geo),id="campaign-a",view="view-a",allowed=true,shared=false,ro=false,busy=false,unseen=false,commitCalls=0,writeCount=0;
 const endpoints={game:"a/game",regionsGeojson:"a/map"};
 const svc=createAdminFormationService({allowed:()=>allowed,shared:()=>shared,readOnly:()=>ro,busy:()=>busy,viewKey:()=>view,
  begin:()=>{assert.equal(busy,false);busy=true;},end:()=>{busy=false;},library:()=>({activeGameId:id}),endpoints,
  gameRead:async o=>{assert.equal(o.strict,true);return structuredClone(g);},worldRead:async o=>{assert.equal(o.strict,true);return structuredClone(w);},
  mapRead:async url=>{assert.equal(url,endpoints.regionsGeojson);return structuredClone(m);},unseen:()=>new Set(unseen?["hidden"]:[]),wars:()=>war,
  makeId:()=>"unit-admin-test",now:()=>at,
  mutate:async (fn,opts)=>{commitCalls++;assert.equal(opts.strictRead,true);assert.equal(opts.expectedGameId,"campaign-a");assert.equal(opts.expectedActor.gameDate,game.gameDate);const result=await fn(structuredClone(w));w=result;writeCount++;return structuredClone(w);}});
 return {svc,get world(){return w;},get writes(){return writeCount;},get commits(){return commitCalls;},get busy(){return busy;},
   changeWorld:x=>w=x,changeGame:x=>g=x,changeMap:x=>m=x,changeView:x=>view=x,changeId:x=>id=x,allowed:x=>allowed=x,shared:x=>shared=x,readOnly:x=>ro=x,setBusy:x=>busy=x,unseen:x=>unseen=x};
}
test("native service read-only load/review, exact apply, captured actor and one world receipt",async()=>{
 const f=fixture(),before=JSON.stringify(f.world);
 const context=await f.svc.load(),p=await f.svc.review(context.context,draft);
 assert.equal(JSON.stringify(f.world),before);assert.equal(f.writes,0);assert.equal(f.commits,0);
 const result=await f.svc.apply(p);assert.deepEqual(result.unit,p.unit);assert.deepEqual(result.receipt,p.receipt);
 assert.equal(f.writes,1);assert.equal(f.busy,false);
 await assert.rejects(f.svc.apply(p),/already exists/);assert.equal(f.writes,1);assert.equal(f.busy,false);
});
test("private, shared, reveal, campaign and actor guards refuse without a write",async()=>{
 const f=fixture();
 for(const change of [f.allowed,f.shared,f.readOnly,f.setBusy,f.unseen]){
  const negative=change===f.allowed;change(!negative);
  await assert.rejects(f.svc.load());change(negative);
 }
 const c=await f.svc.load(),p=await f.svc.review(c.context,draft);
 f.changeGame({...game,round:2,gameDate:"1912-01-02"});await assert.rejects(f.svc.apply(p),/clock changed/);
 f.changeGame(game);f.changeView("view-b");await assert.rejects(f.svc.apply(p),/context changed/);
 f.changeView("view-a");f.changeId("campaign-b");await assert.rejects(f.svc.apply(p),/context changed/);
 assert.equal(f.writes,0);assert.equal(f.busy,false);
});
test("fresh terrain, owner and exact preview revalidation inside native mutation; no stale write",async()=>{
 const f=fixture(),c=await f.svc.load(),p=await f.svc.review(c.context,draft);
 f.changeWorld(worldOf({regionOwnershipOverrides:{es:"France"}}));
 await assert.rejects(f.svc.apply(p),/context changed/);
 f.changeWorld(worldOf());f.changeMap({...geo,features:geo.features.filter(x=>x.properties.id!=="es")});
 await assert.rejects(f.svc.apply(p),/correct terrain/);
 f.changeMap(geo);await assert.rejects(f.svc.apply({...p,unit:{...p.unit,strength:99}}),/context changed/);
 assert.equal(f.writes,0);assert.equal(f.busy,false);
});
test("UI is separate from pending deployment and map position selection never applies a formation",()=>{
 const ui=fs.readFileSync(new URL("../Game/GameUI/AdminFormationPanel.jsx",import.meta.url),"utf8");
 const map=fs.readFileSync(new URL("../Game/Map/Nations.jsx",import.meta.url),"utf8");
 const forces=fs.readFileSync(new URL("../Game/GameUI/forces.jsx",import.meta.url),"utf8");
 assert.match(forces,/PRIVATE_BUILD&&<AdminFormationPanel/);
 assert.match(ui,/await reviewAdminFormation/);assert.match(ui,/await applyAdminFormation\(review\)/);
 assert.match(map,/if \(mode.kind === "admin-create"\) \{\s*clearInteractionMode\(\);\s*mode.onPoint\?\.\(\{lng:clicked.lng,lat:clicked.lat\}\);\s*return;/);
 assert.doesNotMatch(ui,/deployUnit|writeWorldState|mutateWorldState|callAI/);
});
