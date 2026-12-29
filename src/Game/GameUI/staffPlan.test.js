/*! erafield | Local proposal controls. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import {requestsProposal,staffPlan} from "./staffPlan.js";
import {warRoomStanding} from "../AI/warRoomContext.js";
import {frontInput,syntheticMap} from "../../runtime/fronts/syntheticMap.js";
import {raiseHomeDivision,runFronts} from "../../runtime/fronts/engine.js";
import {generalsOf} from "../../runtime/fronts/command.js";
import {applyWarRoomOp} from "../../runtime/fronts/warRoomOps.js";
test("staff proposals use the chosen slot and never guess between sibling offensives",()=>{
  const player="Aland";
  const map=syntheticMap({layout:Array(6).fill("AAAABBBB"),legend:{A:player,B:"Borduria"},west:20,north:53,step:1,stepLat:.5,
    cities:[{name:"Port",lng:23.1,lat:51.4,population:600000}],key:"parallel-staff"});
  const input=frontInput(map,{days:0,wars:[],players:[player],peopleOf:()=>1000000,mechanics:{marching:true},landSeed:"home"});
  const [home]=raiseHomeDivision(input,player,{base:"infantry",specialty:"line",support:"none",count:3}).battlefields;
  const ask=(record,options={})=>staffPlan({record,side:0,player,generals:generalsOf(record,0),selected:[],
    said:"Prepare a plan toward Siauliai",cities:[{name:"Siauliai",lng:24.6,lat:51.4}],...options});
  const approve=(record,proposal)=>{
    assert.ok(proposal.plan,proposal.error);
    const saved=applyWarRoomOp([record],proposal.op,{player,date:home.asOf});
    assert.ifError(saved.error);
    return saved.record;
  };
  const one=approve(home,ask(home));
  const add=ask(one,{planCommand:0,planSlot:1,selected:[2]});
  assert.equal(add.op.create,true);
  assert.deepEqual(add.op.troops,[2]);
  const two=approve(one,add);
  assert.ok(ask(two).error);
  assert.ok(ask(two,{planCommand:1,planSlot:1}).error);
  assert.ok(ask(two,{planCommand:0,planSlot:4}).error);
  const edit=ask(two,{planCommand:0,planSlot:1});
  assert.equal(edit.op.slot,1);
  assert.deepEqual(edit.plan.troops,[2]);
  assert.equal(edit.op.create,undefined);
});

test("a peacetime staff request resolves a named location and stays a preview",()=>{
  const map=syntheticMap({layout:Array(6).fill("AAAABBBB"),legend:{A:"Aland",B:"Borduria"},west:20,north:53,step:1,stepLat:.5,key:"staffPlan"});
  const player="Aland";
  const record=runFronts(frontInput(map,{arenas:new Map(),troops:1,days:0,strengthOf:()=>4,wars:[],players:[player],
    gameBegan:"2024-01-01",mechanics:{marching:true},moments:[{day:0,type:"order",battlefield:"home: Aland",side:player,order:"reinforce",sector:"all",given:true,ref:1}]})).battlefields.find(r=>r.home);
  const initial=JSON.stringify(record),generals=generalsOf(record,0);
  const standing=country=>warRoomStanding({world:{battlefields:[record]},game:{country},battlefield:record.name});
  assert.equal(standing(player).side,0);
  assert(standing("Borduria").error);
  const said="Prepare a plan toward Siauliai but do not initiate hostilities";
  assert(requestsProposal(said));
  assert(!requestsProposal("Report on the front"));
  const args={record,side:0,player,generals,selected:[],said,cities:[{name:"Šiauliai",lng:24.6,lat:51.4}]};
  const proposed=staffPlan(args);
  assert(proposed.plan?.attack);
  assert.equal(proposed.plan.executing,false);
  assert.equal(proposed.location,"Šiauliai");
  assert(staffPlan({...args,said:"Prepare a plan for Atlantis"}).error);
  assert.equal(JSON.stringify(record),initial);
  const approved=applyWarRoomOp([record],proposed.op,{player,date:"2024-01-01"});
  assert(!approved.error);
  assert(applyWarRoomOp([approved.record],{...proposed.op,kind:"execute"},{player,wars:[]}).error);
});
