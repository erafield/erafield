/*! erafield | Division design regressions. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { campaignDesigns, changeLibrary, editDesign, availableDesign, designList, armyStyle, DESIGN_LIMIT } from "./divisionDesigns.js";
import { formationPlan, recruitDraft, formationPower, serviceCosts } from "./recruitment.js";
import { frontInput, syntheticMap } from "./syntheticMap.js";
import { raiseHomeDivision, runFronts } from "./engine.js";
import { applyWarRoomOp, cleanWarRoomOp } from "./warRoomOps.js";
import { battlefieldForViewer } from "./view.js";
import { normalizeWorldState } from "../gameState.js";
import { compactWarSettings, withWarSettings } from "../../Game/GameUI/scenarioWarSettings.js";
import { seedRosters } from "../nationalRoster.js";
import { warSettingsOf } from "../warSettings.js";
import { stampRecruitType } from "./battle.js";
import { beginGroundDay, groundSnapshot, takeGroundLoss } from "./groundEquipment.js";

const basic={base:"infantry",specialty:"line",support:"none"};
const light={...basic,specialty:"defensive",support:"recon",kit:"light",design:"Baltic Guards"};
const badge={colour:"#64ddce",insignia:"◆"};
const sheet=syntheticMap({layout:Array(6).fill("AAAABBBB"),legend:{A:"Aland",B:"Borduria"},
  west:20,north:53,step:1,stepLat:0.5,cities:[{name:"Port",lng:23.6,lat:51.4,population:600000}],key:"designs"});
const input=extra=>frontInput(sheet,{days:0,wars:[],players:["Aland"],peopleOf:()=>12000000,
  mechanics:{marching:true},landSeed:"home",...extra});
const reload=world=>normalizeWorldState(JSON.parse(JSON.stringify(world)));
test("country libraries round-trip before recruitment, reject stale writes and cannot change the cost or deployed snapshots",()=>{
  const world={warResources:[{country:"Aland",value:27}],battlefields:[]};
  const first=changeLibrary(world,"Aland",[],null,{...light,reserve:0,attack:100,owner:"Borduria"});
  const second=changeLibrary(first,"Borduria",[],null,light);
  const loaded=reload(second), own=campaignDesigns(loaded,"Aland");
  assert.deepEqual(own,[light]);
  assert.deepEqual(first.warResources,world.warResources);
  assert.deepEqual(first.battlefields,[]);
  assert.throws(()=>changeLibrary(loaded,"Aland",[],null,light),/changed/);
  assert.throws(()=>editDesign(own,null,{...light,design:" BALTIC   GUARDS "}),/already/);
  const updated=changeLibrary(loaded,"Aland",own,light.design,{...light,kit:"reinforced"});
  const final=changeLibrary(updated,"Aland",campaignDesigns(updated,"Aland"),light.design,null);
  assert.deepEqual(campaignDesigns(reload(final),"Aland"),[]);
  assert.deepEqual(campaignDesigns(reload(final),"Borduria"),[light]);
  assert.deepEqual(own,[light]);
  assert.equal(designList(Array.from({length:50},(_,i)=>({...light,design:String(i)}))).length,DESIGN_LIMIT);
  assert.deepEqual(designList([null,{}, {...light,kit:"free"}, {...light,design:"  "}]),[]);
  assert.deepEqual(recruitDraft({...light,count:2}),{...light,count:2,name:""});
  assert.equal(formationPlan(light).reserve,12);
  assert.equal(formationPlan(light).days,9);
  assert.equal(formationPlan(light).monthly,5);
  assert.deepEqual(formationPlan(basic),formationPlan({...basic,kit:"standard"}));
  assert.ok(formationPower({recruit:light},true)<formationPower({recruit:{...light,kit:"reinforced"}},true));
});
test("scenario designs survive unrelated editor changes, enforce permitted unit types and use native combat figures",()=>{
  const unitTypes=[{id:"guards",base:"infantry",name:"Guards",owners:["Aland"],attack:1.2,toughness:1.3,speed:0.95}];
  const choice={...light,unitType:"guards"};
  const warSettings=withWarSettings(compactWarSettings({divisionPatterns:[choice],presetDivisionsOnly:true}),{era:2});
  const world=reload({unitTypes,warSettings});
  assert.equal(availableDesign(world,choice,"Aland"),true);
  assert.equal(availableDesign(world,choice,"Borduria"),false);
  assert.equal(availableDesign({...world,allowedUnitTypes:["armor"]},choice,"Aland"),false);
  assert.equal(availableDesign(world,{...choice,kit:"reinforced"},"Aland"),false);
  assert.equal(availableDesign(world,light,"Aland"),false);
  assert.equal(availableDesign({unitTypes},{...choice,base:"armor"},"Aland"),false);
  assert.throws(()=>raiseHomeDivision({...input(),unitTypes,warSettings},"Aland",basic));
  const result=raiseHomeDivision({...input(),unitTypes,warSettings},"Aland",choice);
  const recruit=result.battlefields[0].brief.carry.recruits[0][0];
  const troop={recruit};
  stampRecruitType(troop,unitTypes,"Borduria");
  assert.equal(troop.typeAttack,undefined);
  stampRecruitType(troop,unitTypes,"Aland");
  assert.deepEqual([troop.typeAttack,troop.typeToughness,troop.typeSpeed],[1.2,1.3,0.95]);
});
test("an opening readiness override is bounded and does not reseed or replace fielded forces",()=>{
  const warSettings=compactWarSettings({standingForces:{automatic:false,overrides:[{country:"Aland",count:8,readiness:25}]}});
  const world={rosterPending:true,warSettings,polityOverrides:{Aland:{}},units:[]};
  const readers={militaryOf:()=>({land:60,readiness:100}),peopleOf:()=>25000000};
  const start=seedRosters(world,"2026-01-01",readers,warSettingsOf(world),()=>10000);
  assert.equal(start.nationalRosters[0].ready,2);
  assert.equal(start.nationalRosters[0].count,8);
  assert.deepEqual(seedRosters(reload(start),"2026-01-02",readers,warSettingsOf({}),()=>10000).nationalRosters,start.nationalRosters);
});
test("army badges pass only validated local commands and transfer with a trained division into war",()=>{
  const [home]=raiseHomeDivision(input(),"Aland",light).battlefields;
  const op={op:"armyRoster",kind:"rename",battlefield:home.name,command:0,army:"Vistula Army",general:"Ozols",style:badge};
  assert.equal(cleanWarRoomOp(op),null);
  assert.equal(cleanWarRoomOp({...op,style:{...badge,colour:"url(x)"}},{local:true}),null);
  assert.equal(armyStyle({...badge,insignia:"<img>"}),null);
  const edited=applyWarRoomOp([home],cleanWarRoomOp(op,{local:true}),{player:"Aland",date:home.asOf});
  assert.ok(!edited.error,edited.error);
  const [ready]=runFronts(input({battlefields:JSON.parse(JSON.stringify([edited.record])),days:10})).battlefields;
  assert.deepEqual(ready.brief.carry.armyStyles[0][0],badge);
  const war=runFronts(input({fromDate:ready.asOf,battlefields:[ready],wars:frontInput(sheet).wars,days:1}));
  const front=war.battlefields.find(b=>b.status==="active");
  const carry=front.brief.carry, i=carry.recruits[0].findIndex(Boolean);
  assert.equal(carry.recruits[0][i].design,light.design);
  assert.deepEqual(carry.armyStyles[0][carry.command[0][i]],badge);
  assert.deepEqual(battlefieldForViewer(front,"Borduria").brief.carry.armyStyles[0],[]);
  assert.equal(serviceCosts(war.battlefields).get("aland").monthly,5);
});
test("tracked equipment requirements and losses follow the chosen kit",()=>{
  for (const [kit,n] of [["light",75],["standard",100],["reinforced",125]]) {
    const troop={strength:100,kind:1,owner:0,recruit:{...basic,base:"armor",kit}};
    const battle={name:"Coast",warId:"1",status:"active",sides:[["West"],["North"]],troops:[[troop],[]]};
    const run={dateOf:()=>"2026-01-02",battles:[battle],input:{fromDate:"2026-01-01",warSettings:{groundEquipment:[
      {owner:"West",stock:{armour:200},templates:{armour:{armour:100}}}]}}};
    beginGroundDay(run,1);
    assert.equal(groundSnapshot(run).stocks[0].serviceable,n);
    assert.equal(takeGroundLoss(battle,0,troop,100,80).armour,Math.round(n*0.12));
  }
});
