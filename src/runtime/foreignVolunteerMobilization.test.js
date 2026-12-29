/*! erafield | Volunteer call-ups in direct diplomacy. AGPL-3.0-or-later. */
import { seedRosters, slotId } from "./nationalRoster.js";
import { warSettingsOf } from "./warSettings.js";
import assert from "node:assert/strict";
import test from "node:test";
import { activateStanding, advanceForeignForces, stationedForces } from "./foreignForces.js";
import { normalizeWorldState } from "./gameState.js";
import { resourcesOf } from "./warResources.js";
import { nationalServiceCosts } from "./formationIntake.js";
import { frontWorldReaders } from "../Game/AI/frontTurn.js";
import { beginGroundDay, endGroundDay, groundSnapshot } from "./fronts/groundEquipment.js";
import { encodeTroops } from "./fronts/codec.js";
import { addGameDays } from "./gameDates.js";

const sender = "Republic of Poland", host = "Ukraine", date = "2026-01-01";
const war = { id:"defence", startedDate:date, status:"active", sideA:["Russia"], sideB:[host] };
const deal = (to=host, id=war.id) => ({id:"deal-"+id, type:"military_cooperation", title:"Volunteer assistance",
  startedDate:date, parties:[sender,to], status:"active", effects:{months:0,defence:{volunteers:2,warId:id}}});
const world = (changes={}) => ({
  ownerCodes:[sender,host,"Russia"], polityOverrides:{[sender]:{population:37240000,military:{land:65,readiness:71}}},
  wars:[war], agreements:[deal()], warSettings:{menPerCounter:1000}, units:[], battlefields:[], ...changes,
});
const map = {
  locate:x=>x<21?"west":x<=21.5?"center":"east", holderOf:k=>({west:sender,center:host,east:"Latvia"})[k],
  cities:[{name:"Home",capital:true,lng:20.9,lat:51.2},{name:"Host",lng:21.3,lat:51.2},{name:"Ally",lng:21.6,lat:51.2}],
};
const advance = (w,day=date,m=map,players=[host]) => advanceForeignForces(w,day,{landingMap:m},
  {players,readers:frontWorldReaders(w)});
const reload = w => normalizeWorldState(JSON.parse(JSON.stringify(w)));
const balance = w => resourcesOf(w.warResources,sender);
const forces = w => w.units.filter(u=>u.ownerCode===sender);
const existing = (n=1) => ({id:"inf-"+n,ownerCode:sender,source:"scenario",type:"infantry",name:"Guard "+n,
  status:"idle",strength:100,lng:20.9,lat:51.2,frontService:{kind:"home",personnel:1000}});
const kit = (n=12) => ({menPerCounter:1000,groundEquipment:[{owner:sender,stock:{transport:n,artillery:2},
  templates:{infantry:{transport:6,artillery:1}}}]});

test("An empty AI roster raises just two paid formations, trains, travels and reloads under sender command",()=>{
  const initial=world(), next=advance(initial);
  assert.equal(initial.units.length,0);
  assert.equal(forces(next).length,2);
  assert.equal(balance(next),84);
  assert.equal(nationalServiceCosts(next).get(sender.toLowerCase()).monthly,6);
  assert.equal(new Set(next.units.map(u=>u.id)).size,2);
  assert.deepEqual(next,advance(initial));
  const arrival=next.units[0].frontService.post.arrive;
  assert.ok(arrival>"2026-01-08");
  const saved=reload(next);
  assert.equal(saved.agreements.length,1);
  for(const u of forces(saved)){
    assert.equal(u.frontService.readyOn,"2026-01-08");
    assert.equal(u.frontService.personnel,1000);
    assert.equal(u.frontService.post.warId,war.id);
    assert.equal(u.frontService.post.kind,"volunteers");
    assert.equal(u.frontService.post.host,host);
    assert.equal(u.lng,20.9);
  }
  const training=advance(saved,"2026-01-07");
  assert.equal(balance(training),84);
  assert.equal(forces(training).length,2);
  assert.ok(stationedForces(training,host).every(r=>r.guest));
  assert.deepEqual(advance(training,arrival),advance(saved,arrival));
  const arrived=advance(reload(training),arrival);
  assert.ok(forces(arrived).every(u=>u.lng===21.3&&!u.frontService.post.arrive));
  assert.deepEqual(arrived.wars[0].sideB,[host]);
  assert.equal(balance(advance(arrived,addGameDays(arrival,1))),84);
});

test("A veteran is sent first, only the shortage is raised and paid training is reused",()=>{
  const partial=advance(world({units:[existing()]}));
  assert.equal(partial.units.length,2);
  assert.equal(balance(partial),92);
  assert.ok(partial.units[0].frontService.post.arrive < partial.units[1].frontService.readyOn);
  assert.equal(balance(advance(world({units:[existing(),existing(2)]}))),100);
  const trainee={...existing(2),frontService:{kind:"recruit",personnel:1000,raisedOn:date,readyOn:"2026-01-08"}};
  assert.equal(balance(advance(world({units:[trainee,existing()]}))),100);
});

test("No blank cheque for missing population, manpower, resource shortages or scenario restrictions",()=>{
  for (const changes of [{polityOverrides:{}},{countryStats:{[sender]:{population:{total:500}}}},
    {warResources:[{country:sender,value:7}]},{allowedUnitTypes:["naval"]},
    {polityOverrides:{[sender]:{population:37240000,military:{land:0}}}}]){
    const before=world(changes);
    assert.equal(advance(before),before);
  }
  const partial=advance(world({warResources:[{country:sender,value:8}]}));
  assert.equal(partial.units.length,1);
  assert.equal(balance(partial),0);
  assert.equal(advance(partial,"2026-01-02").units.length,1);
});

test("No forced enlistment for a human, an ordinary posting, missing consent, peace or an impossible trip",()=>{
  const current=world();
  assert.equal(advance(current,date,map,[host,sender]),current);
  assert.equal(advance(current,date,map,[]),current);
  for (const changes of [{agreements:[]},{agreements:[{...deal(),status:"drafted"}]},
    {agreements:[{...deal(),effects:{defence:{posting:2}}}]},{wars:[{...war,status:"ended"}]},
    {agreements:[{...deal(),endedDate:"2026-01-08"}]},{wars:[{...war,sideB:[host,sender]}]}]){
    const before=world(changes);
    assert.equal(advance(before),before);
  }
  assert.equal(advance(current,date,{...map,cities:[]}),current);
  assert.equal(advance(current,date,{...map,locate:x=>x>21&&x<21.2?"east":map.locate(x)}),current);
});

test("Training occupies the shared national cap. Cancellation at home keeps the paid troops and stops travel",()=>{
  const both=world({wars:[war,{...war,id:"other",sideB:["Latvia"]}],agreements:[deal(),deal("Latvia","other"),
    {...deal(),id:"corridor",effects:{defence:{transit:true}}}]});
  const sent=advance(both);
  assert.equal(sent.units.length,3);
  assert.equal(balance(sent),76);
  const home=advance({...sent,agreements:[]},"2026-01-02");
  assert.ok(home.units.every(u=>!u.frontService.post && u.lng===20.9 && u.frontService.readyOn==="2026-01-08"));
  assert.equal(balance(home),76);
});

test("Tracked kit limits new formations, stays issued in transit and is never charged twice",()=>{
  for (const [stock,expected] of [[0,0],[6,1],[12,2]]) {
    const next=advance(world({warSettings:kit(stock)}));
    assert.equal(next.units.length,expected);
    assert.equal(balance(next),100-8*expected);
    if (!expected) continue;
    const saved=reload(next);
    const run={input:saved,battles:[],dateOf:day=>addGameDays(date,day)};
    beginGroundDay(run,1);
    endGroundDay(run,1);
    const ledger=groundSnapshot(run);
    const row=ledger.stocks.find(r=>r.kind==="transport");
    assert.deepEqual([row.stock,row.serviceable,row.required,row.issued],[0,stock,stock,stock]);
    const again=advance({...saved,groundEquipment:ledger},"2026-01-02");
    assert.equal(again.units.length,expected);
    assert.equal(balance(again),balance(next));
  }
});

test("A finite pool is shared with the existing roster, even before training finishes",()=>{
  const poor=world({warSettings:{menPerCounter:1000,manpowerShare:10},
    polityOverrides:{[sender]:{population:15000,military:{land:50,manpowerShare:10}}}});
  const sent=advance(poor);
  assert.equal(sent.units.length,1);
  assert.equal(balance(sent),92);
  assert.equal(advance(sent,"2026-01-03").units.length,1);
  assert.equal(balance(advance({...poor,units:[existing()]})),100);
  const revoked=advance({...sent,agreements:[]},"2026-01-02");
  const restored=advance({...revoked,agreements:[deal()]},"2026-01-03");
  assert.equal(restored.units[0].id,sent.units[0].id);
  assert.equal(restored.units[0].frontService.post.host,host);
  assert.equal(balance(restored),92);
});

test("An authored map with no cities still requires verified home and host land",()=>{
  const grid={ids:["","west","center"],region:[1,2],centreOf:i=>i?[21.3,51.2]:[20.9,51.2]};
  const blank={...map,cities:[],grid};
  const next=advance(world(),date,blank);
  assert.equal(next.units.length,2);
  assert.equal(next.units[0].regionId,"west");
  assert.equal(next.units[0].frontService.post.region,"center");
  const missing=advance(world(),date,{...blank,grid:{...grid,centreOf:()=>[21.3,51.2]}});
  assert.equal(missing.units.length,0);
});

test("Active field equipment cannot be spent twice, including before the first supply report",()=>{
  const front={name:"Other front",status:"standing",sides:[[sender],["Other"]],
    troops:[encodeTroops([{x:1,y:1,strength:100,owner:0,kind:0,dig:0,state:0}]),""],named:[]};
  const start=world({warSettings:kit(12),battlefields:[front]});
  const sent=advance(start);
  assert.equal(sent.units.length,1);
  assert.equal(balance(sent),92);
  assert.equal(advance(sent,"2026-01-02").units.length,1);
  const run={input:sent,dateOf:n=>addGameDays(date,n),battles:[{status:"active",sides:[[sender],[host]],named:[{unitId:sent.units[0].id,s:1,i:0,sender}],
    troops:[[{kind:0,owner:0,strength:100}],[{kind:0,owner:0,strength:100,sender}]]}]};
  beginGroundDay(run,1);
  endGroundDay(run,1);
  const stock=groundSnapshot(run).stocks.find(r=>r.kind==="transport");
  assert.equal(stock.required,12);
  assert.equal(stock.serviceable+stock.stock,12);
});

test("A refused order, missing destination or expired grant never charges a provisional recruit",()=>{
  const wrong=world({warSettings:kit(12),agreements:[{...deal(),endedDate:"2026-01-09"}]});
  assert.equal(advance(wrong),wrong);
  const unaffordable=world({warSettings:kit(0)});
  assert.equal(advance(unaffordable),unaffordable);
  const held=world({warSettings:kit(12),units:[existing()]});
  const next=advance(held);
  assert.equal(next.units.length,2);
  assert.equal(next.groundEquipment.stocks.find(r=>r.kind==="transport").required,12);
});

test("One ready standing formation and one paid trainee share a grant without double billing",()=>{
  const base=world({rosterPending:true,warSettings:{...kit(),standingForces:{overrides:[{country:sender,count:1}]}}});
  const ready=seedRosters(base,date,frontWorldReaders(base),warSettingsOf(base),()=>1000);
  assert.equal(ready.nationalRosters[0].ready,1);
  assert.equal(advance(ready,date,map,[sender]).nationalRosters[0].used,0);
  const next=advance(ready);
  assert.equal(next.units.length,2);
  assert.equal(next.nationalRosters[0].used,1);
  assert.equal(next.units.filter(u=>u.frontService.readyOn).length,1);
  assert.equal(balance(next),92);
  assert.equal(next.groundEquipment.stocks.find(r=>r.kind==="transport").stock,0);
  const again=advance(reload(next));
  assert.equal(again.units.length,2);
  assert.equal(balance(again),92);
  assert.equal(again.nationalRosters[0].used,1);
});
test("A route or equipment failure cannot consume a standing identity",()=>{
  const base=world({rosterPending:true,warSettings:kit(6)});
  const ready=seedRosters(base,date,frontWorldReaders(base),warSettingsOf(base),()=>1000);
  assert.equal(ready.nationalRosters[0].count,1);
  const empty=advance({...ready,warSettings:kit(0)});
  assert.equal(empty.nationalRosters[0].used,0);
  assert.equal(empty.units.length,0);
  assert.equal(balance(empty),100);
  assert.equal(advance(ready,date,{...map,cities:[]}).nationalRosters[0].used,0);
});

test("Standing infantry awaiting orders retains issued equipment overnight",()=>{
  const base=world({rosterPending:true,warSettings:kit(6)});
  const ready=seedRosters(base,date,frontWorldReaders(base),warSettingsOf(base),()=>1000);
  const called=activateStanding(ready,{country:sender,gameDate:date},{landingMap:map},slotId(ready.nationalRosters[0]));
  const run={input:reload(called),battles:[],dateOf:n=>addGameDays(date,n)};
  beginGroundDay(run,1);
  endGroundDay(run,1);
  const row=groundSnapshot(run).stocks.find(r=>r.kind==="transport");
  assert.equal(row.stock,0);
  assert.equal(row.serviceable,6);
  assert.equal(row.required,6);
});
