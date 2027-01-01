/*! erafield | Foreign stationing and limited intervention. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { applyWarUpdates, decodeWarUpdates } from "../Game/AI/nativeWarLedger.js";
import { defenceError } from "./defenceAgreements.js";
import { normalizeUnits } from "./gameState.js";
import { prepareFormationChanges } from "./formationChanges.js";
import { homeContingents } from "./foreignForces.js";
import { homeCandidates } from "./fronts/engine.js";
import { orderTroops } from "./fronts/command.js";
import { encodeTroops } from "./fronts/codec.js";
import { buildWorldGrid } from "./fronts/worldGrid.js";
import { createFrame, projectorOf } from "./fronts/frame.js";
import { runFronts } from "./fronts/engine.js";
import { enlarge, frontInput, syntheticMap } from "./fronts/syntheticMap.js";
import { decodeTroops } from "./fronts/codec.js";
import { normalizeBattlefields } from "./fronts/record.js";
import { ownTroopsOf } from "./fronts/command.js";
import { previewPost, applyPost, destinations, advanceForeignForces, stationedForces } from "./foreignForces.js";

const game={country:"Poland",gameDate:"2024-03-01"};
const treaty=(defence,host="Aland")=>({parties:["Poland",host],status:"active",type:"military_cooperation",effects:{defence}});
const mission={volunteers:2,warId:"war-1"};
const wars=[{id:"war-1",status:"active",sideA:["Aland"],sideB:["Borduria"]}];
const unit=(id="p",extra={})=>({id,ownerCode:"Poland",source:"scenario",type:"infantry",name:"Guard",
  status:"idle",strength:100,lng:20.9,lat:51.2,frontService:{kind:"home",personnel:10000},...extra});
const hostPost=(kind="volunteers",extra={})=>unit("p",{lng:21.3,frontService:{kind:"expedition",personnel:10000,
  post:{kind,host:"Aland",order:"hold",...(kind==="volunteers"?{warId:"war-1"}:{}),...extra}}});
const world=()=>({wars,agreements:[treaty(mission)],units:[unit()]});
const map={locate:(x)=>x<21?"west":x<=21.5?"center":"east",holderOf:k=>({west:"Poland",center:"Aland",east:"Borduria"})[k],
  cities:[{name:"Capital",capital:true,lng:20.9,lat:51.2},{name:"Host",lng:21.3,lat:51.2}]};
const chart={landingMap:map};
const request={id:"p",kind:"volunteers",host:"Aland",to:[21.3,51.2]};
const move=(w,r=request,c=chart)=>applyPost(w,game,previewPost(w,game,r,c),c);
const ground=syntheticMap({layout:enlarge(["AAABBB","AAABBB","AAABBB","AAABBB","~~~~~~"],2),
  legend:{A:"Aland",B:"Borduria","~":null},west:20,north:52,step:.25});
const fight=(p=hostPost(),overrides={})=>runFronts(frontInput(ground,{days:1,units:[p],agreements:[treaty(mission)],...overrides}));

test("a volunteer journey uses the sending country's dated speed", () => {
  const preview=durationDays=>previewPost({...world(),militaryModifierStartDate:game.gameDate,warSettings:{
    militaryModifiers:[{id:"pause",owner:"Poland",name:"Snow",effects:{speed:-100},durationDays}],
  }},game,request,chart);
  assert.equal(preview(3).post.arrive,"2024-03-04");
  assert.throws(()=>preview(0),/Unit speed is zero/);
});

test("A defensive guarantee commits troops already posted in the attacked host on day one",()=>{
  const agreements=[treaty({posting:2,guarantee:true})], date=game.gameDate;
  const {wars:created}=applyWarUpdates({world:{wars:[],agreements},
    updates:decodeWarUpdates("invasion~start~Borduria~Aland~1~An attack"),
    events:[{id:"e1",date,title:"An attack",kind:"diplomacy",warId:"invasion"}],stopDate:date,round:1});
  assert.deepEqual(created[0].sideB,["Aland","Poland"]);
  const result=fight(hostPost("posting"),{agreements,wars:created});
  const b=result.battlefields.find(b=>b.warId===created[0].id);
  const entry=b.named.find(e=>e.unitId==="p");
  assert.ok(entry);
  assert.ok(ownTroopsOf(b,entry.s,"Poland").includes(entry.i));
});

test("Only a current grant permits an order, checked at issue and on arrival",()=>{
  const w=world();
  assert.throws(()=>move({...w,agreements:[]}));
  assert.throws(()=>move(w,{...request,to:[21.7,51.2]}));
  assert.throws(()=>move({...w,units:[unit("p",{ownerCode:"Aland"})]}));
  assert.throws(()=>move({...w,units:[unit(),unit()]}));
  assert.throws(()=>move({...w,units:[unit("p",{covert:true})]}));
  assert.throws(()=>move({...w,units:[unit("p",{status:"pending"})]}));
  assert.throws(()=>move({...w,pendingUnitOrders:[{unitId:"p"}]}));
  assert.throws(()=>move({...w,agreements:[{...treaty(mission),endedDate:"2024-03-02"}]}));
  const review=previewPost(w,game,request,chart);
  assert.throws(()=>applyPost({...w,agreements:[]},game,review,chart));
  assert.throws(()=>applyPost({...w,units:[unit("p",{strength:50})]},game,review,chart));
  const issued=applyPost(w,game,review,chart);
  assert.deepEqual(normalizeUnits(issued.units)[0].frontService,issued.units[0].frontService);
  assert.equal(issued.units[0].status,"moving");
  assert.equal(issued.units[0].lng,20.9);
  const revoked=advanceForeignForces({...issued,agreements:[]},review.post.arrive,chart);
  assert.equal(revoked.units[0].frontService.post,undefined);
  assert.equal(revoked.units[0].lng,20.9);
  const there=advanceForeignForces(issued,review.post.arrive,chart);
  assert.equal(there.units.length,1);
  assert.equal(there.units[0].lng,21.3);
  assert.deepEqual(homeCandidates(there,"Poland"),[]);
  assert.equal(stationedForces(there,"Aland")[0].guest,true);
  assert.deepEqual(stationedForces(there,"Borduria"),[]);
  assert.equal(advanceForeignForces({...there,agreements:[]},"2024-03-03",chart).units[0].frontService.post.kind,"return");
  assert.deepEqual(w,world());
});

test("Existing security garrison can move on host soil, cannot change hosts or grant combat",()=>{
  const w={...world(),agreements:[],units:[unit("g",{type:"garrison",lng:21.3,frontService:{kind:"garrison"}})]};
  const r={id:"g",kind:"station",to:[21.4,51.25]};
  const issued=move(w,r);
  const arrived=advanceForeignForces(issued,issued.units[0].frontService.post.arrive,chart);
  assert.equal(arrived.units[0].lng,21.4);
  assert.equal(arrived.units[0].ownerCode,"Poland");
  assert.throws(()=>move(w,{...r,to:[21.8,51.2]}));
  assert.throws(()=>move(arrived,{kind:"order",id:"g",order:"advance"}));
  assert.equal(fight(arrived.units[0]).unitChanges.length,0);
  assert.equal(move(w,{id:"g",kind:"recall"}).units[0].frontService.post.kind,"return");
});

test("Transit needs explicit consent. Revoking a route cancels the transfer",()=>{
  const c={landingMap:{...map,locate:x=>x>20.95 && x<21.1?"gap":map.locate(x),holderOf:k=>k==="gap"?"Third":map.holderOf(k)}};
  assert.throws(()=>move(world(),request,c),/No open route/);
  const w={...world(),agreements:[treaty(mission),treaty({transit:true},"Third")]};
  const issued=move(w,request,c);
  assert.deepEqual(issued.units[0].frontService.post.via,["Third"]);
  assert.equal(advanceForeignForces({...issued,agreements:world().agreements},"2024-03-03",c).units[0].lng,20.9);
});

test("No stacking treaties or laundering volunteers by renaming, attrition, rotation or switching sides",()=>{
  const w=world();
  assert.deepEqual(destinations({...w,agreements:[...w.agreements,...w.agreements]},"Poland",game.gameDate),
    [{host:"Aland",kind:"volunteers",limit:2,warId:"war-1"}]);
  const assigned=(id,host="Aland",warId="war-1")=>({...hostPost("volunteers",{host,warId}),id,name:"Renamed",strength:1});
  assert.throws(()=>move({...w,units:[unit(),assigned("a"),assigned("b")]}));
  assert.throws(()=>move({...w,units:[unit("p",{frontService:{kind:"home",personnel:30000}})]}));
  assert.throws(()=>move({...w,units:[unit(),assigned("a","Borduria")]}));
  assert.throws(()=>move({...w,units:[unit(),...["a","b","c"].map(i=>assigned(i,i,i))]}));
  const r=move({...w,units:[hostPost()]},{id:"p",kind:"recall"});
  assert.throws(()=>move({...w,units:[unit(),assigned("a"),{...r.units[0],id:"b"}]}));
  assert.throws(()=>prepareFormationChanges({world:r,game,actions:[],wars:{battlefields:true},id:"1",at:"now",
    draft:{op:"edit",selected:r.units,patch:{type:"armor"}}}),/Recall/);
});

test("Home recruitment vacates one paid, trained slot and retains name, kit and strength",()=>{
  const frame=createFrame({west:20,east:23,south:48,north:52});
  const [x,y]=projectorOf(frame).toCell(20.9,51.2);
  const division={base:"armor",specialty:"breakthrough",support:"engineers",raised:"2024-01-01",name:"Guard"};
  const home={home:true,status:"standing",sides:[["Poland"],[]],name:"Poland home",frame,
    troops:[encodeTroops([{x,y,strength:80,kind:1,owner:0,dig:0,state:0}]),""],
    brief:{carry:{recruits:[[division],[]]}}};
  const w={...world(),units:[],battlefields:[home]};
  assert.deepEqual(homeContingents(w,"Poland","2024-01-02"),[]);
  const [row]=homeContingents(w,"Poland",game.gameDate);
  const next=move(w,{...request,index:0,id:row.unit.id});
  assert.equal(next.units.length,1);
  assert.equal(next.units[0].type,"armor");
  assert.deepEqual(normalizeUnits(next.units)[0].frontService.division,division);
  assert.equal(next.units[0].strength,row.unit.strength);
  assert.equal(decodeTroops(next.battlefields[0].troops[0])[0].strength,0);
  assert.deepEqual(homeContingents(next,"Poland",game.gameDate),[]);
  assert.ok(decodeTroops(home.troops[0])[0].strength>0);
});

test("Volunteer fights under sender orders without joining war or giving host command",()=>{
  const issued=move(world()).units[0];
  const arrived=fight({...issued,frontService:{...issued.frontService,post:{...issued.frontService.post,region:"r5-3"}}});
  assert.equal(arrived.unitChanges[0].lng,21.3);
  const battlefields=normalizeBattlefields(arrived.battlefields);
  const b=battlefields[0];
  assert.deepEqual(b.sides,[["Aland"],["Borduria"]]);
  assert.deepEqual(arrived.joins,[]);
  const {i,s,sender}=b.named.find(e=>e.unitId==="p");
  assert.equal(sender,"Poland");
  assert.equal(s,0);
  assert.ok(!ownTroopsOf(b,0,"Aland").includes(i));
  assert.equal(orderTroops(b,{side:0,troops:[i],order:"advance",by:"Aland"}),b);
  const w={...world(),units:[{...hostPost(),committedTo:b.name}],battlefields};
  const issue={id:"p",kind:"order",order:"dig in"};
  assert.throws(()=>previewPost(w,{...game,country:"Aland"},issue,chart));
  const resume=order=>fight(move(w,{...issue,order}).units[0],{battlefields,fromDate:"2024-03-02",days:7});
  assert.equal(decodeTroops(resume("dig in").battlefields[0].troops[0])[i].dig,1);
  const attacked=resume("advance");
  assert.ok(attacked.battlefields[0].orders.some(o=>o.by==="Poland"&&o.order==="advance"));
  assert.ok(decodeTroops(attacked.battlefields[0].troops[0])[i].strength<100);
  assert.equal(stationedForces({...w,battlefields:attacked.battlefields},"Poland")[0].unit.strength,
    decodeTroops(attacked.battlefields[0].troops[0])[i].strength);
  const revoked=move(w,{id:"p",kind:"recall"});
  for(const [u,agreements] of [[revoked.units[0],w.agreements],[w.units[0],[]]]) {
    const next=fight(u,{battlefields,fromDate:"2024-03-02",agreements});
    assert.equal(next.unitChanges.length,1);
    assert.equal(next.unitChanges[0].committedTo,"");
    assert.ok(next.unitChanges[0].strength>0);
    assert.deepEqual(next.battlefields[0].named,[]);
    assert.equal(decodeTroops(next.battlefields[0].troops[0])[i].strength,0);
  }
});

test("A standing post does not volunteer. A guarantor's contingent enters only on its ally's side",()=>{
  const p=hostPost("posting"),agreements=[treaty({posting:2,guarantee:true})];
  assert.deepEqual(fight(p,{agreements}).unitChanges,[]);
  assert.deepEqual(fight(p,{agreements,wars:[{...wars[0],sideB:["Borduria","Poland"]}]}).unitChanges,[]);
  const a=fight(p,{agreements,wars:[{...wars[0],sideA:["Aland","Poland"]}]});
  const b=a.battlefields[0];
  const entry=b.named.find(e=>e.unitId==="p");
  assert.ok(ownTroopsOf(b,0,"Poland").includes(entry.i));
  assert.ok(!ownTroopsOf(b,0,"Aland").includes(entry.i));
});

test("Port transfers work across connected seas without crossing the neutral land bridge",()=>{
  const sea=syntheticMap({layout:["AANNNNBB","AANNNNBB","AA~~~~BB","AA~~~~BB","AA~~~~BB"],
    legend:{A:"Poland",B:"Aland",N:"Third","~":null},west:20,north:55,step:1,
    cities:[{name:"Westport",lng:21.995,lat:50.6},{name:"Eastport",lng:26.005,lat:50.6}]});
  const grid=buildWorldGrid(sea.regions);
  const c={landingMap:{grid,holderOf:sea.controllerOf,cities:sea.map.cities,
    locate:(x,y)=>grid.ids[grid.region[grid.cellOf(x,y)]]}};
  const r={...request,to:[26.9,51.3]};
  const issued=move(world(),r,c);
  assert.equal(issued.units[0].frontService.post.sea,true);
  assert.throws(()=>move(world(),r,{landingMap:{...c.landingMap,cities:sea.map.cities.slice(0,1)}}),/No open route/);
});

test("Volunteer equipment losses use the sender's inventory and balance at the end of the run",()=>{
  const rule={owner:"Poland",stock:{transport:200},templates:{infantry:{transport:200}}};
  const action=()=>fight(hostPost("volunteers",{order:"advance"}),{days:10,landSeed:"incursion",warSettings:{groundEquipment:[rule]}});
  const {groundEquipment:ledger}=action();
  assert.deepEqual(ledger,action().groundEquipment);
  assert.equal(ledger.stocks.length,1);
  const [row]=ledger.stocks;
  assert.equal(row.owner,"Poland");
  assert.ok(row.destroyed>0);
  assert.equal(row.initial,row.stock+row.serviceable+row.damaged+row.destroyed);
  assert.ok(ledger.losses.every(l=>l.owner==="Poland" && l.warId==="war-1"));
});

test("Without population evidence non-player signatories send existing troops only",()=>{
  const w=world();
  assert.equal(advanceForeignForces(w,game.gameDate,chart,{players:["Poland"]}),w);
  const sent=advanceForeignForces(w,game.gameDate,chart,{players:["Aland"]});
  assert.equal(sent.units.length,1);
  assert.equal(sent.units[0].id,"p");
  assert.equal(sent.units[0].frontService.post.kind,"volunteers");
  assert.equal(advanceForeignForces({...w,units:[]},game.gameDate,chart,{players:["Aland"]}).units.length,0);
});

test("the scenario volunteer ceiling governs AI and manual dispatch, combined personnel and returns",()=>{
  const six={...world(),warSettings:{volunteerLimit:6,menPerCounter:10000},
    agreements:[treaty({...mission,volunteers:6})],
    units:Array.from({length:7},(_,i)=>unit("p"+i))};
  const sent=advanceForeignForces(six,game.gameDate,chart,{players:["Aland"]});
  assert.equal(sent.units.filter(u=>u.frontService.post?.kind==="volunteers").length,6);
  assert.equal(advanceForeignForces({...six,warSettings:{volunteerLimit:0}},game.gameDate,chart,{players:["Aland"]}).units.filter(u=>u.frontService.post).length,0);
  const posted=Array.from({length:4},(_,i)=>({...hostPost(),id:"a"+i}));
  const homeward={...hostPost("return",{warId:"elsewhere",host:"Other"}),id:"r"};
  const partial={...six,units:[unit(),...posted,homeward]};
  assert.equal(move(partial).units[0].frontService.post.kind,"volunteers");
  const extra={...hostPost("volunteers",{warId:"elsewhere",host:"Other"}),id:"b"};
  assert.throws(()=>move({...partial,units:[...partial.units,extra]}));
  const large=unit("p",{frontService:{kind:"home",personnel:10001}});
  assert.throws(()=>move({...partial,units:[large,...posted,homeward]}));
  assert.throws(()=>move({...partial,warSettings:{volunteerLimit:0}}));
  const battle=fight(hostPost(),{warSettings:six.warSettings,agreements:six.agreements});
  assert.equal(battle.battlefields[0].named.find(r=>r.unitId==="p")?.sender,"Poland");
});

test("different fronts of one war cannot turn a combatant into a volunteer or allow backing rival sides",()=>{
  const edge=(id,pair,a,b)=>({id,status:"active",conflict:{id:"civil",pair},sideA:[a],sideB:[b]});
  const first=edge("war-1",[0,1],"Aland","Borduria");
  const second=edge("war-2",[1,2],"Borduria","Celand");
  const third=edge("war-3",[0,2],"Aland","Celand");
  const base={...world(),wars:[first,second,third]};
  const grant=(host,id)=>treaty({volunteers:1,warId:id},host);
  assert.equal(defenceError(base,grant("Celand","war-2")),"volunteer-side");
  const combatant={...base,wars:[first,{...second,sideB:["Poland"]}]};
  assert.throws(()=>move(combatant));
  assert.equal(defenceError(combatant,base.agreements[0]),"defence-war");
  const assigned=(host,warId)=>({...hostPost("volunteers",{host,warId}),id:"v"});
  const withOther=(host,id)=>({...base,units:[unit(),assigned(host,id)]});
  assert.throws(()=>move(withOther("Celand","war-2")));
  assert.equal(move(withOther("Aland","war-3")).units[0].frontService.post.kind,"volunteers");
  const engaged=fight(hostPost(),{wars:combatant.wars});
  assert.ok(!engaged.battlefields.some(b=>b.named.some(n=>n.unitId==="p")));
});
