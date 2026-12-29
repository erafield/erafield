/*! erafield | Army gesture and feedback regressions. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { frontInput, syntheticMap } from "../../runtime/fronts/syntheticMap.js";
import { raiseHomeDivision } from "../../runtime/fronts/engine.js";
import { applyWarRoomOp } from "../../runtime/fronts/warRoomOps.js";
import { armyPlanArea } from "../../runtime/fronts/armyPlans.js";
import { armyLineStatus } from "../GameUI/armyLineStatus.js";
import { armyStrokeResult, armyTipPosition, checkArmyStroke, projectArmyStroke } from "./armySketch.js";
import { closeWarRoom, getWarRoom, openWarRoom, setWarRoom, takeTool } from "./warRoomStore.js";

const sheet = syntheticMap({layout:Array(6).fill("AAAABBBB"),legend:{A:"Aland",B:"Borduria"},
  west:20,north:53,step:1,stepLat:.5,cities:[{name:"Port",lng:23.1,lat:51.4,population:600000}],key:"sketch"});
const input=frontInput(sheet,{days:0,wars:[],players:["Aland"],peopleOf:()=>1000000,mechanics:{marching:true},landSeed:"home"});
const [home]=raiseHomeDivision(input,"Aland",{base:"infantry",specialty:"line",support:"none",count:3}).battlefields;
const front={command:0,kind:"front"};
const attack={command:0,kind:"offensive"};
const trial=(record,tool,way)=>checkArmyStroke(record,0,"Aland",tool,way);

test("live border snap and objective highlight match a legal review, with no change to the record",()=>{
  const before=JSON.stringify(home);
  assert.ok(armyPlanArea(home,0,"front").length);
  assert.ok(armyPlanArea(home,0,"offensive").length);
  const review=trial(home,front,[[24,51]]);
  assert.ok(review.plan?.way.length>1,review.error);
  assert.equal(review.plan.neighbor,"Borduria");
  const release=armyStrokeResult(review);
  assert.equal(release.tool,"pan");
  assert.equal(release.planPreview.basis,home);
  assert.equal(JSON.stringify(home),before);
});

test("bad segment stays geographic, next attempt clears it, review and execution remain separate",()=>{
  const valid=trial(home,front,[[24,51]]);
  const {record}=applyWarRoomOp([home],valid.op,{player:"Aland",date:home.asOf});
  const before=JSON.stringify(record);
  openWarRoom(record.name,0);
  setWarRoom({tool:"armyPlan",planTool:attack});
  const bad=trial(record,attack,[[24.6,51.4],[23.6,51.4]]);
  setWarRoom(armyStrokeResult(bad));
  assert.equal(getWarRoom().tool,"armyPlan");
  assert.ok(bad.error);
  assert.ok(getWarRoom().planFailure.invalid.length);
  assert.equal(getWarRoom().planPreview,null);
  const map=offset=>({getCenter:()=>({lng:22}),project:([x,y])=>({x:x+offset,y})});
  const original=projectArmyStroke(map(0),bad);
  const moved=projectArmyStroke(map(50),bad);
  assert.equal(Math.round(moved.invalid[0][0]-original.invalid[0][0]),50);
  assert.equal(moved.path.length,2);
  setWarRoom({planFailure:null});
  assert.equal(getWarRoom().planTool,attack);
  const next=trial(record,attack,[[24.6,51.4]]);
  setWarRoom(armyStrokeResult(next));
  assert.equal(getWarRoom().planPreview.plan.executing,false);
  assert.equal(getWarRoom().planFailure,null);
  assert.equal(getWarRoom().planTool,null);
  assert.equal(JSON.stringify(record),before);
  closeWarRoom();
});

test("cancelling, changing tools and entering another map mode each drop failed feedback",()=>{
  openWarRoom(home.name,0);
  const bad=trial(home,front,[[22,51]]);
  assert.ok(bad.error);
  for (const exit of [()=>takeTool("pan"),()=>takeTool("route"),()=>setWarRoom({aircraft:true})]) {
    setWarRoom({tool:"armyPlan",planTool:front,aircraft:false});
    setWarRoom(armyStrokeResult(bad));
    assert.ok(getWarRoom().planFailure);
    exit();
    assert.equal(getWarRoom().planFailure,null);
    assert.equal(getWarRoom().planTool,null);
  }
  closeWarRoom();
  for(const cursor of [[5,0],[1070,590]]) {
    const {left,top,maxWidth}=armyTipPosition(cursor,1280,720,320);
    assert.ok(left>=12 && left+maxWidth<960 && top>=84 && top<600);
  }
});

test("a line assigned during training reports only its own ready and held troops",()=>{
  const record=structuredClone(home);
  const g={command:0,troops:[0,1,2]};
  record.orders=[{mark:"army:0:front",order:"hold"},{mark:"army:0:front",order:"advance",way:[[23.5,50]]}];
  record.brief.carry.under=[[0,1,0],[]];
  const status=date=>armyLineStatus(record,0,g,new Set([2]),date);
  assert.deepEqual(status(record.asOf),{assigned:[0,1],training:[0,1],moving:[],holding:[]});
  assert.deepEqual(status("2026-03-30"),{assigned:[0,1],training:[],moving:[1],holding:[0]});
});
