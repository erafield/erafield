/*! erafield - skip authorization regression tests. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { bindWarUpdatesToEvents } from "./nativeWarLedger.js";
import { admitSovereignUpdates } from "./sovereignAdmission.js";

const [player, partner, third] = ["North Coast","Steppe","Lake"];
const all = [player,partner,third];
const world = {ownerCodes:all,polityOverrides:Object.fromEntries(all.map(name=>[name,{name,status:"active"}]))};
const game = {country:player,gameDate:"2002-02-01"};
const article = (id,extra={}) => ({id,date:"2002-02-03",title:id,...extra});
const pact = {id:"p",type:"military_cooperation",op:"start",parties:all,eventIds:["signed"]};
const check = (payload,overrides={}) => admitSovereignUpdates(payload,{game,world,actions:[],events:payload.events,...overrides});
const start = {id:"open",op:"start",actors:[player],opponents:[partner],eventIds:["declaration"]};

test("an interstate war needs a directed attack or a deciding actor on the bound start", () => {
  const declaration = {...start, actors:[partner], opponents:[third]};
  const story = article("declaration", {warId:"open", combatants:[partner,third], concerns:[partner,third]});
  const segment = (patch, row=declaration, scripted=[]) =>
    check({ events:[{...story,...patch}, article("battle",{warId:"open"}), article("other")],
      warUpdates:[row], relationUpdates:[{id:"r",eventIds:["declaration"]}] }, {generatedSegment:true, scripted}).payload;
  const refused = segment({agency:{authority:"autonomous",sovereignPolity:partner}});
  assert.deepEqual(refused.events.map(e=>e.id),["other"]);
  assert.deepEqual(refused.warUpdates,[]);
  assert.deepEqual(refused.relationUpdates,[]);
  assert.equal(segment({actors:[partner]}).warUpdates.length,1);
  assert.equal(segment({actors:[third]}).warUpdates.length,0);
  const [attack] = bindWarUpdatesToEvents("open~attack~Steppe~Lake~1~Border incursion", [story]);
  assert.equal(attack.op,"start");
  assert.equal(attack.directAttack,true);
  assert.equal(segment({},attack).warUpdates.length,1);
  assert.equal(segment({combatants:[partner,"Militia"]},attack).warUpdates.length,0);
  assert.equal(segment({},declaration,[{type:"start_war",eventId:story.id,conflicts:[{warId:"open"}]}]).warUpdates.length,1);
  assert.equal(segment({combatants:[partner,"Militia"]},{...declaration,opponents:["Militia"]}).warUpdates.length,1);
  assert.equal(segment({actors:[player],combatants:[player,partner]},{...start,directAttack:true}).warUpdates.length,0);
});

test("map styling alone does not turn an armed faction into a state, and an exile cabinet still counts",()=>{
  const faction = "Hill Assembly";
  const roster = {...world,polityOverrides:{...world.polityOverrides,
    [faction]:{name:faction,code:faction,status:"active",color:"#c93"} }};
  const events=[article("declaration",{warId:start.id,combatants:[partner,faction]})];
  const warUpdates=[{...start,actors:[partner],opponents:[faction]}];
  const count = changes=>check({events,warUpdates},{world:{...roster,...changes},generatedSegment:true}).payload.warUpdates.length;
  assert.equal(count({}),1);
  assert.equal(count({regionOwnershipOverrides:{north:faction}}),0);
  assert.equal(count({politicalActors:{byPolity:{[faction]:{government:{headOfState:"Council"}}}}}),0);
  assert.equal(count({countryStats:{[faction]:{}}}),0);
});

test("a sovereign refusal removes its event, summary and dependent rows before a later segment",()=>{
  const events=[article("signed"),article("outside"),article("private",{private:true})];
  const related=[{id:"bad",eventIds:["signed"]},{id:"valid",eventIds:["outside"]}];
  const input={events,summary:"Secret pact signed",agreementUpdates:[pact],relationUpdates:related,
    puppetUpdates:related,frontOrders:related,storylineUpdates:related};
  const {payload,dropped}=check(input);
  assert.equal(dropped.length,1);
  assert.deepEqual(payload.agreementUpdates,[]);
  assert.deepEqual(payload.events.map(e=>e.id),["outside","private"]);
  assert.equal(payload.summary,"outside");
  for(const field of ["relationUpdates","puppetUpdates","frontOrders","storylineUpdates"])
    assert.deepEqual(payload[field],[related[1]]);
  assert.equal(input.events.length,3);
  assert.equal(input.agreementUpdates.length,1);
});
test("a missing or removed event cannot leave a player treaty as a baseline write",()=>{
  const events=[article("signed")];
  const {payload}=check({events,agreementUpdates:[pact,{...pact,id:"unbound",eventIds:[]}]},
    {events:[],removed:["signed"]});
  assert.deepEqual(payload.agreementUpdates,[]);
});
test("a refused declaration cannot spawn battles, additional belligerents or a front",()=>{
  const events=[article("declaration"),article("battle",{warId:"open"}),article("unrelated")];
  const {payload}=check({events,warUpdates:[start,{op:"join-b",id:"open",actors:[third]}],frontOrders:[{warId:"open"}]});
  assert.deepEqual(payload.warUpdates,[]);
  assert.deepEqual(payload.frontOrders,[]);
  assert.deepEqual(payload.events.map(e=>e.id),["unrelated"]);
});
test("an attack on the player and a third-party agreement need no order from the player",()=>{
  const events=[article("declaration"),article("signed")];
  const input={events,agreementUpdates:[{...pact,parties:[partner,third]}],
    warUpdates:[{...start,actors:[partner],opponents:[player]}]};
  assert.deepEqual(check(input).payload,input);
});
test("a pre-existing war survives an unauthorized duplicate declaration",()=>{
  const events=[article("declaration"),article("battle",{warId:"open"})];
  const {payload}=check({events,warUpdates:[start]}, {world:{...world,wars:[{id:"open",status:"active"}]}});
  assert.deepEqual(payload.events.map(e=>e.id),["battle"]);
  assert.deepEqual(payload.warUpdates,[]);
});
test("the player's matching current order is retained for their agreement",()=>{
  const events=[article("signed",{impacts:{actionIds:["offer"]}})];
  const actions=[{id:"offer",ownerCode:player,kind:"action",status:"planned",text:"Sign the military cooperation agreement with Lake and Steppe."}];
  const {payload,dropped}=check({events,agreementUpdates:[pact]},{actions});
  assert.deepEqual(dropped,[]);
  assert.deepEqual(payload.agreementUpdates,[pact]);
});
