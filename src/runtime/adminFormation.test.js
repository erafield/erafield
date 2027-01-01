import {prepareFormationChanges} from "./formationChanges.js";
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
 const authored=[...many,{...row,id:"extra",name:"Additional Guard"}];
 const native=plan(worldOf({units:authored}),{},{wars:{...war,battlefields:true}});
 assert.deepEqual(native.world.units.slice(0,-1),authored);
 const ambient=many.map(unit=>({...unit,source:"ai"}));
 assert.throws(()=>plan(worldOf({units:ambient})),/formation limits/);
 const defeated={...row,id:"defeated",name:"Defeated",strength:0,status:"defeated"};
 assert.throws(()=>plan(worldOf({units:[defeated]})),/alter existing formations/);
 const far=worldOf({units:[{...row,name:"Other",lng:6,lat:41}]});
 assert.throws(()=>plan(far,{type:"garrison",lng:3,lat:47},{rows:adminFormationMap({...geo,features:[...geo.features,polygon("far","France",-120,35)]},far),draft:{...draft,type:"garrison",lng:-119,lat:36}}),/did not accept/);
});
function fixture(settings=war){
 let actions=[];
 let w=worldOf(),g=structuredClone(game),m=structuredClone(geo),id="campaign-a",view="view-a",allowed=true,shared=false,ro=false,busy=false,unseen=false,commitCalls=0,writeCount=0;
 const endpoints={game:"a/game",regionsGeojson:"a/map"};
 const svc=createAdminFormationService({actionsRead:async()=>structuredClone(actions),allowed:()=>allowed,shared:()=>shared,readOnly:()=>ro,busy:()=>busy,viewKey:()=>view,
  begin:()=>{assert.equal(busy,false);busy=true;},end:()=>{busy=false;},library:()=>({activeGameId:id}),endpoints,
  gameRead:async o=>{assert.equal(o.strict,true);return structuredClone(g);},worldRead:async o=>{assert.equal(o.strict,true);return structuredClone(w);},
  mapRead:async url=>{assert.equal(url,endpoints.regionsGeojson);return structuredClone(m);},unseen:()=>new Set(unseen?["hidden"]:[]),wars:()=>settings,
  makeId:()=>"unit-admin-test",now:()=>at,
  mutate:async (fn,opts)=>{commitCalls++;assert.equal(opts.strictRead,true);assert.equal(opts.expectedGameId,"campaign-a");assert.equal(opts.expectedActor.gameDate,game.gameDate);const result=await fn(structuredClone(w));w=result;writeCount++;return structuredClone(w);}});
 return {svc,queue:rows=>actions=rows,get world(){return w;},get writes(){return writeCount;},get commits(){return commitCalls;},get busy(){return busy;},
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

const roster=()=>worldOf({units:[
 {id:"a",name:"Guard",ownerCode:"Spain",type:"infantry",lng:6,lat:41,strength:75,regionId:"es",posture:"patrol",orderId:"oa"},
 {id:"b",name:"Kerry",ownerCode:"France",type:"infantry",lng:3,lat:47,strength:50,regionId:"fr",posture:"transit",status:"moving"},
],pendingUnitOrders:[
 {id:"oa",unitId:"a",kind:"patrol",toLng:6,toLat:41,radiusKm:90},
 {id:"ob",unitId:"b",kind:"move",toLng:6,toLat:41},
]});
function change(world,draft,extra={}){
 return prepareFormationChanges({world,game,actions:[],rows:adminFormationMap(geo,world),wars:war,
    draft:{selected:[world.units[0]],...draft},id:"review",at,...extra});
}
test("War Fronts keeps service, posting and personnel consistent through administrative review",()=>{
 const wars={...war,battlefields:true};
 const base=plan(worldOf(),{personnel:250},{wars}).world;
 const run=draft=>change(base,draft,{wars}).world.units[0];
 assert.equal(base.units[0].frontService.personnel,250);
 assert.equal(base.units[0].frontService.kind,"home");
 assert.equal(run({op:"move",lng:3,lat:47}).frontService.kind,"expedition");
 assert.equal(run({op:"transfer",owner:"France"}).frontService.kind,"expedition");
 assert.equal(run({op:"edit",patch:{type:"armor"}}).frontService.personnel,250);
 assert.throws(()=>run({op:"edit",patch:{type:"air"}}),/correct service/);
 assert.throws(()=>plan(worldOf(),{personnel:1000001},{wars}),/Personnel/);
 assert.throws(()=>plan(worldOf(),{personnel:50,type:"air"},{wars}),/Personnel/);
 const legacy=plan(worldOf(),{},{wars:{...war,battlefields:false}}).world;
 assert.equal(change(legacy,{op:"edit",patch:{type:"air"}},{wars:{...war,battlefields:false}}).world.units[0].type,"air");
});

test("Force Manager condition edits survive save and restore, preserve posting, and are reviewed exactly",async()=>{
 const wars={...war,battlefields:true};
 const base=plan(worldOf(),{personnel:250},{wars}).world;
 const details={personnel:2400,training:80,readiness:75,fatigue:12,entrenchment:30,supply:94};
 const edit={op:"edit",patch:{details,note:"Hold here"}};
 const updated=change(base,edit,{wars}).world;
 const unit=updated.units[0];
 assert.equal(base.units[0].frontService.personnel,250);
 assert.equal(unit.personnel,2400);
 assert.equal(unit.frontService.personnel,2400);
 assert.equal(unit.frontService.kind,"home");
 assert.equal(unit.note,"Hold here");
 const {personnel,...condition}=details;
 assert.deepEqual(unit.frontService.condition,condition);
 assert.deepEqual(normalizeWorldState(updated).units[0],unit);
 const clear={training:100,readiness:100,fatigue:0,entrenchment:0,supply:100};
 assert.equal(change(updated,{op:"edit",patch:{details:clear}},{wars,id:"reset"}).world.units[0].frontService.condition,undefined);
 const f=fixture(wars);
 f.changeWorld(worldOf({units:base.units}));
 const reviewed=await f.svc.reviewChange("view-a",{...edit,selected:f.world.units});
 assert.equal(f.writes,0);
 const altered=structuredClone(reviewed);
 altered.draft.patch.details.supply=0;
 await assert.rejects(f.svc.applyChange(altered));
 assert.equal(f.writes,0);
 await f.svc.applyChange(reviewed);
 assert.deepEqual(f.world.units[0],unit);
 assert.equal(f.writes,1);
 const legacy=plan(worldOf(),{},{wars:war}).world;
 assert.equal(change(legacy,edit,{wars}).world.units[0].frontService.personnel,2400);
 assert.throws(()=>change(legacy,edit),/ground formation/);
 for(const details of [null,{},[],{supply:101},{training:-10},{personnel:0},{personnel:1.5},{readiness:"10"},{post:{}}]){
  assert.throws(()=>change(base,{op:"edit",patch:{details}},{wars}));
 }
 for(const fields of [{committedTo:"war"},{frontService:{kind:"home",post:{}}},{covert:true},{source:"ai",frontService:undefined}]){
  const copy=structuredClone(base);
  Object.assign(copy.units[0],fields);
  assert.throws(()=>change(copy,edit,{wars}));
 }
});

test("cancel order can be reviewed alone without editing the formation",()=>{
 const w=roster(),edit={op:"edit",patch:{},cancelOrder:true};
 assert.deepEqual(change(w,edit).world.pendingUnitOrders,[w.pendingUnitOrders[1]]);
 assert.throws(()=>change(w,{...edit,cancelOrder:false}));
});

test("a reviewed edit can change composition and posture while resolving an order explicitly",()=>{
 const w=roster(),edit={op:"edit",patch:{composition:"Two batteries",posture:"holding"}};
 assert.throws(()=>change(w,edit),/retain or cancel/);
 const kept=change(w,{...edit,keepOrder:true});
 assert.deepEqual(kept.world.pendingUnitOrders,w.pendingUnitOrders);
 const p=change(w,{...edit,cancelOrder:true});
 assert.deepEqual(p.world.pendingUnitOrders,[w.pendingUnitOrders[1]]);
 assert.equal(p.world.units[0].orderId,"");
 assert.equal(p.world.units[0].posture,"holding");
 assert.equal(p.world.units[0].composition,"Two batteries");
 assert.equal(w.units[0].posture,"patrol");
 for(const patch of [{posture:"invented"},{ownerCode:"France"},{strength:1.9},{status:"pending"},{composition:"a".repeat(201)}])
   assert.throws(()=>change(w,{op:"edit",patch}));
});
test("bulk adjustment and reinforcement preserve orders and positions, reject duplicate, stale and pending units",()=>{
 const w=roster(),draft={selected:w.units,op:"strength",strength:80};
 const next=change(w,draft).world;
 assert.deepEqual(next.units,w.units.map(u=>({...u,strength:80,updatedAt:at})));
 assert.deepEqual(next.pendingUnitOrders,w.pendingUnitOrders);
 assert.deepEqual(change(w,{...draft,op:"reinforce"}).world.units.map(u=>u.strength),[100,100]);
 assert.throws(()=>change(w,{...draft,selected:[w.units[0],w.units[0]]}));
 assert.throws(()=>change(w,{...draft,strength:101}));
 assert.throws(()=>change(next,draft,{id:"second"}),/changed/);
 for(const patch of [{committedTo:"front"},{status:"pending"}]){
   const snapshot=structuredClone(w);Object.assign(snapshot.units[1],patch);
   assert.throws(()=>change(snapshot,{...draft,selected:snapshot.units}),/battlefield|pending/);
   assert.equal(snapshot.units[0].strength,75);
 }
 assert.throws(()=>change(w,draft,{actions:[{unitRevert:{unitId:"b"}}]}),/queued/);
});
test("relocation moves patrol station and updates region, preserves reviewed movement and rejects wrong terrain",()=>{
 const w=roster(),move={op:"move",lng:3.3,lat:47.1};
 const p=change(w,move);
 assert.equal(p.world.units[0].regionId,"fr");
 assert.equal(p.world.pendingUnitOrders[0].toLng,3.3);
 assert.deepEqual(p.world.pendingUnitOrders[1],w.pendingUnitOrders[1]);
 assert.throws(()=>change(w,{...move,lng:9,lat:41}),/terrain/);
 assert.throws(()=>change(w,{...move,selected:[w.units[1]]}),/retain or cancel/);
 assert.deepEqual(change(w,{...move,selected:[w.units[1]],keepOrder:true}).world.pendingUnitOrders,w.pendingUnitOrders);
});
test("transfer and disband keep unrelated orders, enforce owner restrictions and preserve provenance",()=>{
 const w=roster(),transfer={op:"transfer",owner:"France"};
 const next=change(w,transfer).world;
 assert.equal(next.units[0].ownerCode,"France");
 assert.equal(next.units[0].source,w.units[0].source);
 assert.equal(next.units[0].id,"a");
 assert.deepEqual(next.pendingUnitOrders,[w.pendingUnitOrders[1]]);
 assert.deepEqual(change(w,{op:"disband"}).world.units,[w.units[1]]);
 assert.deepEqual(change(w,{op:"disband"}).world.pendingUnitOrders,[w.pendingUnitOrders[1]]);
 for(const owner of ["Spain","Gone","Unknown","FRA"])assert.throws(()=>change(w,{...transfer,owner}));
 w.unitTypes=[{id:"guards",base:"infantry",name:"Guards",owners:["Spain"]}];w.units[0].unitType="guards";
 assert.throws(()=>change(w,transfer),/unavailable/);
});
test("serialized admin review refuses stale order, stale map, changed campaign, missing queue and replay without partial writes",async()=>{
 const x=fixture();x.changeWorld(roster());
 const request={op:"move",selected:[x.world.units[0]],lng:3.3,lat:47.1};
 const review=await x.svc.reviewChange("view-a",request);
 assert.equal(x.writes,0);
 x.world.pendingUnitOrders[0].radiusKm=100;
 await assert.rejects(x.svc.applyChange(review),/changed/);
 x.world.pendingUnitOrders[0].radiusKm=90;
 x.changeMap({type:"FeatureCollection",features:[polygon("new","France",2,46)]});
 await assert.rejects(x.svc.applyChange(review),/changed/);x.changeMap(geo);
 x.changeId("other");await assert.rejects(x.svc.applyChange(review));x.changeId("campaign-a");
 x.queue(null);await assert.rejects(x.svc.applyChange(review),/queue/);
 x.queue([{unitRevert:{unitId:"a"}}]);await assert.rejects(x.svc.applyChange(review),/queued/);x.queue([]);
 x.shared(true);await assert.rejects(x.svc.applyChange(review));x.shared(false);
 assert.equal(x.writes,0);assert.equal(x.busy,false);
 await x.svc.applyChange(review);assert.equal(x.writes,1);
 await assert.rejects(x.svc.applyChange(review));assert.equal(x.writes,1);
});
