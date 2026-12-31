/*! erafield | War Room render regression. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {encodeTroops} from "../../runtime/fronts/codec.js";

const require=createRequire(import.meta.url);
const {transformSync:babel}=require("@babel/core");
const {transformSync:esbuild}=require("esbuild");
const {createElement:h}=require("react");
const {renderToStaticMarkup}=require("react-dom/server");

// Reproduce the shipped transform. In 0.3.1 the React compiler read
// choice.rows and g.troops as cache keys before the optional chains ran.
let room;
function compiled(relative) {
  const url=new URL(relative,import.meta.url);
  const local=createRequire(url);
  const {code}=babel(fs.readFileSync(url,"utf8"),{
    filename:fileURLToPath(url),babelrc:false,configFile:false,
    parserOpts:{plugins:["jsx"]},plugins:[["babel-plugin-react-compiler"]],
  });
  const result=esbuild(code,{loader:"jsx",jsx:"automatic",format:"cjs"});
  const mod={exports:{}};
  new Function("require","module","exports",result.code)(id=>{
    if(id.endsWith(".css")||id.endsWith(".svg"))return {};
    if(id==="../Map/warRoomStore.js")return {useWarRoom:select=>select(room)};
    if(id==="./WarAtlas.jsx")return compiled(id);
    if(id==="./WarHome.jsx")return {DivisionRename:()=>null};
    if(id==="./WarAtlasKit.jsx")return {WarIcon:()=>null,WarBadge:()=>null};
    if(id==="./WarAtlasContact.jsx"||id==="./warRoomData.js"||id==="./warRoomOrders.js")return {};
    return local(id);
  },mod,mod.exports);
  return mod.exports;
}

const {ArmyWorkspace}=compiled("./ArmyWorkspace.jsx");
const armies=[{command:0,n:2,pct:100,troops:[0,1]},{command:1,n:1,pct:100,troops:[2]}];
const record={
  name:"Coast",status:"standing",sides:[["A"],["B"]],brief:{carry:{}},
  troops:[encodeTroops(Array.from({length:3},()=>({strength:100,owner:0}))),""],orders:[],
};
function render(selected,generals=armies,state={}) {
  room=state;
  return renderToStaticMarkup(h(ArmyWorkspace,{
    record,side:0,game:{country:"A",gameDate:"2275-04-13"},ownTroops:[0,1,2],generals,selected,
  }));
}
test("compiled War Room tolerates empty, cleared, stale and mixed selections",()=>{
  for(const generals of [[],armies]) {
    const html=render([],generals);
    assert.match(html,/Your armies/);
    assert.doesNotMatch(html,/Army orders/);
  }
  assert.match(render([0,2]),/New army/);
  assert.match(render([1]),/Frontline/);
  assert.match(render([],armies,{tool:"armyPlan",planTool:{command:7}}),/Your armies/);
  const stale={planPreview:{op:{command:7},plan:{}}};
  assert.match(render([],armies,stale),/Your armies/);
  assert.doesNotMatch(render([0],armies,stale),/Army orders/);
  assert.doesNotMatch(render([0],armies,{planPreview:{op:{command:0}}}),/Approve plan/);
  assert.match(render([0],armies,{planPreview:{op:{command:0},plan:{}}}),/Approve plan/);
  assert.match(render([3],[{command:0,n:1,pct:100,troops:[3]}]),/Your armies/);
});
