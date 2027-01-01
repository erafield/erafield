/*! erafield | Maritime trade regression checks. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { applyFleetOp,cleanFleetOp } from "./fleetOps.js";
import { shippingDay } from "./maritimeTraffic.js";
import { passageAt,shippingSurvey } from "./maritimeRoutes.js";
import { afterMaritimeTurn,maritimeOrders,shipRestrictions,readTraffic } from "./maritimeRules.js";
import { normalizeWorldState } from "../gameState.js";
import { warSettingsOf } from "../warSettings.js";
import { withBlockadeEconomy } from "../../Game/AI/frontApply.js";
import { syntheticMap } from "../fronts/syntheticMap.js";
import { buildWorldGrid } from "../fronts/worldGrid.js";
import { makePeace } from "../../Game/AI/warAndPeace.js";
import { runCampaignSea,applyFrontUnitChanges } from "../../Game/AI/frontTurn.js";

const date="2026-01-01",to=[5.5,52.5], war={id:"war",name:"Marine conflict",status:"active",sideA:["Aland"],sideB:["Borduria"],startedDate:date};
const gate={name:"North passage",lng:to[0],lat:to[1],radius:85};
const base={wars:[war],units:["Aland","Neutralia"].map((ownerCode,i)=>({id:"fleet"+i,type:"naval",strength:90,name:"Squadron",ownerCode,lng:5.5,lat:52.5,status:"idle",posture:"holding"}))};
const send=(order,i=0,world=base,other={})=>applyFleetOp(world,cleanFleetOp({op:"station",order,unit:"fleet"+i,to,warId:war.id,...other}),
 {date,player:base.units[i].ownerCode,chart:{sea:()=>true,joins:()=>true}});
const closed=send("restrict").world;
const protectedSea=send("screen",1,closed).world;
const grant=(target,defence)=>({id:"t",startedDate:date,type:"military_cooperation",status:"active",parties:["Aland",target],effects:{defence}});
const simulated=(world,clocks=new Map(),bypass=0)=>{
 const place={...gate,links:[{from:"Borduria",to:"Neutralia",local:true,bypass}]};
 return shippingDay({...world,grid:{km:()=>0}},world.units,world.maritimeOrders,date,clocks,()=>place);
};

test("a naval order survives normalization but stale orders, duplicate fleets and unauthorized wars fail",()=>{
 assert.equal(normalizeWorldState(closed).maritimeOrders[0].mission,"restrict");
 assert.ok(send("restrict",1).error);
 assert.ok(send("restrict",0,base,{warId:"other"}).error);
 assert.ok(send("restrict",0,{...base,wars:[]}).error);
 assert.ok(send("screen",1,{...base,wars:[]}).world);
 assert.ok(send("screen",0,{...base,warSettings:{maritime:{trade:false}}}).error);
 assert.equal(maritimeOrders(closed.maritimeOrders,[{...base.units[0],sunk:true},...base.units]).length,0);
 assert.equal(maritimeOrders([{...closed.maritimeOrders[0],owner:"Foreign"}],base.units).length,0);
 assert.equal(readTraffic({date,lanes:[{...gate,flow:90,diverted:11}]}).lanes.length,0);
});

test("screening mitigates risk without joining the war, alternate routes deliver cargo, and refit suspends interdiction",()=>{
 const a=simulated(closed), b=simulated(protectedSea), c=simulated(closed,new Map(),.8);
 assert.ok(a.report.lanes[0].flow< b.report.lanes[0].flow);
 assert.ok(c.report.lanes[0].diverted>0);
 assert.ok(c.pressure[0].pressure<a.pressure[0].pressure);
 assert.equal(a.pressure.length,2);
 assert.deepEqual(protectedSea.wars,base.wars);
 assert.equal(simulated(closed,new Map([["fleet0",{}]])).pressure.length,0);
 assert.equal(simulated({...closed,units:[{...closed.units[0],lng:80}],wars:[]}).pressure.length,0);
});

test("passage exemptions, blockade relief and cancellation are specific to the named counterpart",()=>{
 const exempt={...closed,agreements:[grant("Neutralia",{passage:true})]};
 assert.equal(simulated(exempt).pressure.length,0);
 assert.equal(simulated({...exempt,agreements:[grant("Other",{passage:true})]}).pressure.length,2);
 const may=shipRestrictions({...base,agreements:[grant("Borduria",{liftBlockade:true})]},[]);
 assert.equal(may({id:"b",owner:"Aland"},"Borduria",date),false);
 assert.equal(may({id:"b",owner:"Aland"},"Other",date),true);
 const peace=afterMaritimeTurn({...closed,wars:[{...war,status:"ceasefire"}]},date);
 assert.equal(peace.maritimeOrders.length,0);
 assert.equal(peace.pendingUnitOrders.length,0);
 assert.equal(peace.units[0].posture,"holding");
 const arrived=afterMaritimeTurn(closed,date);
 assert.equal(arrived.pendingUnitOrders.length,0);
 assert.equal(arrived.maritimeOrders.length,1);
 assert.equal(applyFleetOp(arrived,{op:"stand",unit:"fleet0"},{player:"Aland",date}).world.maritimeOrders.length,0);
});

test("losses charged once per market and day, even with multiple blockades",()=>{
 const before={countryStats:{Neutralia:{economy:{gdp:1e10,budgetBalance:2}}}};
 const charged=[];
 const patch=(w,name,p)=>charged.push([name,p.economy.gdp]);
 const row=simulated(closed);
 withBlockadeEconomy(before,{sea:{blockadeDays:[[{country:"Neutralia",pressure:.01}]],trafficDays:[row]}},patch);
 withBlockadeEconomy(before,{sea:{blockadeDays:[[]],trafficDays:[row]}},patch);
 assert.deepEqual(charged[0],charged[1]);
 assert.equal(charged.length,2);
 assert.ok(charged[0][1]<1e10);
});

test("peace between turns ends restrictions, preserves neutral escorts and transfers no ground",()=>{
 const before={...protectedSea,regionOwnershipOverrides:{a:"Aland",b:"Borduria"}};
 const result=makePeace(before,{warId:war.id,from:"Aland",to:"Borduria",terms:{territory:"as held"},date:"2026-01-03",round:3});
 assert.equal(result.wars[0].status,"ended");
 assert.equal(result.maritimeOrders.length,1);
 assert.equal(result.maritimeOrders[0].mission,"screen");
 assert.deepEqual(result.regionOwnershipOverrides,before.regionOwnershipOverrides);
});

test("designer overrides round-trip and sea orders move only on the sea chart",()=>{
 const map=syntheticMap({layout:["AAAA~~~BBBBB","A~AA~~~BBBBB","AAAA~~~BBBBB","AAAABBBBBBBB"],
   legend:{A:"Aland",B:"Borduria","~":null},west:0,north:54,step:1,key:"coast"});
 const grid=buildWorldGrid(map.regions,{step:.5});
 const config=warSettingsOf({warSettings:{maritime:{passages:[gate,gate,{...gate,name:"Bad",radius:-1}]}}});
 assert.deepEqual(config.maritime.passages,[gate]);
 assert.equal(passageAt(grid,gate,config.maritime.passages).name,gate.name);
 assert.equal(shippingSurvey({grid,maritime:{trade:false}}),null);
 const units=[{...closed.units[0],lng:5.2,lat:53.4}];
 const paused=runCampaignSea({...closed,grid,units,controllerOf:map.controllerOf,fromDate:date,days:2,speedAt:()=>0},{campaign:"chart"});
 assert.equal(applyFrontUnitChanges(units,paused.unitChanges)[0].lng,units[0].lng);
 const end=runCampaignSea({...closed,grid,units,controllerOf:map.controllerOf,fromDate:date,days:2},{campaign:"chart"});
 assert.equal(end.trafficDays.length,2);
 const ship=applyFrontUnitChanges(units,end.unitChanges)[0];
 assert.equal(ship.lng,5.5);
 assert.equal(ship.lat,52.5);
});
