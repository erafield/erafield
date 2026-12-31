/*! erafield | Army gesture and feedback regressions. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { frontInput, syntheticMap } from "../../runtime/fronts/syntheticMap.js";
import { raiseHomeDivision } from "../../runtime/fronts/engine.js";
import { applyWarRoomOp } from "../../runtime/fronts/warRoomOps.js";
import { armyPlanArea } from "../../runtime/fronts/armyPlans.js";
import { armyLineStatus } from "../GameUI/armyLineStatus.js";
import { armyBadgePosition, armyPlanLayers, armyStrokePaths, bindArmyTrace, armyStrokeResult, armyTipPosition, checkArmyStroke, projectArmyStroke } from "./armySketch.js";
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

// MapLibre can deliver several camera changes inside one render. Exercise the
// SVG attributes read by the browser, not just the projection calculation.
function movingTrace(stroke) {
  const handlers=new Map();
  const view={lng:22,x:320,y:380,scale:20,width:1200,height:840};
  const map={
    on:(key,handler)=>handlers.set(key,handler),
    off:(key,handler)=>{assert.equal(handlers.get(key),handler);handlers.delete(key);},
    getContainer:()=>({clientWidth:view.width,clientHeight:view.height}),
    getCenter:()=>({lng:view.lng}),
    project:([x,y])=>({x:view.x+(x-view.lng)*view.scale,y:view.y-(y-51)*view.scale})
  };
  const emit=event=>handlers.get(event)?.();
  const element=()=>({setAttribute(key,value){this[key]=String(value);}});
  const line=()=>({...element(),children:[element(),element()]});
  const layers={front:line(),join:line(),path:line(),invalid:line(),marker:element(),tip:{style:{}}};
  const detach=bindArmyTrace(map,stroke,200,layers);
  return {view,layers,emit,handlers,detach};
}

test("rejected army strokes, invalid stretches, warning and marker follow the exact camera frame",()=>{
  const stroke={op:{way:[[21,51],[22,52],[23,53]]},invalid:[[22,52],[23,53]]};
  const before=JSON.stringify(stroke);
  const {view,layers,emit,handlers,detach}=movingTrace(stroke);
  const path=layers.path.children[0];
  assert.equal(path.points,"300,380 320,360 340,340");
  assert.equal(layers.tip.style.left,"358px");
  view.scale=40;emit("move");
  view.scale=60;view.x=420;emit("move");
  assert.equal(path.points,"300,380 320,360 340,340");
  emit("render");
  assert.equal(path.points,"360,380 420,320 480,260");
  assert.equal(layers.path.children[1].points,path.points);
  assert.equal(layers.invalid.children[1].points,"420,320 480,260");
  assert.equal(layers.marker.transform,"translate(420,320)");
  assert.equal(layers.tip.style.left,"498px");
  assert.equal(layers.tip.style.top,"175px");
  view.width=660;emit("resize");emit("render");
  assert.equal(layers.tip.style.left,"168px");
  view.scale=20;view.x=320;emit("moveend");emit("render");
  assert.equal(path.points,"300,380 320,360 340,340");
  assert.equal(JSON.stringify(stroke),before);
  detach();
  assert.equal(handlers.size,0);
});

test("a live snapped front, connector and single-point objective move together across a world wrap",()=>{
  const stroke={op:{way:[[-179,51]]},plan:{way:[[178,51],[179,52]],attack:{way:[[-179,51]]}}};
  const {view,layers,emit,detach}=movingTrace(stroke);
  view.lng=179;view.scale=30;emit("move");emit("render");
  assert.equal(layers.front.children[0].points,"290,380 320,350");
  assert.equal(layers.join.children[0].points,"320,350 380,380");
  assert.equal(layers.path.cx,"380");
  assert.equal(layers.path.cy,"380");
  view.lng=-179;view.scale=45;emit("move");emit("render");
  assert.equal(layers.join.children[0].points,"230,335 320,380");
  assert.equal(layers.path.cx,"320");
  detach();
});

test("a slip at either end keeps the same review and submitted order as the legal stroke",()=>{
  for (const [tool,points,bad] of [
    [front,[[24,51],[24,51.25],[24,51.5]],[22,51]],
    [{command:0,kind:"fallback"},[[23,51],[23.25,51],[23.55,51]],[24.6,51]],
    [attack,[[24.35,51],[24.6,51],[24.8,51]],[23,51]],
    [{...attack,kind:"spearhead"},[[24.35,51],[24.6,51],[24.8,51]],[23,51]]
  ]) {
    const clipped=trial(home,tool,[bad,...points,bad]);
    assert.ok(clipped.trimmed,clipped.error || tool.kind);
    assert.deepEqual(clipped.op.way,points);
    assert.deepEqual(clipped.plan,trial(home,tool,points).plan);
    assert.equal(clipped.plan.executing,false);
    const applied=applyWarRoomOp([home],clipped.op,{player:"Aland",date:home.asOf});
    assert.ifError(applied.error);
    assert.deepEqual(applied.record.brief.carry.armyPlans[0][0].way,clipped.plan.way);
  }
  assert.ok(trial(home,front,[[22,51],[24,51],[22,51]]).error,"no whole-border click");
  assert.ok(trial(home,attack,[[22,51],[22.5,51],[23,51]]).error);
});

test("a rejected crossing separates runs even without a pointer sample on the water",()=>{
  const shape=syntheticMap({layout:["AAAABBBBBBBBBBBBBB","AAAABBBBBBBBBBBBBB","AAAABBBBB~BBBBBBBB",
    "AAAABBBBBNBBBBBBBB","AAAABBBBBBBBBBBBBB","AAAABBBBBBBBBBBBBB"],
    legend:{A:"Aland",B:"Borduria",N:"Neutralia","~":null},west:24,north:59,step:1,stepLat:.5,
    cities:[{name:"Port",lng:27.5,lat:57,population:600000}],key:"split-sketch"});
  const [record]=raiseHomeDivision(frontInput(shape,{days:0,wars:[],players:["Aland"],peopleOf:()=>1000000,mechanics:{marching:true}}),"Aland",{base:"infantry",specialty:"line",support:"none"}).battlefields;
  for(const lat of [57.75,57.25]){
    const points=[29,31.9,35,35.1,35.2,35.3,36].map(x=>[x,lat]);
    const clipped=trial(record,attack,points);
    assert.ok(clipped.trimmed,clipped.error);
    assert.deepEqual(clipped.op.way,points.slice(0,2),"geographic length wins over sample count");
    assert.ok(applyWarRoomOp([record],{...clipped.op,way:points},{player:"Aland",date:record.asOf}).error);
    assert.ok(trial(record,attack,[points[0],points.at(-1)]).error);
  }
});

test("a trimmed second objective keeps its divisions through redraw, review and approval",()=>{
  const approve=(basis,op)=>{
    const saved=applyWarRoomOp([basis],op,{player:"Aland",date:home.asOf});
    assert.ifError(saved.error);
    return saved.record;
  };
  const initial=trial(home,attack,[[24.8,51.6]]);
  const one=approve(home,initial.op);
  const tool={command:0,kind:"spearhead",slot:1,create:true,troops:[2]};
  const clipped=trial(one,tool,[[23,51],[24.35,51],[24.6,51],[24.8,51],[23,51]]);
  assert.ok(clipped.trimmed,clipped.error);
  assert.deepEqual(clipped.op,{op:"armyPlan",battlefield:home.name,...tool,way:[[24.35,51],[24.6,51],[24.8,51]]});
  const redrawn=trial(one,clipped.op,[[25,51]]);
  assert.deepEqual(redrawn.op,{...clipped.op,way:[[25,51]]});
  const two=approve(one,redrawn.op);
  const plans=two.brief.carry.armyPlans[0];
  const layers=armyPlanLayers(plans,null);
  assert.deepEqual(layers.map(l=>l.label),["1.1","1.2"]);
  assert.deepEqual(layers.map(l=>l.connector.at(-1)),[[24.8,51.6],[25,51]]);
  assert.deepEqual(layers[1].plan.troops,[2]);
  assert.ok(trial(two,attack,[[25.5,50.75]]).error,"an unspecified slot cannot replace the first of two plans");
  const edit=trial(two,{...attack,slot:1},[[25.5,50.75]]);
  assert.ok(edit.plan,edit.error);
  assert.equal(edit.op.create,undefined);
  assert.equal(edit.op.troops,undefined);
  const review=armyPlanLayers(plans,edit.plan);
  assert.deepEqual(review[0],layers[0]);
  assert.equal(review[1].preview,true);
  assert.equal(review[1].label,"1.2");
  assert.deepEqual(review[1].connector.at(-1),[25.5,50.75]);
  assert.deepEqual(armyPlanLayers(plans,initial.plan).map(l=>l.label),["1.2","1.1"]);
  assert.equal(armyPlanLayers([plans[0]],null)[0].label,"1.1");
  assert.equal(armyPlanLayers([plans[1]],null)[0].label,"1.2");
});

test("nearby arrows and coincident lines keep independent number badges",()=>{
  const base={x:100,y:100},target={x:300,y:100};
  const first=armyBadgePosition(base,target,18,[]);
  const second=armyBadgePosition(base,target,18,[first]);
  assert.ok(Math.abs(first.x-second.x)>36);
  const counter={x:first.x,y:first.y,width:52,height:20};
  assert.deepEqual(armyBadgePosition(base,target,18,[],[counter]),second);
  const a=armyBadgePosition(base,null,18,[]);
  const b=armyBadgePosition(base,null,18,[a]);
  assert.ok(Math.abs(a.y-b.y)>18);
});

test("changing slot discards an unfinished stroke or review, changing fronts clears its identity",()=>{
  closeWarRoom();
  openWarRoom(home.name,0);
  const tool={...attack,slot:1,create:true,troops:[2]};
  setWarRoom({tool:"armyPlan",planTool:tool});
  assert.equal(getWarRoom().planCommand,0);
  assert.equal(getWarRoom().planSlot,1);
  setWarRoom({planSlot:0});
  assert.equal(getWarRoom().tool,"pan");
  assert.equal(getWarRoom().planTool,null);
  setWarRoom(armyStrokeResult(trial(home,attack,[[24.8,51.6]])));
  assert.ok(getWarRoom().planPreview);
  setWarRoom({planSlot:1});
  assert.equal(getWarRoom().planPreview,null);
  setWarRoom({battlefield:"Elsewhere"});
  assert.equal(getWarRoom().planSlot,null);
  assert.equal(getWarRoom().planCommand,null);
  closeWarRoom();
});

test("attack arrows originate on the closest assigned sector and use the same objective as the army",()=>{
  const way=[[32.5,46.6],[38,49.9],[33,51]];
  const targets=[[32.5,46.4],[32.6,46.4],[32.7,46.4]];
  for(const kind of ["spearhead","offensive"]){
    const stroke={op:{way:targets},plan:{way,attack:{kind,way:targets}}};
    assert.deepEqual(armyStrokePaths(stroke).join,[way[0],targets[1]]);
  }
  assert.deepEqual(armyStrokePaths({op:{way}}).join,[]);
});
