/*! erafield | Campaign, diplomacy and host intake. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { applyEventImpactsToWorld,normalizeWorldState,confirmResolvedDeployments } from "./gameState.js";
import { setActiveFeatures, activeWars } from "./gameFeatures.js";
import { resourcesOf } from "./warResources.js";
import { registerForces } from "./formationRoster.js";
import { nationalServiceCosts } from "./formationIntake.js";
import { deployFor,disbandFor } from "../multiplayer/host/forces.js";
import { idlePulseUnitOps,idlePulseEvent,keepDetectedEvents } from "../Game/AI/idlePulse.js";
import { stationedForces } from "./foreignForces.js";
import { turnWarAndPeace } from "../Game/AI/warAndPeace.js";
import { planFrontMoments } from "../Game/AI/frontTurn.js";

const owner="Aland",date="2026-01-01",player="Borduria";
const chart={landingMap:{
  cities:[{name:"Home",lng:22,lat:52,population:300000}],
  locate:(x,y)=>y>=50?(x<30?"a":"b"):"", holderOf:id=>id==="a"?owner:player
},sea:(_,lat)=>lat<50,landNear:(_owner,_lng,lat)=>lat>48,coastOff:()=>[21,49]};
const world=(units=[])=>normalizeWorldState({units,warSettings:{capabilities:[{country:owner,aircraft:32}],menPerCounter:1000}});
const spawn=(id,type="infantry",lng=22,lat=52)=>({op:"spawn",unit:{ownerCode:owner,name:id||"Home guard",id,type,lng,lat,
  source:"scenario",strength:1,personnel:999999,frontService:{kind:"home"},committedTo:"invalid",commissionedOn:"1901-01-01"}});
const entry=ops=>({id:"e1",title:"Mobilisation",date,impacts:{unitOps:ops}});
const apply=(before,ops,options={})=>applyEventImpactsToWorld({world:before,events:[entry(ops)],formationContext:{date,chart,...options}});
const funds=state=>resourcesOf(state.warResources,owner);
test("War Fronts admission is paid once, deterministic and preserved on reload",()=>{
  const start=world(),ops=[spawn(undefined)];
  const result=apply(start,ops);
  assert.equal(result.formationDecisions[0].accepted,true,JSON.stringify(result.formationDecisions));
  const unit=result.world.units[0];
  assert.equal(unit.id,apply(world(),ops).world.units[0].id);
  assert.equal(unit.source,"ai");
  assert.equal(unit.strength,100);
  assert.ok(!unit.committedTo);
  assert.deepEqual(unit.frontService,{kind:"recruit",personnel:1000,raisedOn:date,readyOn:"2026-01-08"});
  assert.equal(funds(start),100);
  assert.equal(funds(result.world),92);
  const after=turnWarAndPeace({baseWorld:start,world:result.world,days:1,date:"2026-01-02",round:2});
  assert.ok(funds(after)>=92 && funds(after)<93,"turn settlement cannot refund a call-up");
  const loaded=normalizeWorldState(JSON.parse(JSON.stringify(result.world)));
  assert.deepEqual(loaded.units[0].frontService,unit.frontService);
  const again=apply(loaded,ops);
  assert.equal(again.formationDecisions[0].accepted,false);
  assert.equal(again.world.units.length,1);
  assert.equal(funds(again.world),92);
  assert.equal(nationalServiceCosts(loaded).get("aland").monthly,3);
  assert.equal(registerForces(loaded,"2026-01-08",()=>owner).units[0].frontService.kind,"home");
});
test("no foreign foothold, forged date, player's mobilisation, unaffordable or unlocated unit",()=>{
  const ops=[spawn("One")];
  const outcomes=[
    apply(world(),[spawn("Away","infantry",35)]),apply(world(),ops,{chart:null}),
    apply(world(),ops,{fromDate:"2026-01-02"}),apply(world(),ops,{protectedOwners:[owner]}),
    apply({...world(),warResources:[{country:owner,value:1}]},ops)];
  for(const outcome of outcomes){
    assert.equal(outcome.formationDecisions[0].accepted,false,JSON.stringify(outcome.formationDecisions));
    assert.equal(outcome.world.units.length,0);
  }
});
test("AI cannot bypass readiness or edit losses, even on a later order",()=>{
  const unitId="Call-up", start=apply(world(),[spawn(unitId)]).world;
  const move={op:"move",unitId,toLng:25,toLat:52};
  assert.equal(apply(start,[move]).formationDecisions[0].accepted,false);
  const ready=registerForces(start,"2026-01-08",()=>owner);
  const orders=(ops)=>applyEventImpactsToWorld({world:ready,events:[{...entry(ops),date:"2026-01-09"}],formationContext:{chart}});
  const denied=orders([{op:"strength",unitId,strength:1},{op:"remove",unitId}]);
  assert.equal(denied.world.units[0].strength,100);
  assert.ok(denied.formationDecisions.every(d=>!d.accepted));
  const marched=orders([move]);
  assert.equal(marched.world.pendingUnitOrders[0].toLng,25);
  assert.equal(marched.world.units[0].lng,22);
});
test("an overseas contingent retains its owner, placement and headcount in peace",()=>{
  const foreign={...spawn("Posting","infantry",35).unit,source:"scenario",strength:70,status:"idle",composition:"Combined arms: 250 servicemen"};
  for(const key of ["frontService","personnel","committedTo"]) delete foreign[key];
  const posted=registerForces(world([foreign]),date,()=>player);
  assert.deepEqual(posted.units[0].frontService,{kind:"expedition",personnel:250,stationedIn:player});
  const restored=normalizeWorldState(JSON.parse(JSON.stringify(posted)));
  assert.equal(stationedForces(restored,player)[0].guest,true);
  assert.deepEqual(stationedForces(restored,owner),[]);
  assert.deepEqual(stationedForces(registerForces(restored,date,()=>owner),player),[]);
  const sent=apply(posted,[spawn("Relief","infantry",34)]);
  assert.equal(sent.formationDecisions[0].accepted,true,JSON.stringify(sent.formationDecisions));
  assert.deepEqual(sent.world.units.map(u=>u.ownerCode),[owner,owner]);
  assert.equal(sent.world.units[0].lng,35);
});
test("idle diplomacy admits only the speaker's paid formation, with no synthetic event link",()=>{
  const start=world(), own=spawn("Private"),other=spawn("Impostor");
  own.unit.ownerCode=player;
  other.unit.ownerCode="Other";
  const ops=idlePulseUnitOps(start,[own,other,spawn("Guards")],[player],{actor:owner});
  assert.equal(ops.length,1);
  const result=applyEventImpactsToWorld({world:start,events:[idlePulseEvent(date,ops)],formationContext:{chart,date}});
  const saved=keepDetectedEvents(start,result.world);
  assert.equal(saved.units[0].frontService.kind,"recruit");
  assert.ok(!saved.units[0].eventId);
  assert.equal(funds(saved),92);
});
test("events commission a real wing and fleet, and respect separate service switches",()=>{
  const ops=[spawn("Fly","air"),spawn("Sail","naval",21,49)];
  const result=apply(world(),ops);
  assert.deepEqual(result.world.units.map(u=>u.frontService.kind),["wing","fleet"],JSON.stringify(result.formationDecisions));
  assert.equal(funds(result.world),66);
  assert.ok(result.world.units.every(u=>u.commissionedOn===date));
  try{
    setActiveFeatures({fronts:{air:false,navies:false}},null);
    const off=apply(world(),ops);
    assert.equal(off.world.units.length,0);
    assert.equal(funds(off.world),100);
  }finally{setActiveFeatures(null,null);}
});
test("host recruitment uses the seat, including an empty roster, and rejects legacy removal",()=>{
  const options={wars:activeWars(),date,chart,unitId:"h1",orderId:"q1",at:date};
  const proposed={...spawn("Host").unit,ownerCode:player};
  const result=deployFor({world:{},actions:[]},owner,proposed,options);
  assert.ok(result.world,result.error);
  assert.equal(result.world.units[0].frontService.kind,"recruit");
  assert.equal(result.world.units[0].ownerCode,owner);
  assert.equal(funds(result.world),92);
  assert.equal(result.actions.length,0);
  assert.ok(disbandFor(result,owner,"h1",options).error);
});
test("a named call-up and an anonymous reinforcement in the same event cannot double the troops",()=>{
  const order={side:owner,battlefield:"Test",order:"reinforce",eventIds:["e1"]};
  const run=orders=>planFrontMoments({events:[entry([spawn("First")])],frontOrders:orders});
  assert.equal(run([order]).length,0);
  assert.equal(run([{...order,side:player}]).length,1);
  assert.equal(run([{...order,mark:"scenario"}]).length,1);
  assert.equal(run([{...order,now:true}]).length,1);
});
test("old pending requests cannot become free divisions when the switch changes",()=>{
  const old=world([{id:"waiting",name:"Waiting",type:"infantry",lng:22,lat:52,ownerCode:owner,source:"player",status:"pending"}]);
  const actions=[{unitRevert:{unitId:"waiting",remove:true}}];
  assert.equal(confirmResolvedDeployments(old,actions),old);
  const options={formationContext:{date,chart}};
  const next=confirmResolvedDeployments(old,actions,options);
  assert.equal(funds(next),92);
  assert.equal(next.units.length,1);
  assert.equal(next.units[0].id,"waiting");
  assert.equal(next.units[0].frontService.kind,"recruit");
  assert.equal(confirmResolvedDeployments(next,actions,options),next);
});
test("old wing and fleet proposals also pay and wait when War Fronts resumes",()=>{
  const units=["air","naval"].map(type=>({id:type,name:type,type,ownerCode:owner,source:"player",status:"pending",lng:22,lat:type==="air"?52:49}));
  const result=confirmResolvedDeployments(world(units),[],{queuedActions:[],formationContext:{date,chart}});
  assert.equal(funds(result),66);
  assert.deepEqual(result.units.map(u=>u.frontService.readyOn),["2026-01-08","2026-01-11"]);
});
test("temporary ships get no combat record and cannot replace a real fleet",()=>{
  const civilian=spawn("Ferry","infantry",21,49);
  civilian.unit.storyVessel=true;
  const result=apply(world(),[civilian]);
  assert.equal(funds(result.world),100);
  const ship=result.world.units[0];
  assert.ok(ship.covert && ship.storyVessel && !ship.frontService && ship.expiresRound>0);
  assert.equal(ship.type,"naval");
  const military=apply(world(),[spawn("Ferry","naval",21,49)]).world;
  const again=apply(military,[civilian]);
  assert.equal(again.formationDecisions[0].accepted,false);
  assert.equal(again.world.units[0].frontService.kind,"fleet");
});
test("only disabled War Fronts falls back to the original map operations",()=>{
  try{
    setActiveFeatures({fronts:{battlefields:false}},null);
    const result=apply(world(),[spawn("First")],{chart:null});
    assert.equal(result.world.units.length,1);
    assert.ok(!result.world.units[0].frontService);
    assert.equal(funds(result.world),100);
  }finally{setActiveFeatures(null,null);}
});
